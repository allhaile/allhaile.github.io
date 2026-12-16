// Browser tests for /workout-v2/. Run with: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 4173 + Math.floor(Math.random() * 500);
const BASE = `http://127.0.0.1:${PORT}`;
const URL_V2 = `${BASE}/workout-v2/`;
const IPHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const FIXED_NOW = new Date('2026-12-16T10:00:00');

// Data shape saved by the original /workout/ page.
const OLD_DATA = {
  cycle: 1, sound: true, weight: 15,
  log: [
    { cycle: 1, week: 1, sess: 'A1', weight: 15, effort: 6, extra: 'Walk', date: '2026-12-01' },
    { cycle: 1, week: 1, sess: 'B1', weight: 20, effort: 7, extra: 'None', date: '2026-12-02' },
  ],
};

let server, browser;

before(async () => {
  server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: ROOT, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(`${BASE}/robots.txt`); if (r.ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  server?.kill();
});

// Fresh phone with a fixed date. seed = {key: value} written to storage before the page opens.
async function openPhone({ seed = {}, width } = {}) {
  const ctx = await browser.newContext({ ...IPHONE, ...(width ? { viewport: { width, height: 800 } } : {}), serviceWorkers: 'block' });
  const page = await ctx.newPage();
  await page.clock.setFixedTime(FIXED_NOW);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  if (Object.keys(seed).length) {
    await page.goto(`${BASE}/robots.txt`);
    await page.evaluate((s) => { for (const k in s) localStorage.setItem(k, JSON.stringify(s[k])); }, seed);
  }
  await page.goto(URL_V2);
  return { ctx, page, errors };
}
const state = (page) => page.evaluate(() => window.__wk.state());
const names = (page) => page.$$eval('#card .exname', (els) => els.map((e) => e.textContent));

test('loads with Upper and Lower only, Upper first', async () => {
  const { ctx, page, errors } = await openPhone();
  const tiles = await page.$$eval('#types .tile', (els) => els.map((e) => e.firstChild.textContent));
  assert.deepEqual(tiles, ['Upper', 'Lower']);
  assert.match(await page.textContent('#card h2'), /^Upper$/);
  assert.match(await page.textContent('#startBig'), /Start Upper/);
  assert.doesNotMatch(await page.textContent('body'), /Week 1|Heavy|Light|Cycle/);
  assert.deepEqual(await names(page), ['Bent-over row', 'Overhead press', 'Pullover', 'High pull', 'Curls']);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Lower day is squat, Bulgarian, step ups, calf raises, core', async () => {
  const { ctx, page } = await openPhone();
  await page.click('[data-t="L"]');
  assert.deepEqual(await names(page), ['Squat', 'Bulgarian split squat', 'Step ups', 'Calf raises', 'Side plank']);
  await page.click('[data-swap="1"]');
  assert.ok(await page.isVisible('#altTiles [data-k="lunge"]'));
  await page.click('#swapCancel');
  await page.click('[data-swap="4"]');
  const core = await page.$$eval('#altTiles [data-k]', (els) => els.map((e) => e.dataset.k));
  assert.deepEqual(core.sort(), ['deadbug', 'fig8', 'plank', 'side']);
  await ctx.close();
});

test('copies the old page log, A days become Upper, B days Lower, old key untouched', async () => {
  const { ctx, page, errors } = await openPhone({ seed: { 'wprog-v3': OLD_DATA } });
  const before = await page.evaluate(() => localStorage.getItem('wprog-v3'));
  let s = await state(page);
  assert.equal(s.log.length, 2);
  assert.deepEqual(s.log.map((e) => e.type), ['U', 'L']);
  assert.equal(s.importedCount, 2);
  assert.match(await page.textContent('#card h2'), /Upper/);
  assert.match(await page.textContent('[data-t="U"]'), /Next up/);
  await page.click('[data-act="manual"]');
  await page.click('#logSave');
  s = await state(page);
  assert.equal(s.log.length, 3);
  assert.equal(await page.evaluate(() => localStorage.getItem('wprog-v3')), before, 'old key must be untouched');
  await page.reload();
  assert.equal((await state(page)).log.length, 3, 'no second import');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('migrates earlier v2 data (A1/B1 sessions, week swaps) to Upper/Lower', async () => {
  const v1 = {
    v: 1, cycle: 1, sound: true, weight: 20,
    swaps: { B1: { 1: 'bss' } },
    dayswaps: { 'c1w1-B1': { 0: 'psquat' } },
    log: [
      { cycle: 1, week: 1, sess: 'A2', weight: 15, effort: 5, extra: 'None', date: '2026-12-10', ex: ['Bent-over row'] },
      { cycle: 1, week: 1, sess: 'B2', weight: 20, effort: 6, extra: 'Hike', date: '2026-12-11' },
      { junk: true },
    ],
  };
  const { ctx, page, errors } = await openPhone({ seed: { 'workout-v2-data': v1 } });
  const s = await state(page);
  assert.equal(s.v, 2);
  assert.deepEqual(s.log.map((e) => [e.date, e.type]), [['2026-12-10', 'U'], ['2026-12-11', 'L']]);
  assert.deepEqual(s.swaps, { U: {}, L: {} });
  assert.deepEqual(s.dayswaps, {});
  assert.equal(s.cycle, undefined);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('month view shows done and missed days and the consistency rate', async () => {
  const seed = { 'workout-v2-data': { v: 2, log: [
    { date: '2026-12-01', type: 'U', weight: 15, effort: 6, extra: 'None' },
    { date: '2026-12-02', type: 'L', weight: 20, effort: 6, extra: 'None' },
    { date: '2026-12-05', type: 'U', weight: 15, effort: 6, extra: 'None' },
    { date: '2026-12-15', type: 'L', weight: 20, effort: 7, extra: 'None' },
    { date: '2026-11-30', type: 'U', weight: 15, effort: 6, extra: 'None' },
  ] } };
  const { ctx, page, errors } = await openPhone({ seed });
  assert.match(await page.textContent('#monthLine'), /December: 4 of 15 days, 27%/);
  await page.click('#tabMonth');
  assert.equal(await page.textContent('#rateNum'), '27%');
  assert.equal(await page.textContent('#rateTxt'), '4 of 15 days');
  assert.match(await page.textContent('#streak'), /Streak 1/);
  assert.match(await page.getAttribute('[data-day="2026-12-01"]', 'class'), /\bu\b/);
  assert.match(await page.getAttribute('[data-day="2026-12-02"]', 'class'), /\bl\b/);
  assert.match(await page.getAttribute('[data-day="2026-12-03"]', 'class'), /miss/);
  assert.match(await page.getAttribute('[data-day="2026-12-16"]', 'class'), /today/);
  assert.equal(await page.isDisabled('[data-day="2026-12-17"]'), true);
  await page.click('[data-day="2026-12-03"]');
  assert.equal(await page.inputValue('#dIn'), '2026-12-03');
  await page.click('#logSave');
  assert.equal(await page.textContent('#rateTxt'), '5 of 15 days');
  await page.click('[data-nav="-1"]');
  assert.match(await page.textContent('#monthCard h2'), /November 2026/);
  assert.equal(await page.textContent('#rateTxt'), '1 of 30 days');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('reps box: numbers only, kept per set, saved to the log, shown afterwards', async () => {
  const { ctx, page, errors } = await openPhone();
  await page.click('#startBig');
  assert.equal(await page.isVisible('#repBox'), false, 'no reps box before the first set');
  await page.click('#go'); // start
  await page.click('#go'); // pause
  await page.click('#skip'); // round 1, set 1
  assert.match(await page.textContent('#phase'), /Bent-over row/);
  assert.equal(await page.isVisible('#repBox'), true);
  assert.match(await page.textContent('#repLbl'), /Reps, round 1/);
  assert.equal(await page.getAttribute('#repIn', 'inputmode'), 'numeric');
  await page.fill('#repIn', '1a2!');
  assert.equal(await page.inputValue('#repIn'), '12', 'letters are dropped');
  await page.click('#skip'); // rest after set 1: same box, same value
  assert.match(await page.textContent('#repLbl'), /Bent-over row reps, round 1/);
  assert.equal(await page.inputValue('#repIn'), '12');
  await page.click('#skip'); // set 2: empty
  assert.equal(await page.inputValue('#repIn'), '');
  await page.fill('#repIn', '10');
  for (let i = 0; i < 37; i++) await page.click('#skip');
  assert.equal(await page.isVisible('#logDlg'), true);
  await page.click('#logSave');
  const s = await state(page);
  assert.equal(s.log.length, 1);
  assert.equal(s.log[0].type, 'U');
  assert.deepEqual(s.log[0].reps[0], [12, null, null, null]);
  assert.deepEqual(s.log[0].reps[1], [10, null, null, null]);
  assert.match(await page.textContent('#card h2'), /Lower/);
  await page.click('[data-t="U"]');
  assert.match(await page.textContent('#card'), /Today: 12, -, -, -/);
  await page.click('#tabLog');
  assert.match(await page.textContent('#logList'), /Bent-over row 12\/-\/-\/-/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('next Upper day shows last time per round', async () => {
  const seed = { 'workout-v2-data': { v: 2, log: [
    { date: '2026-12-14', type: 'U', weight: 15, effort: 6, extra: 'None',
      ex: ['Bent-over row', 'Overhead press', 'Pullover', 'High pull', 'Curls'],
      reps: [[12, 11, 10, 10], [], [], [], []] },
    { date: '2026-12-15', type: 'L', weight: 20, effort: 6, extra: 'None' },
  ] } };
  const { ctx, page } = await openPhone({ seed });
  assert.match(await page.textContent('#card h2'), /Upper/);
  assert.match(await page.textContent('#card'), /Last: 12, 11, 10, 10/);
  await page.click('#startBig');
  await page.click('#go'); await page.click('#go'); await page.click('#skip');
  assert.equal(await page.textContent('#repLast'), 'Last time: 12');
  await ctx.close();
});

test('timer flashes the screen at each switch and shows hold cues', async () => {
  const { ctx, page, errors } = await openPhone();
  await page.click('[data-t="L"]');
  await page.click('#startBig');
  await page.click('#go'); await page.click('#go');
  for (let i = 0; i < 9; i++) await page.click('#skip'); // to set 5, side plank
  assert.match(await page.textContent('#phase'), /Side plank/);
  assert.match(await page.textContent('#cue'), /Hold 20 sec each side/);
  assert.match(await page.textContent('#repLbl'), /Seconds, round 1/);
  assert.equal(Number(await page.getAttribute('#flash', 'data-count')), 9);
  assert.equal(await page.getAttribute('#flash', 'data-last'), 'work');
  await page.click('#skip');
  assert.equal(await page.getAttribute('#flash', 'data-last'), 'rest');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('timer runs and pauses', async () => {
  const ctx = await browser.newContext({ ...IPHONE, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  await page.goto(URL_V2);
  await page.click('#startBig');
  await page.click('#go');
  await page.waitForTimeout(1300);
  assert.match(await page.textContent('#go'), /Pause/);
  const c1 = await page.textContent('#clock');
  assert.ok(Number(c1) <= 9, `clock should count down, got ${c1}`);
  await page.click('#go');
  assert.match(await page.textContent('#next'), /Paused/);
  await ctx.close();
});

test('swap just today, and every time, and back', async () => {
  const { ctx, page } = await openPhone();
  await page.click('[data-t="L"]');
  await page.click('[data-swap="1"]');
  await page.click('#altTiles [data-k="lunge"]');
  await page.click('#swapToday');
  assert.match(await page.textContent('#card'), /Reverse lunge/);
  assert.match(await page.textContent('#card'), /Swapped today/);
  let s = await state(page);
  assert.deepEqual(s.dayswaps['2026-12-16-L'], { 1: 'lunge' });
  assert.deepEqual(s.swaps.L, {});
  await page.click('[data-swap="4"]');
  await page.click('#altTiles [data-k="fig8"]');
  await page.click('#swapAlways');
  s = await state(page);
  assert.deepEqual(s.swaps.L, { 4: 'fig8' });
  await page.click('[data-swap="4"]');
  await page.click('#swapReset');
  assert.match(await page.textContent('#card'), /Side plank/);
  await ctx.close();
});

test('backup download, reset, undo, and restore round trip', async () => {
  const { ctx, page } = await openPhone({ seed: { 'wprog-v3': OLD_DATA } });
  await page.click('#tabLog');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#dlBackup')]);
  assert.equal(dl.suggestedFilename(), 'workout-backup-2026-12-16.json');
  const file = join(mkdtempSync(join(tmpdir(), 'wk-')), 'b.json');
  await dl.saveAs(file);
  const backup = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(backup.app, 'workout-v2');
  assert.equal(backup.version, 2);
  assert.equal(backup.data.log.length, 2);

  await page.click('#resetBtn');
  assert.equal((await state(page)).log.length, 0);
  await page.click('#undoBtn');
  assert.equal((await state(page)).log.length, 2);

  await page.click('#resetBtn');
  await page.setInputFiles('#restoreFile', file);
  await page.waitForFunction(() => window.__wk.state().log.length === 2);

  const bad = join(dirname(file), 'bad.json');
  writeFileSync(bad, '{"hello":1}');
  await page.setInputFiles('#restoreFile', bad);
  await page.waitForFunction(() => /not a workout backup/.test(document.getElementById('dataMsg').textContent));
  assert.equal((await state(page)).log.length, 2);
  await ctx.close();
});

test('fits a small phone: no sideways scroll, tap targets at least 44px', async () => {
  const { ctx, page } = await openPhone({ width: 360 });
  for (const tab of ['#tabToday', '#tabMonth', '#tabLog']) {
    await page.click(tab);
    const sw = await page.evaluate(() => document.documentElement.scrollWidth);
    assert.ok(sw <= 360, `${tab}: page is ${sw}px wide`);
    const small = await page.$$eval('button:not([hidden]), summary, a.vid', (els) =>
      els.filter((e) => e.offsetParent !== null)
        .map((e) => ({ t: e.textContent.trim().slice(0, 20), h: e.getBoundingClientRect().height }))
        .filter((x) => x.h < 44));
    assert.deepEqual(small, [], tab);
  }
  await ctx.close();
});

test('works offline after the first visit', async () => {
  const ctx = await browser.newContext(IPHONE);
  const page = await ctx.newPage();
  await page.goto(URL_V2);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await ctx.setOffline(true);
  await page.reload();
  assert.match(await page.textContent('h1'), /Workout/);
  assert.match(await page.textContent('#card h2'), /Upper/);
  await ctx.close();
});

test('manifest and icons are valid', async () => {
  const m = await (await fetch(`${URL_V2}manifest.webmanifest`)).json();
  assert.equal(m.display, 'standalone');
  for (const icon of m.icons) {
    const r = await fetch(new URL(icon.src, URL_V2));
    assert.equal(r.status, 200, icon.src);
  }
  assert.equal((await fetch(`${URL_V2}apple-touch-icon.png`)).status, 200);
});

test('the live /workout/ page still uses its own storage key', () => {
  const v1 = readFileSync(join(ROOT, 'workout', 'index.html'), 'utf8');
  assert.match(v1, /KEY='wprog-v3'/);
  const v2 = readFileSync(join(ROOT, 'workout-v2', 'index.html'), 'utf8');
  assert.doesNotMatch(v2, /setItem\(OLD/);
});
