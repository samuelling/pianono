// Persistent state in localStorage (this browser only), with export/import.
const KEY = 'pianono.v1';
const PIECE_PREFIX = 'pianono.piece.';

const DEFAULTS = () => ({
  version: 1,
  settings: {
    synth: true, synthVol: 0.6, clickVol: 0.6, latencyMs: 0,
    tolTech: 10, tolPiece: 14, tolSight: 18, // timing tolerance: residual SD as % of the note spacing
    kbd: true, pedalStart: true, midiIn: 'all', subdivision: 2,
  },
  items: {},     // id -> staircase state + meta
  attempts: [],  // compact log
  sessions: [],  // finished guided sessions
  sight: null,   // sight-reading level staircase
  pieces: [],    // [{id, title, bars, bpm, ts, addedAt, lastPracticed, barScore: {barIdx: ewma}}]
  day: {},       // 'YYYY-MM-DD' -> seconds practised
});

let data = load();

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULTS();
    const d = JSON.parse(raw);
    const def = DEFAULTS();
    return { ...def, ...d, settings: { ...def.settings, ...(d.settings || {}) } };
  } catch (e) {
    return DEFAULTS();
  }
}

export function db() { return data; }

let saveTimer = null;
export function save(now = false) {
  const write = () => {
    try {
      if (data.attempts.length > 6000) data.attempts = data.attempts.slice(-6000);
      localStorage.setItem(KEY, JSON.stringify(data));
    } catch (e) { console.warn('save failed', e); }
  };
  clearTimeout(saveTimer);
  if (now) write(); else saveTimer = setTimeout(write, 200);
}

export function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function addPractice(seconds) {
  const k = today();
  data.day[k] = (data.day[k] || 0) + seconds;
  save();
}

export function logAttempt(a) {
  data.attempts.push({ at: Date.now(), ...a });
  save();
}

export function getPieceNotes(id) {
  try { return JSON.parse(localStorage.getItem(PIECE_PREFIX + id) || 'null'); } catch (e) { return null; }
}
export function putPieceNotes(id, obj) {
  try { localStorage.setItem(PIECE_PREFIX + id, JSON.stringify(obj)); return true; } catch (e) { return false; }
}
export function deletePiece(id) {
  data.pieces = data.pieces.filter((p) => p.id !== id);
  for (const k of Object.keys(data.items)) if (k.startsWith(`piece:${id}:`)) delete data.items[k];
  try { localStorage.removeItem(PIECE_PREFIX + id); } catch (e) { /* ignore */ }
  save();
}

export function exportAll() {
  const pieces = {};
  for (const p of data.pieces) pieces[p.id] = getPieceNotes(p.id);
  return JSON.stringify({ app: 'pianono', exported: new Date().toISOString(), data, pieces });
}

export function importAll(text) {
  const obj = JSON.parse(text);
  if (obj.app !== 'pianono' || !obj.data) throw new Error('Not a Pianono export file');
  data = { ...DEFAULTS(), ...obj.data };
  for (const [id, notes] of Object.entries(obj.pieces || {})) putPieceNotes(id, notes);
  save(true);
}

export function resetAll() {
  for (const p of data.pieces) { try { localStorage.removeItem(PIECE_PREFIX + p.id); } catch (e) { /* */ } }
  data = DEFAULTS();
  save(true);
}

// ------------------------------------------------------------ staircases
// 2-down / 1-up: two passes in a row step up, one fail steps down.
// Converges on the level passed 70.7% of the time.
export function stair(id, init) {
  if (!data.items[id]) data.items[id] = { v: init.v, min: init.min, max: init.max, discrete: !!init.discrete,
    step: init.step ?? 0.08, streak: 0, dir: 0, rev: [], n: 0, passes: 0, last: 0 };
  return data.items[id];
}

export function stairUpdate(s, pass) {
  s.n++;
  s.last = Date.now();
  if (pass) s.passes++;
  let move = 0;
  if (pass) { s.streak++; if (s.streak >= 2) { move = 1; s.streak = 0; } } else { s.streak = 0; move = -1; }
  const before = s.v;
  if (move) {
    if (s.dir && move !== s.dir) {
      s.rev.push(s.v);
      if (s.rev.length > 20) s.rev.shift();
      if (!s.discrete && s.step > 0.035) s.step = Math.max(0.03, s.step * 0.7);
    }
    s.dir = move;
    if (s.discrete) s.v = Math.min(s.max, Math.max(s.min, s.v + move));
    else s.v = Math.min(s.max, Math.max(s.min, move > 0 ? s.v * (1 + s.step) : s.v / (1 + s.step)));
    if (!s.discrete) s.v = Math.round(s.v * 10) / 10;
  }
  save();
  return { move, before, after: s.v };
}

// Threshold: geometric mean of the last (up to) six reversals.
export function threshold(s) {
  if (!s) return null;
  const r = s.rev.slice(-6);
  if (r.length < 2) return null;
  if (s.discrete) return r.reduce((a, b) => a + b, 0) / r.length;
  return Math.exp(r.reduce((a, b) => a + Math.log(b), 0) / r.length);
}
