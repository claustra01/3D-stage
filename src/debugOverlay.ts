import type { HeadTracker } from './headTracker';

/** Hidden calibration view (toggle with D): mirrored camera feed, tracked eyes and the numbers. */
export class DebugOverlay {
  private readonly root = document.createElement('div');
  private readonly canvas = document.createElement('canvas');
  private readonly text = document.createElement('pre');
  private readonly ctx = this.canvas.getContext('2d')!;
  visible = false;

  constructor() {
    Object.assign(this.root.style, {
      position: 'fixed',
      left: '12px',
      top: '12px',
      display: 'none',
      background: 'rgba(0,0,0,0.6)',
      padding: '8px',
      borderRadius: '6px',
      color: '#cfe',
      font: '11px/1.35 ui-monospace, Menlo, monospace',
      pointerEvents: 'none',
      zIndex: '10',
    } satisfies Partial<CSSStyleDeclaration>);
    this.canvas.width = 320;
    this.canvas.height = 180;
    this.text.style.margin = '6px 0 0';
    this.root.append(this.canvas, this.text);
    document.body.append(this.root);
  }

  toggle(): void {
    this.visible = !this.visible;
    this.root.style.display = this.visible ? 'block' : 'none';
  }

  update(tracker: HeadTracker | null, lines: string[]): void {
    if (!this.visible) return;
    const { ctx, canvas } = this;
    const v = tracker?.video;
    ctx.fillStyle = '#111';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (v && v.videoWidth) {
      const h = (canvas.width * v.videoHeight) / v.videoWidth;
      if (canvas.height !== Math.round(h)) canvas.height = Math.round(h);
      ctx.save();
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
      ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
      const lm = tracker.landmarks;
      if (lm) {
        ctx.fillStyle = '#4f8';
        for (const i of [33, 133, 362, 263]) {
          ctx.fillRect(lm[i].x * canvas.width - 1.5, lm[i].y * canvas.height - 1.5, 3, 3);
        }
        const mx = ((lm[33].x + lm[133].x + lm[362].x + lm[263].x) / 4) * canvas.width;
        const my = ((lm[33].y + lm[133].y + lm[362].y + lm[263].y) / 4) * canvas.height;
        ctx.strokeStyle = '#ff5';
        ctx.beginPath();
        ctx.arc(mx, my, 5, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }
    this.text.textContent = lines.join('\n');
  }
}
