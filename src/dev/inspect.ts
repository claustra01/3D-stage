import { MMDLoader } from '@moeru/three-mmd';
import * as THREE from 'three';

export async function inspect(file: string) {
  const mmd = await new MMDLoader().loadAsync(`/models/sour-miku/${file}`);
  const bones = mmd.mesh.skeleton.bones;
  const w = new THREE.Vector3();
  mmd.mesh.updateMatrixWorld(true);
  return {
    count: bones.length,
    morphs: Object.keys(mmd.mesh.morphTargetDictionary ?? {}).length,
    bones: bones.map((b, i) => {
      b.getWorldPosition(w);
      const p = mmd.pmx.bones[i];
      return `${i}\t${b.name}\tparent=${(b.parent as THREE.Bone)?.name ?? '-'}\t(${w.x.toFixed(2)},${w.y.toFixed(2)},${w.z.toFixed(2)})\tflag=${p.flag}${p.ik ? ' IK' : ''}`;
    }),
  };
}
