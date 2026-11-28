import * as THREE from 'three';
import { MMDLoader, PmxObject, type MMD } from '@moeru/three-mmd';
import { applyPose, BLACK, WHITE, type Pose } from './pose';

/** The figures, as distributed (source and terms: README.md). */
const MODEL_DIR = `${import.meta.env.BASE_URL}models/sour-miku/`;

/** The stage reaches this far beyond the furthest point of the figures, measured from its axis. */
const STAGE_MARGIN = 1.1;
/** Stage thickness as a share of its radius. */
const STAGE_THICKNESS = 0.12;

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
  /** Height of the tallest figure, and radius and thickness of the stage. */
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
    m.userData.outlineParameters = {
      thickness: p.edgeSize / 300,
      color: [p.edgeColor[0], p.edgeColor[1], p.edgeColor[2]],
      alpha: p.edgeColor[3],
      visible: (p.flag & PmxObject.Material.Flag.EnabledToonEdge) !== 0 && p.edgeSize > 0,
    };
  });

  const holder = new THREE.Group();
  holder.add(mesh);
  holder.position.set(pose.place.x, 0, pose.place.z);
  holder.rotation.y = THREE.MathUtils.degToRad(pose.place.yaw);
  applyPose(mmd, pose);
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
  let figureHeight = 0;
  let reach = 0;
  for (const f of figures) {
    // Stand each figure on the stage top: its lowest point (a sole or a toe) just touches it.
    let minY = Infinity;
    let maxY = -Infinity;
    forEachPosedVertex(f, (v) => {
      minY = Math.min(minY, v.y);
      maxY = Math.max(maxY, v.y);
    });
    f.holder.position.y -= minY;
    figureHeight = Math.max(figureHeight, maxY - minY);
    forEachPosedVertex(f, (v) => {
      reach = Math.max(reach, Math.hypot(v.x, v.z));
    });
    group.add(f.holder);
  }
  const radius = reach * STAGE_MARGIN;
  const thickness = radius * STAGE_THICKNESS;

  const stage = new THREE.Mesh(
    new THREE.CylinderGeometry(radius, radius, thickness, 160),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, metalness: 0 }),
  );
  stage.position.y = -thickness / 2;
  stage.receiveShadow = true;
  stage.userData.outlineParameters = { visible: false };
  group.add(stage);

  // One key light from the front, above and to the left, and a soft ambient fill. Nothing else is
  // lit, so everything around the stage stays black.
  group.add(new THREE.AmbientLight(0xffffff, 1.2));
  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  key.position.set(-0.45, 1.2, 1).multiplyScalar(figureHeight * 2);
  key.target.position.set(0, figureHeight * 0.4, 0);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.bias = -0.0005;
  key.shadow.normalBias = 0.02;
  group.add(key, key.target);

  return {
    group,
    figures,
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
    },
  };
}
