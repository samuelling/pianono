// Small DOM helper and canvas widgets: keyboard, deviation plot, charts.

export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export const COLORS = {
  ink: '#1f1b16', paper: '#f7f2e8', muted: '#8a8073', line: '#d9cfbf',
  R: '#2f6db3', L: '#b5562b', ok: '#2f8a57', bad: '#c0392b', warn: '#d08a17', accent: '#8c2f39',
};

function fitCanvas(c, cssH) {
  const dpr = window.devicePixelRatio || 1;
  const w = c.clientWidth || c.parentElement.clientWidth || 600;
  c.style.height = cssH + 'px';
  c.width = Math.round(w * dpr);
  c.height = Math.round(cssH * dpr);
  const g = c.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { g, w, h: cssH };
}

const isBlack = (m) => [1, 3, 6, 8, 10].includes(((m % 12) + 12) % 12);

// ------------------------------------------------------------- keyboard
export class Keyboard {
  constructor(lo = 36, hi = 96, height = 110) {
    this.lo = lo; this.hi = hi; this.height = height;
    this.canvas = h('canvas', { class: 'kbd' });
    this.marks = new Map(); // midi -> {label, color, hand}
    this.down = new Map(); // midi -> color
    this.ro = new ResizeObserver(() => this.draw());
    this.ro.observe(this.canvas);
  }
  setRange(lo, hi) {
    while (isBlack(lo)) lo--;
    while (isBlack(hi)) hi++;
    this.lo = lo; this.hi = hi; this.draw();
  }
  fitTo(pitches, pad = 5) {
    if (!pitches.length) return;
    this.setRange(Math.max(21, Math.min(...pitches) - pad), Math.min(108, Math.max(...pitches) + pad));
  }
  setMarks(m) { this.marks = m; this.draw(); }
  press(note, color) { this.down.set(note, color); this.draw(); }
  release(note) { this.down.delete(note); this.draw(); }
  clearDown() { this.down.clear(); this.draw(); }
  draw() {
    const c = this.canvas;
    if (!c.isConnected) return;
    const { g, w, h: H } = fitCanvas(c, this.height);
    const whites = [];
    for (let m = this.lo; m <= this.hi; m++) if (!isBlack(m)) whites.push(m);
    const ww = w / whites.length;
    const pos = new Map();
    whites.forEach((m, i) => pos.set(m, i * ww));
    g.clearRect(0, 0, w, H);
    // white keys
    for (const m of whites) {
      const x = pos.get(m);
      g.fillStyle = this.down.get(m) || '#fffdf8';
      g.fillRect(x + 0.5, 0, ww - 1, H - 1);
      g.strokeStyle = '#bfb4a3';
      g.strokeRect(x + 0.5, 0.5, ww - 1, H - 1.5);
      if (m % 12 === 0) {
        g.fillStyle = '#a89c8a';
        g.font = '10px system-ui';
        g.textAlign = 'center';
        g.fillText('C' + (m / 12 - 1), x + ww / 2, H - 6);
      }
    }
    // black keys
    const bw = ww * 0.6, bh = H * 0.62;
    for (let m = this.lo; m <= this.hi; m++) {
      if (!isBlack(m)) continue;
      const x = pos.get(m - 1) + ww - bw / 2;
      g.fillStyle = this.down.get(m) || '#26221d';
      g.fillRect(x, 0, bw, bh);
    }
    // marks (finger numbers / targets); a key may carry a list (both hands)
    const flat = [];
    for (const [m, v] of this.marks) (Array.isArray(v) ? v : [v]).forEach((mk, k) => flat.push([m, mk, k]));
    for (const [m, mk, k] of flat) {
      if (m < this.lo || m > this.hi) continue;
      const black = isBlack(m);
      const r = Math.min(10, ww * 0.42);
      const cx = black ? pos.get(m - 1) + ww : pos.get(m) + ww / 2;
      const cy = (black ? bh - 14 : H - 30) - k * (r * 2 + 3);
      g.beginPath();
      g.arc(cx, cy, r, 0, Math.PI * 2);
      g.fillStyle = mk.color || COLORS.R;
      g.fill();
      if (mk.label != null) {
        g.fillStyle = '#fff';
        g.font = `600 ${Math.round(r * 1.2)}px system-ui`;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(String(mk.label), cx, cy + 0.5);
        g.textBaseline = 'alphabetic';
      }
    }
  }
}

// ------------------------------------------------------------- deviation plot
// One dot per expected note: residual timing (y) by note order (x).
// Missed notes are red ticks on the baseline; crossings are marked with a faint band.
export function devPlot(canvas, m, { tolPct, height = 150 } = {}) {
  const { g, w, h: H } = fitCanvas(canvas, height);
  const pad = { l: 40, r: 10, t: 10, b: 20 };
  const seq = [...m.matches].sort((a, b) => a.e.t - b.e.t || a.p - b.p);
  const res = seq.filter((x) => x.pl).map((x) => Math.abs(x.res));
  const lim = Math.max(m.ioi * 0.35, 40, ...res) * 1.1;
  const X = (i) => pad.l + (i + 0.5) * ((w - pad.l - pad.r) / Math.max(1, seq.length));
  const Y = (v) => pad.t + (H - pad.t - pad.b) * (0.5 - v / (2 * lim));
  g.clearRect(0, 0, w, H);
  // tolerance band
  const tol = (tolPct / 100) * m.ioi;
  g.fillStyle = 'rgba(47,138,87,0.08)';
  g.fillRect(pad.l, Y(tol), w - pad.l - pad.r, Y(-tol) - Y(tol));
  g.strokeStyle = COLORS.line;
  g.beginPath(); g.moveTo(pad.l, Y(0)); g.lineTo(w - pad.r, Y(0)); g.stroke();
  g.fillStyle = COLORS.muted;
  g.font = '10px system-ui';
  g.textAlign = 'right';
  g.fillText('late', pad.l - 6, Y(lim * 0.8) + 3);
  g.fillText('early', pad.l - 6, Y(-lim * 0.8) + 3);
  g.fillText('0', pad.l - 6, Y(0) + 3);
  seq.forEach((x, i) => {
    if (!x.pl) {
      g.strokeStyle = COLORS.bad;
      g.lineWidth = 2;
      g.beginPath(); g.moveTo(X(i), H - pad.b); g.lineTo(X(i), H - pad.b - 8); g.stroke();
      g.lineWidth = 1;
      return;
    }
    const r = 2 + (x.pl.vel / 127) * 4;
    g.beginPath();
    g.arc(X(i), Y(x.res), r, 0, Math.PI * 2);
    g.fillStyle = (x.e.hand === 'L' ? COLORS.L : COLORS.R) + (Math.abs(x.res) > tol ? 'ff' : 'aa');
    g.fill();
    if (x.e.finger === 1) {
      g.strokeStyle = COLORS.ink;
      g.beginPath(); g.arc(X(i), Y(x.res), r + 2, 0, Math.PI * 2); g.stroke();
    }
  });
}

// ------------------------------------------------------------- line chart
// series: [{name, color, pts: [{x, y}]}]; x is a Date ms or index.
export function lineChart(canvas, series, { height = 180, yLabel = '', xTime = true, yMin, yMax } = {}) {
  const { g, w, h: H } = fitCanvas(canvas, height);
  const pad = { l: 44, r: 12, t: 12, b: 24 };
  const all = series.flatMap((s) => s.pts);
  g.clearRect(0, 0, w, H);
  if (!all.length) {
    g.fillStyle = COLORS.muted; g.font = '13px system-ui'; g.textAlign = 'center';
    g.fillText('No data yet', w / 2, H / 2);
    return;
  }
  let x0 = Math.min(...all.map((p) => p.x)), x1 = Math.max(...all.map((p) => p.x));
  if (x1 === x0) { x0 -= 1; x1 += 1; }
  let y0 = yMin ?? Math.min(...all.map((p) => p.y)), y1 = yMax ?? Math.max(...all.map((p) => p.y));
  if (y1 === y0) { y0 -= 1; y1 += 1; }
  const yr = y1 - y0; if (yMin == null) y0 -= yr * 0.08; if (yMax == null) y1 += yr * 0.08;
  const X = (x) => pad.l + ((x - x0) / (x1 - x0)) * (w - pad.l - pad.r);
  const Y = (y) => H - pad.b - ((y - y0) / (y1 - y0)) * (H - pad.t - pad.b);
  g.strokeStyle = COLORS.line; g.fillStyle = COLORS.muted; g.font = '10px system-ui'; g.textAlign = 'right';
  for (let k = 0; k <= 3; k++) {
    const y = y0 + (k / 3) * (y1 - y0);
    g.beginPath(); g.moveTo(pad.l, Y(y)); g.lineTo(w - pad.r, Y(y)); g.stroke();
    g.fillText(y.toFixed(Math.abs(y1 - y0) < 10 ? 1 : 0), pad.l - 6, Y(y) + 3);
  }
  if (yLabel) { g.save(); g.translate(10, pad.t + (H - pad.t - pad.b) / 2); g.rotate(-Math.PI / 2); g.textAlign = 'center'; g.fillText(yLabel, 0, 0); g.restore(); }
  g.textAlign = 'center';
  if (xTime) {
    const fmt = (t) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    g.fillText(fmt(x0), X(x0) + 20, H - 6);
    g.fillText(fmt(x1), X(x1) - 20, H - 6);
  }
  for (const s of series) {
    if (!s.pts.length) continue;
    g.strokeStyle = s.color; g.lineWidth = 2;
    g.beginPath();
    s.pts.forEach((p, i) => (i ? g.lineTo(X(p.x), Y(p.y)) : g.moveTo(X(p.x), Y(p.y))));
    g.stroke();
    g.lineWidth = 1;
    g.fillStyle = s.color;
    for (const p of s.pts) { g.beginPath(); g.arc(X(p.x), Y(p.y), 2.5, 0, Math.PI * 2); g.fill(); }
  }
}

// Horizontal bars, one per label.
export function barChart(canvas, rows, { height, unit = '', max } = {}) {
  const H = height || Math.max(60, rows.length * 22 + 10);
  const { g, w } = fitCanvas(canvas, H);
  const pad = { l: 120, r: 50 };
  const m = max || Math.max(1, ...rows.map((r) => r.v || 0));
  g.clearRect(0, 0, w, H);
  g.font = '12px system-ui';
  rows.forEach((r, i) => {
    const y = 6 + i * 22;
    g.fillStyle = COLORS.ink; g.textAlign = 'right';
    g.fillText(r.label, pad.l - 8, y + 12);
    const bw = ((r.v || 0) / m) * (w - pad.l - pad.r);
    g.fillStyle = r.color || COLORS.R;
    g.fillRect(pad.l, y + 2, bw, 14);
    g.fillStyle = COLORS.muted; g.textAlign = 'left';
    g.fillText(r.v == null ? '–' : r.v.toFixed(1) + unit, pad.l + bw + 6, y + 13);
  });
}

export function toast(msg) {
  const t = h('div', { class: 'toast' }, msg);
  document.body.append(t);
  setTimeout(() => t.classList.add('show'), 10);
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, 2600);
}
