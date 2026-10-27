// Drives Glassbox.exe (running under Wine) like a person would: a visible cursor, captions,
// real clicks and typing. Records a video and saves screenshots along the way. (v3 interface)
const { chromium } = require('playwright');
const fs = require('fs'); const path = require('path'); const http = require('http'); const cp = require('child_process');
const SP = process.argv[2];
const OUT = path.join(SP, 'rec', 'out');
const VW = 1536; const VH = 864; // a 1920×1080 screen at 125% scaling
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, 'shots'), { recursive: true });
const inst = JSON.parse(fs.readFileSync(path.join(SP, 'gbrec', 'instance.json'), 'utf8'));
const PORT = inst.port; const TOKEN = inst.token;
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

function apiGet(p) {
  return new Promise((res) => http.get({ host: '127.0.0.1', port: PORT, path: p, headers: { 'x-glassbox-token': TOKEN } }, (r) => { let o = ''; r.on('data', (d) => (o += d)); r.on('end', () => { try { res(JSON.parse(o)); } catch { res(null); } }); }).on('error', () => res(null)));
}
async function until(fn, ms = 30000, every = 250) { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, every)); } throw new Error('timed out'); }
const sessionByProject = async (proj) => { const st = await apiGet('/api/state'); return st && st.sessions.find((s) => s.project === proj); };

(async () => {
  const exe = cp.execSync('ls -d /opt/pw-browsers/chromium_headless_shell-*/chrome-*/chrome-headless-shell').toString().trim().split('\n')[0];
  const browser = await chromium.launch({ executablePath: exe });
  const ctx = await browser.newContext({ viewport: { width: VW, height: VH }, deviceScaleFactor: 1, timezoneId: 'Africa/Lagos', locale: 'en-GB', recordVideo: { dir: OUT, size: { width: VW, height: VH } } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  let shotN = 0;
  const shots = [];
  const wait = (ms) => page.waitForTimeout(ms);

  async function overlay() {
    await page.evaluate(([w, hh]) => {
      if (document.getElementById('rec-cursor')) return;
      const st = document.createElement('style');
      st.textContent = `#rec-cursor{position:fixed;left:${w / 2}px;top:${hh / 2}px;width:20px;height:20px;margin:-3px 0 0 -3px;z-index:99999;pointer-events:none;transition:left .55s cubic-bezier(.3,.7,.3,1),top .55s cubic-bezier(.3,.7,.3,1)}
#rec-cursor svg{filter:drop-shadow(0 2px 4px #0009)}
#rec-ring{position:fixed;width:34px;height:34px;margin:-17px 0 0 -17px;border-radius:50%;border:2px solid #ff5b1f;z-index:99998;pointer-events:none;opacity:0;transform:scale(.4)}
#rec-ring.go{animation:recring .45s ease-out}
@keyframes recring{0%{opacity:.9;transform:scale(.4)}100%{opacity:0;transform:scale(1.4)}}
#rec-cap{position:fixed;bottom:18px;left:50%;transform:translateX(-50%);z-index:99997;pointer-events:none;max-width:680px;padding:9px 18px;border-radius:999px;background:#121618ee;color:#f2f4ef;font:600 14px/1.3 "Instrument Sans","Segoe UI",system-ui,sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transition:opacity .25s;box-shadow:0 8px 24px #0005}
#rec-cap:empty{opacity:0}`;
      document.head.append(st);
      const c = document.createElement('div'); c.id = 'rec-cursor';
      c.innerHTML = '<svg width="20" height="22" viewBox="0 0 20 22"><path d="M2 1.5 2 17.5 6.3 13.6 9.2 20.2 12 19 9.2 12.6 15 12.4Z" fill="#fff" stroke="#000" stroke-width="1.3" stroke-linejoin="round"/></svg>';
      const r = document.createElement('div'); r.id = 'rec-ring';
      const cap = document.createElement('div'); cap.id = 'rec-cap';
      document.body.append(c, r, cap);
    }, [VW, VH]);
  }
  async function caption(text) { await overlay(); await page.evaluate((t) => { document.getElementById('rec-cap').textContent = t; }, text); }
  async function cursorTo(x, y, smooth = true) {
    await page.evaluate(([x, y, s]) => { const c = document.getElementById('rec-cursor'); c.style.transition = s ? '' : 'none'; c.style.left = x + 'px'; c.style.top = y + 'px'; }, [x, y, smooth]);
  }
  async function moveTo(loc, dx = 0.5, dy = 0.5) {
    await overlay();
    let b = null;
    for (let i = 0; i < 8 && !b; i++) { await loc.scrollIntoViewIfNeeded({ timeout: 1500 }).catch(() => {}); b = await loc.boundingBox({ timeout: 1500 }).catch(() => null); if (!b) await wait(250); } // lists redraw while live
    if (!b) throw new Error('no box');
    const x = b.x + b.width * dx; const y = b.y + b.height * dy;
    await cursorTo(x, y);
    await page.mouse.move(x, y, { steps: 6 });
    await wait(600);
    return { x, y };
  }
  async function ring(x, y) { await page.evaluate(([x, y]) => { const r = document.getElementById('rec-ring'); r.style.left = x + 'px'; r.style.top = y + 'px'; r.classList.remove('go'); void r.offsetWidth; r.classList.add('go'); }, [x, y]); }
  async function click(sel, opts = {}) {
    const loc = typeof sel === 'string' ? page.locator(sel).first() : sel;
    const { x, y } = await moveTo(loc, opts.dx, opts.dy);
    await ring(x, y);
    await loc.click({ timeout: 8000 });
    await wait(opts.after == null ? 700 : opts.after);
  }
  async function type(sel, text, delay = 38) {
    const loc = page.locator(sel).first();
    const { x, y } = await moveTo(loc);
    await ring(x, y);
    await page.evaluate((s) => { const el = document.querySelector(s); if (el) el.focus(); }, sel);
    await wait(200);
    await page.keyboard.type(text, { delay });
    await wait(400);
  }
  async function choose(sel, label, after = 900) {
    const loc = page.locator(sel).first();
    const { x, y } = await moveTo(loc);
    await ring(x, y);
    await loc.selectOption({ label });
    await wait(after);
  }
  async function shot(name, note) {
    shotN += 1;
    const file = `${String(shotN).padStart(2, '0')}-${name}.png`;
    await page.evaluate(() => { const c = document.getElementById('rec-cap'); if (c) c.style.visibility = 'hidden'; });
    await page.screenshot({ path: path.join(OUT, 'shots', file) });
    await page.evaluate(() => { const c = document.getElementById('rec-cap'); if (c) c.style.visibility = ''; });
    shots.push({ file, note });
    log('shot', file);
  }
  // Scrolls like a person would (a wheel nudge first), so a live story stops following and stays put.
  async function toEl(sel, pad = 14) { await moveTo(page.locator('#feed'), 0.5, 0.5); await page.mouse.wheel(0, -40); await wait(80); await page.evaluate(([s, p]) => { const el = document.querySelector(s); const f = document.querySelector('#feed'); if (el && f) f.scrollTo({ top: f.scrollTop + el.getBoundingClientRect().top - f.getBoundingClientRect().top - p, behavior: 'smooth' }); }, [sel, pad]); await wait(1000); }
  async function scrollEl(sel, top) { await page.evaluate(([s, t]) => { const el = document.querySelector(s); if (el) el.scrollTo({ top: t === 'end' ? el.scrollHeight : t, behavior: 'smooth' }); }, [sel, top]); await wait(900); }
  // Sweep the cursor along the timeline until the tooltip names the step we want.
  async function sweepScope(re, { lane = 0, lanes = 1, from = 0.02, step = 12, click: doClick = false } = {}) {
    await overlay();
    const box = await page.locator('#scope').boundingBox();
    const L = lanes > 1 ? 84 : 12; const BAND = (box.height - 42) / lanes;
    const y = box.y + 22 + lane * BAND + BAND * 0.6;
    let hit = null;
    for (let x = box.x + L + (box.width - L - 20) * from; x < box.x + box.width - 20; x += step) {
      await page.mouse.move(x, y);
      await cursorTo(x, y, false);
      await wait(40);
      const ok = await page.evaluate((src) => { const t = document.getElementById('tip'); return !t.hidden && new RegExp(src, 'i').test(t.textContent); }, re.source);
      if (ok) { hit = { x, y }; break; }
    }
    await page.evaluate(() => { document.getElementById('rec-cursor').style.transition = ''; });
    if (hit && doClick) { await wait(700); await ring(hit.x, hit.y); await page.mouse.click(hit.x, hit.y); await wait(900); }
    return hit;
  }
  // Open a step's row in the story (failed or running steps are already open), then its full details.
  async function openRow(text) { if (!(await page.locator(`.act.open:has(.act-h:has-text("${text}"))`).count())) await click(`.act-h:has-text("${text}")`, { after: 900 }); }
  async function rowDetails(text) { await openRow(text); await click(`.act.open:has(.act-h:has-text("${text}")) .actions >> text=All details`, { after: 1200 }); }
  async function closeDetails() { if (await page.locator('body.det-open').count()) await click('#detToggle', { after: 600 }); }
  async function menuPick(label) { await click(`.menu .mi:has-text("${label}")`, { after: 700 }); }
  async function scene(name, fn) { try { log('scene', name); await fn(); } catch (e) { log('SCENE FAILED', name, e.message); errors.push(`${name}: ${e.message}`); await page.keyboard.press('Escape').catch(() => {}); } }

  await page.goto(`http://127.0.0.1:${PORT}/?t=${TOKEN}`);
  await wait(2200);
  await overlay();

  await scene('welcome', async () => {
    await caption('Glassbox: see what your AI agents are doing, step by step');
    await wait(3200);
    await shot('welcome', 'First start: your recent agent sessions on the left, a short checklist in the middle.');
  });

  await scene('accounts', async () => {
    await caption('Uses your own Claude and ChatGPT sign-ins');
    await click('.top-right .acct >> nth=0', { after: 1600 });
    await shot('accounts', 'Accounts: Claude (through Claude Code) and ChatGPT (through Codex). Sign-in happens in the official tools; Glassbox never sees passwords. Claude app tasks on this PC show up too.');
    await click('.dlg-f >> text=Done');
  });

  await scene('live control', async () => {
    await caption('Live control: pause, step and message Claude Code');
    await click('.top-right .switch', { after: 900 });
    await shot('settings', 'Settings, before turning on Live control.');
    await click('.setrow >> nth=0', { after: 1500 });
    await click('.setrow >> nth=1', { after: 900 });
    await shot('live-control-on', 'Live control on: Glassbox added its hooks to Claude Code’s settings (a backup was saved first). Permission prompts can be answered here too.');
    await click('.dlg-f >> text=Done');
  });

  await scene('a session', async () => {
    await caption('Open any session: the timeline on top, the story below');
    await click('.sitem:has-text("weather-app")', { after: 1800 });
    await shot('session', 'A finished Claude Code session. One header line (what it was asked, where, how many steps), the timeline (main agent and its helper), then the story: what it thought and did, one short row per step.');
    await caption('Every block on the timeline is one step: hover to see it');
    const h = await sweepScope(/Run the test suite/, { lanes: 2, from: 0.2 });
    await wait(900);
    await shot('timeline-hover', h ? 'Hovering a step on the timeline: the failed test run, when it started and how long it took.' : 'Hovering the timeline.');
  });

  await scene('fold', async () => {
    await caption('Scroll back through the story: the timeline folds out of the way');
    const fb = await page.locator('#feed').boundingBox();
    await moveTo(page.locator('#feed'), 0.5, 0.6);
    for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, -260); await wait(120); }
    await wait(900);
    await shot('timeline-folded', 'Reading back through the story: the timeline folds into a thin strip so the story gets the room. Scroll back to the end (or press T) and it opens again.');
    await caption('Back at the latest step, it opens again');
    for (let i = 0; i < 8; i++) { await page.mouse.wheel(0, 400); await wait(100); }
    await wait(1200);
    void fb;
  });

  await scene('open a step', async () => {
    await caption('Click it: the step opens right in the story');
    const h = await sweepScope(/Run the test suite/, { lanes: 2, from: 0.2, click: true });
    if (!h) await click('.act-h:has-text("Run the test suite")', { after: 1000 });
    await wait(900);
    await shot('step-open', 'Clicked: the story jumps to that step and opens it — the exact command and the end of its output. The timeline marks the moment.');
    await caption('All details: the full record, in a side panel');
    await rowDetails('Run the test suite');
    await shot('details-panel', 'All details: the full command, the whole output, the reasoning before it, and Explain & fact-check.');
    await scrollEl('#inspBody', 'end');
    await closeDetails();
    await page.keyboard.press('Escape');
    await wait(500);
  });

  await scene('replay', async () => {
    await caption('Replay: watch the whole session play back');
    if (await page.locator('#trace.mini').count()) await click('#scopeCtl .iconbtn', { after: 600 });
    await click('#scopeCtl >> text=Replay', { after: 200 });
    for (let i = 0; i < 4; i++) { const t = await page.locator('#scopeCtl [title="Replay speed"]').textContent(); if (/^16/.test(t.trim())) break; await page.locator('#scopeCtl [title="Replay speed"]').click(); await wait(150); }
    await wait(2600);
    await shot('replay', 'Replay at 16×: the cursor sweeps the timeline and the story follows it; steps it hasn’t reached yet are dimmed.');
    await wait(2600);
    const stopBtn = page.locator('#scopeCtl button:has-text("Stop")');
    if (await stopBtn.count()) { const { x, y } = await moveTo(stopBtn.first()); await ring(x, y); await page.evaluate(() => { const b = [...document.querySelectorAll('#scopeCtl button')].find((x) => /Stop/.test(x.textContent)); if (b) b.click(); }); await wait(600); }
    await page.keyboard.press('Escape');
    await wait(400);
  });

  await scene('files', async () => {
    await caption('Files: what it read and what it changed');
    await click('.viewbar >> text=Files', { after: 1200 });
    await shot('files', 'Files: every file it touched, grouped by folder. Blue bars are reads, green bars are edits; the latest one is marked.');
    await caption('Click a file: only the steps that touched it');
    await click('.tile:has-text("ForecastList.test.tsx")', { after: 1300 });
    await shot('file-filter', 'Filtered to one file: the steps that touched ForecastList.test.tsx, with the thoughts behind them.');
    await click('.viewbar .fchip.on', { after: 800 });
  });

  await scene('helper agent', async () => {
    await caption('Helper agents: show just one');
    const sel = page.locator('.viewbar select.sel').first();
    const labels = await sel.locator('option').allTextContents();
    const helper = labels.find((l) => l !== 'All agents' && l !== 'main agent');
    await choose('.viewbar select.sel', helper, 1300);
    await shot('helper-agent', 'Only the helper agent: the question it was given, the page it read and its answer.');
    await choose('.viewbar select.sel', 'All agents', 700);
  });

  await scene('experiment', async () => {
    await caption('When an agent runs an experiment, Glassbox charts it');
    await click('.sitem:has-text("data-pipeline")', { after: 1500 });
    await toEl('.measure', 60);
    await wait(800);
    await shot('experiment', 'An experiment read from the agent’s own words: pandas vs polars on the same file, timing and memory charted from its output.');
  });

  await scene('codex', async () => {
    await caption('Codex sessions work the same way');
    await click('.sitem:has-text("ml-lab")', { after: 1500 });
    await scrollEl('#feed', 0);
    await wait(500);
    await shot('codex', 'A Codex session: an ablation of warmup vs no warmup, charted per epoch.');
  });

  await scene('claude app', async () => {
    await caption('Tasks from the Claude desktop app show up too');
    await click('.sitem:has-text("receipts")', { after: 1500 });
    await shot('claude-app-task', 'A task from the Claude desktop app, read from its files on this PC: the folder you gave it, every step and the spreadsheet it made. (Ordinary claude.ai chats live online, so they can’t appear here.)');
  });

  await scene('explain', async () => {
    await caption('Explain & fact-check: what it said vs what it ran');
    await click('.sitem:has-text("shop-api")', { after: 1500 });
    await rowDetails('Run the cart tests');
    await click('#inspBody >> text=Explain & fact-check', { after: 300 });
    await shot('explain-loading', 'Asking your own AI to explain this step.');
    await page.waitForSelector('#inspBody .report', { timeout: 30000 });
    await wait(900);
    await shot('explain-result', 'In plain words, plus the fact-check: “summing whole cents fixes it” is contradicted by the test output.');
    await scrollEl('#inspBody', 'end');
    await caption('Ask anything about a step');
    await type('#inspBody .ask input', 'Why did the test still fail?');
    await click('#inspBody .ask >> text=Ask', { after: 300 });
    await page.waitForFunction(() => [...document.querySelectorAll('#inspBody .answer')].some((a) => !a.querySelector('.spin')), null, { timeout: 30000 });
    await wait(700);
    await scrollEl('#inspBody', 'end');
    await shot('ask-answer', 'A question about the step, answered from the session’s own record.');
    await closeDetails();
  });

  await scene('search', async () => {
    await caption('Search every session');
    await type('#search', 'invoice', 70);
    await wait(700);
    await shot('search', 'Searching sessions.');
    await page.fill('#search', '');
    await page.locator('#search').dispatchEvent('input');
  });

  await scene('demo', async () => {
    await caption('Demo: an agent runs a small experiment, live');
    await click('.sitem:has-text("Demo")', { after: 600 });
    await click('.shead >> text=Restart demo', { after: 3000 });
    await shot('demo-start', 'The demo starts: the task, its first thought and the file it reads. The bar at the bottom is how you steer it.');
    await caption('Ask me first: stop before any command');
    await click('.deck >> text=Ask me first', { after: 700 });
    await shot('ask-me-first', 'Ask me first: pick the kinds of step it must stop and ask you about.');
    await menuPick('Commands');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.standby', { timeout: 30000 });
    await wait(900);
    await shot('demo-asks', 'It stopped before running a command: the exact command, with Allow or Block. Nothing runs until you choose.');
    await click('.standby >> text=Allow', { after: 600 });
    await caption('The run’s numbers are charted as they arrive');
    await wait(1800);
    await toEl('.measure', 60);
    await shot('demo-live', 'While it runs: the experiment panel fills in live, one line per arm.');
    await click('.deck >> text=Ask me first', { after: 500 });
    await menuPick('Commands');
    await page.keyboard.press('Escape');
    await until(async () => { const s = await apiGet('/api/session?id=demo'); return s && s.events.some((e) => e.kind === 'tool' && e.name === 'Bash' && e.status === 'ok'); }, 40000);
    await wait(1500);
    await toEl('.measure', 60);
    await shot('demo-done', 'The run finished: the variance gap (right) shoots up after step 300 while the losses split.');
    await caption('Fact-check catches it: “identical” arms, different seeds');
    await click('.measure >> text=Explain & fact-check', { after: 1800 });
    await shot('demo-explained', 'The experiment explained in plain words: what each arm is and what it is trying to find out.');
    await scrollEl('#inspBody', 'end');
    await wait(600);
    await shot('demo-factcheck', 'Said vs did: four claims supported, one contradicted (the two arms start from different random seeds).');
    await closeDetails();
  });

  await scene('demo controls', async () => {
    await caption('Pause it before its next step');
    await click('.shead >> text=Restart demo', { after: 900 });
    await click('.deck >> text=Pause', { after: 200 });
    await page.waitForSelector('.standby', { timeout: 15000 });
    await wait(1000);
    await shot('demo-paused', 'Paused: the next step is held, and you can see exactly what it is about to do.');
    await caption('Step once: let exactly one step through');
    await click('.deck >> text=Step once', { after: 300 });
    await page.waitForSelector('.standby', { state: 'detached', timeout: 10000 }).catch(() => {});
    await page.waitForSelector('.standby', { timeout: 15000 });
    await wait(800);
    await caption('Block a step and tell it why');
    await type('.standby input', 'Try a 300-step run first, it’s quicker');
    await shot('demo-block', 'Blocking a step with a note.');
    await click('.standby >> text=Block', { after: 2200 });
    await caption('Message it: it reads this at its next step');
    await click('.deck >> text=Resume', { after: 600 });
    await type('.compose textarea', 'Use one shared seed for both arms');
    await click('.compose >> text=Send', { after: 900 });
    await shot('demo-message', 'Message queued: delivered right after its next step.');
    await until(async () => { const s = await apiGet('/api/session?id=demo'); return s && s.control.queue.some((q) => q.deliveredAt); }, 40000);
    await wait(1500);
    await shot('demo-delivered', 'Delivered: the agent picked up the message in its next thought.');
  });

  await scene('terminal session', async () => {
    await caption('A Claude Code session from a terminal: steerable too');
    const child = cp.spawn(process.execPath, [path.join(SP, 'rec', 'terminal-agent.js')], { env: { ...process.env, CLAUDE_CONFIG_DIR_LINUX: path.join(SP, 'rec', 'home', '.claude') }, stdio: 'ignore' });
    child.unref();
    await until(async () => { const s = await sessionByProject('budget-tracker'); return s && s.isLive; }, 30000);
    await wait(600);
    await click('.sitem:has-text("budget-tracker")', { after: 900 });
    await caption('Ask me first: before every file edit');
    await click('.deck >> text=Ask me first', { after: 500 });
    await menuPick('File edits');
    await page.keyboard.press('Escape');
    await shot('terminal-live', 'A session started in a terminal appears under Live now. Ask me first is set to file edits.');
    await page.waitForSelector('.standby', { timeout: 30000 });
    await wait(900);
    await shot('terminal-asks', 'It stopped before its first edit: the change it wants to make, before it makes it.');
    if (await page.locator('.standby:has-text("db.py")').count()) {
      await click('.standby >> text=Allow', { after: 600 });
      await page.waitForSelector('.standby', { state: 'detached', timeout: 10000 }).catch(() => {});
    }
    await page.waitForSelector('.standby:has-text("charts.py")', { timeout: 30000 });
    await wait(800);
    await caption('Block a change you don’t want');
    await type('.standby input', 'Don’t touch the chart code, add a table instead');
    await click('.standby >> text=Block', { after: 1400 });
    await page.waitForSelector('.standby', { timeout: 20000 }).catch(() => {});
    await wait(700);
    await shot('terminal-blocked', 'It read the note and changed approach: now it wants to write a separate table template instead.');
    await click('.standby >> text=Allow', { after: 300 });
    await caption('Message it while it works');
    await page.waitForSelector('.compose textarea', { timeout: 8000 }).catch(() => {});
    await type('.compose textarea', 'Also add a CSV download link above the chart', 15);
    log('compose value:', await page.locator('.compose textarea').inputValue().catch(() => 'none'));
    if (await page.locator('.compose button:has-text("Send")').count()) await click('.compose button:has-text("Send")', { after: 300 });
    log('queue:', JSON.stringify((await apiGet('/api/session?id=' + (await sessionByProject('budget-tracker')).id)).control.queue));
    await caption('Answer its permission prompts here');
    const s0 = await sessionByProject('budget-tracker');
    await until(async () => { const s = await apiGet('/api/session?id=' + s0.id); return s && s.control.pending.some((p) => p.kind === 'permission'); }, 40000);
    await wait(900);
    await shot('terminal-permission', 'It wants to commit: the permission prompt shows up here with the exact command.');
    await click('.standby:has-text("Needs your OK") >> text=Allow', { after: 500 });
    if (await page.locator('.compose textarea').count() && (await page.locator('.compose textarea').inputValue())) await click('.compose button:has-text("Send")', { after: 400 });
    if (await page.locator('.deck button:has-text("Ask me first")').count()) { await click('.deck button:has-text("Ask me first")', { after: 500 }); await menuPick('File edits'); await page.keyboard.press('Escape'); }
    for (let i = 0; i < 4 && (await page.locator('.standby:has-text("Stopped to ask you")').count()); i++) { await click('.standby:has-text("Stopped to ask you") >> text=Allow', { after: 700 }); }
    await until(async () => { const s = await apiGet('/api/session?id=' + s0.id); return s && s.events.some((e) => e.kind === 'say'); }, 40000);
    await wait(1500);
    await shot('terminal-done', 'Done: its summary, the commit, and every step on the timeline. The message typed while the permission card was up was kept and sent once the card closed; it waits for the agent’s next turn.');
  });

  await scene('new agent', async () => {
    await caption('Start an agent here: it asks before changing anything');
    await click('.top-right >> text=New agent', { after: 900 });
    await page.fill('#naCwd', '');
    await type('#naCwd', 'C:\\Users\\ada\\projects\\recipe-box', 25);
    await type('#naPrompt', 'Add a script that greets the user by name, then run it.', 28);
    await wait(500);
    await shot('new-agent', 'New agent: Claude or ChatGPT, the project folder, the task, and how much it may do without asking.');
    await click('dialog >> text=Start agent', { after: 1500 });
    await page.waitForSelector('.standby', { timeout: 40000 });
    await wait(900);
    await shot('launched-asks', 'It wants to create a file: the path and the content, with Allow or Block.');
    await click('.standby >> text=Allow', { after: 800 });
    await page.waitForSelector('.standby', { state: 'detached', timeout: 10000 }).catch(() => {});
    await page.waitForSelector('.standby', { timeout: 30000 });
    await wait(600);
    await click('.standby >> text=Allow', { after: 800 });
    const sid = await until(async () => { const st = await apiGet('/api/state'); const s = st && st.sessions.find((x) => x.project === 'recipe-box'); return s && s.launch && s.launch.state === 'idle' ? s.id : null; }, 40000);
    await wait(1300);
    await shot('launched-done', 'Finished its turn. The box at the bottom now sends follow-ups straight to it.');
    await caption('Send a follow-up');
    await type('.compose textarea', 'Make the greeting depend on the time of day');
    await click('.compose >> text=Send', { after: 400 });
    for (let i = 0; i < 2; i++) { await page.waitForSelector('.standby', { timeout: 40000 }); await wait(700); await click('.standby >> text=Allow', { after: 700 }); await page.waitForSelector('.standby', { state: 'detached', timeout: 10000 }).catch(() => {}); }
    await until(async () => { const s = await apiGet('/api/session?id=' + sid); return s && s.launch.state === 'idle' && s.events.filter((e) => e.kind === 'say').length >= 2; }, 40000);
    await wait(1300);
    await shot('followup-done', 'The follow-up ran: an edit, a new run and its answer. The first request folded itself into one line at the top.');
    await caption('Older requests fold into one line');
    await scrollEl('#feed', 0);
    await wait(700);
    await click('.fold', { after: 1200 });
    await shot('request-unfolded', 'Clicking a folded request opens everything it did for it again; Fold puts it back.');
  });

  await scene('appearance', async () => {
    await caption('Make it yours: theme, colour, text size, layout');
    await click('.top-right [title=Appearance]', { after: 900 });
    await click('#dlg .seg >> text=Dark', { after: 600 });
    await click('#dlg .swatch[title=Violet]', { after: 600 });
    await shot('appearance', 'Appearance: theme, accent colour, text size, spacing, timeline height and how much each step shows. Saved for next time.');
    await click('#dlg .dlg-f >> text=Done', { after: 900 });
    await shot('dark-violet', 'Dark theme with a violet accent.');
    await click('.top-right [title=Appearance]', { after: 600 });
    await click('#dlg .dlg-f >> text=Reset', { after: 500 });
    await click('#dlg .dlg-f >> text=Done', { after: 600 });
  });

  await scene('end', async () => {
    await caption('Glassbox: one Windows app, everything stays on your PC');
    await click('.sitem:has-text("weather-app")', { after: 1800 });
    await wait(2500);
  });

  await ctx.close();
  const vid = fs.readdirSync(OUT).find((f) => f.endsWith('.webm'));
  // Stills at other window sizes.
  const still = async (opts, url, name, note, fn) => {
    const c2 = await browser.newContext({ timezoneId: 'Africa/Lagos', locale: 'en-GB', ...opts });
    const p2 = await c2.newPage();
    await p2.goto(`http://127.0.0.1:${PORT}/?t=${TOKEN}${url}`);
    await p2.waitForTimeout(2500);
    if (fn) await fn(p2).catch((e) => errors.push(name + ': ' + e.message));
    shotN += 1;
    const f = `${String(shotN).padStart(2, '0')}-${name}.png`;
    await p2.screenshot({ path: path.join(OUT, 'shots', f) });
    shots.push({ file: f, note });
    await c2.close();
  };
  const st = await apiGet('/api/state');
  const weather = st.sessions.find((s) => s.project === 'weather-app');
  await still({ viewport: { width: 1180, height: 760 } }, '#' + encodeURIComponent(weather.id), 'narrow-details', 'A narrower window (1180 px): opening the details panel moves the sessions list aside so the story keeps its room. The button at the top left brings the list back.', async (p2) => {
    await p2.locator('.act-h:has-text("Build the app")').first().click(); await p2.waitForTimeout(600);
    await p2.locator('.act.open:has(.act-h:has-text("Build the app")) .actions >> text=All details').first().click(); await p2.waitForTimeout(1200);
  });
  await still({ viewport: { width: 1280, height: 720 } }, '#' + encodeURIComponent(weather.id), 'small-window', 'A smaller window (1280×720): the columns shrink to fit and the timeline gets shorter, so the story keeps its room.', async (p2) => {
    await p2.locator('.act-h:has-text("Build the app")').first().click(); await p2.waitForTimeout(600);
    await p2.locator('.act.open:has(.act-h:has-text("Build the app")) .actions >> text=All details').first().click(); await p2.waitForTimeout(1200);
  });
  await still({ viewport: { width: 1920, height: 1050 }, colorScheme: 'dark' }, '#' + encodeURIComponent(weather.id), 'large-dark', 'A large window in dark mode (follows Windows): sessions, story and details side by side.', async (p2) => {
    await p2.locator('.act.open:has(.act-h:has-text("Run the test suite")) .actions >> text=All details').first().click(); await p2.waitForTimeout(1200);
  });
  await browser.close();
  fs.writeFileSync(path.join(OUT, 'shots.json'), JSON.stringify(shots, null, 2));
  log('video', vid, 'shots', shots.length, 'errors', JSON.stringify(errors));
})().catch((e) => { console.error(e); process.exit(1); });
