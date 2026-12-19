// MIDI input (Web MIDI, Chrome) plus a computer-keyboard fallback.
// Every event: {type: 'on'|'off'|'pedal', note, vel, down, t} with t in performance.now() ms.
import * as audio from './audio.js';

const listeners = new Set();
let access = null;
export const midiState = { supported: !!navigator.requestMIDIAccess, devices: [], selected: 'all', status: 'starting', kbd: true, latencyMs: 0 };
export const held = new Map(); // note -> {vel, t}
export let pedalDown = false;

export function onInput(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const stateListeners = new Set();
export function onMidiState(fn) { stateListeners.add(fn); return () => stateListeners.delete(fn); }
function emitState() { for (const f of stateListeners) f(midiState); }

export function emit(ev) {
  if (ev.type === 'on') {
    held.set(ev.note, { vel: ev.vel, t: ev.t });
    audio.noteOn(ev.note, ev.vel);
  } else if (ev.type === 'off') {
    held.delete(ev.note);
    audio.noteOff(ev.note);
  } else if (ev.type === 'pedal') {
    pedalDown = ev.down;
    audio.setPedal(ev.down);
  }
  for (const f of listeners) {
    try { f(ev); } catch (e) { console.error(e); }
  }
}

export async function initMidi() {
  if (!navigator.requestMIDIAccess) {
    midiState.status = 'This browser has no Web MIDI. Use Chrome on your Mac.';
    emitState();
    return;
  }
  try {
    access = await navigator.requestMIDIAccess({ sysex: false });
    access.onstatechange = bind;
    bind();
  } catch (e) {
    midiState.status = 'MIDI permission was refused. Allow MIDI for this site in Chrome.';
    emitState();
  }
}

export function selectDevice(id) { midiState.selected = id; bind(); }

function bind() {
  if (!access) return;
  midiState.devices = [];
  for (const inp of access.inputs.values()) {
    midiState.devices.push({ id: inp.id, name: inp.name, state: inp.state });
    const use = midiState.selected === 'all' || inp.id === midiState.selected;
    inp.onmidimessage = use ? onMessage : null;
  }
  const n = midiState.devices.length;
  midiState.status = n ? 'ok' : 'No MIDI keyboard found. Plug one in (it appears here by itself).';
  emitState();
}

function stamp(ts) {
  const now = performance.now();
  // Guard against odd timestamps (0 or far away): fall back to now.
  const t = ts && Math.abs(now - ts) < 2000 ? ts : now;
  return t - (midiState.latencyMs || 0);
}

function onMessage(e) {
  const [st, d1, d2] = e.data;
  const cmd = st & 0xf0;
  const t = stamp(e.timeStamp);
  if (cmd === 0x90 && d2 > 0) emit({ type: 'on', note: d1, vel: d2, t });
  else if (cmd === 0x80 || (cmd === 0x90 && d2 === 0)) emit({ type: 'off', note: d1, vel: 0, t });
  else if (cmd === 0xb0 && d1 === 64) {
    const down = d2 >= 64;
    if (down !== pedalDown) emit({ type: 'pedal', down, t });
  }
}

// ------------------------------------------------- computer keyboard fallback
const KEYMAP = { a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6, g: 7, y: 8, h: 9, u: 10, j: 11, k: 12, o: 13, l: 14, p: 15, ';': 16, "'": 17 };
let kbdOctave = 60;
const kbdDown = new Map();

function typingTarget(el) {
  return el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
}

window.addEventListener('keydown', (e) => {
  if (!midiState.kbd || e.metaKey || e.ctrlKey || e.altKey || typingTarget(e.target)) return;
  const k = e.key.toLowerCase();
  if (k === 'z') { kbdOctave = Math.max(24, kbdOctave - 12); return; }
  if (k === 'x') { kbdOctave = Math.min(96, kbdOctave + 12); return; }
  if (k === 'shift') { emit({ type: 'pedal', down: true, t: performance.now() }); return; }
  if (!(k in KEYMAP) || e.repeat || kbdDown.has(k)) return;
  const note = kbdOctave + KEYMAP[k];
  kbdDown.set(k, note);
  audio.ensureAudio();
  emit({ type: 'on', note, vel: 80, t: e.timeStamp || performance.now() });
});
window.addEventListener('keyup', (e) => {
  const k = e.key.toLowerCase();
  if (k === 'shift' && pedalDown) { emit({ type: 'pedal', down: false, t: performance.now() }); return; }
  const note = kbdDown.get(k);
  if (note == null) return;
  kbdDown.delete(k);
  emit({ type: 'off', note, vel: 0, t: e.timeStamp || performance.now() });
});

// Test hook: lets scripted checks play notes.
window.__pianonoInject = (ev) => emit({ t: performance.now(), vel: 80, ...ev });
