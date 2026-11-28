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
  /** Bone name -> offset from its rest position (IK targets). */
  move?: Record<string, [number, number, number]>;
  /**
   * Arms placed by their hand (after `rotate`): shoulder, elbow and wrist bones, where the wrist goes
   * (a point in the stage frame, origin at the centre of the stage top), and the direction the elbow
   * points. The elbow bends just enough for the wrist to land on the point.
   */
  reach?: { arm: string; elbow: string; wrist: string; at: Vec3; pole: Vec3 }[];
}

type Vec3 = [number, number, number];

const D = THREE.MathUtils.DEG2RAD;

/** Puts the model in `pose`, then lets MMD's IK and grant bones follow. */
export function applyPose(mmd: MMD, pose: Pose): void {
  const mesh = mmd.mesh;
  mesh.pose();
  // World positions below include where the figure stands (`aim` targets are in the stage frame).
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
  mesh.updateMatrixWorld(true);

  const world = (b: THREE.Object3D) => b.getWorldPosition(new THREE.Vector3());
  /** Turns bone `b` about its joint so that `tip`, further down its chain, points at `target`. */
  const aim = (b: THREE.Bone, tip: THREE.Bone, target: THREE.Vector3) => {
    const origin = world(b);
    const now = world(tip).sub(origin).normalize();
    const want = target.clone().sub(origin).normalize();
    const turn = new THREE.Quaternion().setFromUnitVectors(now, want);
    const parent = b.parent!.getWorldQuaternion(new THREE.Quaternion());
    const own = b.getWorldQuaternion(new THREE.Quaternion());
    b.quaternion.copy(parent.invert().multiply(turn).multiply(own));
    mesh.updateMatrixWorld(true);
  };
  for (const r of pose.reach ?? []) {
    const [arm, elbow, wrist] = [bone(r.arm), bone(r.elbow), bone(r.wrist)];
    const s0 = world(arm);
    const a = world(elbow).distanceTo(s0);
    const b = world(wrist).distanceTo(world(elbow));
    const target = new THREE.Vector3(...r.at);
    const toTarget = target.clone().sub(s0);
    const d = THREE.MathUtils.clamp(toTarget.length(), Math.abs(a - b) + 1e-3, a + b - 1e-3);
    const dir = toTarget.normalize();
    // Elbow on the circle where both segments fit, on the side of the pole.
    const pole = new THREE.Vector3(...r.pole);
    pole.addScaledVector(dir, -pole.dot(dir)).normalize();
    const alpha = Math.acos((a * a + d * d - b * b) / (2 * a * d));
    const elbowAt = s0.clone().addScaledVector(dir, a * Math.cos(alpha)).addScaledVector(pole, a * Math.sin(alpha));
    aim(arm, elbow, elbowAt);
    aim(elbow, wrist, s0.clone().addScaledVector(dir, d));
  }
  mmd.update(0, { ik: true, grant: true, physics: false });
  mesh.updateMatrixWorld(true);
}

/*
 * The two figures stand side by side like the distributor's preview: black on the left, white on the
 * right, leaning together so their heads meet, inner hands meeting at hip height, outer arms held
 * out. The black one lifts the heel of her outer foot.
 *
 * Kept clear of each other and of themselves:
 * - Each figure leans as a whole from the centre bone (feet held by their IK), so her body and skirt
 *   move together; the upper body only twists a little.
 * - The inner hands meet at HANDS, between the two skirts, which flare no wider than about 1.6 units
 *   from each figure's axis at that height. The arms are aimed straight at it, clear of the skirts.
 * - Each inner twin tail swings behind its own back instead of towards the other figure.
 *
 * Signs: a right arm (pointing -x) is lowered by +z and swung back by -y; a left arm is lowered by -z
 * and swung back by +y. A positive yaw turns a figure towards +x; a negative roll (z) leans it
 * towards +x.
 */
const HANDS_Y = 12.7;
const HANDS_Z = -0.7;
const HAND_GAP = 0.55; // each wrist's distance from the middle; the hands reach towards each other

export const BLACK: Pose = {
  place: { x: -2.75, z: 0.5, yaw: 14 },
  rotate: {
    センター: [0, 0, -4],
    上半身: [0, 4, 0],
    首: [-2, -8, -5],
    頭: [-3, -12, -6],
    // Outer arm out to the side, a little below the shoulder.
    右腕: [0, -12, -30],
    右ひじ: [0, 0, 6],
    左ひじ: [0, 8, 0],
    // Inner tail behind her own back.
    左髮2: [0, 35, 0],
  },
  aim: { 左腕: { through: '左手首', at: [-HAND_GAP, HANDS_Y, HANDS_Z] } },
  move: {
    // Outer foot: heel up, toe left on the floor.
    右足ＩＫ: [-0.3, 0.5, -0.5],
    右つま先ＩＫ: [0, -0.5, 0],
  },
};

export const WHITE: Pose = {
  place: { x: 2.75, z: -0.5, yaw: -14 },
  rotate: {
    センター: [0, 0, 4],
    上半身: [0, -4, 0],
    首: [-2, 8, 5],
    頭: [-3, 12, 6],
    // Outer arm out and down.
    左腕: [0, 14, 6],
    左ひじ: [0, 0, -6],
    右ひじ: [0, -8, 0],
    // Inner tail behind her own back.
    右髮2: [0, -35, 0],
  },
  aim: { 右腕: { through: '右手首', at: [HAND_GAP, HANDS_Y, HANDS_Z] } },
  move: {
    // Feet a little closer together.
    左足ＩＫ: [-0.3, 0, 0],
    右足ＩＫ: [0.3, 0, 0],
  },
};
