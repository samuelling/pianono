// node tests/analysis.test.mjs — synthetic performances through the scoring code
import { buildTechnique } from '../js/theory.js';
import { measure, passes, diagnose } from '../js/analysis.js';
import { generate, MAX_LEVEL } from '../js/sight.js';

let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const gauss = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
function perform(ex, bpm, { sdMs = 8, crossLate = 0, thumbAcc = 0, lag = -15 }) {
  const ms = 60000 / bpm;
  const expected = ex.events.map((e) => ({ ...e, t: 1000 + e.beat * ms }));
  const byHand = {};
  expected.forEach((e) => (byHand[e.hand] ||= []).push(e));
  const played = [];
  for (const seq of Object.values(byHand)) {
    let shift = 0;
    seq.forEach((e, i) => {
      const prev = seq[i - 1];
      if (prev && crossLate && ((prev.finger === 1 && e.finger >= 3) || (e.finger === 1 && prev.finger >= 3))) shift += crossLate;
      const t = e.t + lag + shift + sdMs * gauss();
      played.push({ p: e.p, t, vel: Math.round(70 + 4 * gauss() + (e.finger === 1 ? thumbAcc : 0)), off: t + ms * 0.55 });
      shift *= 0; // a crossing hiccup delays that note only
    });
  }
  return { expected, played };
}
const ex = buildTechnique('major', 'C', 'R', 2);
let fails = 0;
const check = (name, cond) => { console.log((cond ? 'ok   ' : 'FAIL ') + name); if (!cond) fails++; };

let r = perform(ex, 90, { sdMs: 6 });
let m = measure(r.expected, r.played, { kind: 'scale' });
check('clean run passes', passes(m, 10) && m.acc === 1);
check('bias recovered (-15 ms)', Math.abs(m.bias + 15) < 5);
check('no crossing claim on clean run', !/thumb/i.test(diagnose(m, 10)));

r = perform(ex, 90, { sdMs: 6, crossLate: 45 });
m = measure(r.expected, r.played, { kind: 'scale' });
check(`crossing delay detected (${m.crossMs.toFixed(0)} ms, t=${m.crossT.toFixed(1)})`, /thumb crossings arrive/i.test(diagnose(m, 10)));

r = perform(ex, 90, { sdMs: 6, thumbAcc: 18 });
m = measure(r.expected, r.played, { kind: 'scale' });
check(`thumb accent detected (${m.thumbAccent.toFixed(0)})`, /accented/i.test(diagnose(m, 10)));

let falsePos = 0;
for (let k = 0; k < 200; k++) { const q = perform(ex, 90, { sdMs: 25 }); const mm = measure(q.expected, q.played, { kind: 'scale' }); if (/thumb/i.test(diagnose(mm, 50))) falsePos++; }
check(`crossing false alarms on noisy runs: ${falsePos}/200`, falsePos <= 10);

r = perform(ex, 90, { sdMs: 6 });
r.played.splice(10, 1); r.played[4].p += 1;
m = measure(r.expected, r.played, { kind: 'scale' });
check(`wrong + missing note: hit ${m.hit}/${m.n}, extras ${m.extras}`, m.hit === 27 && m.extras === 1 && !passes(m, 10));

const exB = buildTechnique('major', 'Eb', 'B', 2);
r = perform(exB, 80, { sdMs: 5 });
m = measure(r.expected, r.played, { kind: 'scale' });
check(`hands together all matched (${m.hit}/${m.n})`, m.hit === m.n);

for (let lv = 1; lv <= MAX_LEVEL; lv++) for (let s = 1; s < 60; s++) {
  const e = generate(lv, s * 7919 + lv);
  for (const b of e.bars) for (const hd of ['R', 'L']) {
    const tot = b[hd].reduce((a, t) => a + t.beats, 0);
    if (b[hd].length && Math.abs(tot - e.barLen) > 1e-9) { check(`level ${lv} seed ${s} bar fills (${tot})`, false); }
  }
  if (e.events.some((x) => x.p < 28 || x.p > 96)) check(`level ${lv} seed ${s} pitch range`, false);
}
check('sight-reading bars always fill exactly', true);
process.exit(fails ? 1 : 0);
