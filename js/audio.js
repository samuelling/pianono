// Audio: a small piano-ish synth for monitoring, and a metronome scheduled on
// the audio clock but addressed in performance.now() milliseconds.

let ctx = null;
let master, synthBus, clickBus, wave;
const voices = new Map(); // midi -> {osc, g, f}
let pedal = false;
const pedalHeld = new Set();
let scheduled = [];

export const audioSettings = { synth: true, synthVol: 0.6, clickVol: 0.6 };

export function ensureAudio() {
  if (!ctx) {
    ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
    master = ctx.createDynamicsCompressor();
    master.threshold.value = -12;
    master.connect(ctx.destination);
    synthBus = ctx.createGain();
    clickBus = ctx.createGain();
    synthBus.connect(master);
    clickBus.connect(master);
    // Harmonic recipe for a soft, slightly bright struck-string tone.
    const n = 12;
    const real = new Float32Array(n), imag = new Float32Array(n);
    const amps = [0, 1, 0.55, 0.32, 0.22, 0.12, 0.09, 0.05, 0.04, 0.025, 0.02, 0.01];
    for (let i = 0; i < n; i++) imag[i] = amps[i];
    wave = ctx.createPeriodicWave(real, imag);
  }
  if (ctx.state === 'suspended') ctx.resume();
  synthBus.gain.value = audioSettings.synthVol;
  clickBus.gain.value = audioSettings.clickVol;
  return ctx;
}

export function audioReady() { return !!ctx && ctx.state === 'running'; }

// Context time at which a sound must start to be heard at performance time p (ms).
export function perfToCtx(p) {
  const ts = ctx.getOutputTimestamp ? ctx.getOutputTimestamp() : null;
  if (ts && ts.performanceTime > 0) return ts.contextTime + (p - ts.performanceTime) / 1000;
  const lat = ctx.outputLatency || ctx.baseLatency || 0;
  return ctx.currentTime + (p - performance.now()) / 1000 - lat;
}

// -------------------------------------------------------------- synth
export function noteOn(m, vel) {
  if (!audioSettings.synth || !ctx) return;
  noteOff(m, true);
  const t = ctx.currentTime;
  const f = 440 * Math.pow(2, (m - 69) / 12);
  const osc = ctx.createOscillator();
  osc.setPeriodicWave(wave);
  osc.frequency.value = f;
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  const v = vel / 127;
  lp.frequency.setValueAtTime(Math.min(14000, f * (2 + 10 * v)), t);
  lp.frequency.setTargetAtTime(f * 1.5 + 300, t + 0.01, 0.4);
  const g = ctx.createGain();
  const peak = 0.05 + 0.3 * v * v;
  const tau = 0.35 + 2.2 * Math.max(0, (90 - m) / 60); // low notes ring longer
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(peak, t + 0.004);
  g.gain.setTargetAtTime(peak * 0.35, t + 0.004, 0.12);
  g.gain.setTargetAtTime(0, t + 0.25, tau);
  osc.connect(lp).connect(g).connect(synthBus);
  osc.start(t);
  osc.stop(t + 12);
  voices.set(m, { osc, g });
}

export function noteOff(m, force = false) {
  if (!ctx) return;
  if (pedal && !force) { pedalHeld.add(m); return; }
  const v = voices.get(m);
  if (!v) return;
  const t = ctx.currentTime;
  v.g.gain.cancelScheduledValues(t);
  v.g.gain.setTargetAtTime(0, t, 0.05);
  v.osc.stop(t + 0.5);
  voices.delete(m);
}

export function setPedal(down) {
  pedal = down;
  if (!down) {
    for (const m of pedalHeld) noteOff(m, true);
    pedalHeld.clear();
  }
}

export function setVolumes() {
  if (!ctx) return;
  synthBus.gain.value = audioSettings.synthVol;
  clickBus.gain.value = audioSettings.clickVol;
}

// -------------------------------------------------------------- metronome
// clicks: [{t (perf ms), accent: bool, quiet: bool}]
export function scheduleClicks(clicks) {
  ensureAudio();
  for (const c of clicks) {
    const at = perfToCtx(c.t);
    if (at < ctx.currentTime) continue;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = c.accent ? 1760 : 1175;
    const amp = c.quiet ? 0.25 : c.accent ? 0.9 : 0.6;
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(amp, at + 0.001);
    g.gain.exponentialRampToValueAtTime(0.001, at + 0.045);
    osc.connect(g).connect(clickBus);
    osc.start(at);
    osc.stop(at + 0.06);
    scheduled.push(osc);
  }
}

export function cancelClicks() {
  for (const o of scheduled) { try { o.stop(); } catch (e) { /* already stopped */ } }
  scheduled = [];
}

// A gentle chime for "correct" in wait mode.
export function blip(ok = true) {
  if (!ctx) return;
  const t = ctx.currentTime;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.frequency.value = ok ? 1568 : 196;
  osc.type = ok ? 'sine' : 'triangle';
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(ok ? 0.12 : 0.15, t + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, t + (ok ? 0.12 : 0.2));
  osc.connect(g).connect(clickBus);
  osc.start(t);
  osc.stop(t + 0.25);
}
