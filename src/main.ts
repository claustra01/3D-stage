import * as THREE from 'three';
import { OutlineEffect } from 'three/addons/effects/OutlineEffect.js';
import { DEFAULTS, loadCalibration, saveCalibration } from './calibration';
import { DebugOverlay } from './debugOverlay';
import { HeadTracker } from './headTracker';
import { loadStage, type Stage } from './stage';
import { measureViewport } from './viewport';

const canvas = document.getElementById('view') as HTMLCanvasElement;
const video = document.getElementById('cam') as HTMLVideoElement;
const cal = loadCalibration();
const params = new URLSearchParams(location.search);
/** Development aid: ?eye=x,y,z pins the viewpoint (cm, relative to the viewport centre). */
const pinnedEye = parseEye(params.get('eye'));

/** Where the view rests while no face is seen (cm, viewport frame). */
const REST_EYE = new THREE.Vector3(0, 1.5, cal.viewDistanceCm);

// ---- rendering -------------------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.VSMShadowMap;
// Draws the model's own edge lines (PMX edge colour and size) around it.
const effect = new OutlineEffect(renderer);

const scene = new THREE.Scene();
scene.background = new THREE.Color('#000');
const camera = new THREE.PerspectiveCamera();

let bufferWidth = 0;
let bufferHeight = 0;
let bufferRatio = 0;
const handheld = matchMedia('(pointer: coarse)');

function resize(): DOMRectReadOnly {
  // The visual viewport follows mobile browser chrome and screen rotation.
  // Let native pinch zoom behave normally while it is active.
  const viewport = window.visualViewport;
  if (viewport && Math.abs(viewport.scale - 1) < 0.01) {
    const width = `${viewport.width}px`;
    const height = `${viewport.height}px`;
    if (canvas.style.width !== width) canvas.style.width = width;
    if (canvas.style.height !== height) canvas.style.height = height;
  } else {
    canvas.style.removeProperty('width');
    canvas.style.removeProperty('height');
  }
  const rect = canvas.getBoundingClientRect();
  const ratio = Math.min(devicePixelRatio, 2);
  const width = Math.max(1, Math.round(rect.width));
  const height = Math.max(1, Math.round(rect.height));
  if (width !== bufferWidth || height !== bufferHeight || ratio !== bufferRatio) {
    if (ratio !== bufferRatio) renderer.setPixelRatio(ratio);
    renderer.setSize(width, height, false);
    bufferWidth = width;
    bufferHeight = height;
    bufferRatio = ratio;
  }
  return rect;
}

// ---- the stage behind the screen ---------------------------------------------------------------
let stage: Stage | null = null;
let fittedTo = { w: 0, h: 0 };

loadStage()
  .then((s) => {
    stage = s;
    scene.add(s.group);
  })
  .catch((err) => console.error('model failed to load', err));

/** Centre the full posed composition in the resting view, keeping the stage pivot on the screen. */
function fitStage(s: Stage, w: number, h: number): void {
  if (Math.abs(w - fittedTo.w) < 0.01 && Math.abs(h - fittedTo.h) < 0.01) return;
  fittedTo = { w, h };
  const halfW = w * 0.45;
  const halfH = h * 0.44;
  const { y: ey, z: ez } = REST_EYE;

  // Slopes of the four planes through the eye and the frame margins. Project the
  // bounds onto them before scaling, including protruding hands and the rear figure.
  let top = -Infinity;
  let bottom = Infinity;
  let side = 0;
  let nearest = 0;
  const reserveViewingArc = handheld.matches || w < h;
  const tilt = Math.sin(MAX_PITCH);
  const cosTilt = Math.cos(MAX_PITCH);
  for (const { min, max } of s.bounds) {
    // On mobile and narrow screens reserve room for the entire viewing arc: rotating
    // around the stage can bring a sleeve or hair closer to the lens.
    const radius = Math.hypot(Math.max(-min.x, max.x), Math.max(-min.z, max.z));
    const x = reserveViewingArc ? radius : Math.max(-min.x, max.x);
    const yMin = reserveViewingArc ? Math.min(min.y, min.y * cosTilt) - radius * tilt : min.y;
    const yMax = reserveViewingArc ? Math.max(max.y, max.y * cosTilt) + radius * tilt : max.y;
    const depth = reserveViewingArc ? radius + Math.max(Math.abs(min.y), Math.abs(max.y)) * tilt : Math.max(-min.z, max.z);
    nearest = Math.max(nearest, depth);
    for (const z of reserveViewingArc ? [-depth, depth] : [min.z, max.z]) {
      top = Math.max(top, yMax + z * (halfH - ey) / ez);
      bottom = Math.min(bottom, yMin + z * (-halfH - ey) / ez);
      side = Math.max(side, x + z * halfW / ez);
    }
  }
  const scale = Math.min(2 * halfH / (top - bottom), halfW / side, ez * 0.5 / nearest);
  s.group.scale.setScalar(scale);
  s.group.position.set(0, -(top + bottom) * scale / 2, 0);
  s.setScale(scale);
}

/**
 * The lens: the frustum from the resting eye through the viewport's physical corners, so the resting
 * picture is exactly what a window in the screen would show. It does not change with the head.
 */
function setLens(w: number, h: number): void {
  const near = 0.5;
  const far = 20000;
  const k = near / REST_EYE.z;
  camera.projectionMatrix.makePerspective(
    (-w / 2 - REST_EYE.x) * k,
    (w / 2 - REST_EYE.x) * k,
    (h / 2 - REST_EYE.y) * k,
    (-h / 2 - REST_EYE.y) * k,
    near,
    far,
  );
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
}

/**
 * The view turns round the figures' feet (the centre of the stage top): the resting camera is turned
 * rigidly about that point, by `pitch` up and then `yaw` round the vertical. The point keeps its
 * place on screen, so the stage stays put, and each picture is an ordinary perspective from the new
 * side, never stretched.
 */
const qYaw = new THREE.Quaternion();
const qPitch = new THREE.Quaternion();
function setView(yaw: number, pitch: number, pivot: THREE.Vector3): void {
  qYaw.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
  qPitch.setFromAxisAngle(new THREE.Vector3(1, 0, 0), -pitch);
  camera.quaternion.copy(qYaw).multiply(qPitch);
  camera.position.copy(REST_EYE).sub(pivot).applyQuaternion(camera.quaternion).add(pivot);
  camera.updateMatrixWorld(true);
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

/**
 * How the head turns the view. The head's direction from the viewport centre is an angle; sideways the
 * view turns round the figures SWING times as far, so leaning a little shows them from the side. Up and
 * down it turns only FOLLOW times as far, and slowly, so the stage never bobs. Both ease off towards
 * their limits instead of stopping hard.
 */
const SWING = 2.5;
const MAX_YAW = THREE.MathUtils.degToRad(70);
const FOLLOW = 0.35;
const MAX_PITCH = THREE.MathUtils.degToRad(12);
/** Smoothing time constants (s): quick sideways, slow up and down. */
const SMOOTH_YAW = 0.06;
const SMOOTH_PITCH = 0.25;
const REST_ELEVATION = Math.atan2(REST_EYE.y, REST_EYE.z);

const eye = REST_EYE.clone(); // where the head is (cm, viewport frame), for the overlay
const view = { yaw: 0, pitch: 0 };
const pivot = new THREE.Vector3();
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

  const rect = resize();
  if (rect.width <= 0 || rect.height <= 0) {
    requestAnimationFrame(frame);
    return;
  }
  const vp = measureViewport(cal, rect);
  if (stage) fitStage(stage, vp.w, vp.h);

  if (pinnedEye) {
    eye.copy(pinnedEye);
  } else {
    const est = tracker?.estimate(now, vp.camX, vp.camY, cal.viewDistanceCm);
    if (est) {
      lastTracked.set(est.x - vp.cx, est.y - vp.cy, est.z);
      presence = Math.min(1, presence + dt / 0.4);
    } else {
      presence = Math.max(0, presence - dt / 1.5);
    }
    const k = presence * presence * (3 - 2 * presence);
    eye.copy(REST_EYE).lerp(lastTracked, k);
  }
  const z = Math.max(eye.z, 15);
  const yawGoal = MAX_YAW * Math.tanh((SWING * Math.atan2(eye.x, z)) / MAX_YAW);
  const pitchGoal = MAX_PITCH * Math.tanh((FOLLOW * (Math.atan2(eye.y, z) - REST_ELEVATION)) / MAX_PITCH);
  // Pinned viewpoints (screenshots) are shown at once; tracked ones are eased.
  const ease = (tau: number) => (pinnedEye ? 1 : 1 - Math.exp(-dt / tau));
  view.yaw += (yawGoal - view.yaw) * ease(SMOOTH_YAW);
  view.pitch += (pitchGoal - view.pitch) * ease(SMOOTH_PITCH);

  if (stage) pivot.copy(stage.group.position);
  setLens(vp.w, vp.h);
  setView(view.yaw, view.pitch, pivot);
  effect.render(scene, camera);

  if (debug.visible) {
    debug.update(tracker, [
      `eye   ${fmt(eye.x)} ${fmt(eye.y)} ${fmt(eye.z)} cm  presence ${presence.toFixed(2)}`,
      `view  yaw ${fmt(THREE.MathUtils.radToDeg(view.yaw))}°  pitch ${fmt(THREE.MathUtils.radToDeg(view.pitch))}°`,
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
