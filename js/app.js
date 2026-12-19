// Pianono: app shell, guided session, workshop, progress, settings.
import { h, lineChart, toast, COLORS } from './ui.js';
import * as store from './store.js';
import * as audio from './audio.js';
import { initMidi, midiState, onMidiState, selectDevice, onInput } from './input.js';
import { isRunning, abortRun } from './runner.js';
import * as T from './theory.js';
import { TechniqueDrill, SightDrill, RhythmDrill, PieceDrill, RHYTHMS, primary, setPrimary, techStair, sightStair, weakestWindow } from './drills.js';
import { LEVELS } from './sight.js';
import { importFile } from './pieces.js';
import { median, fmt } from './analysis.js';

const db = store.db;
const main = document.getElementById('main');
let current = null; // mounted drill(s) to destroy on navigation
let route = location.hash.slice(1) || 'today';

// ------------------------------------------------------------- boot
function applySettings() {
  const s = db().settings;
  Object.assign(audio.audioSettings, { synth: s.synth, synthVol: s.synthVol, clickVol: s.clickVol });
  audio.setVolumes();
  midiState.kbd = s.kbd;
  midiState.latencyMs = s.latencyMs;
}
applySettings();
initMidi().then(() => { if (db().settings.midiIn !== 'all') selectDevice(db().settings.midiIn); });

const pill = document.getElementById('midi');
function drawPill() {
  const ok = midiState.status === 'ok';
  const dev = midiState.devices.find((d) => midiState.selected === 'all' || d.id === midiState.selected);
  pill.className = 'pill ' + (ok ? 'ok' : 'warn');
  pill.textContent = ok ? (midiState.devices.length > 1 && midiState.selected === 'all' ? `${midiState.devices.length} MIDI inputs` : dev ? dev.name : 'MIDI') : 'No MIDI';
  pill.title = ok ? 'MIDI connected' : midiState.status;
}
onMidiState(drawPill);
drawPill();
onInput((ev) => {
  if (ev.type === 'on') { pill.classList.add('blink'); setTimeout(() => pill.classList.remove('blink'), 90); }
  if (ev.type === 'pedal' && ev.down && db().settings.pedalStart && !isRunning() && primary.fn) {
    primary.fn();
  }
});

const soundBanner = document.getElementById('sound');
function unlock() {
  audio.ensureAudio();
  if (audio.audioReady()) soundBanner.hidden = true;
}
window.addEventListener('pointerdown', unlock);
window.addEventListener('keydown', (e) => {
  unlock();
  const tag = e.target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if (e.code === 'Space') {
    e.preventDefault();
    if (!isRunning() && primary.fn) primary.fn();
  } else if (e.key === 'Escape') abortRun();
});
setTimeout(() => { if (!audio.audioReady()) soundBanner.hidden = false; }, 600);

window.addEventListener('hashchange', () => { route = location.hash.slice(1) || 'today'; show(); });
document.querySelectorAll('nav a').forEach((a) => a.addEventListener('click', () => abortRun()));

function teardown() {
  abortRun();
  setPrimary(null);
  if (current) [].concat(current).forEach((d) => d && d.destroy && d.destroy());
  current = null;
}

function show() {
  teardown();
  main.innerHTML = '';
  document.querySelectorAll('nav a').forEach((a) => a.classList.toggle('on', a.getAttribute('href') === '#' + route.split('/')[0]));
  const [r, sub] = route.split('/');
  if (r === 'workshop') viewWorkshop(sub || 'technique');
  else if (r === 'progress') viewProgress();
  else if (r === 'settings') viewSettings();
  else viewToday();
  window.scrollTo(0, 0);
}

// ------------------------------------------------------------- planning
const daysSince = (t) => (t ? (Date.now() - t) / 864e5 : 99);

function unlockedMajorKeys() {
  let n = 3;
  for (const k of T.MAJOR_KEYS) {
    const r = store.threshold(db().items[T.techId('major', k, 'R')]);
    const l = store.threshold(db().items[T.techId('major', k, 'L')]);
    if (r >= 3 && l >= 3) n++;
  }
  return T.MAJOR_KEYS.slice(0, Math.min(12, n));
}

export function pickTechnique() {
  const keys = unlockedMajorKeys();
  const cands = [];
  keys.forEach((k, i) => {
    const r = db().items[T.techId('major', k, 'R')], l = db().items[T.techId('major', k, 'L')];
    cands.push(T.techId('major', k, 'R'), T.techId('major', k, 'L'));
    if (store.threshold(r) && store.threshold(l)) {
      cands.push(T.techId('major', k, 'B'), T.techId('arpmaj', k, 'R'), T.techId('arpmaj', k, 'L'));
      const mk = T.MINOR_KEYS[i];
      if (mk) cands.push(T.techId('hminor', mk, 'R'), T.techId('hminor', mk, 'L'));
    }
  });
  let best = null, bs = -Infinity;
  for (const id of cands) {
    const it = db().items[id];
    const s = Math.min(30, daysSince(it && it.last)) + (it ? 0 : 1.5) + (it && !store.threshold(it) ? 1 : 0) + Math.random() * 0.4;
    if (s > bs) { bs = s; best = id; }
  }
  return best;
}

function pickRhythm() {
  const day = Math.floor(Date.now() / 864e5);
  return RHYTHMS[day % RHYTHMS.length].id;
}

function pickPassage() {
  const ps = [...db().pieces].sort((a, b) => (a.lastPracticed || 0) - (b.lastPracticed || 0));
  if (!ps.length) return null;
  const meta = ps[0];
  const weak = weakestWindow(meta, 2);
  if (!weak) return { id: meta.id, mode: 'run', bars: [0, Math.min(meta.bars - 1, 7)] };
  return { id: meta.id, mode: 'drill', bars: [weak.a, weak.b] };
}

// ------------------------------------------------------------- today
const STEPS = [
  { key: 'rhythm', title: 'Rhythm warm-up', mins: 2 },
  { key: 'tech', title: 'Technique', mins: 6 },
  { key: 'piece', title: 'Passage work', mins: 6 },
  { key: 'sight', title: 'Sight-reading', mins: 5 },
  { key: 'wrap', title: 'Wrap-up', mins: 1 },
];

function todayPlan() {
  const d = db();
  if (!d.today || d.today.date !== store.today()) {
    d.today = { date: store.today(), step: 0, plan: { rhythm: pickRhythm(), tech: pickTechnique(), piece: pickPassage() }, results: {}, started: Date.now(), saved: false };
    store.save();
  }
  return d.today;
}

function stepSummary(key, res, plan) {
  if (key === 'rhythm') return res ? `${res.name}: scatter ±${fmt(res.sd)} ms` : RHYTHMS.find((r) => r.id === plan.rhythm)?.name;
  if (key === 'tech') return res ? `${T.techLabel(res.id)}: ${res.passes}/${res.attempts} clean${res.threshold ? `, threshold ${res.threshold.toFixed(1)} notes/s` : ''}` : T.techLabel(plan.tech);
  if (key === 'piece') {
    if (res) return `${res.piece}, bars ${res.bars.join('–')}: ${res.passes}/${res.attempts} clean${res.pct ? ` at ${Math.round(res.pct)}%` : ''}`;
    if (!plan.piece) return 'No piece yet — add one, or skip';
    const m = db().pieces.find((p) => p.id === plan.piece.id);
    return m ? `${m.title}, ${plan.piece.mode === 'run' ? 'play-through' : `bars ${plan.piece.bars[0] + 1}–${plan.piece.bars[1] + 1}`}` : '';
  }
  if (key === 'sight') return res ? `${res.passes}/${res.count} read cleanly; now level ${res.level}` : `Level ${sightStair().v}: ${LEVELS[sightStair().v].name}`;
  return '';
}

function viewToday() {
  const t = todayPlan();
  const mins = Math.round((db().day[store.today()] || 0) / 60);
  const first = !db().attempts.length;
  const wrap = h('section', { class: 'today' });
  wrap.append(h('div', { class: 'today-head' },
    h('div', {}, h('h2', {}, 'Today'), h('div', { class: 'muted' }, new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }))),
    h('div', { class: 'today-meta' }, h('div', { class: 'big' }, `${mins} min`), h('div', { class: 'muted small' }, 'practised today'))));
  if (first) {
    wrap.append(h('div', { class: 'card intro' },
      h('p', {}, h('b', {}, 'How this works. '), 'Each step measures one skill from your MIDI keyboard and adjusts itself: play cleanly twice and it gets harder, slip once and it eases off. Over a few sessions that settles on your threshold for each skill — the speed or difficulty you get right about 70% of the time — and that number is what you watch go up.'),
      h('p', {}, 'Start each attempt with ', h('kbd', {}, 'space'), ' or a tap of the sustain pedal, so your hands can stay on the keys. ', h('kbd', {}, 'esc'), ' stops.'),
      midiState.status !== 'ok' && midiState.status !== 'starting' ? h('p', { class: 'warnline' }, midiState.status) : null));
  }
  const ol = h('ol', { class: 'steps' });
  wrap.append(ol);
  main.append(wrap);

  const draw = () => {
    teardown();
    ol.innerHTML = '';
    STEPS.forEach((st, i) => {
      const res = t.results[st.key];
      const active = i === t.step;
      const li = h('li', { class: 'step' + (active ? ' active' : '') + (res || i < t.step ? ' done' : '') },
        h('div', { class: 'step-head', onclick: () => { if (!active) { t.step = i; store.save(); draw(); } } },
          h('span', { class: 'num' }, res ? '✓' : String(i + 1)),
          h('div', { class: 'grow' }, h('div', { class: 'step-title' }, st.title, h('span', { class: 'muted small' }, ` · ~${st.mins} min`)), h('div', { class: 'step-sum' }, stepSummary(st.key, res, t.plan)))));
      ol.append(li);
      if (active) {
        const body = h('div', { class: 'step-body' });
        li.append(body);
        mountStep(st.key, body, t, () => { t.step = Math.min(STEPS.length - 1, i + 1); store.save(); draw(); li.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
      }
    });
  };
  draw();
}

function nextRow(onNext, label = 'Next step →') {
  return h('div', { class: 'row next' }, h('button', { class: 'btn', onclick: onNext }, label));
}

function mountStep(key, body, t, next) {
  const finish = (res) => {
    t.results[key] = res;
    store.save();
    const btn = body.querySelector('.next button');
    if (btn) { btn.classList.add('primary'); btn.textContent = 'Done — next step →'; }
    setPrimary(next);
  };
  if (key === 'rhythm') {
    const el = h('div');
    body.append(el, nextRow(next, 'Skip →'));
    current = new RhythmDrill(el, { pattern: t.plan.rhythm, attempts: 2, onDone: finish });
  } else if (key === 'tech') {
    const el = h('div');
    const change = h('button', { class: 'btn small ghost', onclick: () => { t.plan.tech = pickTechnique(); store.save(); show(); } }, 'Pick something else');
    body.append(el, h('div', { class: 'row next' }, change, h('button', { class: 'btn', onclick: next }, 'Next step →')));
    current = new TechniqueDrill(el, { id: t.plan.tech, attempts: 8, onDone: finish });
  } else if (key === 'piece') {
    const pl = t.plan.piece || pickPassage();
    t.plan.piece = pl;
    const meta = pl && db().pieces.find((p) => p.id === pl.id);
    const notes = meta && store.getPieceNotes(meta.id);
    if (!meta || !notes) {
      body.append(h('p', {}, 'Passage work needs a piece. Add a MIDI or MusicXML file of something you are learning (MuseScore exports both; Mutopia and IMSLP have free ones).'),
        importBox(() => { t.plan.piece = pickPassage(); store.save(); show(); }), nextRow(next, 'Skip today →'));
      return;
    }
    const el = h('div');
    body.append(el, nextRow(next));
    current = new PieceDrill(el, { piece: meta, notes, mode: pl.mode, bars: pl.bars, attempts: pl.mode === 'run' ? 1 : 5, onDone: (res) => {
      if (pl.mode === 'run') { // after a first play-through, switch to drilling its weakest bars
        const w = weakestWindow(meta, 2);
        if (w) { t.plan.piece = { id: meta.id, mode: 'drill', bars: [w.a, w.b] }; store.save(); }
      }
      finish(res);
    } });
  } else if (key === 'sight') {
    const el = h('div');
    body.append(el, nextRow(next));
    current = new SightDrill(el, { count: 4, onDone: (res) => { finish(res); next(); } });
  } else {
    const mins = Math.round((db().day[store.today()] || 0) / 60);
    const items = STEPS.slice(0, 4).map((st) => h('li', {}, h('b', {}, st.title + ': '), t.results[st.key] ? stepSummary(st.key, t.results[st.key], t.plan) : h('span', { class: 'muted' }, 'skipped')));
    body.append(h('p', {}, `${mins} minutes of measured practice today.`), h('ul', { class: 'wrap' }, items),
      compareToLast(t),
      h('div', { class: 'row' }, h('a', { class: 'btn', href: '#progress' }, 'See progress'), h('a', { class: 'btn ghost', href: '#workshop' }, 'Keep going in the workshop')));
    if (!t.saved) {
      db().sessions.push({ date: t.date, results: t.results, mins });
      t.saved = true;
      store.save();
    }
  }
}

function compareToLast(t) {
  const prev = db().sessions.filter((s) => s.date !== t.date).slice(-1)[0];
  if (!prev) return h('p', { class: 'muted' }, 'Tomorrow this compares against today.');
  const a = prev.results.rhythm?.sd, b = t.results.rhythm?.sd;
  const lines = [];
  if (a && b) lines.push(`Rhythm scatter ${fmt(a)} → ${fmt(b)} ms`);
  if (prev.results.sight && t.results.sight) lines.push(`Sight-reading level ${prev.results.sight.level} → ${t.results.sight.level}`);
  return lines.length ? h('p', {}, `Since ${prev.date}: ${lines.join(' · ')}.`) : h('p', { class: 'muted' }, `Last session: ${prev.date}.`);
}

// ------------------------------------------------------------- import
function importBox(onAdded) {
  const input = h('input', { type: 'file', accept: '.mid,.midi,.musicxml,.xml,.mxl', hidden: true, onchange: (e) => handle(e.target.files[0]) });
  const box = h('div', { class: 'drop' }, h('b', {}, 'Add a piece'), h('span', { class: 'muted' }, ' — drop a .mid, .musicxml or .mxl here, or '), h('button', { class: 'btn small', onclick: () => input.click() }, 'choose a file'), input);
  box.addEventListener('dragover', (e) => { e.preventDefault(); box.classList.add('over'); });
  box.addEventListener('dragleave', () => box.classList.remove('over'));
  box.addEventListener('drop', (e) => { e.preventDefault(); box.classList.remove('over'); handle(e.dataTransfer.files[0]); });
  async function handle(file) {
    if (!file) return;
    try {
      const p = await importFile(file);
      const id = 'p' + Date.now().toString(36);
      const ok = store.putPieceNotes(id, p);
      if (!ok) throw new Error('This browser is out of storage for pieces.');
      db().pieces.push({ id, title: p.title, bars: p.bars.length, bpm: p.bpm, ts: p.ts, addedAt: Date.now(), lastPracticed: 0, barScore: {}, warnings: p.warnings, lastPct: 60 });
      store.save(true);
      toast(`Added “${p.title}” — ${p.bars.length} bars, ${p.notes.length} notes`);
      onAdded && onAdded(id);
    } catch (err) {
      toast(err.message || String(err));
    }
  }
  return box;
}

// ------------------------------------------------------------- workshop
function viewWorkshop(tab) {
  const tabs = [['technique', 'Technique'], ['pieces', 'Pieces'], ['sight', 'Sight-reading'], ['rhythm', 'Rhythm']];
  main.append(h('div', { class: 'tabs' }, tabs.map(([k, l]) => h('a', { href: `#workshop/${k}`, class: k === tab ? 'on' : '' }, l))));
  const el = h('div', { class: 'card' });
  main.append(el);
  if (tab === 'technique') current = new TechniqueDrill(el, { id: db().ws?.tech || pickTechnique(), attempts: 0, picker: true });
  else if (tab === 'sight') current = new SightDrill(el, { count: 0, controls: true });
  else if (tab === 'rhythm') current = new RhythmDrill(el, { pattern: 'p32', attempts: 0, picker: true });
  else viewPieces(el);
  if (tab === 'technique') {
    const d = current;
    const orig = d.render.bind(d);
    d.render = () => { db().ws = { ...(db().ws || {}), tech: d.id }; orig(); };
  }
}

function viewPieces(el) {
  const list = h('div', { class: 'pieces' });
  const stage = h('div');
  const drawList = () => {
    list.innerHTML = '';
    if (!db().pieces.length) list.append(h('p', { class: 'muted' }, 'No pieces yet.'));
    for (const p of db().pieces) {
      const strip = h('div', { class: 'strip' });
      for (let i = 0; i < p.bars; i++) {
        const s = p.barScore?.[i];
        strip.append(h('i', { style: { background: s == null ? '#e9e1d3' : s > 0.9 ? COLORS.ok : s > 0.7 ? COLORS.warn : COLORS.bad }, title: `bar ${i + 1}${s == null ? '' : `: ${Math.round(s * 100)}%`}` }));
      }
      const bpmIn = h('input', { type: 'number', value: p.bpm, min: 20, max: 300, class: 'num', title: 'Full tempo (quarter notes per minute)', onchange: (e) => { p.bpm = +e.target.value || p.bpm; store.save(); } });
      list.append(h('div', { class: 'piece' },
        h('div', { class: 'grow' }, h('b', {}, p.title), h('div', { class: 'muted small' }, `${p.bars} bars · ${p.ts[0]}/${p.ts[1]} · last practised ${p.lastPracticed ? new Date(p.lastPracticed).toLocaleDateString() : 'never'}`), strip),
        h('label', { class: 'small inline' }, bpmIn, ' bpm'),
        h('button', { class: 'btn primary small', onclick: () => open(p) }, 'Practise'),
        h('button', { class: 'btn ghost small', onclick: () => { if (confirm(`Remove “${p.title}” and its practice history?`)) { store.deletePiece(p.id); drawList(); stage.innerHTML = ''; } } }, 'Remove')));
    }
  };
  const open = (p) => {
    teardown();
    const notes = store.getPieceNotes(p.id);
    if (!notes) { toast('That piece’s notes are missing from this browser.'); return; }
    stage.innerHTML = '';
    const w = weakestWindow(p, 2);
    current = new PieceDrill(stage, { piece: p, notes, mode: w ? 'drill' : 'run', bars: w ? [w.a, w.b] : null });
    stage.scrollIntoView({ behavior: 'smooth' });
  };
  el.append(h('h3', {}, 'Your pieces'), list, importBox(() => drawList()), stage);
  drawList();
}

// ------------------------------------------------------------- progress
function dayKey(t) { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function perDay(rows, f, agg = median) {
  const m = new Map();
  for (const r of rows) { const k = dayKey(r.at); if (!m.has(k)) m.set(k, []); const v = f(r); if (v != null && !isNaN(v)) m.get(k).push(v); }
  return [...m].filter(([, v]) => v.length).map(([k, v]) => ({ x: new Date(k + 'T12:00').getTime(), y: agg(v) })).sort((a, b) => a.x - b.x);
}

function viewProgress() {
  const d = db();
  const A = d.attempts;
  main.append(h('h2', {}, 'Progress'));
  const total = Object.values(d.day).reduce((a, b) => a + b, 0) / 60;
  const days = Object.keys(d.day).length;
  main.append(h('div', { class: 'stats wide' },
    h('div', { class: 'stat' }, h('div', { class: 'v' }, `${Math.round(total)} min`), h('div', { class: 'l' }, `measured practice over ${days} day${days === 1 ? '' : 's'}`)),
    h('div', { class: 'stat' }, h('div', { class: 'v' }, String(A.length)), h('div', { class: 'l' }, 'attempts logged')),
    h('div', { class: 'stat' }, h('div', { class: 'v' }, `Level ${sightStair().v}`), h('div', { class: 'l' }, 'sight-reading'))));

  // Technique threshold map
  const card = h('div', { class: 'card' }, h('h3', {}, 'Technique thresholds'),
    h('p', { class: 'muted small' }, 'Notes per second you play cleanly about 70% of the time (blank until the staircase has turned around twice). Darker is faster.'));
  const cols = [['major', 'R', 'Scale RH'], ['major', 'L', 'Scale LH'], ['major', 'B', 'Scale HT'], ['arpmaj', 'R', 'Arp RH'], ['arpmaj', 'L', 'Arp LH']];
  const tbl = h('table', { class: 'map' }, h('tr', {}, h('th', {}, 'Major'), cols.map((c) => h('th', {}, c[2]))));
  const maxT = Math.max(4, ...Object.values(d.items).map((s) => store.threshold(s) || 0));
  for (const k of T.MAJOR_KEYS) {
    tbl.append(h('tr', {}, h('th', {}, T.pretty(k)), cols.map(([ty, hd]) => {
      const s = d.items[T.techId(ty, k, hd)];
      const th = store.threshold(s);
      const a = th ? 0.12 + 0.75 * (th / maxT) : 0;
      return h('td', { style: { background: th ? `rgba(47,109,179,${a.toFixed(2)})` : s ? '#f3ede2' : '', color: a > 0.5 ? '#fff' : '' }, title: s ? `${s.n} attempts, now ${s.v.toFixed(1)} n/s` : '' }, th ? th.toFixed(1) : s ? '·' : '');
    })));
  }
  card.append(tbl);
  const minors = T.MINOR_KEYS.filter((k) => d.items[T.techId('hminor', k, 'R')] || d.items[T.techId('hminor', k, 'L')]);
  if (minors.length) card.append(h('p', { class: 'small' }, 'Harmonic minor: ', minors.map((k) => `${T.pretty(k)} ${['R', 'L'].map((hd) => store.threshold(d.items[T.techId('hminor', k, hd)])?.toFixed(1) || '–').join('/')}`).join(' · ')));
  main.append(card);

  const chart = (title, note, series, opts) => {
    const c = h('canvas', { class: 'chart' });
    const box = h('div', { class: 'card chartcard' }, h('h3', {}, title), note ? h('p', { class: 'muted small' }, note) : null, c,
      series.length > 1 ? h('div', { class: 'legend' }, series.map((s) => h('span', {}, h('i', { style: { background: s.color } }), s.name))) : null);
    grid.append(box);
    requestAnimationFrame(() => lineChart(c, series, opts));
  };
  const grid = h('div', { class: 'charts' });
  main.append(grid);
  const tech = A.filter((a) => a.m === 'tech');
  chart('Evenness in technique', 'Daily median timing scatter, as % of the note spacing. Lower is more even.',
    [{ name: 'evenness', color: COLORS.R, pts: perDay(tech, (a) => a.sdp) }], { yLabel: '% of spacing', yMin: 0 });
  chart('Speed you attempt', 'Daily best clean notes/s in any scale or arpeggio.',
    [{ name: 'clean n/s', color: COLORS.ok, pts: perDay(tech.filter((a) => a.pass), (a) => a.nps, (v) => Math.max(...v)) }], { yLabel: 'notes/s', yMin: 0 });
  chart('Sight-reading', 'Daily highest level read cleanly with the click.',
    [{ name: 'level', color: COLORS.accent, pts: perDay(A.filter((a) => a.m === 'sight' && a.pass && a.mode !== 'wait'), (a) => a.level, (v) => Math.max(...v)) }], { yLabel: 'level', yMin: 0 });
  chart('Rhythm', 'Daily median scatter in the rhythm warm-ups (ms).',
    [{ name: 'scatter', color: COLORS.L, pts: perDay(A.filter((a) => a.m === 'rhythm'), (a) => a.sd) }], { yLabel: 'ms', yMin: 0 });
  const mins = Object.entries(d.day).map(([k, v]) => ({ x: new Date(k + 'T12:00').getTime(), y: v / 60 })).sort((a, b) => a.x - b.x);
  chart('Minutes per day', null, [{ name: 'minutes', color: COLORS.muted, pts: mins }], { yLabel: 'min', yMin: 0 });
}

// ------------------------------------------------------------- settings
function viewSettings() {
  const s = db().settings;
  const set = (k, v) => { s[k] = v; store.save(); applySettings(); };
  const row = (label, ctl, hint) => h('div', { class: 'set' }, h('label', {}, label), ctl, hint ? h('div', { class: 'muted small' }, hint) : null);
  const devSel = h('select', { onchange: (e) => { selectDevice(e.target.value); set('midiIn', e.target.value); } },
    h('option', { value: 'all' }, 'All inputs'), midiState.devices.map((dv) => h('option', { value: dv.id, selected: s.midiIn === dv.id }, dv.name)));
  const last = h('span', { class: 'muted' }, 'Play a key…');
  const off = onInput((ev) => { if (ev.type === 'on') last.textContent = `${T.midiName(ev.note)} · velocity ${ev.vel}`; else if (ev.type === 'pedal') last.textContent = `Pedal ${ev.down ? 'down' : 'up'}`; });
  current = { destroy: off };
  const range = (k, min, max, step) => h('input', { type: 'range', min, max, step, value: s[k], oninput: (e) => set(k, +e.target.value) });
  const num = (k, min, max) => h('input', { type: 'number', class: 'num', min, max, value: s[k], onchange: (e) => set(k, +e.target.value) });
  const chk = (k) => h('input', { type: 'checkbox', checked: !!s[k], onchange: (e) => set(k, e.target.checked) });
  const fileIn = h('input', { type: 'file', accept: '.json', hidden: true, onchange: async (e) => {
    try { store.importAll(await e.target.files[0].text()); toast('Imported.'); show(); } catch (err) { toast(err.message); }
  } });
  main.append(h('h2', {}, 'Settings'),
    h('div', { class: 'card' }, h('h3', {}, 'Keyboard'),
      row('MIDI input', devSel, midiState.status === 'ok' ? null : midiState.status),
      row('Test', last),
      row('Sound from this computer', chk('synth'), 'Turn off if your keyboard makes its own sound.'),
      row('Piano volume', range('synthVol', 0, 1, 0.05)),
      row('Click volume', range('clickVol', 0, 1, 0.05)),
      row('Start attempts with a pedal tap', chk('pedalStart')),
      row('Computer keys as a keyboard', chk('kbd'), 'A W S E D F T G Y H U J K = one octave from C; Z/X shift octave; Shift = pedal. For trying things away from the piano.'),
      row('Latency correction (ms)', num('latencyMs', -100, 200), 'Subtracted from every MIDI time. Leave at 0 unless your setup adds known delay.')),
    h('div', { class: 'card' }, h('h3', {}, 'Pass criteria'),
      h('p', { class: 'muted small' }, 'An attempt passes when every note is right and the timing scatter (after removing steady lead/lag and drift) is under this share of the note spacing. Tighter makes the thresholds lower and more honest.'),
      row('Scales, arpeggios, rhythm (%)', num('tolTech', 3, 30)),
      row('Pieces (%)', num('tolPiece', 5, 40)),
      row('Sight-reading (% of a beat)', num('tolSight', 5, 40))),
    h('div', { class: 'card' }, h('h3', {}, 'Your data'),
      h('p', { class: 'muted small' }, 'Everything is stored in this browser on this computer. Export to move it or keep a backup.'),
      h('div', { class: 'row' },
        h('button', { class: 'btn', onclick: () => {
          const blob = new Blob([store.exportAll()], { type: 'application/json' });
          const a = h('a', { href: URL.createObjectURL(blob), download: `pianono-${store.today()}.json` });
          document.body.append(a); a.click(); a.remove();
        } }, 'Export'),
        h('button', { class: 'btn', onclick: () => fileIn.click() }, 'Import'), fileIn,
        h('button', { class: 'btn ghost', onclick: () => { if (confirm('Erase all Pianono history, pieces and settings in this browser?')) { store.resetAll(); applySettings(); show(); } } }, 'Erase everything'))));
}

show();
