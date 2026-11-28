import { FaceLandmarker, FilesetResolver, type Matrix, type NormalizedLandmark } from '@mediapipe/tasks-vision';
import type { Calibration } from './calibration';
import { OneEuro } from './oneEuro';

/**
 * Head tracking by direction only: where the eyes are as seen from the camera, read straight from the
 * eye landmarks' pixel position. That is precise and has little latency, and it alone drives the view.
 *
 * Distance is deliberately not used for rendering. Fed into the window projection, leaning in makes the
 * picture on the screen shrink (the room seems to run away from you) and any smoothing of it lags. With
 * the picture independent of distance, leaning in simply makes the room look bigger, like any real
 * object. The measured distance is kept only for the diagnostics overlay.
 */

// Eye corners (outer/inner of each eye): gaze-independent, unlike the irises.
const EYE_CORNERS = [33, 133, 362, 263] as const;
// Midpoint between the eyes in MediaPipe's canonical face model (cm), read from the model bundle.
const CANONICAL_EYE_MID = [0, 2.6246, 3.4657] as const;
const CANONICAL_IPD_CM = 6.3;
// The face geometry pipeline assumes this vertical field of view when it solves for depth.
const MEDIAPIPE_VFOV_DEG = 63;

/**
 * Camera capture plus processing latency that the filtered velocity may make up for. Off: the view
 * swings further than the head, and a prediction overshoots each time the head stops.
 */
const MAX_PREDICT_S = 0;

export interface EyeEstimate {
  /** Panel frame (origin at panel centre, x right, y up, z towards the viewer), cm. */
  x: number;
  y: number;
  z: number;
}

export class HeadTracker {
  private landmarker?: FaceLandmarker;
  private stream?: MediaStream;
  private frameToken = 0;

  // Direction as tangents in the camera frame (x = image right, y = image down).
  // Tangent units: at rest the jitter is ~0.0003, a brisk head move is ~0.5 per second.
  private readonly fTx = new OneEuro(1.0, 10);
  private readonly fTy = new OneEuro(1.0, 10);
  private tx = 0;
  private ty = 0;
  private vtx = 0;
  private vty = 0;
  private sampleT = 0;
  private hasSample = false;

  /** Diagnostics for the hidden overlay. */
  landmarks: NormalizedLandmark[] | null = null;
  lastSeen = -Infinity;
  detectMs = 0;
  frameIntervalMs = 0;
  latencyMs = 0;
  rawZ = 0;

  constructor(
    readonly video: HTMLVideoElement,
    private readonly cal: Calibration,
    private readonly onCameraChange: (deviceId: string) => void,
  ) {}

  async start(): Promise<void> {
    const base = import.meta.env.BASE_URL;
    const fileset = await FilesetResolver.forVisionTasks(`${base}mediapipe`);
    this.landmarker = await FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: `${base}models/face_landmarker.task`, delegate: 'GPU' },
      runningMode: 'VIDEO',
      numFaces: 1,
      outputFacialTransformationMatrixes: true,
      minFaceDetectionConfidence: 0.5,
      minFacePresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
    await this.openCamera(this.cal.cameraId);
  }

  async nextCamera(): Promise<void> {
    const cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
    if (cams.length < 2) return;
    const current = this.stream?.getVideoTracks()[0]?.getSettings().deviceId;
    const i = cams.findIndex((c) => c.deviceId === current);
    await this.openCamera(cams[(i + 1) % cams.length].deviceId, true);
  }

  /**
   * Viewpoint in the panel frame at time `now`: the eyes' direction from the camera, placed at a fixed
   * `distance`. Null while no face is tracked.
   */
  estimate(now: number, camX: number, camY: number, distance: number): EyeEstimate | null {
    if (!this.hasSample || now - this.lastSeen > 250) return null;
    const dt = Math.min(Math.max((now - this.sampleT) / 1000, 0), MAX_PREDICT_S);
    const tx = this.tx + this.vtx * dt;
    const ty = this.ty + this.vty * dt;
    // Camera frame → panel frame: the unmirrored image's right is the viewer's left; image y points down.
    return { x: camX - tx * distance, y: camY - ty * distance, z: distance };
  }

  private async openCamera(deviceId?: string, explicit = false): Promise<void> {
    this.stream?.getTracks().forEach((t) => t.stop());
    const token = ++this.frameToken;
    const video: MediaTrackConstraints = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 60 } };
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: deviceId ? { ...video, deviceId: { exact: deviceId } } : video,
      });
    } catch (err) {
      if (!deviceId) throw err;
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video });
    }

    // The geometry assumes the camera built into the display, so prefer it over e.g. an iPhone.
    const activeId = this.stream.getVideoTracks()[0]?.getSettings().deviceId ?? '';
    if (!explicit) {
      const cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
      const active = cams.find((c) => c.deviceId === activeId);
      const builtIn = cams.find((c) => isBuiltInCamera(c.label));
      if (builtIn && builtIn.deviceId !== activeId && !(active && isBuiltInCamera(active.label))) {
        return this.openCamera(builtIn.deviceId, true);
      }
    }
    this.onCameraChange(activeId);

    this.video.srcObject = this.stream;
    await this.video.play();
    this.fTx.reset();
    this.fTy.reset();
    this.hasSample = false;
    this.scheduleFrame(token);
  }

  private scheduleFrame(token: number): void {
    if (token !== this.frameToken) return;
    if (typeof HTMLVideoElement.prototype.requestVideoFrameCallback === 'function') {
      this.video.requestVideoFrameCallback((_now, meta) => {
        this.processFrame(meta.captureTime);
        this.scheduleFrame(token);
      });
      return;
    }
    let lastTime = -1;
    const poll = () => {
      if (token !== this.frameToken) return;
      if (this.video.readyState >= 2 && this.video.currentTime !== lastTime) {
        lastTime = this.video.currentTime;
        this.processFrame(undefined);
      }
      requestAnimationFrame(poll);
    };
    poll();
  }

  private lastFrameAt = 0;

  private processFrame(captureTime: number | undefined): void {
    const lm = this.landmarker;
    const W = this.video.videoWidth;
    const H = this.video.videoHeight;
    if (!lm || W === 0) return;

    const t0 = performance.now();
    this.frameIntervalMs = t0 - this.lastFrameAt;
    this.lastFrameAt = t0;
    const result = lm.detectForVideo(this.video, t0);
    this.detectMs = performance.now() - t0;

    const face = result.faceLandmarks[0];
    this.landmarks = face ?? null;
    if (!face) return;

    const fCam = W / 2 / Math.tan((this.cal.hfovDeg * Math.PI) / 360);
    const fMp = H / 2 / Math.tan((MEDIAPIPE_VFOV_DEG * Math.PI) / 360);

    // Direction: eye midpoint in pixels.
    let u = 0;
    let v = 0;
    for (const i of EYE_CORNERS) {
      u += face[i].x * W;
      v += face[i].y * H;
    }
    u /= EYE_CORNERS.length;
    v /= EYE_CORNERS.length;

    // Measured distance, for the diagnostics overlay only: depth of the canonical eye midpoint under
    // MediaPipe's pose, rescaled from its assumed focal length to ours and to this person's face size.
    const mpDepth = eyeDepth(result.facialTransformationMatrixes?.[0]) ?? this.fallbackDepth(face, W, H, fMp);
    if (mpDepth && Number.isFinite(mpDepth)) {
      this.rawZ = mpDepth * (this.cal.ipdCm / CANONICAL_IPD_CM) * (fCam / fMp);
    }

    const tCap = captureTime && t0 - captureTime > 0 && t0 - captureTime < 300 ? captureTime : t0 - 45;
    this.latencyMs = t0 - tCap;
    const ts = tCap / 1000;
    this.tx = this.fTx.filter((u - W / 2) / fCam, ts);
    this.ty = this.fTy.filter((v - H / 2) / fCam, ts);
    this.vtx = this.fTx.velocity;
    this.vty = this.fTy.velocity;
    this.sampleT = tCap;
    this.hasSample = true;
    this.lastSeen = t0;
  }

  /** Depth from the eye-corner spacing, used only if the pose matrix is missing. */
  private fallbackDepth(face: NormalizedLandmark[], W: number, H: number, fMp: number): number | null {
    const p = (i: number) => [face[i].x * W, face[i].y * H, face[i].z * W];
    const a = p(33).map((c, k) => (c + p(133)[k]) / 2);
    const b = p(362).map((c, k) => (c + p(263)[k]) / 2);
    const ipdPx = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    return ipdPx > 4 ? (fMp * CANONICAL_IPD_CM) / ipdPx : null;
  }
}

/** Depth (positive, cm) of the canonical eye midpoint under the face pose matrix. */
function eyeDepth(m: Matrix | undefined): number | null {
  if (!m || m.data.length !== 16) return null;
  const d = m.data;
  // The translation's z is the large one (tens of cm); use it to tell the storage order apart.
  const colMajor = Math.abs(d[14]) > Math.abs(d[11]);
  const at = (r: number, c: number) => (colMajor ? d[c * 4 + r] : d[r * 4 + c]);
  const [x, y, zc] = CANONICAL_EYE_MID;
  const z = at(2, 0) * x + at(2, 1) * y + at(2, 2) * zc + at(2, 3);
  return Math.abs(z);
}

function isBuiltInCamera(label: string): boolean {
  if (/iphone|ipad|desk view|デスクビュー|virtual|obs/i.test(label)) return false;
  return /facetime|built-?in|macbook|内蔵|integrated/i.test(label);
}
