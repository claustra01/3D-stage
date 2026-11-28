import * as THREE from 'three';
import { MMDLoader, PmxObject, type MMD } from '@moeru/three-mmd';
import { MMDToonMaterial } from '@moeru/three-mmd/materials/toon';
import { applyPose, BLACK, WHITE, type Pose } from './pose';

/** The figures, as distributed (source and terms: README.md). */
const MODEL_DIR = `${import.meta.env.BASE_URL}models/sour-miku/`;

export interface Figure {
  mmd: MMD;
  /** Holds the model where it stands on the stage. */
  holder: THREE.Group;
}

export interface Stage {
  /**
   * Model units (MMD: 1 unit ≈ 8 cm). Origin at the centre of the stage top, +y up, +z towards the
   * viewer. The figures stand on the origin's plane.
   */
  group: THREE.Group;
  figures: Figure[];
  /** Bounds of the posed figures and base, in stage units, for fitting the resting view. */
  bounds: THREE.Box3[];
  figureHeight: number;
  radius: number;
  thickness: number;
  /** Keeps the shadow frustum around the stage after the group is scaled to `scale` cm per unit. */
  setScale(scale: number): void;
}

async function loadFigure(file: string, pose: Pose): Promise<Figure> {
  const mmd = await new MMDLoader().loadAsync(MODEL_DIR + file);
  const mesh = mmd.mesh;
  mesh.castShadow = true;
  // The model's own edge (outline) settings, in the form OutlineEffect reads.
  const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  materials.forEach((m, i) => {
    const p = mmd.pmx.materials[i];
    if (!p) return;
    // The toon shader adds the PMX ambient colour even to black fabric.
    // Use the scene fill for illumination and retain a little of the material tint.
    if (m instanceof MMDToonMaterial) m.ambient.multiplyScalar(0.12);
    m.userData.outlineParameters = {
      thickness: p.edgeSize / 300,
      color: [p.edgeColor[0], p.edgeColor[1], p.edgeColor[2]],
      alpha: p.edgeColor[3],
      visible: (p.flag & PmxObject.Material.Flag.EnabledToonEdge) !== 0 && p.edgeSize > 0,
    };
  });

  applyPose(mmd, pose);
  const holder = new THREE.Group();
  holder.add(mesh);
  holder.position.set(pose.place.x, 0, pose.place.z);
  holder.rotation.y = THREE.MathUtils.degToRad(pose.place.yaw);
  return { mmd, holder };
}

/** Every vertex of the posed figure, in the holder's parent frame. */
export function forEachPosedVertex(f: Figure, fn: (v: THREE.Vector3) => void): void {
  const mesh = f.mmd.mesh;
  f.holder.updateMatrixWorld(true);
  const toParent = new THREE.Matrix4().copy(f.holder.matrix).multiply(mesh.matrix);
  const v = new THREE.Vector3();
  const n = mesh.geometry.getAttribute('position').count;
  for (let i = 0; i < n; i++) {
    mesh.getVertexPosition(i, v);
    fn(v.applyMatrix4(toParent));
  }
}

export async function loadStage(): Promise<Stage> {
  const figures = await Promise.all([loadFigure('Black.pmx', BLACK), loadFigure('White.pmx', WHITE)]);

  const group = new THREE.Group();
  const sections = new Map<number, THREE.Box3>();
  let footRadius = 0;
  let figureHeight = 0;
  for (const f of figures) {
    const box = new THREE.Box3();
    forEachPosedVertex(f, (v) => box.expandByPoint(v));
    f.holder.position.y -= box.min.y;
    box.translate(new THREE.Vector3(0, -box.min.y, 0));
    figureHeight = Math.max(figureHeight, box.max.y);
    // A raised hand can be much nearer the camera than the top of the head.
    // Keep their depth ranges distinct when fitting the perspective view.
    forEachPosedVertex(f, (v) => {
      const depth = Math.floor(v.z);
      if (!sections.has(depth)) sections.set(depth, new THREE.Box3());
      sections.get(depth)!.expandByPoint(v);
      if (v.y < box.max.y * 0.1) footRadius = Math.max(footRadius, Math.hypot(v.x, v.z));
    });
    group.add(f.holder);
  }

  // Size the plinth from the boots in both poses. Hair and sleeves can overhang.
  const radius = footRadius + 1.05;
  const thickness = 0.38;
  const bevel = 0.09;
  const profile = [
    [0, -thickness], [radius - bevel, -thickness], [radius, -thickness + bevel],
    [radius, -bevel], [radius - bevel * 0.3, -bevel * 0.3], [radius - bevel, 0],
    [radius - bevel * 2, 0], [0, 0],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const material = new THREE.MeshStandardMaterial({ color: 0xc7cad2, roughness: 0.82 });
  material.userData.outlineParameters = { visible: false };
  const stage = new THREE.Mesh(new THREE.LatheGeometry(profile, 128), material);
  stage.receiveShadow = true;
  group.add(stage);
  const bounds = [...sections.values()];
  bounds.push(new THREE.Box3(
    new THREE.Vector3(-radius, -thickness, -radius),
    new THREE.Vector3(radius, 0, radius),
  ));

  // One key light from the front, above and to the left, and a soft ambient fill. Nothing else is
  // lit, so everything around the stage stays black.
  group.add(new THREE.AmbientLight(0xfff5f4, 1.15));
  const key = new THREE.DirectionalLight(0xfffcfa, 3.2);
  key.position.set(-0.42, 1.5, 0.65).multiplyScalar(figureHeight * 2);
  key.target.position.set(0, figureHeight * 0.4, 0);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.radius = 6;
  key.shadow.blurSamples = 12;
  key.shadow.intensity = 0.55;
  key.shadow.autoUpdate = false;
  key.shadow.bias = -0.0005;
  key.shadow.normalBias = 0.02;
  group.add(key, key.target);

  return {
    group,
    figures,
    bounds,
    figureHeight,
    radius,
    thickness,
    setScale(scale) {
      // The shadow camera lives in world units (cm), outside the scaled group.
      const half = Math.max(radius, figureHeight * 0.6) * 1.3 * scale;
      const cam = key.shadow.camera;
      cam.left = -half;
      cam.right = half;
      cam.top = half;
      cam.bottom = -half;
      cam.near = 0.1;
      cam.far = figureHeight * 5 * scale;
      cam.updateProjectionMatrix();
      key.shadow.needsUpdate = true;
    },
  };
}
