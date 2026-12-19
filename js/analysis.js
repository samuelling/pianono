// Matching played notes to expected notes, and the timing/velocity measures.
import { isCrossing } from './theory.js';

const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
const sd = (a) => {
  if (a.length < 2) return NaN;
  const m = mean(a);
  return Math.sqrt(a.reduce((s, x) => s + (x - m) * (x - m), 0) / (a.length - 1));
};
export const median = (a) => {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y);
  const h = s.length >> 1;
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
};
export { mean, sd };

// Median spacing between distinct expected onsets (ms).
export function typicalIOI(expected) {
  const ts = [...new Set(expected.map((e) => Math.round(e.t)))].sort((a, b) => a - b);
  const d = [];
  for (let i = 1; i < ts.length; i++) d.push(ts[i] - ts[i - 1]);
  return median(d) || 500;
}

// expected: [{t, p, ...}] sorted by t (ms). played: [{t, p, vel, off}] (ms).
// Greedy match in time order, with a window that follows the player's running offset.
export function align(expected, played, ioi) {
  const pl = [...played].sort((a, b) => a.t - b.t);
  const used = new Array(pl.length).fill(false);
  const win = Math.max(110, Math.min(0.55 * ioi, 420));
  const recent = [];
  let offset = 0;
  let any = false;
  const matches = [];
  const exp = [...expected].sort((a, b) => a.t - b.t || a.p - b.p);
  for (const e of exp) {
    const target = e.t + offset;
    const w = any ? win : Math.max(win, 380);
    let best = -1, bd = Infinity;
    for (let j = 0; j < pl.length; j++) {
      if (used[j] || pl[j].p !== e.p) continue;
      const d = Math.abs(pl[j].t - target);
      if (d < w && d < bd) { bd = d; best = j; }
    }
    if (best >= 0) {
      used[best] = true;
      any = true;
      const dev = pl[best].t - e.t;
      matches.push({ e, pl: pl[best], dev });
      recent.push(dev);
      if (recent.length > 5) recent.shift();
      offset = median(recent);
    } else matches.push({ e, pl: null, dev: null });
  }
  const extras = pl.filter((_, j) => !used[j]);
  return { matches, extras };
}

// Least-squares fit y = a + b x.
function linfit(xs, ys) {
  const n = xs.length;
  if (n < 3) return { a: mean(ys) || 0, b: 0, res: ys.map((y) => y - (mean(ys) || 0)) };
  const mx = mean(xs), my = mean(ys);
  let sxx = 0, sxy = 0;
  for (let i = 0; i < n; i++) { sxx += (xs[i] - mx) ** 2; sxy += (xs[i] - mx) * (ys[i] - my); }
  const b = sxx ? sxy / sxx : 0;
  const a = my - b * mx;
  return { a, b, res: ys.map((y, i) => y - (a + b * xs[i])) };
}

// Full measures for an attempt.
export function measure(expected, played, opts = {}) {
  const ioi = opts.ioi || typicalIOI(expected);
  const { matches, extras } = align(expected, played, ioi);
  const hit = matches.filter((m) => m.pl);
  const n = expected.length;
  const out = { n, hit: hit.length, missed: n - hit.length, extras: extras.length, acc: n ? hit.length / n : 0, ioi, matches, extras: extras.length, extraNotes: extras };

  // Timing: deviation from the grid, split into constant bias, linear drift, and residual scatter.
  const t0 = expected.length ? Math.min(...expected.map((e) => e.t)) : 0;
  const xs = hit.map((m) => (m.e.t - t0) / 1000);
  const ys = hit.map((m) => m.dev);
  const fit = linfit(xs, ys);
  out.bias = mean(ys);
  out.driftMsPerS = fit.b;
  out.rushPct = -fit.b / 10; // +: rushing (getting ahead of the click)
  out.sdMs = sd(fit.res);
  out.sdPct = (out.sdMs / ioi) * 100;
  hit.forEach((m, i) => { m.res = fit.res[i]; });

  // Velocity evenness.
  const vels = hit.map((m) => m.pl.vel);
  out.velMean = mean(vels);
  out.velCV = (sd(vels) / out.velMean) * 100;

  // Per-hand sequences for legato and thumb crossings.
  const byHand = {};
  for (const m of matches) (byHand[m.e.hand || 'R'] ||= []).push(m);
  const legato = [], crossErr = [], plainErr = [], thumbAcc = [];
  for (const seq of Object.values(byHand)) {
    seq.sort((a, b) => a.e.t - b.e.t);
    const vh = seq.filter((m) => m.pl).map((m) => m.pl.vel);
    const vMean = mean(vh);
    for (let i = 0; i + 1 < seq.length; i++) {
      const a = seq[i], b = seq[i + 1];
      if (!a.pl || !b.pl) continue;
      if (a.pl.off != null) legato.push(a.pl.off - b.pl.t);
      const err = (b.pl.t - a.pl.t) - (b.e.t - a.e.t);
      if (isCrossing(a.e.finger, b.e.finger, opts.kind)) crossErr.push(err); else if (a.e.finger != null) plainErr.push(err);
    }
    for (const m of seq) if (m.pl && m.e.finger === 1) thumbAcc.push(m.pl.vel - vMean);
  }
  out.legatoMs = mean(legato);
  // Crossing effect = extra interval error at thumb crossings vs other transitions,
  // with a Welch t so that random scatter isn't reported as a crossing problem.
  out.crossMs = crossErr.length >= 2 ? mean(crossErr) - (mean(plainErr) || 0) : NaN;
  if (crossErr.length >= 3 && plainErr.length >= 3) {
    const se = Math.sqrt(sd(crossErr) ** 2 / crossErr.length + sd(plainErr) ** 2 / plainErr.length);
    out.crossT = se > 0 ? out.crossMs / se : 0;
  } else out.crossT = 0;
  out.thumbAccent = thumbAcc.length >= 2 ? mean(thumbAcc) : NaN;
  out.thumbT = thumbAcc.length >= 3 && sd(thumbAcc) > 0 ? mean(thumbAcc) / (sd(thumbAcc) / Math.sqrt(thumbAcc.length)) : 0;

  // Hands together: left minus right onset for notes written together.
  const pairs = [];
  const byTime = new Map();
  for (const m of hit) { const k = Math.round(m.e.t); (byTime.get(k) || byTime.set(k, []).get(k)).push(m); }
  for (const g of byTime.values()) {
    const r = g.filter((m) => m.e.hand === 'R'), l = g.filter((m) => m.e.hand === 'L');
    if (r.length && l.length) pairs.push(mean(l.map((m) => m.pl.t)) - mean(r.map((m) => m.pl.t)));
  }
  out.handLagMs = pairs.length >= 3 ? mean(pairs) : NaN;
  out.handSyncSd = pairs.length >= 3 ? sd(pairs) : NaN;
  return out;
}

export function passes(m, tolPct, maxExtras = 1) {
  return m.acc === 1 && m.extras <= maxExtras && (isNaN(m.sdPct) || m.sdPct <= tolPct);
}

const fmt = (x, d = 0) => (isNaN(x) ? '–' : x.toFixed(d));
export { fmt };

// One-line, mechanistic reading of the main problem in an attempt.
export function diagnose(m, tolPct) {
  if (m.acc < 1) {
    const wrong = Math.min(m.missed, m.extras);
    return wrong ? `${m.missed} note${m.missed > 1 ? 's' : ''} missed or wrong. Accuracy first: the tempo drops until it's clean.` : `${m.missed} note${m.missed > 1 ? 's' : ''} missed.`;
  }
  if (m.extras > 1) return `${m.extras} extra notes (brushed keys). Keep fingers closer to the keys.`;
  const notes = [];
  if (!isNaN(m.sdPct) && m.sdPct > tolPct) notes.push(`uneven: notes scatter ±${fmt(m.sdMs)} ms (${fmt(m.sdPct)}% of the spacing; the bar is ${tolPct}%)`);
  if (!isNaN(m.crossMs) && Math.abs(m.crossMs) > 12 && Math.abs(m.crossT) > 3.2) notes.push(`thumb crossings ${m.crossMs > 0 ? 'arrive' : 'jump'} ${fmt(Math.abs(m.crossMs))} ms ${m.crossMs > 0 ? 'late' : 'early'}`);
  if (!isNaN(m.thumbAccent) && m.thumbAccent > 6 && m.thumbT > 3.2) notes.push(`thumb notes accented by ${fmt(m.thumbAccent)} velocity`);
  if (Math.abs(m.rushPct) > 2.5) notes.push(`${m.rushPct > 0 ? 'rushing' : 'dragging'} ${fmt(Math.abs(m.rushPct), 1)}% over the run`);
  if (!isNaN(m.handSyncSd) && m.handSyncSd > 20) notes.push(`hands split by ±${fmt(m.handSyncSd)} ms`);
  if (!notes.length) return 'Clean and even.';
  const s = notes.join('; ');
  return s[0].toUpperCase() + s.slice(1) + '.';
}
