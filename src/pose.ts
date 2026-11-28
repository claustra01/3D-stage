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
}

const D = THREE.MathUtils.DEG2RAD;

/** Puts the model in `pose`, then lets MMD's IK and grant bones follow. */
export function applyPose(mmd: MMD, pose: Pose): void {
  const mesh = mmd.mesh;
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
  mesh.updateMatrixWorld(true);
  mmd.update(0, { ik: true, grant: true, physics: false });
  mesh.updateMatrixWorld(true);
}

/*
 * Both figures in their own rest pose, side by side, far enough apart that nothing touches: their arms
 * reach about 6.2 units from their axes, so the axes are 6.6 units either side of the stage centre.
 */
const SPACING = 6.6;

export const BLACK: Pose = { place: { x: -SPACING, z: 0, yaw: 0 }, rotate: {} };
export const WHITE: Pose = { place: { x: SPACING, z: 0, yaw: 0 }, rotate: {} };
