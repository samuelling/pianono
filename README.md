> **Moved.** Pianono is now the Piano app inside **Sensei** (https://linglab.org/sensei/, code in samuelling/Freehands under `piano/`). This repo's page redirects there; the code below is kept for history.

# Pianono

A personal piano trainer that listens to a MIDI keyboard and adapts to the player.
Live at **https://linglab.org/pianono/** (Chrome on a Mac; Web MIDI is Chrome-only).

## How it trains

Every drill runs a 2-down/1-up staircase: two clean attempts in a row make it harder,
one slip makes it easier. That converges on the level passed about 70.7% of the time,
which is shown as the threshold for each skill.

- **Today** — a guided session: rhythm warm-up → technique → passage work → sight-reading → wrap-up.
- **Technique** — major and harmonic-minor scales, major/minor arpeggios, either hand or together,
  with standard fingerings where they are standard. Tempo is the staircase variable (notes/s).
  Each attempt reports note accuracy, timing scatter after removing steady lead/lag and drift,
  drift (rushing/dragging), velocity spread, legato overlap, hand split, and — only when the
  evidence clears a t > 3.2 bar — late thumb crossings and accented thumb notes.
- **Pieces** — import MIDI, MusicXML or .mxl. Play-throughs score every bar; the weakest
  two-bar window becomes a tempo-staircase drill. Wait mode follows you without a click.
- **Sight-reading** — 12 generated levels (VexFlow engraving), staircased on level.
- **Rhythm** — subdivisions, syncopation and 3:2 / 4:3 polyrhythms between the hands.
- **Workshop** — every drill with all its controls. **Progress** — threshold map and trends.

Start attempts with space or a tap of the sustain pedal; Esc stops.
Data lives in this browser's localStorage; Settings has export/import.

## Code

Plain ES modules, no build step. `js/analysis.js` matches played notes to the score and
computes the measures; `js/runner.js` does count-ins and timing on the audio clock;
`js/sight.js` generates reading exercises; `js/pieces.js` parses MIDI/MusicXML.
VexFlow 4.2.5 is vendored in `vendor/` (MIT).

Checks: `node tests/analysis.test.mjs` (synthetic performances through the scoring) and
`python3 tests/smoke.py http://localhost:8765/` (headless Chrome with simulated MIDI).
