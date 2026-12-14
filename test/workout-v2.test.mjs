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

// Fresh phone: new context, optional old-page data, then open v2.
async function openPhone({ oldData = null, width } = {}) {
  const ctx = await browser.newContext({ ...IPHONE, ...(width ? { viewport: { width, height: 800 } } : {}), serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  if (oldData) {
    await page.goto(`${BASE}/robots.txt`);
    await page.evaluate((d) => localStorage.setItem('wprog-v3', JSON.stringify(d)), oldData);
  }
  await page.goto(URL_V2);
  return { ctx, page, errors };
}
const state = (page) => page.evaluate(() => window.__wk.state());

test('page loads with no errors and shows the next session', async () => {
  const { ctx, page, errors } = await openPhone();
  await assert.doesNotReject(page.waitForSelector('#card h2'));
  assert.match(await page.textContent('#card h2'), /A1, Upper, volume/);
  assert.match(await page.textContent('#startBig'), /Start A1/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('copies the old log once and never writes the old key', async () => {
  const { ctx, page, errors } = await openPhone({ oldData: OLD_DATA });
  const before = await page.evaluate(() => localStorage.getItem('wprog-v3'));
  let s = await state(page);
  assert.equal(s.log.length, 2);
  assert.equal(s.importedCount, 2);
  // Next session is A2 week 1 because A1 and B1 are done.
  assert.match(await page.textContent('#card h2'), /A2/);
  // Log a session in v2.
  await page.click('[data-act="manual"]');
  await page.click('#logSave');
  s = await state(page);
  assert.equal(s.log.length, 3);
  const afterSave = await page.evaluate(() => localStorage.getItem('wprog-v3'));
  assert.equal(afterSave, before, 'old key must be untouched');
  // Reload: no second import, v2 data kept.
  await page.reload();
  s = await state(page);
  assert.equal(s.log.length, 3);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('backup download, reset, undo, and restore round trip', async () => {
  const { ctx, page } = await openPhone({ oldData: OLD_DATA });
  await page.click('#tabLog');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#dlBackup')]);
  assert.match(dl.suggestedFilename(), /^workout-backup-\d{4}-\d{2}-\d{2}\.json$/);
  const file = join(mkdtempSync(join(tmpdir(), 'wk-')), 'b.json');
  await dl.saveAs(file);
  const backup = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(backup.app, 'workout-v2');
  assert.equal(backup.data.log.length, 2);

  await page.click('#resetBtn');
  assert.equal((await state(page)).log.length, 0);
  assert.equal(await page.isVisible('#undoBtn'), true);
  await page.click('#undoBtn');
  assert.equal((await state(page)).log.length, 2);

  await page.click('#resetBtn');
  await page.setInputFiles('#restoreFile', file);
  await page.waitForFunction(() => window.__wk.state().log.length === 2);
  assert.match(await page.textContent('#dataMsg'), /Restored 2/);

  // A bad file is refused and changes nothing.
  const bad = join(dirname(file), 'bad.json');
  writeFileSync(bad, '{"hello":1}');
  await page.setInputFiles('#restoreFile', bad);
  await page.waitForFunction(() => /not a workout backup/.test(document.getElementById('dataMsg').textContent));
  assert.equal((await state(page)).log.length, 2);
  await ctx.close();
});

test('swap just today changes only this day and is saved in the log', async () => {
  const { ctx, page } = await openPhone();
  await page.click('[data-s="B1"]');
  await page.click('[data-swap="1"]');
  await page.click('#altTiles [data-k="bss"]');
  await page.click('#swapToday');
  assert.match(await page.textContent('#card'), /Bulgarian split squat/);
  assert.match(await page.textContent('#card'), /Swapped today/);
  await page.click('[data-act="manual"]');
  await page.click('#logSave');
  const s = await state(page);
  assert.ok(s.log[0].ex.includes('Bulgarian split squat'));
  // Week 2 B1 still has the original.
  await page.click('[data-w="2"]');
  await page.click('[data-s="B1"]');
  assert.match(await page.textContent('#card'), /Reverse lunge/);
  await ctx.close();
});

test('swap every time applies to later weeks and can be undone', async () => {
  const { ctx, page } = await openPhone();
  await page.click('[data-s="A1"]');
  await page.click('[data-swap="4"]');
  await page.click('#altTiles [data-k="hammer"]');
  await page.click('#swapAlways');
  await page.click('[data-w="3"]');
  await page.click('[data-s="A1"]');
  assert.match(await page.textContent('#card'), /Hammer curl/);
  assert.doesNotMatch(await page.textContent('#card'), /Curls/);
  await page.click('[data-swap="4"]');
  await page.click('#swapReset');
  assert.match(await page.textContent('#card'), /Curls/);
  await ctx.close();
});

test('ski version of B1 and B2 switches all five and switches back', async () => {
  const { ctx, page } = await openPhone();
  await page.click('[data-s="B1"]');
  await page.click('[data-act="ski"]');
  const names = await page.$$eval('#card .exname', (els) => els.map((e) => e.textContent));
  assert.deepEqual(names, ['Pause squat', 'Bulgarian split squat', 'Step ups', 'Wall sit', 'Side plank']);
  assert.match(await page.textContent('[data-s="B1"]'), /Ski/);
  assert.match(await page.textContent('#card'), /45 sec/);
  await page.click('[data-s="B2"]');
  await page.click('[data-act="ski"]');
  const b2 = await page.$$eval('#card .exname', (els) => els.map((e) => e.textContent));
  assert.deepEqual(b2, ['Squat pulses', 'Lateral lunge', 'Skater steps', 'Ski tuck hold', 'Split squat hold']);
  await page.click('[data-act="ski"]');
  assert.match(await page.textContent('#card'), /Reverse lunge/);
  await ctx.close();
});

test('timer flashes the screen at each switch and shows hold cues', async () => {
  const { ctx, page, errors } = await openPhone();
  await page.click('[data-s="B1"]');
  await page.click('[data-act="ski"]');
  await page.click('#startBig');
  assert.equal(await page.isVisible('#run'), true);
  assert.match(await page.textContent('#phase'), /Ready/);
  await page.click('#go'); // start
  await page.click('#go'); // pause
  // Skip while paused: ready -> work 1 -> rest -> work 2 ... to the wall sit (set 4)
  for (let i = 0; i < 7; i++) await page.click('#skip');
  assert.match(await page.textContent('#phase'), /Wall sit/);
  assert.match(await page.textContent('#cue'), /Hold all 45 sec\. Bodyweight\./);
  const flashes = Number(await page.getAttribute('#flash', 'data-count'));
  assert.equal(flashes, 7);
  assert.equal(await page.getAttribute('#flash', 'data-last'), 'work');
  await page.click('#skip');
  assert.equal(await page.getAttribute('#flash', 'data-last'), 'rest');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('timer runs and pauses', async () => {
  const { ctx, page } = await openPhone();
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

test('fits a small phone: no sideways scroll, tap targets at least 44px', async () => {
  const { ctx, page } = await openPhone({ width: 360 });
  await page.click('[data-s="B1"]');
  const sw = await page.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(sw <= 360, `page is ${sw}px wide`);
  const small = await page.$$eval('button:not([hidden]), summary, a.vid', (els) =>
    els.filter((e) => e.offsetParent !== null)
      .map((e) => ({ t: e.textContent.trim().slice(0, 20), h: e.getBoundingClientRect().height }))
      .filter((x) => x.h < 44));
  assert.deepEqual(small, []);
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
  assert.match(await page.textContent('h1'), /4 Week Program/);
  assert.match(await page.textContent('#card h2'), /A1/);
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
