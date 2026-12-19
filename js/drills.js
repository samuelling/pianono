// The four drills. Each mounts into an element, runs attempts, logs results,
// and calls onAttempt / onDone so the guided session can follow along.
import { h, Keyboard, devPlot, COLORS } from './ui.js';
import * as store from './store.js';
import { timedRun, waitRun, abortRun } from './runner.js';
import { measure, passes, diagnose, fmt, median, mean, sd } from './analysis.js';
import * as T from './theory.js';
import { generate, LEVELS, MAX_LEVEL } from './sight.js';
import { renderExercise } from './notation.js';
import { Roll } from './roll.js';
import { barOf, barRange } from './pieces.js';
import { onInput } from './input.js';
import * as audio from './audio.js';

// ------------------------------------------------------------ shared bits
export const primary = { fn: null };
export function setPrimary(fn) { primary.fn = fn; }

function trackKeyboard(kb, colorFor) {
  return onInput((ev) => {
    if (ev.type === 'on') kb.press(ev.note, colorFor ? colorFor(ev.note) : '#9cc3ee');
    else if (ev.type === 'off') kb.release(ev.note);
  });
}

function countdown() {
  const el = h('div', { class: 'count' });
  return {
    el,
    tick(beat) {
      if (beat < 0) { el.textContent = String(Math.ceil(-beat)); el.classList.add('on'); } else { el.textContent = ''; el.classList.remove('on'); }
    },
    clear() { el.textContent = ''; el.classList.remove('on'); },
  };
}

function stat(label, value, hint) {
  return h('div', { class: 'stat' }, h('div', { class: 'v' }, value), h('div', { class: 'l' }, label), hint ? h('div', { class: 'hint' }, hint) : null);
}

function startButton(label, fn) {
  return h('button', { class: 'btn primary', onclick: fn }, label, h('span', { class: 'kbdhint' }, 'space · or tap pedal'));
}

const sign = (x, d = 0) => {
  if (isNaN(x)) return '–';
  if (Math.abs(x) < 0.5 * 10 ** -d) return (0).toFixed(d);
  return (x > 0 ? '+' : '−') + Math.abs(x).toFixed(d);
};
const driftWord = (r) => (Math.abs(r) < 0.5 ? 'steady' : r > 0 ? 'rushing' : 'dragging');

function moveText(mv, unit) {
  if (!mv) return '';
  if (mv.move > 0) return `Two in a row: up to ${unit(mv.after)}.`;
  if (mv.move < 0) return `Down to ${unit(mv.after)}.`;
  return 'One more clean one to move up.';
}

// ============================================================ TECHNIQUE
export function techStair(id) {
  const { type, hands } = T.parseTechId(id);
  const start = T.TECH_TYPES[type].kind === 'arp' ? 1.8 : hands === 'B' ? 1.6 : 2.0;
  return store.stair(id, { v: start, min: 0.8, max: 16 });
}

export class TechniqueDrill {
  constructor(el, { id, attempts = 8, onAttempt, onDone, picker = false }) {
    Object.assign(this, { el, id, attempts, onAttempt, onDone, picker });
    this.done = 0;
    this.results = [];
    this.sub = store.db().settings.subdivision || 2;
    this.render();
  }
  get stair() { return techStair(this.id); }
  bpmFor(nps) { return Math.round((nps * 60) / this.sub); }
  tempoText(nps) { return `${this.bpmFor(nps)} bpm (${nps.toFixed(1)} notes/s)`; }
  render() {
    const { el } = this;
    el.innerHTML = '';
    const { type, key, hands } = T.parseTechId(this.id);
    this.ex = T.buildTechnique(type, key, hands, this.sub);
    const s = this.stair;
    const thr = store.threshold(s);
    this.head = h('div', { class: 'drill-head' },
      h('h3', {}, T.techLabel(this.id)),
      h('div', { class: 'sub' },
        `Two octaves up and down in ${this.sub === 2 ? 'eighths' : this.sub === 3 ? 'triplets' : this.sub === 4 ? 'sixteenths' : 'quarters'} with a one-bar count-in. Now at ${this.tempoText(s.v)}. `,
        thr ? h('b', {}, `Your threshold: ${thr.toFixed(1)} notes/s.`) : 'Your threshold appears after a few ups and downs.'));
    if (this.picker) this.head.append(this.pickerEl());
    this.cd = countdown();
    this.kb = new Keyboard();
    const lows = this.ex.events.map((e) => e.p);
    this.kb.fitTo(lows, 3);
    const marks = new Map();
    // Finger numbers for the first octave going up (enough to show the pattern).
    for (const e of this.ex.events) {
      if (e.idx > 7 && T.TECH_TYPES[type].kind === 'scale') continue;
      if (e.idx > 3 && T.TECH_TYPES[type].kind === 'arp') continue;
      const mk = { label: e.finger ?? '', color: e.hand === 'L' ? COLORS.L : COLORS.R };
      const cur = marks.get(e.p);
      marks.set(e.p, cur ? [].concat(cur, mk) : mk);
    }
    this.kb.setMarks(marks);
    const set = new Set(lows);
    if (this.off) this.off();
    this.off = trackKeyboard(this.kb, (n) => (set.has(n) ? '#9fd3b0' : '#f2a7a0'));
    const tempoCtl = h('div', { class: 'tempo' },
      h('button', { class: 'btn small', title: 'Slower', onclick: () => { this.stair.v = Math.max(0.8, Math.round(this.stair.v / 1.05 * 10) / 10); store.save(); this.render(); } }, '−'),
      h('span', {}, `${this.bpmFor(s.v)} bpm`),
      h('button', { class: 'btn small', title: 'Faster', onclick: () => { this.stair.v = Math.min(16, Math.round(this.stair.v * 1.05 * 10) / 10); store.save(); this.render(); } }, '+'),
      h('select', { onchange: (e) => { this.sub = +e.target.value; store.db().settings.subdivision = this.sub; store.save(); this.render(); } },
        [1, 2, 3, 4].map((v) => h('option', { value: v, selected: v === this.sub }, ['quarters', 'eighths', 'triplets', 'sixteenths'][v - 1]))));
    this.go = startButton('Start', () => this.start());
    this.counter = h('span', { class: 'muted' }, !this.attempts ? '' : this.done >= this.attempts ? `${this.done} attempts done` : `Attempt ${this.done + 1} of ${this.attempts}`);
    this.result = h('div', { class: 'result' }, this.lastResult || '');
    el.append(this.head, h('div', { class: 'row' }, this.go, tempoCtl, this.counter), h('div', { class: 'stage' }, this.cd.el, this.kb.canvas), this.result);
    if (!this.ex.fingered) el.append(h('p', { class: 'muted small' }, 'No fingering is shown for this one; timing and evenness are still measured.'));
    this.kb.draw();
    setPrimary(() => this.start());
  }
  pickerEl() {
    const { type, key, hands } = T.parseTechId(this.id);
    const sel = (opts, cur, fn) => h('select', { onchange: (e) => fn(e.target.value) }, opts.map(([v, l]) => h('option', { value: v, selected: v === cur }, l)));
    const change = (t, k, hd) => { this.id = T.techId(t, k, hd); this.lastResult = null; this.render(); };
    return h('div', { class: 'row picker' },
      sel(Object.entries(T.TECH_TYPES).map(([k, v]) => [k, v.label]), type, (v) => change(v, T.TECH_TYPES[v].keys[0], hands)),
      sel(T.TECH_TYPES[type].keys.map((k) => [k, T.pretty(k)]), key, (v) => change(type, v, hands)),
      sel([['R', 'Right hand'], ['L', 'Left hand'], ['B', 'Hands together']], hands, (v) => change(type, key, v)));
  }
  async start() {
    if (this.running) return;
    this.running = true;
    this.go.disabled = true;
    const s = this.stair;
    const bpm = (s.v * 60) / this.sub;
    const tStart = performance.now();
    const r = await timedRun({ events: this.ex.events, bpm, bar: 4, lengthBeats: this.ex.lengthBeats, onTick: (b) => this.cd.tick(b) });
    this.cd.clear();
    this.running = false;
    this.go.disabled = false;
    if (r.aborted) { this.result.textContent = 'Stopped.'; return; }
    if (!r.played.length) { this.result.innerHTML = ''; this.result.append(h('p', {}, 'Nothing came in from the keyboard. Check the MIDI light at the top.')); return; }
    const tol = store.db().settings.tolTech;
    const kind = T.TECH_TYPES[T.parseTechId(this.id).type].kind;
    const m = measure(r.expected, r.played, { kind });
    const pass = passes(m, tol);
    const before = s.v;
    const mv = store.stairUpdate(s, pass);
    store.addPractice((performance.now() - tStart) / 1000);
    store.logAttempt({ m: 'tech', id: this.id, nps: before, pass, acc: m.acc, sd: m.sdMs, sdp: m.sdPct, bias: m.bias, rush: m.rushPct, vcv: m.velCV, cross: m.crossMs, leg: m.legatoMs, sync: m.handSyncSd });
    this.done++;
    this.results.push({ m, pass, nps: before });
    this.showResult(m, pass, mv, before, tol);
    if (this.onAttempt) this.onAttempt({ m, pass, nps: before });
    if (this.attempts && this.done >= this.attempts && this.onDone) this.onDone(this.summary());
  }
  showResult(m, pass, mv, before, tol) {
    const box = h('div', {},
      h('div', { class: 'verdict ' + (pass ? 'pass' : 'fail') }, pass ? '✓ Clean' : '✗ Not yet', h('span', {}, ' at ' + this.tempoText(before) + '. ' + moveText(mv, (v) => `${this.bpmFor(v)} bpm`))),
      h('p', { class: 'diag' }, diagnose(m, tol)),
      h('div', { class: 'stats' },
        stat('notes', `${m.hit}/${m.n}`, m.extras ? `${m.extras} extra` : null),
        stat('evenness', `±${fmt(m.sdMs)} ms`, `${fmt(m.sdPct)}% of spacing`),
        stat('ahead / behind', `${sign(m.bias)} ms`, m.bias < 0 ? 'ahead of the click' : 'behind the click'),
        stat('drift', `${sign(m.rushPct, 1)}%`, driftWord(m.rushPct)),
        stat('velocity spread', `${fmt(m.velCV)}%`, 'CV across notes'),
        !isNaN(m.crossMs) ? stat('thumb crossings', `${sign(m.crossMs)} ms`, 'extra gap at crossings') : null,
        !isNaN(m.legatoMs) ? stat('legato', `${sign(m.legatoMs)} ms`, m.legatoMs >= 0 ? 'overlap' : 'gap between notes') : null,
        !isNaN(m.handLagMs) ? stat('hands', `L ${sign(m.handLagMs)} ms`, `±${fmt(m.handSyncSd)} ms split`) : null),
      h('canvas', { class: 'devplot' }),
      h('p', { class: 'muted small' }, 'Each dot is a note: height is how far it sat off an even line (after taking out steady lead or lag and gradual drift); size is velocity; ringed dots are thumb notes; green band is the pass zone.'));
    this.lastResult = box;
    this.render();
    devPlot(box.querySelector('canvas'), m, { tolPct: tol });
  }
  summary() {
    const ok = this.results.filter((r) => r.pass).length;
    const best = Math.max(0, ...this.results.filter((r) => r.pass).map((r) => r.nps));
    return { id: this.id, attempts: this.results.length, passes: ok, bestNps: best, threshold: store.threshold(this.stair), sd: median(this.results.map((r) => r.m.sdPct).filter((x) => !isNaN(x))) };
  }
  destroy() { abortRun(); if (this.off) this.off(); }
}

// ============================================================ SIGHT-READING
export function sightStair() { return store.stair('sight', { v: 1, min: 1, max: MAX_LEVEL, discrete: true }); }

export class SightDrill {
  constructor(el, { count = 4, onAttempt, onDone, mode = 'timed', controls = false }) {
    Object.assign(this, { el, count, onAttempt, onDone, mode, controls });
    this.done = 0;
    this.results = [];
    this.tempoScale = store.db().settings.sightTempo || 1;
    this.newExercise();
  }
  newExercise() {
    this.level = this.forceLevel || sightStair().v;
    this.ex = generate(this.level, (Math.random() * 1e9) | 0);
    this.colors = new Map();
    this.render();
  }
  render() {
    const { el, ex } = this;
    el.innerHTML = '';
    const L = LEVELS[ex.level];
    const bpm = Math.round(ex.bpm * this.tempoScale);
    this.head = h('div', { class: 'drill-head' },
      h('h3', {}, `Level ${ex.level}: ${L.name}`),
      h('div', { class: 'sub' }, `${T.pretty(ex.key)} major, ${ex.ts[0]}/4, ${bpm} bpm. ${this.mode === 'timed' ? 'Play it once with the click, no stopping. Keep going through mistakes.' : 'Wait mode: the music waits for the right notes. Speed is measured, not imposed.'}`));
    const ctl = h('div', { class: 'row' },
      startButton(this.mode === 'timed' ? 'Start' : 'Begin', () => this.start()),
      h('button', { class: 'btn', onclick: () => this.newExercise() }, 'New exercise'),
      this.controls ? h('select', { onchange: (e) => { this.mode = e.target.value; this.render(); } },
        h('option', { value: 'timed', selected: this.mode === 'timed' }, 'With click'),
        h('option', { value: 'wait', selected: this.mode === 'wait' }, 'Wait mode')) : null,
      this.controls ? h('select', { onchange: (e) => { this.forceLevel = +e.target.value || null; this.newExercise(); } },
        h('option', { value: 0 }, `Level: auto (${sightStair().v})`),
        LEVELS.slice(1).map((l, i) => h('option', { value: i + 1, selected: this.forceLevel === i + 1 }, `${i + 1}. ${l.name}`))) : null,
      this.controls ? h('label', { class: 'small' }, 'tempo ',
        h('select', { onchange: (e) => { this.tempoScale = +e.target.value; store.db().settings.sightTempo = this.tempoScale; store.save(); this.render(); } },
          [0.75, 0.85, 1, 1.15, 1.3].map((v) => h('option', { value: v, selected: v === this.tempoScale }, `${Math.round(v * 100)}%`)))) : null,
      h('span', { class: 'muted' }, this.count ? `Exercise ${Math.min(this.done + 1, this.count)} of ${this.count}` : ''));
    this.cd = countdown();
    this.scoreEl = h('div', { class: 'score' });
    this.ph = h('div', { class: 'playhead' });
    this.result = h('div', { class: 'result' }, this.lastResult || '');
    el.append(this.head, ctl, h('div', { class: 'stage score-wrap' }, this.cd.el, this.scoreEl, this.ph), this.result);
    requestAnimationFrame(() => { this.eng = renderExercise(this.scoreEl, ex, this.colors); });
    setPrimary(() => this.start());
  }
  async start() {
    if (this.running) return;
    this.running = true;
    const tStart = performance.now();
    if (this.mode === 'wait') return this.startWait(tStart);
    const bpm = this.ex.bpm * this.tempoScale;
    const ph = this.ph;
    const r = await timedRun({ events: this.ex.events, bpm, bar: this.ex.barLen, lengthBeats: this.ex.lengthBeats, onTick: (b) => {
      this.cd.tick(b);
      if (b >= 0 && this.eng) { ph.style.display = 'block'; ph.style.left = this.eng.xAt(b) + 'px'; ph.style.height = this.eng.height + 'px'; }
    } });
    ph.style.display = 'none';
    this.cd.clear();
    this.running = false;
    if (r.aborted) return;
    const tol = store.db().settings.tolSight;
    const m = measure(r.expected, r.played, { ioi: r.msPerBeat });
    // colour each written note by how it went
    const worst = new Map();
    const rank = { ok: 0, late: 1, miss: 2 };
    for (const x of m.matches) {
      const st = !x.pl ? 'miss' : Math.abs(x.res) > (tol / 100) * r.msPerBeat * 1.5 ? 'late' : 'ok';
      const k = x.e.tok;
      if (!worst.has(k) || rank[st] > rank[worst.get(k)]) worst.set(k, st);
    }
    this.colors = new Map([...worst].map(([k, st]) => [k, st === 'ok' ? COLORS.ok : st === 'late' ? COLORS.warn : COLORS.bad]));
    const pass = m.acc >= 0.9 && m.extras <= 2 && (isNaN(m.sdPct) || m.sdPct <= tol);
    const st = sightStair();
    const mv = this.forceLevel ? null : store.stairUpdate(st, pass);
    store.addPractice((performance.now() - tStart) / 1000);
    store.logAttempt({ m: 'sight', level: this.ex.level, pass, acc: m.acc, sd: m.sdMs, sdp: m.sdPct, extras: m.extras, mode: 'timed' });
    this.done++;
    this.results.push({ pass, acc: m.acc, level: this.ex.level });
    const box = h('div', {},
      h('div', { class: 'verdict ' + (pass ? 'pass' : 'fail') }, pass ? '✓ Read it' : '✗ Not yet', h('span', {}, ` at level ${this.ex.level}. ` + (mv ? moveText(mv, (v) => `level ${v}`) : ''))),
      h('div', { class: 'stats' },
        stat('notes right', `${m.hit}/${m.n}`, m.extras ? `${m.extras} extra` : null),
        stat('in time', `±${fmt(m.sdMs)} ms`, `${fmt(m.sdPct)}% of a beat`),
        stat('ahead / behind', `${sign(m.bias)} ms`)),
      h('p', { class: 'muted small' }, 'Green: right and in time. Amber: right note, off the beat. Red: missed or wrong.'),
      h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: () => this.next() }, this.count && this.done >= this.count ? 'Finish' : 'Next exercise')));
    this.lastResult = box;
    this.render();
    setPrimary(() => this.next());
    if (this.onAttempt) this.onAttempt({ pass, m });
  }
  next() {
    this.lastResult = null;
    if (this.count && this.done >= this.count) { if (this.onDone) this.onDone(this.summary()); return; }
    this.newExercise();
  }
  async startWait(tStart) {
    const groupsMap = new Map();
    for (const e of this.ex.events) {
      const k = e.beat.toFixed(3);
      if (!groupsMap.has(k)) groupsMap.set(k, { beat: e.beat, pitches: [], toks: new Set() });
      const g = groupsMap.get(k);
      g.pitches.push(e.p); g.toks.add(e.tok);
    }
    const groups = [...groupsMap.values()].sort((a, b) => a.beat - b.beat);
    const paint = (i) => {
      this.colors = new Map();
      groups.forEach((g, j) => g.toks.forEach((t) => { if (j < i) this.colors.set(t, COLORS.ok); else if (j === i) this.colors.set(t, COLORS.R); }));
      this.eng = renderExercise(this.scoreEl, this.ex, this.colors);
    };
    paint(0);
    let wrongs = 0;
    const r = await waitRun({ groups, onAdvance: (i) => paint(i), onWrong: () => { wrongs++; audio.blip(false); } });
    this.running = false;
    if (r.aborted) return;
    const ms = r.perGroup.slice(1).map((x) => x.ms);
    const med = median(ms);
    store.addPractice((performance.now() - tStart) / 1000);
    store.logAttempt({ m: 'sight', level: this.ex.level, mode: 'wait', wrong: wrongs, msPerGroup: med });
    this.done++;
    this.results.push({ pass: wrongs <= 1, level: this.ex.level });
    const box = h('div', {},
      h('div', { class: 'verdict ' + (wrongs <= 1 ? 'pass' : 'fail') }, `${wrongs} wrong key${wrongs === 1 ? '' : 's'}`),
      h('div', { class: 'stats' }, stat('per note or chord', `${fmt(med / 1000, 2)} s`, 'median reading time'), stat('wrong keys', String(wrongs))),
      h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: () => this.next() }, 'Next exercise')));
    this.lastResult = box;
    this.result.innerHTML = '';
    this.result.append(box);
    setPrimary(() => this.next());
  }
  summary() {
    return { count: this.results.length, passes: this.results.filter((r) => r.pass).length, level: sightStair().v, startLevel: this.results[0]?.level };
  }
  destroy() { abortRun(); }
}

// ============================================================ RHYTHM
export const RHYTHMS = [
  { id: 'q', name: 'Quarter notes', bpm: 80, bar: 4, R: [0, 1, 2, 3] },
  { id: 'e', name: 'Eighth notes', bpm: 80, bar: 4, R: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5] },
  { id: 'dq', name: 'Dotted quarter, eighth', bpm: 80, bar: 4, R: [0, 1.5, 2, 3.5] },
  { id: 'sync', name: 'Syncopation: eighth, quarter, eighth', bpm: 76, bar: 4, R: [0, 0.5, 1.5, 2, 2.5, 3.5] },
  { id: 'trip', name: 'Triplets', bpm: 70, bar: 4, R: [0, 1, 2, 3].flatMap((b) => [b, b + 1 / 3, b + 2 / 3]) },
  { id: 's16', name: 'Sixteenths', bpm: 60, bar: 4, R: [0, 1, 2, 3].flatMap((b) => [b, b + 0.25, b + 0.5, b + 0.75]) },
  { id: 'p32', name: '3 against 2 (RH 3, LH 2)', bpm: 54, bar: 4, R: [0, 2 / 3, 4 / 3, 2, 8 / 3, 10 / 3], L: [0, 1, 2, 3], hands: true },
  { id: 'p43', name: '4 against 3 (RH 4, LH 3)', bpm: 46, bar: 3, R: [0, 0.75, 1.5, 2.25], L: [0, 1, 2], hands: true },
];

export class RhythmDrill {
  constructor(el, { pattern = 'q', attempts = 2, onAttempt, onDone, picker = false }) {
    Object.assign(this, { el, pattern, attempts, onAttempt, onDone, picker });
    this.done = 0;
    this.results = [];
    this.render();
  }
  get P() { return RHYTHMS.find((r) => r.id === this.pattern) || RHYTHMS[0]; }
  events() {
    const P = this.P;
    const ev = [];
    for (let bar = 0; bar < 2; bar++) {
      for (const b of P.R) ev.push({ beat: bar * P.bar + b, p: 1, hand: 'R' });
      for (const b of P.L || []) ev.push({ beat: bar * P.bar + b, p: 0, hand: 'L' });
    }
    return ev.sort((a, b) => a.beat - b.beat);
  }
  render() {
    const P = this.P;
    this.el.innerHTML = '';
    this.head = h('div', { class: 'drill-head' }, h('h3', {}, P.name),
      h('div', { class: 'sub' }, P.hands ? 'Two bars after a one-bar count-in. Right hand: any key at or above middle C. Left hand: any key below it.' : 'Two bars after a one-bar count-in. Any key works.'));
    if (this.picker) this.head.append(h('div', { class: 'row picker' }, h('select', { onchange: (e) => { this.pattern = e.target.value; this.lastResult = null; this.render(); } },
      RHYTHMS.map((r) => h('option', { value: r.id, selected: r.id === this.pattern }, r.name)))));
    this.cd = countdown();
    this.canvas = h('canvas', { class: 'timeline' });
    this.result = h('div', { class: 'result' }, this.lastResult || '');
    this.el.append(this.head, h('div', { class: 'row' }, startButton('Start', () => this.start()), h('span', { class: 'muted' }, `${P.bpm} bpm`)),
      h('div', { class: 'stage' }, this.cd.el, this.canvas), this.result);
    requestAnimationFrame(() => this.drawTimeline(null));
    setPrimary(() => this.start());
  }
  drawTimeline(res, playhead) {
    const c = this.canvas;
    const dpr = window.devicePixelRatio || 1;
    const w = c.clientWidth || 600, H = this.P.hands ? 120 : 80;
    c.style.height = H + 'px'; c.width = w * dpr; c.height = H * dpr;
    const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const P = this.P, total = P.bar * 2, pad = 16;
    const X = (b) => pad + (b / total) * (w - 2 * pad);
    const rows = P.hands ? ['R', 'L'] : ['R'];
    const rowY = (hd) => (rows.indexOf(hd) + 0.5) * ((H - 14) / rows.length);
    g.clearRect(0, 0, w, H);
    for (let b = 0; b <= total; b++) {
      g.strokeStyle = b % P.bar === 0 ? '#bfb19c' : '#e5dccd';
      g.beginPath(); g.moveTo(X(b), 0); g.lineTo(X(b), H - 14); g.stroke();
    }
    for (const e of this.events()) {
      g.fillStyle = e.hand === 'L' ? COLORS.L : COLORS.R;
      g.globalAlpha = 0.35;
      g.fillRect(X(e.beat) - 1.5, rowY(e.hand) - 12, 3, 24);
      g.globalAlpha = 1;
    }
    if (res) {
      const msPerBeat = 60000 / P.bpm;
      for (const x of res.m.matches) {
        if (!x.pl) { g.fillStyle = COLORS.bad; g.fillText('×', X(x.e.beat) - 3, rowY(x.e.hand) + 4); continue; }
        const b = x.e.beat + x.dev / msPerBeat;
        g.beginPath(); g.arc(X(b), rowY(x.e.hand), 5, 0, Math.PI * 2);
        g.fillStyle = Math.abs(x.dev - res.m.bias) > 0.08 * msPerBeat ? COLORS.warn : x.e.hand === 'L' ? COLORS.L : COLORS.R;
        g.fill();
      }
    }
    if (playhead != null && playhead >= 0) { g.strokeStyle = COLORS.accent; g.beginPath(); g.moveTo(X(playhead), 0); g.lineTo(X(playhead), H - 14); g.stroke(); }
    g.fillStyle = COLORS.muted; g.font = '10px system-ui';
    if (P.hands) { g.fillText('RH', 2, rowY('R') + 3); g.fillText('LH', 2, rowY('L') + 3); }
  }
  async start() {
    if (this.running) return;
    this.running = true;
    const P = this.P;
    const tStart = performance.now();
    const events = this.events();
    const r = await timedRun({ events, bpm: P.bpm, bar: P.bar, lengthBeats: P.bar * 2, onTick: (b) => { this.cd.tick(b); this.drawTimeline(null, b); } });
    this.cd.clear();
    this.running = false;
    if (r.aborted) return;
    // Any key counts: map each played note to its hand's marker pitch.
    const played = r.played.map((n) => ({ ...n, p: P.hands ? (n.p >= 60 ? 1 : 0) : 1 }));
    const m = measure(r.expected, played, {});
    const tol = store.db().settings.tolTech;
    const pass = passes(m, tol, 1);
    store.addPractice((performance.now() - tStart) / 1000);
    store.logAttempt({ m: 'rhythm', id: P.id, pass, acc: m.acc, sd: m.sdMs, sdp: m.sdPct, bias: m.bias, sync: m.handSyncSd });
    this.done++;
    this.results.push({ pass, m });
    this.drawTimeline({ m });
    const handBias = (hd) => mean(m.matches.filter((x) => x.pl && x.e.hand === hd).map((x) => x.dev));
    const box = h('div', {},
      h('div', { class: 'verdict ' + (pass ? 'pass' : 'fail') }, pass ? '✓ Steady' : '✗ Not yet'),
      h('p', { class: 'diag' }, diagnose(m, tol)),
      h('div', { class: 'stats' },
        stat('taps', `${m.hit}/${m.n}`, m.extras ? `${m.extras} extra` : null),
        stat('scatter', `±${fmt(m.sdMs)} ms`, `${fmt(m.sdPct)}% of spacing`),
        stat('ahead / behind', `${sign(m.bias)} ms`, m.bias < 0 ? 'ahead of the click (common: people anticipate it)' : 'behind the click'),
        P.hands ? stat('LH vs RH', `${sign(handBias('L') - handBias('R'))} ms`, 'LH lead (−) or lag (+)') : null));
    this.lastResult = box;
    this.result.innerHTML = ''; this.result.append(box);
    if (this.onAttempt) this.onAttempt({ pass, m });
    if (this.attempts && this.done >= this.attempts && this.onDone) this.onDone(this.summary());
  }
  summary() {
    return { pattern: this.pattern, name: this.P.name, attempts: this.results.length, sd: median(this.results.map((r) => r.m.sdMs)), bias: median(this.results.map((r) => r.m.bias)) };
  }
  destroy() { abortRun(); }
}

// ============================================================ PIECES
export function weakestWindow(meta, len = 2) {
  const sc = meta.barScore || {};
  const n = meta.bars;
  let best = null;
  for (let i = 0; i + len <= n; i++) {
    const vals = [];
    for (let j = i; j < i + len; j++) if (sc[j] != null) vals.push(sc[j]);
    if (!vals.length) continue;
    const v = mean(vals);
    if (!best || v < best.v) best = { a: i, b: i + len - 1, v };
  }
  return best;
}

export class PieceDrill {
  constructor(el, { piece, notes, mode = 'run', bars = null, hands = 'B', attempts = 0, onAttempt, onDone }) {
    Object.assign(this, { el, meta: piece, piece: notes, mode, hands, attempts, onAttempt, onDone });
    this.range = bars || [0, Math.min(notes.bars.length - 1, 7)];
    this.done = 0;
    this.results = [];
    this.render();
  }
  stairId() { return `piece:${this.meta.id}:${this.range[0]}-${this.range[1]}:${this.hands}`; }
  get stair() { return store.stair(this.stairId(), { v: this.meta.lastPct || 60, min: 25, max: 150, step: 0.08 }); }
  pct() { return this.mode === 'drill' ? this.stair.v : (this.manualPct || this.meta.lastPct || 70); }
  subset() {
    const [a, b] = barRange(this.piece, this.range[0], this.range[1]);
    const idx = [];
    this.piece.notes.forEach((n, i) => { if (n.on >= a - 1e-6 && n.on < b - 1e-6 && (this.hands === 'B' || n.hand === this.hands)) idx.push(i); });
    return { a, b, idx };
  }
  render() {
    const { el, meta, piece } = this;
    el.innerHTML = '';
    const nb = piece.bars.length;
    const barSel = (v, fn) => h('select', { onchange: (e) => fn(+e.target.value) }, piece.bars.map((_, i) => h('option', { value: i, selected: i === v }, `bar ${i + 1}`)));
    const bpm = Math.round((meta.bpm * this.pct()) / 100);
    this.head = h('div', { class: 'drill-head' },
      h('h3', {}, meta.title),
      h('div', { class: 'sub' },
        this.mode === 'run' ? 'Play-through with the click. Every bar gets a score; the weakest ones become drills.'
          : this.mode === 'drill' ? `Drill: bars ${this.range[0] + 1}–${this.range[1] + 1}. Two clean in a row speeds it up 8%, one slip slows it down.`
            : 'Wait mode: no click, the roll waits for the right notes. Good for learning the notes before timing them.'));
    const ctl = h('div', { class: 'row' },
      startButton(this.mode === 'wait' ? 'Begin' : 'Start', () => this.start()),
      h('select', { onchange: (e) => { this.mode = e.target.value; this.lastResult = null; this.render(); } },
        h('option', { value: 'run', selected: this.mode === 'run' }, 'Play-through'),
        h('option', { value: 'drill', selected: this.mode === 'drill' }, 'Drill (tempo staircase)'),
        h('option', { value: 'wait', selected: this.mode === 'wait' }, 'Wait mode')),
      barSel(this.range[0], (v) => { this.range = [v, Math.max(v, this.range[1])]; this.lastResult = null; this.render(); }), '–',
      barSel(this.range[1], (v) => { this.range = [Math.min(v, this.range[0]), v]; this.lastResult = null; this.render(); }),
      h('select', { onchange: (e) => { this.hands = e.target.value; this.lastResult = null; this.render(); } },
        [['B', 'Both hands'], ['R', 'Right hand'], ['L', 'Left hand']].map(([v, l]) => h('option', { value: v, selected: v === this.hands }, l))),
      this.mode !== 'wait' ? h('span', { class: 'tempo' },
        this.mode === 'run' ? h('button', { class: 'btn small', onclick: () => { this.manualPct = Math.max(25, this.pct() - 5); this.render(); } }, '−') : null,
        h('span', {}, `${Math.round(this.pct())}% · ${bpm} bpm`),
        this.mode === 'run' ? h('button', { class: 'btn small', onclick: () => { this.manualPct = Math.min(150, this.pct() + 5); this.render(); } }, '+') : null) : null,
      h('span', { class: 'muted' }, `${nb} bars`));
    this.roll = new Roll(piece);
    this.roll.hands = this.hands;
    this.roll.barScore = meta.barScore;
    const { a, b } = this.subset();
    this.roll.window = [a, b];
    const span = Math.max(8, Math.min(24, (b - a) + 1));
    this.roll.view = [a - 0.5, a - 0.5 + span];
    this.cd = countdown();
    this.kb = new Keyboard(36, 96, 90);
    const ps = this.subset().idx.map((i) => piece.notes[i].p);
    if (ps.length) this.kb.fitTo(ps, 4);
    if (this.off) this.off();
    if (this.liveOff) this.liveOff();
    this.off = trackKeyboard(this.kb);
    this.liveOff = onInput((ev) => this.onLive(ev));
    this.result = h('div', { class: 'result' }, this.lastResult || '');
    el.append(this.head, ctl, h('div', { class: 'stage' }, this.cd.el, this.roll.canvas), this.kb.canvas, this.result);
    if (meta.warnings && meta.warnings.length) el.append(h('p', { class: 'muted small' }, meta.warnings.join(' ')));
    this.roll.draw(); this.kb.draw();
    setPrimary(() => this.start());
  }
  onLive(ev) {
    if (!this.runInfo) return;
    const beat = this.runInfo.a + (ev.t - this.runInfo.t0) / this.runInfo.msPerBeat;
    if (ev.type === 'on') this.roll.live.push({ beat, p: ev.note });
    else if (ev.type === 'off') { const n = [...this.roll.live].reverse().find((x) => x.p === ev.note && x.end == null); if (n) n.end = beat; }
  }
  async start() {
    if (this.running) return;
    this.running = true;
    const tStart = performance.now();
    if (this.mode === 'wait') return this.startWait(tStart);
    const { a, b, idx } = this.subset();
    if (!idx.length) { this.running = false; return; }
    const pct = this.pct();
    const bpm = (this.meta.bpm * pct) / 100;
    const events = idx.map((i) => { const n = this.piece.notes[i]; return { beat: n.on - a, p: n.p, hand: n.hand, i }; });
    this.roll.status = new Map(); this.roll.extras = []; this.roll.live = [];
    const msPerBeat = 60000 / bpm;
    let t0 = null;
    const r = await timedRun({ events, bpm, clickEvery: this.piece.clickEvery, bar: this.piece.barLen, lengthBeats: b - a, onTick: (beat, t) => {
      if (t0 == null) { t0 = t - beat * msPerBeat; this.runInfo = { a, t0, msPerBeat }; }
      this.cd.tick(beat);
      this.roll.playhead = a + beat;
      if (beat >= 0) this.roll.follow(a + beat);
      this.roll.draw();
    } });
    this.runInfo = null;
    this.cd.clear();
    this.roll.playhead = null;
    this.running = false;
    if (r.aborted) { this.roll.draw(); return; }
    const tol = store.db().settings.tolPiece;
    const m = measure(r.expected, r.played, {});
    // per-bar scoring
    const perBar = new Map();
    const barKey = (beat) => barOf(this.piece, beat);
    for (const x of m.matches) {
      const k = barKey(x.e.beat + a);
      if (!perBar.has(k)) perBar.set(k, { n: 0, hit: 0, res: [], extras: 0 });
      const pb = perBar.get(k);
      pb.n++;
      if (x.pl) { pb.hit++; pb.res.push(x.res); }
      const late = x.pl && Math.abs(x.res) > (tol / 100) * m.ioi * 1.5;
      this.roll.status.set(x.e.i, !x.pl ? 'miss' : late ? 'late' : 'ok');
    }
    for (const ex of m.extraNotes) {
      const beat = a + (ex.t - r.t0) / r.msPerBeat;
      this.roll.extras.push({ beat, p: ex.p });
      const k = barKey(beat);
      if (perBar.has(k)) perBar.get(k).extras++;
    }
    const meta = this.meta;
    meta.barScore = meta.barScore || {};
    for (const [k, pb] of perBar) {
      const s = sd(pb.res);
      const sdp = isNaN(s) ? 0 : (s / m.ioi) * 100;
      const timing = sdp <= tol ? 1 : Math.max(0.5, 1 - (sdp - tol) / 60);
      const score = (pb.hit / (pb.n + pb.extras)) * timing;
      meta.barScore[k] = meta.barScore[k] == null ? score : 0.5 * meta.barScore[k] + 0.5 * score;
    }
    meta.lastPracticed = Date.now();
    let mv = null;
    const pass = passes(m, tol * 1.2, 1);
    if (this.mode === 'drill') mv = store.stairUpdate(this.stair, pass);
    else meta.lastPct = Math.round(pct);
    store.save();
    store.addPractice((performance.now() - tStart) / 1000);
    store.logAttempt({ m: 'piece', id: meta.id, bars: this.range.join('-'), hands: this.hands, pct, pass, acc: m.acc, sd: m.sdMs, sdp: m.sdPct, mode: this.mode });
    this.done++;
    this.results.push({ pass, m, pct });
    this.roll.barScore = meta.barScore;
    this.roll.draw();
    const weak = weakestWindow(meta, 2);
    const box = h('div', {},
      h('div', { class: 'verdict ' + (pass ? 'pass' : 'fail') }, pass ? '✓ Clean' : '✗ Not yet', h('span', {}, ` at ${Math.round(pct)}%. ` + (mv ? moveText(mv, (v) => `${Math.round(v)}%`) : ''))),
      h('p', { class: 'diag' }, diagnose(m, tol * 1.2)),
      h('div', { class: 'stats' },
        stat('notes', `${m.hit}/${m.n}`, m.extras ? `${m.extras} extra` : null),
        stat('evenness', `±${fmt(m.sdMs)} ms`, `${fmt(m.sdPct)}% of spacing`),
        stat('drift', `${sign(m.rushPct, 1)}%`, driftWord(m.rushPct)),
        !isNaN(m.handLagMs) ? stat('hands', `L ${sign(m.handLagMs)} ms`, `±${fmt(m.handSyncSd)} ms split`) : null),
      this.mode === 'run' && weak ? h('div', { class: 'row' },
        h('button', { class: 'btn primary', onclick: () => { this.mode = 'drill'; this.range = [weak.a, weak.b]; this.lastResult = null; this.render(); } }, `Drill bars ${weak.a + 1}–${weak.b + 1} (weakest)`)) : null,
      h('p', { class: 'muted small' }, 'Outlines: green right and in time, amber off the beat, red missed; × marks wrong or extra keys. The strip under each bar is its running score.'));
    this.lastResult = box;
    this.result.innerHTML = ''; this.result.append(box);
    if (this.onAttempt) this.onAttempt({ pass, m, pct });
    if (this.attempts && this.done >= this.attempts && this.onDone) this.onDone(this.summary());
  }
  async startWait(tStart) {
    const { idx } = this.subset();
    const gm = new Map();
    for (const i of idx) {
      const n = this.piece.notes[i];
      const k = n.on.toFixed(3);
      if (!gm.has(k)) gm.set(k, { on: n.on, pitches: [], idx: [] });
      gm.get(k).pitches.push(n.p); gm.get(k).idx.push(i);
    }
    const groups = [...gm.values()].sort((x, y) => x.on - y.on);
    if (!groups.length) { this.running = false; return; }
    const show = (gi) => {
      this.roll.status = new Map();
      groups.forEach((g, j) => g.idx.forEach((i) => { if (j < gi) this.roll.status.set(i, 'done'); else if (j === gi) this.roll.status.set(i, 'target'); }));
      if (groups[gi]) {
        this.roll.follow(groups[gi].on);
        this.kb.setMarks(new Map(groups[gi].pitches.map((p) => [p, { label: '', color: this.piece.notes[groups[gi].idx[groups[gi].pitches.indexOf(p)]].hand === 'L' ? COLORS.L : COLORS.R }])));
      } else this.kb.setMarks(new Map());
      this.roll.draw();
    };
    show(0);
    let wrongs = 0;
    const r = await waitRun({ groups, onAdvance: show, onWrong: () => { wrongs++; } });
    this.running = false;
    if (r.aborted) return;
    const med = median(r.perGroup.slice(1).map((x) => x.ms));
    store.addPractice((performance.now() - tStart) / 1000);
    this.meta.lastPracticed = Date.now();
    store.save();
    store.logAttempt({ m: 'piece', id: this.meta.id, bars: this.range.join('-'), hands: this.hands, mode: 'wait', wrong: wrongs, msPerGroup: med });
    this.done++;
    this.results.push({ pass: wrongs === 0, wait: true });
    const box = h('div', {},
      h('div', { class: 'verdict ' + (wrongs <= 1 ? 'pass' : 'fail') }, `${wrongs} wrong key${wrongs === 1 ? '' : 's'}`),
      h('div', { class: 'stats' }, stat('per note or chord', `${fmt(med / 1000, 2)} s`, `≈ ${med ? Math.round(60000 / med) : '–'} bpm if each were a beat`), stat('wrong keys', String(wrongs))));
    this.lastResult = box;
    this.result.innerHTML = ''; this.result.append(box);
    if (this.onAttempt) this.onAttempt({ pass: wrongs === 0 });
    if (this.attempts && this.done >= this.attempts && this.onDone) this.onDone(this.summary());
  }
  summary() {
    return { piece: this.meta.title, bars: this.range.map((x) => x + 1), attempts: this.results.length, passes: this.results.filter((r) => r.pass).length, pct: this.mode === 'drill' ? this.stair.v : this.meta.lastPct };
  }
  destroy() { abortRun(); if (this.off) this.off(); if (this.liveOff) this.liveOff(); }
}
