// Importing pieces: Standard MIDI Files, MusicXML (.xml/.musicxml) and compressed MusicXML (.mxl).
// Output model (beats are quarter notes):
// { title, bpm, ts:[n,d], bars:[startBeat...], notes:[{p, on, dur, hand, vel}], source, warnings:[] }
import { LETTER_PC } from './theory.js';

export async function importFile(file) {
  const name = file.name.replace(/\.[^.]+$/, '');
  const ext = file.name.toLowerCase().split('.').pop();
  const buf = await file.arrayBuffer();
  let piece;
  if (ext === 'mid' || ext === 'midi') piece = fromMidi(parseMidi(buf), name);
  else if (ext === 'mxl') piece = parseMusicXML(await unzipMxl(buf), name);
  else if (ext === 'xml' || ext === 'musicxml') piece = parseMusicXML(new TextDecoder().decode(buf), name);
  else throw new Error('Use a MIDI (.mid), MusicXML (.musicxml, .xml) or compressed MusicXML (.mxl) file.');
  if (!piece.notes.length) throw new Error('No notes found in that file.');
  return piece;
}

// ---------------------------------------------------------------- MIDI
export function parseMidi(buf) {
  const dv = new DataView(buf);
  let p = 0;
  const str = (n) => { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(dv.getUint8(p + i)); p += n; return s; };
  const u32 = () => { const v = dv.getUint32(p); p += 4; return v; };
  const u16 = () => { const v = dv.getUint16(p); p += 2; return v; };
  if (str(4) !== 'MThd') throw new Error('Not a MIDI file.');
  const hl = u32();
  u16(); const ntrk = u16(); const division = u16();
  p = 8 + hl;
  if (division & 0x8000) throw new Error('SMPTE-timed MIDI files are not supported.');
  const ppq = division;
  const tracks = [];
  let tempoUs = null, ts = null;
  for (let t = 0; t < ntrk && p < buf.byteLength; t++) {
    const id = str(4); const len = u32();
    const end = p + len;
    if (id !== 'MTrk') { p = end; continue; }
    let tick = 0, running = 0, name = '';
    const notes = [];
    const open = new Map();
    const vlq = () => { let v = 0, b; do { b = dv.getUint8(p++); v = (v << 7) | (b & 0x7f); } while (b & 0x80); return v; };
    while (p < end) {
      tick += vlq();
      let st = dv.getUint8(p);
      if (st & 0x80) p++; else st = running;
      if (st === 0xff) {
        const type = dv.getUint8(p++); const l = vlq();
        if (type === 0x51 && tempoUs == null) tempoUs = (dv.getUint8(p) << 16) | (dv.getUint8(p + 1) << 8) | dv.getUint8(p + 2);
        else if (type === 0x58 && !ts) ts = [dv.getUint8(p), 2 ** dv.getUint8(p + 1)];
        else if (type === 0x03) { let s = ''; for (let i = 0; i < l; i++) s += String.fromCharCode(dv.getUint8(p + i)); name = s; }
        p += l;
        continue;
      }
      if (st === 0xf0 || st === 0xf7) { const l = vlq(); p += l; continue; }
      running = st;
      const cmd = st & 0xf0, ch = st & 0x0f;
      const d1 = dv.getUint8(p++);
      const d2 = cmd === 0xc0 || cmd === 0xd0 ? 0 : dv.getUint8(p++);
      const key = ch * 128 + d1;
      if (cmd === 0x90 && d2 > 0) {
        if (!open.has(key)) open.set(key, []);
        open.get(key).push({ p: d1, tick, vel: d2, ch });
      } else if (cmd === 0x80 || (cmd === 0x90 && d2 === 0)) {
        const q = open.get(key);
        if (q && q.length) { const n = q.shift(); n.dur = tick - n.tick; notes.push(n); }
      }
    }
    p = end;
    if (notes.length) tracks.push({ name, notes: notes.sort((a, b) => a.tick - b.tick) });
  }
  return { ppq, tempoUs, ts: ts || [4, 4], tracks };
}

function fromMidi(m, name) {
  const warnings = [];
  const drumless = m.tracks.map((t) => ({ ...t, notes: t.notes.filter((n) => n.ch !== 9) })).filter((t) => t.notes.length);
  let notes = [];
  if (drumless.length >= 2) {
    // First two tracks with notes = right, left (the usual piano export). Others folded by pitch.
    const avg = (t) => t.notes.reduce((a, n) => a + n.p, 0) / t.notes.length;
    const flip = avg(drumless[0]) < avg(drumless[1]);
    drumless.forEach((t, i) => t.notes.forEach((n) => notes.push({ ...n,
      hand: i === 0 ? (flip ? 'L' : 'R') : i === 1 ? (flip ? 'R' : 'L') : n.p >= 60 ? 'R' : 'L' })));
    if (drumless.length > 2) warnings.push('More than two tracks: tracks after the second were split at middle C.');
  } else {
    drumless[0].notes.forEach((n) => notes.push({ ...n, hand: n.p >= 60 ? 'R' : 'L' }));
    warnings.push('One track: hands were split at middle C (notes from C4 up are right hand).');
  }
  notes = notes.map((n) => ({ p: n.p, on: n.tick / m.ppq, dur: Math.max(0.05, n.dur / m.ppq), hand: n.hand, vel: n.vel }));
  const first = Math.min(...notes.map((n) => n.on));
  const barLen = (m.ts[0] * 4) / m.ts[1];
  // Drop leading silence to the start of its bar.
  const shift = Math.floor(first / barLen) * barLen;
  notes.forEach((n) => { n.on -= shift; });
  const bpm = m.tempoUs ? Math.round(60000000 / m.tempoUs) : 100;
  return finish({ title: name, bpm, ts: m.ts, notes, source: 'midi', warnings });
}

// ---------------------------------------------------------------- MusicXML
export function parseMusicXML(text, fallbackName) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('That MusicXML file could not be read.');
  if (doc.querySelector('score-timewise')) throw new Error('Timewise MusicXML is not supported; export as partwise.');
  const warnings = [];
  const title = (doc.querySelector('work > work-title')?.textContent || doc.querySelector('movement-title')?.textContent || fallbackName || 'Untitled').trim();
  const parts = [...doc.querySelectorAll('score-partwise > part')];
  const notes = [];
  const barStarts = [];
  let ts = null, bpm = null;
  let sawRepeat = false;
  parts.forEach((part, pi) => {
    let divisions = 1;
    let cursor = 0; // in divisions-relative quarters (we convert per note)
    let pos = 0; // beats
    const lastOn = {}; // voice -> onset of the last note (for chords)
    const tieOpen = new Map(); // `${staff}:${p}` -> note
    for (const meas of part.querySelectorAll(':scope > measure')) {
      if (pi === 0) barStarts.push(pos);
      let mStart = pos, mMax = pos;
      for (const el of meas.children) {
        const tag = el.tagName;
        if (tag === 'attributes') {
          const dv = el.querySelector('divisions');
          if (dv) divisions = +dv.textContent;
          const t = el.querySelector('time');
          if (t && !ts) ts = [+t.querySelector('beats').textContent, +t.querySelector('beat-type').textContent];
        } else if (tag === 'direction' || tag === 'sound') {
          const s = tag === 'sound' ? el : el.querySelector('sound');
          if (s && s.getAttribute('tempo') && !bpm) bpm = Math.round(+s.getAttribute('tempo'));
          const pm = el.querySelector('metronome per-minute');
          if (pm && !bpm) bpm = Math.round(+pm.textContent) || null;
        } else if (tag === 'barline') {
          if (el.querySelector('repeat')) sawRepeat = true;
        } else if (tag === 'backup') {
          pos -= +el.querySelector('duration').textContent / divisions;
        } else if (tag === 'forward') {
          pos += +el.querySelector('duration').textContent / divisions;
          mMax = Math.max(mMax, pos);
        } else if (tag === 'note') {
          if (el.querySelector('grace')) continue;
          const isChord = !!el.querySelector('chord');
          const dur = +(el.querySelector('duration')?.textContent || 0) / divisions;
          const voice = el.querySelector('voice')?.textContent || '1';
          const on = isChord ? (lastOn[voice] ?? pos) : pos;
          if (!isChord) { lastOn[voice] = pos; pos += dur; mMax = Math.max(mMax, pos); }
          if (el.querySelector('rest')) continue;
          const pitch = el.querySelector('pitch');
          if (!pitch) continue;
          const step = pitch.querySelector('step').textContent.trim();
          const alter = +(pitch.querySelector('alter')?.textContent || 0);
          const oct = +pitch.querySelector('octave').textContent;
          const p = 12 * (oct + 1) + LETTER_PC[step] + Math.round(alter);
          const staffEl = el.querySelector('staff');
          const staff = staffEl ? +staffEl.textContent : pi === 0 ? 1 : 2;
          const ties = [...el.querySelectorAll('tie')].map((t) => t.getAttribute('type'));
          const k = `${staff}:${p}`;
          if (ties.includes('stop') && tieOpen.has(k)) {
            const prev = tieOpen.get(k);
            prev.dur = on + dur - prev.on;
            if (!ties.includes('start')) tieOpen.delete(k);
            continue;
          }
          const n = { p, on, dur, hand: staff >= 2 ? 'L' : 'R', vel: 80 };
          notes.push(n);
          if (ties.includes('start')) tieOpen.set(k, n);
        }
      }
      pos = Math.max(mMax, mStart);
    }
  });
  if (sawRepeat) warnings.push('Repeats are played once through (not expanded).');
  if (parts.length > 2) warnings.push(`${parts.length} parts were merged; parts after the first are left hand.`);
  return finish({ title, bpm: bpm || 90, ts: ts || [4, 4], notes, source: 'musicxml', warnings, barStarts });
}

// ---------------------------------------------------------------- .mxl (zip)
export async function unzipMxl(buf) {
  const files = await readZip(buf);
  let root = null;
  if (files['META-INF/container.xml']) {
    const c = new DOMParser().parseFromString(files['META-INF/container.xml'], 'application/xml');
    root = c.querySelector('rootfile')?.getAttribute('full-path');
  }
  if (!root || !files[root]) root = Object.keys(files).find((f) => !f.startsWith('META-INF') && /\.(xml|musicxml)$/i.test(f));
  if (!root) throw new Error('No score inside that .mxl file.');
  return files[root];
}

async function readZip(buf) {
  const dv = new DataView(buf);
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 66000); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('Broken .mxl file.');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const out = {};
  for (let k = 0; k < count; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true), elen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
    const lho = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(buf, p + 46, nlen));
    p += 46 + nlen + elen + clen;
    if (name.endsWith('/')) continue;
    const ln = dv.getUint16(lho + 26, true), le = dv.getUint16(lho + 28, true);
    const data = new Uint8Array(buf, lho + 30 + ln + le, csize);
    if (!/\.xml$|\.musicxml$/i.test(name)) continue;
    let bytes;
    if (method === 0) bytes = data;
    else if (method === 8) bytes = new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
    else continue;
    out[name] = new TextDecoder().decode(bytes);
  }
  return out;
}

// ---------------------------------------------------------------- common
function finish(pc) {
  pc.notes.sort((a, b) => a.on - b.on || a.p - b.p);
  const barLen = (pc.ts[0] * 4) / pc.ts[1];
  const last = Math.max(...pc.notes.map((n) => n.on + n.dur));
  let bars = pc.barStarts && pc.barStarts.length ? [...pc.barStarts] : [];
  if (!bars.length) for (let b = 0; b < last - 1e-6; b += barLen) bars.push(b);
  // A pickup measure in MusicXML starts at 0 but is short; keep its real start.
  delete pc.barStarts;
  pc.bars = bars;
  pc.lengthBeats = Math.max(last, bars[bars.length - 1] + barLen);
  pc.barLen = barLen;
  pc.clickEvery = pc.ts[1] === 8 && pc.ts[0] % 3 === 0 ? 1.5 : 4 / pc.ts[1];
  return pc;
}

export function barOf(piece, beat) {
  const b = piece.bars;
  let i = 0;
  while (i + 1 < b.length && b[i + 1] <= beat + 1e-6) i++;
  return i;
}
export function barRange(piece, a, b) {
  return [piece.bars[a], b + 1 < piece.bars.length ? piece.bars[b + 1] : piece.lengthBeats];
}
