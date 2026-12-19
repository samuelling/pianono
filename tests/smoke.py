"""Scripted check: load each view, play simulated MIDI into the drills, screenshot."""
import sys, json, time
from playwright.sync_api import sync_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:8765/'
OUT = sys.argv[2] if len(sys.argv) > 2 else '/tmp/shots'
import os; os.makedirs(OUT, exist_ok=True)

PLAY = """
async ({jitter, wrong, skip, lag, rush}) => {
  // wait for a run to start, then play its expected notes with noise
  const t1 = performance.now();
  while (!window.__pianonoRun || window.__pianonoRun.used) { await new Promise(r => setTimeout(r, 20)); if (performance.now() - t1 > 5000) return 'no run'; }
  const run = window.__pianonoRun; run.used = true;
  const exp = [...run.expected].sort((a,b)=>a.t-b.t);
  let k = 0;
  const t0 = exp[0].t;
  for (const e of exp) {
    k++;
    if (skip && k === skip) continue;
    const drift = rush ? -(e.t - t0) * rush : 0;
    const t = e.t + lag + drift + (Math.random()*2-1)*jitter;
    const wait = t - performance.now();
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    const p = (wrong && k === wrong) ? e.p + 1 : e.p;
    window.__pianonoInject({type:'on', note:p, vel: 70 + Math.round(Math.random()*10), t});
    setTimeout(() => window.__pianonoInject({type:'off', note:p, t: performance.now()}), Math.max(30, run.msPerBeat*0.45));
  }
  await new Promise(r => setTimeout(r, run.msPerBeat * 2 + 600));
  return 'played ' + exp.length;
}
"""

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--autoplay-policy=no-user-gesture-required'])
    pg = b.new_page(viewport={'width': 1200, 'height': 900})
    errs = []
    pg.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
    pg.on('console', lambda m: errs.append('console: ' + m.text) if m.type == 'error' else None)
    pg.goto(URL + '#today')
    pg.wait_for_timeout(800)
    pg.mouse.click(5, 300)
    pg.screenshot(path=f'{OUT}/01_today.png', full_page=True)

    # Step 1 rhythm: two attempts
    for i in range(2):
        pg.keyboard.press('Space')
        print('rhythm', pg.evaluate(PLAY, {'jitter': 12, 'wrong': 0, 'skip': 0, 'lag': -15, 'rush': 0}))
        pg.wait_for_timeout(300)
    pg.screenshot(path=f'{OUT}/02_rhythm.png', full_page=True)
    pg.keyboard.press('Space')  # next step
    pg.wait_for_timeout(500)

    # Step 2 technique: clean, clean, sloppy, uneven
    plans = [dict(jitter=6, wrong=0, skip=0, lag=-10, rush=0), dict(jitter=6, wrong=0, skip=0, lag=-10, rush=0),
             dict(jitter=6, wrong=5, skip=0, lag=0, rush=0), dict(jitter=45, wrong=0, skip=0, lag=0, rush=0.03)]
    for i, pl in enumerate(plans):
        pg.keyboard.press('Space')
        print('tech', pg.evaluate(PLAY, pl))
        pg.wait_for_timeout(400)
        print('  ', pg.inner_text('.result .verdict'), '|', pg.inner_text('.result .diag'))
        if i == 0:
            pg.screenshot(path=f'{OUT}/03_tech_clean.png', full_page=True)
    pg.screenshot(path=f'{OUT}/04_tech_uneven.png', full_page=True)

    # Jump to sight-reading step
    pg.click('.step:nth-child(4) .step-head')
    pg.wait_for_timeout(700)
    pg.screenshot(path=f'{OUT}/05_sight.png', full_page=True)
    pg.keyboard.press('Space')
    print('sight', pg.evaluate(PLAY, dict(jitter=20, wrong=0, skip=3, lag=0, rush=0)))
    pg.wait_for_timeout(500)
    print('  ', pg.inner_text('.result .verdict'))
    pg.screenshot(path=f'{OUT}/06_sight_result.png', full_page=True)

    # Workshop sight levels: render every level to catch engraving errors
    pg.goto(URL + '#workshop/sight'); pg.wait_for_timeout(500)
    for lv in range(1, 13):
        pg.select_option('.card select >> nth=1', str(lv))
        pg.wait_for_timeout(250)
        n = pg.evaluate("document.querySelectorAll('.score svg').length")
        if lv in (6, 9, 10, 11, 12):
            pg.screenshot(path=f'{OUT}/07_level{lv}.png', clip={'x': 0, 'y': 0, 'width': 1200, 'height': 560})
        if not n: print('level', lv, 'did not render')

    # Pieces: import the test MusicXML and MIDI
    pg.goto(URL + '#workshop/pieces'); pg.wait_for_timeout(400)
    pg.set_input_files('.drop input[type=file]', '/home/claude/pianono/tests/test.musicxml')
    pg.wait_for_timeout(600)
    pg.set_input_files('.drop input[type=file]', '/home/claude/pianono/tests/test.mid')
    pg.wait_for_timeout(600)
    pg.screenshot(path=f'{OUT}/08_pieces.png', full_page=True)
    pg.click('.piece >> nth=0 >> button.primary')
    pg.wait_for_timeout(500)
    pg.keyboard.press('Space')
    print('piece', pg.evaluate(PLAY, dict(jitter=15, wrong=7, skip=12, lag=0, rush=0)))
    pg.wait_for_timeout(500)
    print('ERRS so far', errs)
    print('  ', pg.inner_text('.result'))
    pg.screenshot(path=f'{OUT}/09_piece_result.png', full_page=True)

    pg.goto(URL + '#progress'); pg.wait_for_timeout(700)
    pg.screenshot(path=f'{OUT}/10_progress.png', full_page=True)
    pg.goto(URL + '#settings'); pg.wait_for_timeout(400)
    pg.screenshot(path=f'{OUT}/11_settings.png', full_page=True)
    print('ERRORS:', json.dumps(errs, indent=1))
    b.close()
