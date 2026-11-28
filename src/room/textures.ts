import * as THREE from 'three';

/** Deterministic PRNG so the room looks the same on every load. */
function rng(seed: number): () => number {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function toTexture(c: HTMLCanvasElement, anisotropy: number): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = anisotropy;
  return t;
}

function grain(ctx: CanvasRenderingContext2D, w: number, h: number, amount: number, rand: () => number): void {
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (rand() - 0.5) * amount;
    d[i] += n;
    d[i + 1] += n;
    d[i + 2] += n;
  }
  ctx.putImageData(img, 0, 0);
}

/**
 * Oak planks running along the texture's v axis (into the room). The tile holds 6 planks across and
 * repeats every 2 tile-widths along the planks.
 */
export function woodFloor(anisotropy: number): THREE.CanvasTexture {
  const W = 1024;
  const H = 2048;
  const planks = 6;
  const pw = W / planks;
  const [c, ctx] = canvas(W, H);
  const rand = rng(7);

  for (let i = 0; i < planks; i++) {
    const x0 = i * pw;
    // Each column is split into boards of random length with staggered joints.
    const joints = [rand() * H];
    if (rand() > 0.35) joints.push((joints[0] + H * (0.35 + rand() * 0.3)) % H);
    joints.sort((a, b) => a - b);
    const segs: [number, number][] = [];
    for (let k = 0; k < joints.length; k++) segs.push([joints[k], k + 1 < joints.length ? joints[k + 1] : joints[0] + H]);

    for (const [a, b] of segs) {
      const hue = 30 + rand() * 6;
      const sat = 30 + rand() * 12;
      const lit = 56 + rand() * 11;
      for (const off of [0, -H]) {
        const y0 = a + off;
        const y1 = b + off;
        if (y1 < 0 || y0 > H) continue;
        const g = ctx.createLinearGradient(0, y0, 0, y1);
        g.addColorStop(0, `hsl(${hue},${sat}%,${lit - 2}%)`);
        g.addColorStop(0.5, `hsl(${hue + 1},${sat + 2}%,${lit + 2}%)`);
        g.addColorStop(1, `hsl(${hue},${sat}%,${lit - 3}%)`);
        ctx.fillStyle = g;
        ctx.fillRect(x0, y0, pw, y1 - y0);

        // Long wavy grain lines.
        ctx.save();
        ctx.beginPath();
        ctx.rect(x0, y0, pw, y1 - y0);
        ctx.clip();
        const lines = 26 + Math.floor(rand() * 14);
        for (let j = 0; j < lines; j++) {
          const gx = x0 + rand() * pw;
          const amp = 1 + rand() * 5;
          const freq = 0.002 + rand() * 0.006;
          const phase = rand() * 10;
          ctx.strokeStyle = `hsla(${hue - 4},${sat + 10}%,${lit - 22 - rand() * 12}%,${0.05 + rand() * 0.13})`;
          ctx.lineWidth = 0.6 + rand() * 2.2;
          ctx.beginPath();
          for (let y = y0; y <= y1; y += 16) {
            const x = gx + Math.sin(y * freq + phase) * amp + Math.sin(y * freq * 3.1) * amp * 0.3;
            if (y === y0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
        ctx.restore();

        // Butt joint.
        ctx.fillStyle = 'rgba(52,32,18,0.55)';
        ctx.fillRect(x0, Math.max(y0, 0), pw, 3);
      }
    }
    // Long seam between planks.
    ctx.fillStyle = 'rgba(48,29,16,0.6)';
    ctx.fillRect(x0, 0, 3, H);
    ctx.fillStyle = 'rgba(255,235,210,0.08)';
    ctx.fillRect(x0 + 3, 0, 2, H);
  }
  grain(ctx, W, H, 10, rand);
  return toTexture(c, anisotropy);
}

/** Deep navy wallpaper with soft vertical stripes. One tile = one stripe pair. */
export function wallpaper(anisotropy: number): THREE.CanvasTexture {
  const S = 512;
  const [c, ctx] = canvas(S, S);
  const rand = rng(11);
  ctx.fillStyle = '#2b3a7c';
  ctx.fillRect(0, 0, S, S);
  ctx.fillStyle = 'rgba(255,255,255,0.018)';
  ctx.fillRect(0, 0, S / 2, S);
  // Pinstripes at the band edges.
  ctx.fillStyle = 'rgba(190,200,255,0.035)';
  for (const x of [S / 2 - 10, S / 2 + 6, S - 10, 6]) ctx.fillRect(x, 0, 3, S);
  // Faint woven paper texture.
  for (let i = 0; i < 2600; i++) {
    ctx.fillStyle = `rgba(${rand() > 0.5 ? '255,255,255' : '0,0,20'},${0.02 + rand() * 0.03})`;
    ctx.fillRect(rand() * S, rand() * S, 1 + rand() * 2, 4 + rand() * 18);
  }
  grain(ctx, S, S, 8, rand);
  return toTexture(c, anisotropy);
}

/** Warm, lightly mottled plaster for the ceiling and window reveals. */
export function plaster(anisotropy: number): THREE.CanvasTexture {
  const S = 256;
  const [c, ctx] = canvas(S, S);
  const rand = rng(23);
  ctx.fillStyle = '#efe3cc';
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 400; i++) {
    const r = 4 + rand() * 18;
    ctx.fillStyle = `rgba(${rand() > 0.5 ? '255,250,240' : '150,120,90'},${0.015 + rand() * 0.02})`;
    ctx.beginPath();
    ctx.arc(rand() * S, rand() * S, r, 0, Math.PI * 2);
    ctx.fill();
  }
  grain(ctx, S, S, 6, rand);
  return toTexture(c, anisotropy);
}
