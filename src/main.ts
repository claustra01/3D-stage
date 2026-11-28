import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { DEFAULTS, loadCalibration, saveCalibration } from './calibration';
import { DebugOverlay } from './debugOverlay';
import { HeadTracker } from './headTracker';
import { loadBakedRoom, type BakedRoom } from './room/bakedRoom';
import { buildOutside, type Outside } from './room/outside';
import { measureViewport } from './viewport';

const canvas = document.getElementById('view') as HTMLCanvasElement;
const video = document.getElementById('cam') as HTMLVideoElement;
const cal = loadCalibration();
const params = new URLSearchParams(location.search);
/** Development aid: ?eye=x,y,z pins the viewpoint (cm, relative to the viewport centre). */
const pinnedEye = parseEye(params.get('eye'));

/** Where the view rests while no face is seen (cm, viewport frame). */
const REST_EYE = new THREE.Vector3(0, 4, cal.viewDistanceCm);

// ---- rendering -------------------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.toneMapping = THREE.AgXToneMapping;
renderer.toneMappingExposure = Number(params.get('exposure')) || 0.9;

const scene = new THREE.Scene();
scene.background = new THREE.Color('#000');
const camera = new THREE.PerspectiveCamera();

const composer = new EffectComposer(
  renderer,
  new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }),
);
composer.addPass(new RenderPass(scene, camera));
// Only the light fittings and the moon are bright enough to bloom.
composer.addPass(new UnrealBloomPass(new THREE.Vector2(1, 1), 0.35, 0.5, 1.2));
composer.addPass(new OutputPass());

function resize(): void {
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  composer.setPixelRatio(renderer.getPixelRatio());
  renderer.setSize(innerWidth, innerHeight, false);
  composer.setSize(innerWidth, innerHeight);
}
addEventListener('resize', resize);
resize();

// ---- the room behind the screen ----------------------------------------------------------------
let room: BakedRoom | null = null;
let outside: Outside | null = null;
let fittedTo = { w: 0, h: 0 };

loadBakedRoom(renderer.capabilities.getMaxAnisotropy())
  .then((r) => {
    room = r;
    scene.add(r.group);
  })
  .catch((err) => console.error('room failed to load', err));

/**
 * The room is a fixed model. It is scaled so its floor and ceiling meet the bottom and top edges of
 * the viewport; it is wider than the viewport, so its side walls sit beyond the left and right edges
 * and come into view only when you look in from the side.
 */
function fitRoom(r: BakedRoom, w: number, h: number): void {
  if (Math.abs(w - fittedTo.w) < 0.01 && Math.abs(h - fittedTo.h) < 0.01) return;
  fittedTo = { w, h };
  const k = h / r.info.height; // cm per metre
  r.group.scale.setScalar(k);
  r.group.position.set(0, -h / 2, 0);
  r.group.updateMatrixWorld(true);

  if (outside) {
    scene.remove(outside.group);
    outside.dispose();
  }
  const backZ = -(r.info.depth + r.info.wallThickness) * k;
  outside = buildOutside(backZ, REST_EYE);
  scene.add(outside.group);
}

/**
 * Off-axis (asymmetric) frustum: the eye looks straight into the screen and the frustum's edges pass
 * through the viewport's physical corners, so the viewport behaves as a window.
 */
function applyOffAxis(eye: THREE.Vector3, w: number, h: number): void {
  const near = 0.5;
  const far = 20000;
  camera.position.copy(eye);
  camera.quaternion.identity();
  camera.updateMatrixWorld(true);
  const k = near / eye.z;
  camera.projectionMatrix.makePerspective(
    (-w / 2 - eye.x) * k,
    (w / 2 - eye.x) * k,
    (h / 2 - eye.y) * k,
    (-h / 2 - eye.y) * k,
    near,
    far,
  );
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
}

// ---- tracking --------------------------------------------------------------------------------
let tracker: HeadTracker | null = null;
if (!pinnedEye && !params.has('notrack')) {
  tracker = new HeadTracker(video, cal, (deviceId) => {
    cal.cameraId = deviceId;
    saveCalibration(cal);
  });
  tracker.start().catch((err) => console.warn('head tracking unavailable:', err));
}

const eye = REST_EYE.clone();
const goal = new THREE.Vector3();
const lastTracked = REST_EYE.clone();
let presence = 0; // 0 = resting view, 1 = following the face

// ---- loop ------------------------------------------------------------------------------------
const debug = new DebugOverlay();
let prev = performance.now();
let fps = 0;

function frame(now: number): void {
  const dt = Math.min((now - prev) / 1000, 0.1);
  prev = now;
  fps += (1 / Math.max(dt, 1e-3) - fps) * 0.05;

  const vp = measureViewport(cal);
  if (room) fitRoom(room, vp.w, vp.h);

  if (pinnedEye) {
    goal.copy(pinnedEye);
  } else {
    const est = tracker?.estimate(now, vp.camX, vp.camY, cal.viewDistanceCm);
    if (est) {
      lastTracked.set(est.x - vp.cx, est.y - vp.cy, est.z);
      presence = Math.min(1, presence + dt / 0.4);
    } else {
      presence = Math.max(0, presence - dt / 1.5);
    }
    const k = presence * presence * (3 - 2 * presence);
    goal.copy(REST_EYE).lerp(lastTracked, k);
  }
  goal.z = Math.max(goal.z, 15);

  // Render-rate smoothing only hides the 30 Hz steps of the camera.
  eye.lerp(goal, 1 - Math.exp(-dt / 0.016));

  applyOffAxis(eye, vp.w, vp.h);
  outside?.update(now / 1000);
  composer.render(dt);

  if (debug.visible) {
    debug.update(tracker, [
      `eye   ${fmt(eye.x)} ${fmt(eye.y)} ${fmt(eye.z)} cm  presence ${presence.toFixed(2)}`,
      tracker ? `dist  ${tracker.rawZ.toFixed(1)} cm measured (drawn for ${cal.viewDistanceCm} cm)` : 'tracking off',
      tracker
        ? `det   ${tracker.detectMs.toFixed(1)} ms  cam ${(1000 / tracker.frameIntervalMs).toFixed(0)} fps  lag ${tracker.latencyMs.toFixed(0)} ms`
        : '',
      `view  ${vp.w.toFixed(1)}×${vp.h.toFixed(1)} cm at ${fmt(vp.cx)} ${fmt(vp.cy)}  ${fps.toFixed(0)} fps`,
      `fov   ${cal.hfovDeg.toFixed(0)}°  ([ ] to adjust)`,
    ]);
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ---- controls (no on-screen UI) ----------------------------------------------------------------
function toggleFullscreen(): void {
  if (document.fullscreenElement) void document.exitFullscreen();
  else void document.documentElement.requestFullscreen({ navigationUI: 'hide' });
}

addEventListener('dblclick', toggleFullscreen);
addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  switch (e.key) {
    case 'f':
      toggleFullscreen();
      break;
    case 'd':
      debug.toggle();
      break;
    case 'c':
      void tracker?.nextCamera();
      break;
    case '[':
    case ']':
      cal.hfovDeg = THREE.MathUtils.clamp(cal.hfovDeg + (e.key === ']' ? 2 : -2), 30, 130);
      saveCalibration(cal);
      break;
    case 'r':
      cal.hfovDeg = DEFAULTS.hfovDeg;
      saveCalibration(cal);
      break;
  }
});

let idleTimer = 0;
addEventListener('pointermove', () => {
  document.body.classList.remove('idle');
  clearTimeout(idleTimer);
  idleTimer = window.setTimeout(() => document.body.classList.add('idle'), 1500);
});
document.body.classList.add('idle');

function parseEye(v: string | null): THREE.Vector3 | null {
  const n = v?.split(',').map(Number);
  return n && n.length === 3 && n.every(Number.isFinite) ? new THREE.Vector3(n[0], n[1], n[2]) : null;
}

function fmt(v: number): string {
  return (v >= 0 ? ' ' : '') + v.toFixed(1);
}
