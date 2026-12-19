// Piano-roll view for pieces: time runs left to right, pitch bottom to top.
import { h, COLORS } from './ui.js';

export class Roll {
  constructor(piece, height = 240) {
    this.piece = piece;
    this.height = height;
    this.canvas = h('canvas', { class: 'roll' });
    this.view = [0, 16];
    this.playhead = null;
    this.status = new Map(); // note index -> 'ok' | 'late' | 'miss' | 'target' | 'done'
    this.extras = [];        // [{beat, p}]
    this.live = [];          // [{beat, p, end}] played during a run
    this.window = null;      // [fromBeat, toBeat] highlighted range
    this.hands = 'B';
    this.barScore = null;    // {barIdx: 0..1}
    const ps = piece.notes.map((n) => n.p);
    this.lo = Math.min(...ps) - 2; this.hi = Math.max(...ps) + 2;
    this.ro = new ResizeObserver(() => this.draw());
    this.ro.observe(this.canvas);
    this.canvas.addEventListener('wheel', (e) => {
      const span = this.view[1] - this.view[0];
      const d = (e.deltaX || e.deltaY) / 200 * span * 0.25;
      this.setView(this.view[0] + d, this.view[1] + d);
      e.preventDefault();
    }, { passive: false });
  }
  setView(a, b) {
    const len = this.piece.lengthBeats;
    const span = b - a;
    a = Math.max(-0.5, Math.min(len - span + 0.5, a));
    this.view = [a, a + span];
    this.draw();
  }
  follow(beat) {
    const span = this.view[1] - this.view[0];
    if (beat > this.view[0] + span * 0.7 || beat < this.view[0]) this.setView(beat - span * 0.25, beat + span * 0.75);
  }
  draw() {
    const c = this.canvas;
    if (!c.isConnected) return;
    const dpr = window.devicePixelRatio || 1;
    const w = c.clientWidth || 700, H = this.height;
    c.style.height = H + 'px';
    c.width = w * dpr; c.height = H * dpr;
    const g = c.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const [a, b] = this.view;
    const X = (beat) => ((beat - a) / (b - a)) * w;
    const rows = this.hi - this.lo + 1;
    const rh = (H - 18) / rows;
    const Y = (p) => (this.hi - p) * rh;
    g.fillStyle = '#fbf8f1'; g.fillRect(0, 0, w, H);
    // black-key rows
    for (let p = this.lo; p <= this.hi; p++) {
      if ([1, 3, 6, 8, 10].includes(p % 12)) { g.fillStyle = '#f1ebdf'; g.fillRect(0, Y(p), w, rh); }
      if (p % 12 === 0) { g.fillStyle = COLORS.muted; g.font = '9px system-ui'; g.fillText('C' + (p / 12 - 1), 2, Y(p) + rh - 1); }
    }
    // window
    if (this.window) {
      g.fillStyle = 'rgba(140,47,57,0.07)';
      g.fillRect(X(this.window[0]), 0, X(this.window[1]) - X(this.window[0]), H - 18);
    }
    // bars
    g.font = '10px system-ui';
    this.piece.bars.forEach((bs, i) => {
      const x = X(bs);
      if (x < -40 || x > w + 2) return;
      g.strokeStyle = '#cdbfa9'; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H - 18); g.stroke();
      if (this.barScore && this.barScore[i] != null) {
        const s = this.barScore[i];
        const nx = i + 1 < this.piece.bars.length ? X(this.piece.bars[i + 1]) : X(this.piece.lengthBeats);
        g.fillStyle = s > 0.9 ? COLORS.ok : s > 0.7 ? COLORS.warn : COLORS.bad;
        g.globalAlpha = 0.85;
        g.fillRect(x + 1, H - 16, nx - x - 2, 5);
        g.globalAlpha = 1;
      }
      g.fillStyle = COLORS.muted; g.fillText(String(i + 1), x + 3, H - 4);
    });
    // notes
    this.piece.notes.forEach((n, i) => {
      const x0 = X(n.on), x1 = X(n.on + n.dur);
      if (x1 < 0 || x0 > w) return;
      const dim = this.hands !== 'B' && n.hand !== this.hands;
      const st = this.status.get(i);
      let col = n.hand === 'L' ? COLORS.L : COLORS.R;
      g.globalAlpha = dim ? 0.18 : st === 'done' ? 0.35 : 0.85;
      g.fillStyle = col;
      g.fillRect(x0 + 0.5, Y(n.p) + 0.5, Math.max(2, x1 - x0 - 1), Math.max(2, rh - 1));
      g.globalAlpha = 1;
      if (st && st !== 'done') {
        g.lineWidth = 2;
        g.strokeStyle = st === 'ok' ? COLORS.ok : st === 'late' ? COLORS.warn : st === 'miss' ? COLORS.bad : COLORS.ink;
        g.strokeRect(x0 - 0.5, Y(n.p) - 0.5, Math.max(3, x1 - x0 + 1), rh + 1);
        g.lineWidth = 1;
      }
    });
    // live played notes
    g.fillStyle = 'rgba(31,27,22,0.55)';
    for (const n of this.live) {
      const x0 = X(n.beat), x1 = X(n.end ?? n.beat + 0.15);
      g.fillRect(x0, Y(n.p) + rh * 0.3, Math.max(2, x1 - x0), rh * 0.4);
    }
    for (const e of this.extras) {
      g.strokeStyle = COLORS.bad; g.lineWidth = 2;
      const x = X(e.beat), y = Y(e.p) + rh / 2;
      g.beginPath(); g.moveTo(x - 4, y - 4); g.lineTo(x + 4, y + 4); g.moveTo(x + 4, y - 4); g.lineTo(x - 4, y + 4); g.stroke();
      g.lineWidth = 1;
    }
    if (this.playhead != null) {
      g.strokeStyle = COLORS.accent; g.lineWidth = 2;
      g.beginPath(); g.moveTo(X(this.playhead), 0); g.lineTo(X(this.playhead), H - 18); g.stroke();
      g.lineWidth = 1;
    }
  }
}
