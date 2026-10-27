'use strict';
// Screenshots and a console-error check at the brief's four window sizes, light and dark.
// Drives Microsoft Edge over the DevTools protocol (no Playwright needed) against a running
// Glassbox, found through its data folder's instance.json.
//   GLASSBOX_DATA_DIR=.cache/dev-data node tools/testing/shots.js <run id> [out dir]
// Pictures show the person's own sessions, so the default out dir (research/) is gitignored.
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');

const SIZES = [[1366, 768], [1536, 864], [1920, 1080], [2560, 1440]];
const THEMES = ['light', 'dark'];
const RUN = process.argv[2];
const OUT = path.resolve(process.argv[3] || path.join(__dirname, '..', '..', 'research', 'screenshots'));
const DATA = path.resolve(process.env.GLASSBOX_DATA_DIR || path.join(process.env.LOCALAPPDATA, 'Glassbox'));
const EDGE = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA]
  .filter(Boolean).map((d) => path.join(d, 'Microsoft', 'Edge', 'Application', 'msedge.exe')).find((f) => fs.existsSync(f));

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function devtools(port) {
  for (let i = 0; i < 50; i++) {
    try { const l = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json()); const p = l.find((x) => x.type === 'page'); if (p) return p.webSocketDebuggerUrl; } catch { /* starting */ }
    await wait(200);
  }
  throw new Error('Edge did not open its DevTools port');
}

async function main() {
  if (!RUN) throw new Error('Pass a run id to open.');
  if (!EDGE) throw new Error('Microsoft Edge not found.');
  const inst = JSON.parse(fs.readFileSync(path.join(DATA, 'instance.json'), 'utf8'));
  const base = `http://127.0.0.1:${inst.port}`;
  fs.mkdirSync(OUT, { recursive: true });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'gb-shots-'));
  const dport = 9300 + Math.floor(Math.random() * 500);
  const edge = cp.spawn(EDGE, ['--headless=new', `--remote-debugging-port=${dport}`, `--user-data-dir=${profile}`, '--no-first-run', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
  const ws = new WebSocket(await devtools(dport));
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let id = 0; const waiting = new Map(); const errors = [];
  ws.addEventListener('message', (m) => {
    const d = JSON.parse(m.data);
    if (d.id && waiting.has(d.id)) { waiting.get(d.id)(d); waiting.delete(d.id); }
    if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
    if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') errors.push(d.params.args.map((a) => a.value || a.description).join(' '));
    if (d.method === 'Log.entryAdded' && d.params.entry.level === 'error') errors.push(`${d.params.entry.text} ${d.params.entry.url || ''}`);
  });
  const send = (method, params = {}) => new Promise((r) => { const n = ++id; waiting.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
  const js = async (expr) => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value;
  await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
  // Sign in once (the ?t= link sets the window's cookie), with the theme following the system.
  await send('Page.navigate', { url: `${base}/?t=${inst.token}` }); await wait(2500);
  await js(`fetch('/api/settings',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({ui:{theme:'system'}})}).then(r=>r.status)`);

  const shots = [];
  const shoot = async (name) => {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    const f = path.join(OUT, `${name}.png`);
    fs.writeFileSync(f, Buffer.from(r.result.data, 'base64'));
    shots.push(f);
  };
  for (const theme of THEMES) {
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
    for (const [w, h] of SIZES) {
      await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
      const tag = `${w}x${h}-${theme}`;
      await send('Page.navigate', { url: `${base}/#/` }); await wait(1800);
      await shoot(`${tag}-1-home`);
      await send('Page.navigate', { url: `${base}/#/run/${encodeURIComponent(RUN)}` }); await wait(3500);
      await shoot(`${tag}-2-run`);
      await js(`(document.querySelectorAll('.view-tabs button')[2]||{click(){}}).click()`); await wait(700);
      await js(`(()=>{const b=[...document.querySelectorAll('.cbar')];(b[b.length-2]||{dispatchEvent(){}}).dispatchEvent(new MouseEvent('click',{bubbles:true}))})()`); await wait(500);
      await shoot(`${tag}-3-calls`);
      await js(`(document.querySelectorAll('.view-tabs button')[0]||{click(){}}).click()`); await wait(400);
      // The player: the first thing being made that has versions.
      const opened = await js(`(()=>{const r=document.querySelector('.bin-row:not([disabled])'); if(!r) return false; r.click(); return true})()`);
      if (opened) { await wait(2500); await shoot(`${tag}-4-player`); }
      const overflow = await js(`document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight`);
      if (overflow) errors.push(`${tag}: the page scrolls as a whole (something is too big for the window)`);
    }
  }
  ws.close(); edge.kill();
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* Edge may still hold it */ }
  console.log(`${shots.length} screenshots in ${OUT}`);
  console.log(errors.length ? `Console errors (${errors.length}):\n${[...new Set(errors)].slice(0, 30).join('\n')}` : 'Console errors: 0');
  process.exit(errors.length ? 1 : 0);
}

main().catch((e) => { console.error(e.message); process.exit(2); });
