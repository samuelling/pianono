// Timed runs (count-in, metronome, record) and wait-mode following.
import * as audio from './audio.js';
import { onInput } from './input.js';

let active = null;
export function isRunning() { return !!active; }
export function abortRun() { if (active) active.abort(); }

// events: [{beat, p, ...}] (quarter-note beats from the first downbeat)
// bpm: quarter notes per minute. clickEvery: quarters per click. bar: quarters per bar.
// Resolves {expected: [...events with t], played: [{p, vel, t, off}], t0, msPerBeat, aborted}
export function timedRun({ events, bpm, clickEvery = 1, bar = 4, countInBars = 1, lengthBeats, onTick, clickDuring = true }) {
  audio.ensureAudio();
  const msPerBeat = 60000 / bpm;
  const lead = 250;
  const countIn = countInBars * bar;
  const now = performance.now();
  const t0 = now + lead + countIn * msPerBeat;
  const endBeat = (lengthBeats ?? Math.max(...events.map((e) => e.beat)) + 1);
  const tEnd = t0 + endBeat * msPerBeat + 350;
  const clicks = [];
  const clickMs = clickEvery * msPerBeat;
  const lastClickBeat = clickDuring ? Math.ceil(endBeat / bar) * bar : 0;
  for (let b = -countIn; b < lastClickBeat - 1e-6; b += clickEvery) {
    const t = t0 + b * msPerBeat;
    const inBar = ((b % bar) + bar) % bar;
    clicks.push({ t, accent: Math.abs(inBar) < 1e-6, quiet: b >= 0 && clickEvery < 1 && Math.abs(b - Math.round(b)) > 1e-6 });
  }
  audio.scheduleClicks(clicks);
  const expected = events.map((e) => ({ ...e, t: t0 + e.beat * msPerBeat }));
  window.__pianonoRun = { t0, msPerBeat, expected }; // read by scripted tests
  const played = [];
  const open = new Map();
  return new Promise((resolve) => {
    let raf = 0;
    const off = onInput((ev) => {
      if (ev.t < t0 - Math.min(1200, msPerBeat * 1.5)) return; // ignore noodling during the count-in
      if (ev.type === 'on') {
        const n = { p: ev.note, vel: ev.vel, t: ev.t, off: null };
        played.push(n);
        open.set(ev.note, n);
      } else if (ev.type === 'off') {
        const n = open.get(ev.note);
        if (n) { n.off = ev.t; open.delete(ev.note); }
      }
    });
    const finish = (aborted) => {
      cancelAnimationFrame(raf);
      off();
      audio.cancelClicks();
      active = null;
      resolve({ expected, played, t0, msPerBeat, aborted, endBeat });
    };
    const tick = () => {
      const t = performance.now();
      if (onTick) onTick((t - t0) / msPerBeat, t);
      if (t >= tEnd) finish(false);
      else raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    active = { abort: () => finish(true) };
  });
}

// Wait mode: steps through groups of simultaneous notes, advancing once every
// note of the group is down (chord) or pressed in turn. Wrong keys are counted.
// groups: [{pitches: [..], ...}]. Resolves {perGroup: [{ms, wrong}], aborted}
export function waitRun({ groups, onAdvance, onWrong }) {
  audio.ensureAudio();
  let i = 0;
  const perGroup = [];
  let got = new Set();
  let wrong = 0;
  let tStart = null;
  return new Promise((resolve) => {
    const off = onInput((ev) => {
      if (ev.type !== 'on' || i >= groups.length) return;
      const g = groups[i];
      if (tStart == null) tStart = ev.t;
      if (g.pitches.includes(ev.note)) got.add(ev.note);
      else { wrong++; if (onWrong) onWrong(ev.note, i); }
      if (g.pitches.every((p) => got.has(p))) {
        perGroup.push({ ms: ev.t - tStart, wrong });
        tStart = ev.t;
        i++;
        got = new Set();
        wrong = 0;
        if (onAdvance) onAdvance(i);
        if (i >= groups.length) finish(false);
      }
    });
    const finish = (aborted) => { off(); active = null; resolve({ perGroup, aborted }); };
    active = { abort: () => finish(true) };
  });
}
