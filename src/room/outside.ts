import * as THREE from 'three';

/**
 * The night outside the window, as two backdrops at very different distances so they slide past
 * each other (and past the window frame) as the head moves. Features are placed by angle as seen
 * from the resting eye position, so they line up with the window whatever the room size.
 */

const common = /* glsl */ `
varying vec3 vWorld;
uniform vec3 uRef;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(float x, float seed) {
  float i = floor(x);
  float f = fract(x);
  float a = hash12(vec2(i, seed));
  float b = hash12(vec2(i + 1.0, seed));
  return mix(a, b, f * f * (3.0 - 2.0 * f));
}
float vnoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
// Azimuth / elevation of this fragment in degrees, seen from the reference eye.
vec2 angles() {
  vec3 d = vWorld - uRef;
  return vec2(degrees(atan(d.x, -d.z)), degrees(atan(d.y, length(d.xz))));
}
`;

const vertex = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

const skyFragment = /* glsl */ `
${common}
uniform float uTime;
uniform float uRidge;
uniform vec3 uMoon; // azimuth, elevation, radius (degrees)

void main() {
  vec2 ae = angles();
  float az = ae.x;
  float el = ae.y;
  float px = max(fwidth(el), 1e-4);

  float t = clamp((el - uRidge) / 16.0, 0.0, 1.0);
  vec3 col = mix(vec3(0.075, 0.105, 0.24), vec3(0.008, 0.014, 0.045), pow(t, 0.55));
  // Town glow just above the far hills.
  col += vec3(0.16, 0.075, 0.035) * exp(-max(el - uRidge, 0.0) / 1.6);

  // Stars: one candidate per cell, slowly twinkling.
  vec2 g = vec2(az, el) / 0.3;
  vec2 cell = floor(g);
  float h = hash12(cell);
  if (h > 0.86) {
    vec2 c = cell + 0.15 + 0.7 * vec2(hash12(cell + 3.1), hash12(cell + 7.7));
    float r = length(g - c) * 0.3;
    float size = max(mix(0.006, 0.02, pow(hash12(cell + 1.3), 4.0)), px * 1.2);
    float tw = 0.7 + 0.3 * sin(uTime * (0.7 + 2.5 * hash12(cell + 5.0)) + h * 40.0);
    float b = (0.25 + 1.6 * pow(hash12(cell + 9.0), 3.0)) * tw;
    vec3 tint = mix(vec3(0.75, 0.85, 1.0), vec3(1.0, 0.9, 0.75), hash12(cell + 2.2));
    col += tint * b * smoothstep(size, 0.0, r) * smoothstep(uRidge, uRidge + 2.5, el);
  }

  // Moon with a soft halo and faint maria.
  float md = length(vec2(az - uMoon.x, el - uMoon.y));
  col += vec3(0.16, 0.2, 0.34) * exp(-md / (uMoon.z * 3.0));
  col += vec3(0.05, 0.06, 0.1) * exp(-md / (uMoon.z * 12.0));
  float disc = smoothstep(uMoon.z + px, uMoon.z - px, md);
  vec2 mp = (vec2(az, el) - uMoon.xy) / uMoon.z;
  float maria = vnoise2(mp * 2.3 + 4.0) * 0.6 + vnoise2(mp * 5.0) * 0.4;
  vec3 moon = vec3(2.4, 2.32, 2.1) * (1.0 - 0.28 * smoothstep(0.45, 0.8, maria));
  col = mix(col, moon, disc);

  // Far mountain range.
  float ridge = uRidge + 1.3 * vnoise(az * 0.22, 1.0) + 0.55 * vnoise(az * 0.9, 2.0) + 0.12 * vnoise(az * 4.0, 3.0) - 0.9;
  float m = smoothstep(ridge + px, ridge - px, el);
  vec3 mcol = mix(vec3(0.028, 0.036, 0.075), vec3(0.05, 0.06, 0.12), smoothstep(ridge - 4.0, ridge, el));
  col = mix(col, mcol, m);

  gl_FragColor = vec4(col, 1.0);
}
`;

const hillsFragment = /* glsl */ `
${common}
uniform float uRidge;

void main() {
  vec2 ae = angles();
  float az = ae.x;
  float el = ae.y;
  float px = max(fwidth(el), 1e-4);

  // Rolling hill with a ragged tree line on top.
  float ridge = uRidge + 2.0 * vnoise(az * 0.12, 11.0) + 0.7 * vnoise(az * 0.5, 12.0) - 1.4;
  float trees = pow(vnoise(az * 7.0, 13.0), 2.0) * 0.55 + pow(vnoise(az * 19.0, 14.0), 3.0) * 0.25;
  ridge += trees * smoothstep(0.35, 0.6, vnoise(az * 0.35, 15.0));
  float a = smoothstep(ridge + px, ridge - px, el);
  if (a < 0.01) discard;

  vec3 col = mix(vec3(0.012, 0.016, 0.035), vec3(0.03, 0.04, 0.085), smoothstep(ridge - 6.0, ridge, el));

  // Scattered lit windows of houses on the hillside.
  vec2 g = vec2(az / 0.55, el / 0.3);
  vec2 cell = floor(g);
  float h = hash12(cell + 17.0);
  float depthBelow = ridge - el;
  if (h > 0.9 && depthBelow > 0.4 && depthBelow < 7.0) {
    vec2 c = cell + 0.2 + 0.6 * vec2(hash12(cell + 4.0), hash12(cell + 8.0));
    vec2 d = (g - c) * vec2(0.55, 0.3);
    float size = max(0.018 + 0.02 * hash12(cell + 2.0), px * 1.1);
    float l = smoothstep(size, size * 0.3, max(abs(d.x), abs(d.y) * 1.3));
    vec3 warm = mix(vec3(1.6, 0.85, 0.35), vec3(1.4, 1.1, 0.7), hash12(cell + 6.0));
    col += warm * l * (0.4 + 0.6 * hash12(cell + 9.0));
  }
  gl_FragColor = vec4(col, 1.0);
}
`;

export interface Outside {
  group: THREE.Group;
  update(timeS: number): void;
  dispose(): void;
}

/**
 * @param backZ z of the inside face of the back wall
 * @param ref   resting eye position, the viewpoint the backdrop is composed for
 */
export function buildOutside(backZ: number, ref: THREE.Vector3): Outside {
  const group = new THREE.Group();
  const refUniform = { value: ref.clone() };

  const skyDist = 2600;
  const skyMat = new THREE.ShaderMaterial({
    vertexShader: vertex,
    fragmentShader: skyFragment,
    uniforms: {
      uRef: refUniform,
      uTime: { value: 0 },
      uRidge: { value: 0.0 },
      uMoon: { value: new THREE.Vector3(-0.8, 2.6, 0.42) },
    },
    depthWrite: true,
  });
  const skyZ = backZ - skyDist;
  const skyL = ref.z - skyZ;
  const sky = new THREE.Mesh(new THREE.PlaneGeometry(skyL * 2.2, skyL * 1.6), skyMat);
  sky.position.set(ref.x, ref.y, skyZ);
  group.add(sky);

  const hillsZ = backZ - 220;
  const hillsL = ref.z - hillsZ;
  const hillsMat = new THREE.ShaderMaterial({
    vertexShader: vertex,
    fragmentShader: hillsFragment,
    uniforms: { uRef: refUniform, uRidge: { value: -1.2 } },
  });
  // From well below the view up to just above the highest possible ridge.
  const top = ref.y + Math.tan(THREE.MathUtils.degToRad(3)) * hillsL;
  const bottom = ref.y - Math.tan(THREE.MathUtils.degToRad(50)) * hillsL;
  const hills = new THREE.Mesh(new THREE.PlaneGeometry(hillsL * 2.6, top - bottom), hillsMat);
  hills.position.set(ref.x, (top + bottom) / 2, hillsZ);
  group.add(hills);

  return {
    group,
    update(timeS) {
      skyMat.uniforms.uTime.value = timeS;
    },
    dispose() {
      sky.geometry.dispose();
      hills.geometry.dispose();
      skyMat.dispose();
      hillsMat.dispose();
    },
  };
}
