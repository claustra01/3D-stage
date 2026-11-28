// Development check, not part of the app: reports where the posed figures pass through each other,
// through themselves (compared with the rest pose) or through the stage. Run from the browser console
// or a test driver: (await import('/src/dev/check.ts')).check()
import * as THREE from 'three';
import { MeshBVH, StaticGeometryGenerator } from 'three-mesh-bvh';
import { loadStage, type Figure } from '../stage';

function region(name: string): string {
  if (/^[左右]髮\d+$/.test(name)) return name.startsWith('左') ? 'tailL' : 'tailR';
  if (/髮|髪|もみあげ|アホ/.test(name)) return 'hair';
  if (name === 'ネクタイ親') return 'knot';
  if (/ネクタイ/.test(name)) return 'tie';
  if (/スカート/.test(name)) return 'skirt';
  if (/^左(肩|腕|ひじ|手|親指|人指|中指|薬指|小指)|^左袖/.test(name)) return 'armL';
  if (/^右(肩|腕|ひじ|手|親指|人指|中指|薬指|小指)|^右袖/.test(name)) return 'armR';
  if (/^左(足|ひざ|つま先)/.test(name)) return 'legL';
  if (/^右(足|ひざ|つま先)/.test(name)) return 'legR';
  if (/頭|首|目|舌|歯|メガネ/.test(name)) return 'head';
  return 'body';
}

/** Region of each vertex, from the bone that moves it most. */
function vertexRegions(f: Figure): string[] {
  const mesh = f.mmd.mesh;
  const si = mesh.geometry.getAttribute('skinIndex');
  const sw = mesh.geometry.getAttribute('skinWeight');
  const names = mesh.skeleton.bones.map((b) => region(b.name));
  const out: string[] = [];
  for (let i = 0; i < si.count; i++) {
    let best = 0;
    for (let k = 1; k < 4; k++) if (sw.getComponent(i, k) > sw.getComponent(i, best)) best = k;
    out.push(names[si.getComponent(i, best)]);
  }
  return out;
}

function bake(f: Figure): { bvh: MeshBVH; geo: THREE.BufferGeometry } {
  f.holder.updateMatrixWorld(true);
  const geo = new StaticGeometryGenerator(f.mmd.mesh).generate();
  return { geo, bvh: new MeshBVH(geo) };
}

function triVerts(geo: THREE.BufferGeometry, t: number): [number, number, number] {
  const idx = geo.index!;
  return [idx.getX(t * 3), idx.getX(t * 3 + 1), idx.getX(t * 3 + 2)];
}

/** Region pairs of intersecting triangles. `self` skips triangles that share a vertex. */
function intersections(
  a: { bvh: MeshBVH; geo: THREE.BufferGeometry },
  b: { bvh: MeshBVH; geo: THREE.BufferGeometry },
  ra: string[],
  rb: string[],
  self: boolean,
): { counts: Record<string, number>; where: Record<string, THREE.Vector3> } {
  const counts: Record<string, number> = {};
  const where: Record<string, THREE.Vector3> = {};
  const line = new THREE.Line3();
  a.bvh.bvhcast(b.bvh, new THREE.Matrix4(), {
    intersectsTriangles(t1, t2, i1, i2) {
      if (self && i1 >= i2) return false;
      const va = triVerts(a.geo, i1);
      const vb = triVerts(b.geo, i2);
      if (self && va.some((v) => vb.includes(v))) return false;
      if (!t1.intersectsTriangle(t2, line)) return false;
      const ka = ra[va[0]];
      const kb = rb[vb[0]];
      if (self && ka === kb) return false;
      const key = self ? [ka, kb].sort().join('×') : `${ka}×${kb}`;
      counts[key] = (counts[key] ?? 0) + 1;
      where[key] ??= line.getCenter(new THREE.Vector3());
      return false;
    },
  });
  return { counts, where };
}

const fmt = (v: THREE.Vector3) => `(${v.x.toFixed(2)}, ${v.y.toFixed(2)}, ${v.z.toFixed(2)})`;

export async function check(): Promise<string> {
  const stage = await loadStage();
  const lines: string[] = [];
  const [black, white] = stage.figures;
  const regions = stage.figures.map(vertexRegions);
  const posed = stage.figures.map(bake);

  const between = intersections(posed[0], posed[1], regions[0], regions[1], false);
  lines.push(`black × white: ${JSON.stringify(between.counts)}`);
  for (const [k, v] of Object.entries(between.where)) lines.push(`  ${k} near ${fmt(v)}`);

  stage.figures.forEach((f, i) => {
    const label = f === black ? 'black' : f === white ? 'white' : `#${i}`;
    // Below the stage top (y = 0 in the stage frame).
    let below = 0;
    let minY = Infinity;
    const p = posed[i].geo.getAttribute('position');
    for (let v = 0; v < p.count; v++) {
      minY = Math.min(minY, p.getY(v));
      if (p.getY(v) < -1e-3) below++;
    }
    lines.push(`${label}: lowest point y=${minY.toFixed(4)}, ${below} vertices below the stage top`);

    // New self-intersections: posed minus rest.
    const now = intersections(posed[i], posed[i], regions[i], regions[i], true);
    f.mmd.mesh.pose();
    f.mmd.mesh.updateMatrixWorld(true);
    const rest = bake(f);
    const before = intersections(rest, rest, regions[i], regions[i], true);
    const added = Object.entries(now.counts)
      .map(([k, n]) => [k, n - (before.counts[k] ?? 0)] as const)
      .filter(([, n]) => n > 0);
    lines.push(`${label} self, new vs rest: ${JSON.stringify(Object.fromEntries(added))}`);
    for (const [k] of added) lines.push(`  ${k} near ${fmt(now.where[k])}`);
  });
  return lines.join('\n');
}

/** Rest-pose size of each body region by height: furthest reach from the figure's axis, and depth range. */
export async function measure(): Promise<string> {
  const stage = await loadStage();
  const f = stage.figures[1];
  f.mmd.mesh.pose();
  f.mmd.mesh.updateMatrixWorld(true);
  const regions = vertexRegions(f);
  const pos = f.mmd.mesh.geometry.getAttribute('position');
  const bands: Record<string, { r: number; x: number; zmin: number; zmax: number }> = {};
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const key = `${regions[i].padEnd(5)} y${(Math.floor(y / 1.5) * 1.5).toFixed(1).padStart(5)}`;
    const b = (bands[key] ??= { r: 0, x: 0, zmin: Infinity, zmax: -Infinity });
    b.r = Math.max(b.r, Math.hypot(pos.getX(i), pos.getZ(i)));
    b.x = Math.max(b.x, Math.abs(pos.getX(i)));
    b.zmin = Math.min(b.zmin, pos.getZ(i));
    b.zmax = Math.max(b.zmax, pos.getZ(i));
  }
  return Object.entries(bands)
    .sort()
    .map(([k, b]) => `${k}  r ${b.r.toFixed(2)}  |x| ${b.x.toFixed(2)}  z ${b.zmin.toFixed(2)}..${b.zmax.toFixed(2)}`)
    .join('\n');
}
