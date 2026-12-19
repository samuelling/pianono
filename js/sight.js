// Sight-reading exercise generator: a ladder of levels, each adding one demand.
import { MAJOR, spellScale, parseName } from './theory.js';

// Rhythm tokens: each fills a whole number of beats.
const TOK = {
  w: [['w', 4]], hd: [['hd', 3]], h: [['h', 2]], q: [['q', 1]],
  e2: [['8', 0.5], ['8', 0.5]], qd8: [['qd', 1.5], ['8', 0.5]],
};

export const LEVELS = [
  null,
  { name: 'Right hand, C position', hands: 'R', keys: ['C'], deg: [0, 4], iv: { 1: 7, 2: 3 }, rh: { h: 3, q: 6, w: 1 }, bpm: 60 },
  { name: 'Right hand, steps and skips', hands: 'R', keys: ['C'], deg: [0, 4], iv: { 1: 5, 2: 4, 3: 1 }, rh: { h: 2, q: 7 }, bpm: 66 },
  { name: 'Left hand, C position', hands: 'L', keys: ['C'], deg: [0, 4], iv: { 1: 5, 2: 4, 3: 1 }, rh: { h: 3, q: 6 }, bpm: 60 },
  { name: 'Hands take turns, C and G', hands: 'alt', keys: ['C', 'G'], deg: [0, 4], iv: { 1: 5, 2: 4, 3: 1 }, rh: { h: 2, q: 7 }, bpm: 66 },
  { name: 'Right hand in G and F, eighth notes', hands: 'R', keys: ['C', 'G', 'F'], deg: [-1, 7], iv: { 1: 5, 2: 3, 3: 1, 4: 1 }, rh: { h: 2, q: 6, e2: 2 }, bpm: 66 },
  { name: 'Hands together over a held bass', hands: 'both', lh: 'whole', keys: ['C', 'G', 'F'], deg: [0, 7], iv: { 1: 5, 2: 3, 3: 1, 4: 1 }, rh: { h: 2, q: 6, e2: 1 }, bpm: 60 },
  { name: 'The full octave, dotted rhythms', hands: 'R', keys: ['C', 'G', 'F', 'D', 'Bb'], deg: [-2, 9], iv: { 1: 5, 2: 3, 3: 1, 4: 1, 5: 0.5 }, rh: { h: 2, q: 5, e2: 2, qd8: 1.5 }, bpm: 66 },
  { name: 'Hands together, moving bass, 3/4 too', hands: 'both', lh: 'half', ts3: 0.4, keys: ['C', 'G', 'F', 'D', 'Bb'], deg: [0, 9], iv: { 1: 5, 2: 3, 3: 1, 4: 1 }, rh: { h: 2, q: 6, e2: 2 }, bpm: 60 },
  { name: 'Accidentals', hands: 'both', lh: 'half', keys: ['C', 'G', 'F', 'D', 'Bb', 'A', 'Eb'], deg: [-1, 9], iv: { 1: 6, 2: 3, 3: 1, 4: 1 }, rh: { h: 2, q: 6, e2: 2, qd8: 1 }, chrom: 0.12, bpm: 60 },
  { name: 'Right-hand thirds and sixths', hands: 'both', lh: 'whole', keys: ['C', 'G', 'F', 'D', 'Bb'], deg: [0, 9], iv: { 1: 5, 2: 3, 3: 1 }, rh: { h: 3, q: 6 }, dyad: 0.45, bpm: 56 },
  { name: 'Broken-chord bass, four sharps or flats', hands: 'both', lh: 'quarter', ts3: 0.3, keys: ['C', 'G', 'F', 'D', 'Bb', 'A', 'Eb', 'E', 'Ab'], deg: [-2, 11], iv: { 1: 5, 2: 3, 3: 1, 4: 1, 5: 0.5 }, rh: { h: 2, q: 5, e2: 2, qd8: 1 }, chrom: 0.06, bpm: 56 },
  { name: 'Two independent voices', hands: 'both', lh: 'melody', keys: ['C', 'G', 'F', 'D', 'Bb', 'A', 'Eb'], deg: [-2, 9], iv: { 1: 6, 2: 3, 3: 1 }, rh: { h: 2, q: 6, e2: 2 }, chrom: 0.04, bpm: 56 },
];
export const MAX_LEVEL = LEVELS.length - 1;

function rngFrom(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}
function pickW(rng, weights) {
  const ent = Object.entries(weights);
  const tot = ent.reduce((a, [, w]) => a + w, 0);
  let r = rng() * tot;
  for (const [k, w] of ent) { r -= w; if (r <= 0) return k; }
  return ent[ent.length - 1][0];
}

function fillBar(rng, len, weights, last) {
  const out = [];
  let pos = 0;
  if (last) { // end on a long tonic
    const endLen = len === 3 ? 3 : rng() < 0.5 ? 4 : 2;
    while (pos < len - endLen) {
      const ok = Object.fromEntries(Object.entries(weights).filter(([k]) => tokLen(k) <= len - endLen - pos && k !== 'w' && k !== 'hd'));
      if (!Object.keys(ok).length) ok.q = 1;
      const k = pickW(rng, ok);
      for (const [d, b] of TOK[k]) { out.push({ dur: d, beats: b, start: pos }); pos += b; }
    }
    out.push({ dur: endLen === 4 ? 'w' : endLen === 3 ? 'hd' : 'h', beats: endLen, start: pos, final: true });
    return out;
  }
  while (pos < len) {
    const ok = Object.fromEntries(Object.entries(weights).filter(([k]) => tokLen(k) <= len - pos && !(k === 'w' && (len !== 4 || pos)) && !(k === 'hd' && (len !== 3 || pos))));
    if (!Object.keys(ok).length) ok.q = 1;
    const k = pickW(rng, ok);
    for (const [d, b] of TOK[k]) { out.push({ dur: d, beats: b, start: pos }); pos += b; }
  }
  return out;
}
const tokLen = (k) => TOK[k].reduce((a, [, b]) => a + b, 0);

// Pitch for a scale degree relative to the hand's tonic.
function degPitch(tonicMidi, d) {
  return tonicMidi + MAJOR[((d % 7) + 7) % 7] + 12 * Math.floor(d / 7);
}

function walk(rng, L, n, deg0) {
  const [lo, hi] = L.deg;
  const out = [];
  let d = deg0;
  for (let i = 0; i < n; i++) {
    out.push(d);
    const step = +pickW(rng, L.iv);
    const mid = (lo + hi) / 2;
    let dir = rng() < 0.5 + (d < mid ? 0.15 : -0.15) ? 1 : -1;
    let nd = d + dir * step;
    if (nd > hi || nd < lo) nd = d - dir * step;
    d = Math.max(lo, Math.min(hi, nd));
  }
  return out;
}

export function generate(level, seed = Date.now()) {
  const L = LEVELS[Math.max(1, Math.min(MAX_LEVEL, level))];
  const rng = rngFrom(seed);
  const key = L.keys[Math.floor(rng() * L.keys.length)];
  const names = spellScale(key, MAJOR);
  const pc = parseName(key).pc;
  const rTonic = pc <= 7 ? 60 + pc : 48 + pc;
  const lTonic = rTonic - 12;
  const ts = L.ts3 && rng() < L.ts3 ? [3, 4] : [4, 4];
  const barLen = ts[0];
  const nBars = 4;
  const bars = Array.from({ length: nBars }, () => ({ R: [], L: [] }));
  const nameOf = (d, alt = 0) => {
    const base = names[((d % 7) + 7) % 7];
    if (!alt) return base;
    const p = parseName(base);
    const a = p.acc + alt;
    return base[0] + (a > 0 ? '#'.repeat(a) : a < 0 ? 'b'.repeat(-a) : '');
  };
  const mkNote = (tonic, d, alt = 0) => ({ name: nameOf(d, alt), midi: degPitch(tonic, d) + alt });

  const melodyHand = L.hands === 'L' ? 'L' : 'R';
  const melodyBars = L.hands === 'alt' ? [0, 1, 2, 3] : [0, 1, 2, 3];
  // rhythm for the melody
  const rhythm = melodyBars.map((b) => fillBar(rng, barLen, L.rh, b === nBars - 1));
  const count = rhythm.reduce((a, r) => a + r.length, 0);
  const start = [0, 2, 4][Math.floor(rng() * 3)];
  const degs = walk(rng, L, count, Math.max(L.deg[0], Math.min(L.deg[1], start)));
  let k = 0;
  rhythm.forEach((toks, b) => {
    const hand = L.hands === 'alt' ? (b % 2 ? 'L' : 'R') : melodyHand;
    const tonic = hand === 'R' ? rTonic : lTonic;
    for (const t of toks) {
      let d = degs[k++];
      if (t.final) d = Math.abs(d - 7) < Math.abs(d) ? 7 : 0;
      d = Math.max(L.deg[0] - 2, d);
      let alt = 0;
      if (L.chrom && !t.final && rng() < L.chrom && t.beats <= 1) alt = rng() < 0.6 ? 1 : -1;
      const notes = [mkNote(tonic, d, alt)];
      if (L.dyad && hand === 'R' && !t.final && rng() < L.dyad) notes.unshift(mkNote(tonic, d - (rng() < 0.6 ? 2 : 5)));
      bars[b][hand].push({ ...t, notes });
    }
    if (L.hands === 'alt') {
      const other = hand === 'R' ? 'L' : 'R';
      bars[b][other].push({ dur: barLen === 3 ? 'hd' : 'w', beats: barLen, start: 0, rest: true });
    }
  });

  if (L.hands === 'both') {
    const prog = barLen === 3 ? [0, 4, 3, 0] : [0, 3, 4, 0];
    if (L.lh === 'melody') {
      const LL = { ...L, deg: [-3, 4], iv: { 1: 5, 2: 3, 3: 1 } };
      const lr = [0, 1, 2, 3].map((b) => fillBar(rng, barLen, { h: 3, q: 5, w: barLen === 4 ? 1 : 0 }, b === nBars - 1));
      const ld = walk(rng, LL, lr.reduce((a, r) => a + r.length, 0), 0);
      let j = 0;
      lr.forEach((toks, b) => toks.forEach((t) => {
        let d = ld[j++];
        if (t.final) d = 0;
        bars[b].L.push({ ...t, notes: [mkNote(lTonic - 12 * (d < -1 ? 0 : 0), d)] });
      }));
    } else {
      prog.forEach((root, b) => {
        const last = b === nBars - 1;
        const r = root > 4 ? root - 7 : root; // keep the bass low
        if (L.lh === 'whole' || last) bars[b].L.push({ dur: barLen === 3 ? 'hd' : 'w', beats: barLen, start: 0, notes: [mkNote(lTonic, r)] });
        else if (L.lh === 'half') {
          if (barLen === 3) bars[b].L.push({ dur: 'h', beats: 2, start: 0, notes: [mkNote(lTonic, r)] }, { dur: 'q', beats: 1, start: 2, notes: [mkNote(lTonic, r + 4)] });
          else bars[b].L.push({ dur: 'h', beats: 2, start: 0, notes: [mkNote(lTonic, r)] }, { dur: 'h', beats: 2, start: 2, notes: [mkNote(lTonic, r + 4)] });
        } else {
          const pat = barLen === 3 ? [0, 2, 4] : [0, 2, 4, 2];
          pat.forEach((o, i) => bars[b].L.push({ dur: 'q', beats: 1, start: i, notes: [mkNote(lTonic, r + o)] }));
        }
      });
    }
  }

  // expected events
  const events = [];
  bars.forEach((bar, b) => {
    for (const hand of ['R', 'L']) {
      bar[hand].forEach((t, i) => {
        if (t.rest || !t.notes) return;
        for (const n of t.notes) events.push({ beat: b * barLen + t.start, p: n.midi, hand, tok: `${hand}:${b}:${i}`, dur: t.beats });
      });
    }
  });
  events.sort((a, b) => a.beat - b.beat || a.p - b.p);
  return { level, name: L.name, key, ts, hands: L.hands, bars, events, bpm: L.bpm, barLen, seed, lengthBeats: nBars * barLen };
}
