// Music theory helpers: spelling, scales, fingerings, exercise generation.
// Times inside exercises are in quarter-note beats.

export const LETTERS = 'CDEFGAB';
export const LETTER_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export const MAJOR = [0, 2, 4, 5, 7, 9, 11];
export const NAT_MINOR = [0, 2, 3, 5, 7, 8, 10];
export const HARM_MINOR = [0, 2, 3, 5, 7, 8, 11];

// Circle-of-fifths order, the order new keys are introduced.
export const MAJOR_KEYS = ['C', 'G', 'F', 'D', 'Bb', 'A', 'Eb', 'E', 'Ab', 'B', 'Db', 'F#'];
export const MINOR_KEYS = ['A', 'E', 'D', 'B', 'G', 'F#', 'C', 'C#', 'F', 'G#', 'Bb', 'Eb'];

export function parseName(n) {
  const letter = n[0].toUpperCase();
  let acc = 0;
  for (const c of n.slice(1)) {
    if (c === '#' || c === '♯') acc++;
    else if (c === 'b' || c === '♭') acc--;
  }
  return { letter, acc, pc: (LETTER_PC[letter] + acc + 120) % 12 };
}

const accStr = (a) => (a > 0 ? '#'.repeat(a) : a < 0 ? 'b'.repeat(-a) : '');

export function pretty(name) {
  if (!name) return '';
  const L = name[0];
  return L + name.slice(1).replace(/##/g, '𝄪').replace(/#/g, '♯').replace(/bb/g, '𝄫').replace(/b/g, '♭');
}

export function midiName(m) {
  return SHARP_NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
}

// Spell the seven degrees of a scale from its tonic name.
export function spellScale(tonicName, intervals) {
  const t = parseName(tonicName);
  const li = LETTERS.indexOf(t.letter);
  return intervals.map((iv, d) => {
    const letter = LETTERS[(li + d) % 7];
    const pc = (t.pc + iv) % 12;
    const acc = ((pc - LETTER_PC[letter] + 18) % 12) - 6;
    return letter + accStr(acc);
  });
}

// VexFlow key ("c#/4") from a spelled name and a MIDI pitch.
export function vfKey(name, midi) {
  const p = parseName(name);
  const oct = Math.floor((midi - p.acc) / 12) - 1;
  return name[0].toLowerCase() + accStr(p.acc) + '/' + oct;
}

// ---------------------------------------------------------------- fingerings
// Standard major-scale fingerings by tonic pitch class.
// R / L: finger for each scale degree 1..7 in the middle of a run;
// Rs / Ls: finger on the bottom tonic; Rt / Lt: finger on the top tonic.
const WHITE_STD = { R: [1, 2, 3, 1, 2, 3, 4], Rs: 1, Rt: 5, L: [1, 4, 3, 2, 1, 3, 2], Ls: 5, Lt: 1 };
const MAJ_FING = {
  0: WHITE_STD, 7: WHITE_STD, 2: WHITE_STD, 9: WHITE_STD, 4: WHITE_STD,
  11: { R: [1, 2, 3, 1, 2, 3, 4], Rs: 1, Rt: 5, L: [1, 3, 2, 1, 4, 3, 2], Ls: 4, Lt: 1 }, // B
  5: { R: [1, 2, 3, 4, 1, 2, 3], Rs: 1, Rt: 4, L: [1, 4, 3, 2, 1, 3, 2], Ls: 5, Lt: 1 }, // F
  10: { R: [4, 1, 2, 3, 1, 2, 3], Rs: 2, Rt: 4, L: [3, 2, 1, 4, 3, 2, 1], Ls: 3, Lt: 3 }, // Bb
  3: { R: [3, 1, 2, 3, 4, 1, 2], Rs: 3, Rt: 3, L: [3, 2, 1, 4, 3, 2, 1], Ls: 3, Lt: 3 }, // Eb
  8: { R: [3, 4, 1, 2, 3, 1, 2], Rs: 3, Rt: 3, L: [3, 2, 1, 4, 3, 2, 1], Ls: 3, Lt: 3 }, // Ab
  1: { R: [2, 3, 1, 2, 3, 4, 1], Rs: 2, Rt: 2, L: [3, 2, 1, 4, 3, 2, 1], Ls: 3, Lt: 3 }, // Db
  6: { R: [2, 3, 4, 1, 2, 3, 1], Rs: 2, Rt: 2, L: [4, 3, 2, 1, 3, 2, 1], Ls: 4, Lt: 4 }, // F#/Gb
};
// Arpeggios (root position, two octaves): only where the fingering is standard.
const ARP_R_WHITE = [1, 2, 3, 1, 2, 3, 5];
const ARP_L = {
  major: { 0: [5, 4, 2, 1, 4, 2, 1], 5: [5, 4, 2, 1, 4, 2, 1], 7: [5, 4, 2, 1, 4, 2, 1],
    2: [5, 3, 2, 1, 3, 2, 1], 4: [5, 3, 2, 1, 3, 2, 1], 9: [5, 3, 2, 1, 3, 2, 1] },
  minor: {},
};

export const TECH_TYPES = {
  major: { label: 'Major scale', keys: MAJOR_KEYS, kind: 'scale', iv: MAJOR },
  hminor: { label: 'Harmonic minor scale', keys: MINOR_KEYS, kind: 'scale', iv: HARM_MINOR },
  arpmaj: { label: 'Major arpeggio', keys: MAJOR_KEYS, kind: 'arp', iv: MAJOR, q: 'major' },
  arpmin: { label: 'Minor arpeggio', keys: MINOR_KEYS, kind: 'arp', iv: NAT_MINOR, q: 'minor' },
};
export const HANDS_LABEL = { R: 'right hand', L: 'left hand', B: 'hands together' };

export function techId(type, key, hands) { return `tech:${type}:${key}:${hands}`; }
export function parseTechId(id) {
  const [, type, key, hands] = id.split(':');
  return { type, key, hands };
}
export function techLabel(id) {
  const { type, key, hands } = parseTechId(id);
  const t = TECH_TYPES[type];
  const mode = type === 'hminor' || type === 'arpmin' ? ' minor' : ' major';
  return `${pretty(key)}${mode} ${t.kind === 'arp' ? 'arpeggio' : 'scale'}, ${HANDS_LABEL[hands]}`;
}

// Build a technique exercise: two octaves up and down.
// Returns { events: [{beat, p, hand, finger, name}], names, sub, lengthBeats, fingered }
export function buildTechnique(type, key, hands, sub = 2) {
  const T = TECH_TYPES[type];
  const tonic = parseName(key);
  const names = spellScale(key, T.iv);
  const pc = tonic.pc;
  const rhStart = pc <= 4 ? 60 + pc : 48 + pc; // keep the RH between F3 and E4 for the bottom tonic
  const base = { R: rhStart, L: rhStart - 12 };
  let degSeq;
  if (T.kind === 'scale') {
    degSeq = [];
    for (let k = 0; k <= 14; k++) degSeq.push(k);
    for (let k = 13; k >= 0; k--) degSeq.push(k);
  } else {
    const up = [0, 2, 4, 7, 9, 11, 14];
    degSeq = up.concat(up.slice(0, -1).reverse());
  }
  const fing = fingeringFor(type, pc);
  const handList = hands === 'B' ? ['R', 'L'] : [hands];
  const events = [];
  degSeq.forEach((d, i) => {
    for (const h of handList) {
      const p = base[h] + T.iv[d % 7] + 12 * Math.floor(d / 7);
      let finger = null;
      if (fing[h]) finger = fing[h](d, T.kind === 'arp' ? i : null, degSeq.length);
      events.push({ beat: i / sub, p, hand: h, finger, name: names[d % 7], idx: i });
    }
  });
  const lengthBeats = (degSeq.length - 1) / sub + 1;
  return { events, names, sub, lengthBeats, fingered: handList.every((h) => !!fing[h]) };
}

function fingeringFor(type, pc) {
  const T = TECH_TYPES[type];
  const out = {};
  if (T.kind === 'scale' && type === 'major') {
    const f = MAJ_FING[pc];
    out.R = (d) => (d === 0 ? f.Rs : d === 14 ? f.Rt : f.R[d % 7]);
    out.L = (d) => (d === 0 ? f.Ls : d === 14 ? f.Lt : f.L[d % 7]);
  } else if (T.kind === 'arp') {
    const white = [0, 2, 4, 5, 7, 9].includes(pc);
    // position along the 7-note up pattern (mirror on the way down)
    const pos = (i, n) => (i < 7 ? i : n - 1 - i);
    if (white) out.R = (d, i, n) => ARP_R_WHITE[pos(i, n)];
    const lf = ARP_L[T.q][pc];
    if (lf) out.L = (d, i, n) => lf[pos(i, n)];
  }
  return out;
}

// Thumb crossing: one of the pair is the thumb, the other is 3 or 4 (scales),
// or any thumb transition in an arpeggio.
export function isCrossing(f1, f2, kind = 'scale') {
  if (f1 == null || f2 == null) return false;
  if (kind === 'arp') return (f1 === 1 && f2 >= 2) || (f2 === 1 && f1 >= 2);
  return (f1 === 1 && f2 >= 3) || (f2 === 1 && f1 >= 3);
}

// ------------------------------------------------------------ key signatures
const KEY_SIG_ACC = { C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, 'F#': 6, F: -1, Bb: -2, Eb: -3, Ab: -4, Db: -5, Gb: -6 };
export function keyAccCount(k) { return Math.abs(KEY_SIG_ACC[k] ?? 0); }
