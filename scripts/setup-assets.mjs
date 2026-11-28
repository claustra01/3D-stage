// Copies the MediaPipe wasm runtime into public/ and fetches the face model if it is missing,
// so the app runs fully from this machine (no CDN at runtime).
import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const wasmSrc = new URL('node_modules/@mediapipe/tasks-vision/wasm/', root);
const wasmDst = new URL('public/mediapipe/', root);
mkdirSync(wasmDst, { recursive: true });
cpSync(wasmSrc, wasmDst, { recursive: true });

const modelDir = new URL('public/models/', root);
const model = new URL('face_landmarker.task', modelDir);
if (!existsSync(model)) {
  mkdirSync(modelDir, { recursive: true });
  const url =
    'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/latest/face_landmarker.task';
  const res = await fetch(url);
  if (!res.ok) throw new Error(`model download failed: ${res.status}`);
  writeFileSync(model, Buffer.from(await res.arrayBuffer()));
}
