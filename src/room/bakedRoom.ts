import * as THREE from 'three';
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { plaster, wallpaper, woodFloor } from './textures';

/** Written by scripts/blender/build_room.py next to the model. Metres. */
export interface RoomInfo {
  width: number;
  height: number;
  depth: number;
  wallThickness: number;
  window: { cx: number; radius: number; sill: number; spring: number };
  lamp: [number, number, number];
  lightmaps: string[];
}

export interface BakedRoom {
  /** Metres; origin at the floor in the middle of the front opening, room towards -z. */
  group: THREE.Group;
  info: RoomInfo;
}

interface Surface {
  map?: THREE.Texture;
  /** Real-world size of one texture tile, metres (u, v). */
  tile?: [number, number];
  color?: THREE.ColorRepresentation;
}

/**
 * Loads the room baked in Blender. Each surface is its tiled material texture (the detail) multiplied
 * by its lightmap (all the light, direct and bounced), so it renders unlit and looks the same from
 * every angle: no light or shadow can shift when the viewpoint moves.
 */
export async function loadBakedRoom(anisotropy: number): Promise<BakedRoom> {
  const base = `${import.meta.env.BASE_URL}room/`;
  const info: RoomInfo = await (await fetch(`${base}room.json`)).json();
  const exr = new EXRLoader().setDataType(THREE.HalfFloatType);
  const [gltf, ...maps] = await Promise.all([
    new GLTFLoader().loadAsync(`${base}room.glb`),
    ...info.lightmaps.map((n) => exr.loadAsync(`${base}lm_${n}.exr`)),
  ]);
  const lightmaps = new Map(info.lightmaps.map((n, i) => [n, maps[i]]));
  for (const t of lightmaps.values()) {
    t.channel = 1;
    t.colorSpace = THREE.LinearSRGBColorSpace;
    t.minFilter = THREE.LinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = false;
  }

  const wood = woodFloor(anisotropy);
  const paper = wallpaper(anisotropy);
  const plasterTex = plaster(anisotropy);
  const surfaces: Record<string, Surface> = {
    floor: { map: wood, tile: [0.78, 1.56] },
    ceiling: { map: plasterTex, tile: [0.7, 0.7] },
    wall_left: { map: paper, tile: [0.26, 0.26] },
    wall_right: { map: paper, tile: [0.26, 0.26] },
    wall_back: { map: paper, tile: [0.26, 0.26] },
    reveal: { map: plasterTex, tile: [0.7, 0.7] },
    trim: { color: '#ece5d8' },
    window: { color: '#ece5d8' },
  };
  const glow: Record<string, THREE.Color> = {
    lamp: new THREE.Color(2.4, 2.0, 1.5),
    sconces: new THREE.Color(3.0, 1.9, 1.0),
  };

  const group = new THREE.Group();
  gltf.scene.traverse((o) => {
    if (!(o as THREE.Mesh).isMesh) return;
    const mesh = o as THREE.Mesh;
    const name = mesh.name;
    const geo = mesh.geometry as THREE.BufferGeometry;

    if (glow[name]) {
      mesh.material = new THREE.MeshBasicMaterial({ color: glow[name] });
      return;
    }
    const lm = lightmaps.get(name);
    const surf = surfaces[name];
    if (!lm || !surf) {
      console.warn('room: no lightmap/material for', name);
      return;
    }

    // TEXCOORD_0 holds the lightmap layout; glTF flips v, EXRLoader stores rows bottom-up, so undo it.
    const lmUv = geo.getAttribute('uv') as THREE.BufferAttribute;
    const uv1 = new Float32Array(lmUv.count * 2);
    for (let i = 0; i < lmUv.count; i++) {
      uv1[i * 2] = lmUv.getX(i);
      uv1[i * 2 + 1] = 1 - lmUv.getY(i);
    }
    geo.setAttribute('uv1', new THREE.BufferAttribute(uv1, 2));
    if (surf.tile) geo.setAttribute('uv', worldTilingUV(geo, surf.tile));

    mesh.material = new THREE.MeshBasicMaterial({
      map: surf.map ?? null,
      color: surf.color ?? 0xffffff,
      lightMap: lm,
      // MeshBasicMaterial divides lightmaps by π; Cycles' diffuse bake is already the final factor.
      lightMapIntensity: Math.PI,
    });
  });
  group.add(gltf.scene);
  return { group, info };
}

/** Planar texture coordinates in metres, projected along each face's dominant axis. */
function worldTilingUV(geo: THREE.BufferGeometry, [tu, tv]: [number, number]): THREE.BufferAttribute {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const nor = geo.getAttribute('normal') as THREE.BufferAttribute;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ax = Math.abs(nor.getX(i));
    const ay = Math.abs(nor.getY(i));
    const az = Math.abs(nor.getZ(i));
    let u: number;
    let v: number;
    if (ay >= ax && ay >= az) {
      u = x;
      v = -z; // floor planks run into the room
    } else if (ax >= az) {
      u = z;
      v = y;
    } else {
      u = x;
      v = y;
    }
    uv[i * 2] = u / tu;
    uv[i * 2 + 1] = v / tv;
  }
  return new THREE.BufferAttribute(uv, 2);
}
