// Layout review: folding, auto widths, details panel, multi-request sessions, at real window sizes.
const { chromium } = require('playwright');
const fs = require('fs');
const SP = process.argv[2]; const W = Number(process.argv[3] || 1536); const H = Number(process.argv[4] || 800);
const only = process.argv[5] || 'all';
(async () => {
  const inst = JSON.parse(fs.readFileSync(SP + '/gbreview/instance.json', 'utf8'));
  const exe = require('child_process').execSync('ls -d /opt/pw-browsers/chromium_headless_shell-*/chrome-*/chrome-headless-shell').toString().trim().split('\n')[0];
  const b = await chromium.launch({ executablePath: exe });
  const p = await b.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1, colorScheme: process.env.DARK ? 'dark' : 'light' });
  const errs = [];
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  const OUT = SP + '/shots4'; fs.mkdirSync(OUT, { recursive: true }); const PFX = (process.env.PFX || '') + `${W}x${H}-`;
  await p.goto(`http://127.0.0.1:${inst.port}/?t=${inst.token}`);
  await p.waitForTimeout(1500);
  const snap = async (name) => { await p.screenshot({ path: `${OUT}/${PFX}${name}.png` }); console.log('shot', name); };
  const state = async () => p.evaluate(() => ({ folded: document.querySelector('#trace')?.classList.contains('mini'), now: !document.querySelector('#now')?.hidden, side: document.body.className, feedH: document.querySelector('#feed')?.clientHeight }));
  if (only === 'all' || only === 'a') {
    await p.click('.sitem:has-text("weather-app")'); await p.waitForTimeout(900); await snap('a1-session'); console.log(await state());
    await p.mouse.move(800, 600); await p.mouse.wheel(0, -900); await p.waitForTimeout(700); await snap('a2-scrolled-up-folded'); console.log(await state());
    await p.mouse.wheel(0, 4000); await p.waitForTimeout(700); await snap('a3-back-at-end'); console.log(await state());
    await p.click('.act-h:has-text("Build the app")'); await p.waitForTimeout(500);
    await p.click('.act.open:has(.act-h:has-text("Build the app")) .actions >> text=All details'); await p.waitForTimeout(800); await snap('a4-details'); console.log(await state());
    await p.keyboard.press('Escape'); await p.waitForTimeout(300);
  }
  if (only === 'all' || only === 'b') {
    await p.click('.sitem:has-text("recipe-box")'); await p.waitForTimeout(900); await snap('b1-two-requests'); console.log(await state());
    await p.click('.fold').catch(() => {}); await p.waitForTimeout(600); await snap('b2-unfolded'); console.log(await state());
    await p.click('.sitem:has-text("data-pipeline")'); await p.waitForTimeout(900); await snap('b3-thinking-clamped');
  }
  if (only === 'c') {
    if (!(await p.locator('.sitem').first().isVisible())) { await p.click('#sideToggle'); await p.waitForTimeout(400); await snap('c0-sessions-float'); }
    await p.click('.sitem:has-text("weather-app")'); await p.waitForTimeout(900); await snap('c1-session'); console.log(await state());
    await p.click('.act-h:has-text("Build the app")'); await p.waitForTimeout(400);
    await p.click('.act.open:has(.act-h:has-text("Build the app")) .actions >> text=All details'); await p.waitForTimeout(800); await snap('c2-details'); console.log(await state());
    await p.keyboard.press('Escape'); await p.waitForTimeout(500); await snap('c3-details-closed'); console.log(await state());
  }
  if (only === 'd') {
    await p.click('.sitem:has-text("Demo")'); await p.waitForTimeout(400);
    await p.click('.shead >> text=Restart demo'); await p.waitForTimeout(7000); await snap('d1-live'); console.log(await state());
    await p.click('.deck >> text=Pause'); await p.waitForSelector('.standby', { timeout: 20000 }); await p.waitForTimeout(600); await snap('d2-held'); console.log(await state());
    await p.click('.deck >> text=Resume'); await p.waitForTimeout(300);
  }
  console.log('ERRORS:', JSON.stringify(errs));
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
