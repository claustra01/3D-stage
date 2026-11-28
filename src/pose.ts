import * as THREE from 'three';
import type { MMD } from '@moeru/three-mmd';

/**
 * A static pose, in the model's own frame: x to the figure's left, y up, z forward (the figure faces
 * +z). PMX bones have no rest rotation, so each rotation is about these axes in the parent bone's
 * frame. Degrees.
 */
export interface Pose {
  /** Where the figure stands on the stage (model units) and which way it faces (degrees about y). */
  place: { x: number; z: number; yaw: number };
  /** Bone name -> rotation [about x, about y, about z], applied z, then x, then y. */
  rotate: Record<string, [number, number, number]>;
  /** Facial morph weights in the PMX model. */
  expression?: Record<string, number>;
  /** Bone name -> offset from its rest position (IK targets or the centre of mass). */
  move?: Record<string, [number, number, number]>;
}

const D = THREE.MathUtils.DEG2RAD;

/** Puts the model in `pose`, then lets MMD's IK and grant bones follow. */
export function applyPose(mmd: MMD, pose: Pose): void {
  const mesh = mmd.mesh;
  mmd.beforeUpdate();
  mesh.pose();
  mesh.updateWorldMatrix(true, true);
  const bones = new Map(mesh.skeleton.bones.map((b) => [b.name, b]));
  const bone = (name: string) => {
    const b = bones.get(name);
    if (!b) throw new Error(`pose: no bone ${name}`);
    return b;
  };
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  for (const [name, [x, y, z]] of Object.entries(pose.rotate)) {
    bone(name).quaternion.multiply(q.setFromEuler(e.set(x * D, y * D, z * D, 'YXZ')));
  }
  for (const [name, [x, y, z]] of Object.entries(pose.move ?? {})) {
    bone(name).position.add(new THREE.Vector3(x, y, z));
  }
  mesh.morphTargetInfluences?.fill(0);
  for (const [name, weight] of Object.entries(pose.expression ?? {})) {
    const index = mesh.morphTargetDictionary?.[name];
    if (index !== undefined && mesh.morphTargetInfluences) mesh.morphTargetInfluences[index] = weight;
  }
  mesh.updateMatrixWorld(true);
  mmd.update(0, { ik: true, grant: true, physics: false });
  mesh.updateMatrixWorld(true);
}

// The black figure is nearest the viewer. Her right boot bears her weight,
// her left heel lifts behind her, and her far arm reaches around her partner.
export const BLACK: Pose = {
  place: { x: -1.65, z: 1.12, yaw: 83 },
  expression: { にっこり: 0.42, にこり: 0.12 },
  rotate: {
    // The bind pose points the tie forwards. Bend it over the chest, then
    // straighten the blade below the point where the figures meet.
    ネクタイ1: [4, 0, -1],
    ネクタイ2: [5, 0, 0],
    ネクタイ3: [14, 0, 0],
    ネクタイ4: [20, 0, -5],
    ネクタイ5: [15, 0, 0],
    ネクタイ7: [-5, 0, -2],
    ネクタイ9: [-3, 0, 0],
    スカート_0_1: [4, 0, -3],
    スカート_0_2: [1, 0, -1],
    上半身: [14, 9, -2],
    上半身2: [-21, 8, 2],
    首: [-4, -32, -1],
    頭: [14, -32, -6],
    両目: [0, -9, 0],
    右腕: [4, -37, -32],
    右ひじ: [0, 4, 4],
    右手首: [18, -8, 35],
    左腕: [-6, -33, 36],
    左ひじ: [0, -72, -22],
    左手首: [8, 7, -16],
    左足ＩＫ: [48, 2, 1],
    右足ＩＫ: [0, -5, 0],
    右髮1: [-35, 8, 0],
    右髮8: [-4, 0, 5],
    右髮13: [-3, 0, 8],
    左髮1: [4, 4, -10],
    左髮7: [-15, 0, -2],
    左髮13: [-12, 0, -2],
  },
  move: {
    センター: [0, -0.12, 0],
    右足ＩＫ: [0.10, 0, -0.48],
    左足ＩＫ: [0, 1.58, -3.83],
  },
};

export const WHITE: Pose = {
  place: { x: 1.85, z: -0.67, yaw: -63 },
  expression: { にっこり: 0.29, にこり: 0.18 },
  rotate: {
    // The white tie slips to the far side of the contact and clears both skirts.
    ネクタイ1: [4, 0, -1],
    ネクタイ2: [5, 0, -28],
    ネクタイ3: [14, 0, 0],
    ネクタイ4: [23, 0, 1],
    ネクタイ5: [11, 0, 3],
    ネクタイ6: [7, 0, 0],
    ネクタイ7: [-7, 0, 3],
    ネクタイ9: [-2, 0, 0],
    スカート_0_0: [4, 0, 0],
    スカート_0_1: [1, 0, 0],
    上半身: [17, 2, 4],
    上半身2: [-16, 2, 1],
    首: [-3, 13, -3],
    頭: [4, 15, -3],
    両目: [0, 7, 0],
    左腕: [0, 38, -10],
    左ひじ: [-2, 9, 4],
    左手首: [-9, 5, 23],
    右腕: [-2, -22, 24],
    右ひじ: [-10, 22, -39],
    右手首: [-8, 8, 8],
    左足ＩＫ: [0, -5, 0],
    右髮1: [4, -24, 27],
    右髮8: [3, 0, -19],
    左髮1: [-14, -5, -4],
    左髮8: [4, 0, 5],
    左髮13: [-3, 0, -5],
  },
  move: {
    センター: [0, -0.11, 0],
    左足ＩＫ: [0.03, 0, -0.64],
    右足ＩＫ: [-0.04, 0, 0.70],
  },
};
