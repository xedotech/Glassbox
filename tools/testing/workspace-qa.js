'use strict';
// Isolated end-to-end checks: a private server, scrubbed fixtures, and a new
// headless Edge profile. Never attach to or reload the person's Glassbox window.
// node tools/testing/workspace-qa.js <output folder> [packaged exe]
const fs = require('fs');
const path = require('path');
const os = require('os');
const cp = require('child_process');
const net = require('net');
const { DatabaseSync } = require('node:sqlite');
const assert = require('assert/strict');
const { makeCodexDb, ROOT: DB_ROOT, T0 } = require('../../tests/helpers');
const ROOT = path.resolve(__dirname, '../..');
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'research/workspace-qa'));
const EXE = process.argv[3] && path.resolve(process.argv[3]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const edgeExe = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean).map((d) => path.join(d, 'Microsoft/Edge/Application/msedge.exe')).find(fs.existsSync);

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const fixture = fs.mkdtempSync(path.join(OUT, 'profile-'));
  fs.cpSync(path.join(ROOT, 'tests/fixtures'), fixture, { recursive: true });
  // The parser fixtures intentionally contain SVG fragments without an XML
  // namespace. Make ONLY these private copies valid standalone images for QA.
  const xml = (v) => { if (typeof v === 'string') return v.replace(/<svg(?=[\s/>])(?![^>]*xmlns=)/g, '<svg xmlns="http://www.w3.org/2000/svg"'); if (Array.isArray(v)) return v.map(xml); if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, xml(x)])); return v; };
  const normalise = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const f = path.join(dir, e.name); if (e.isDirectory()) normalise(f); else if (e.name.endsWith('.jsonl')) fs.writeFileSync(f, fs.readFileSync(f, 'utf8').trim().split('\n').map((s) => JSON.stringify(xml(JSON.parse(s)))).join('\n') + '\n'); else if (/file-history/.test(f)) fs.writeFileSync(f, xml(fs.readFileSync(f, 'utf8'))); } };
  normalise(path.join(fixture, 'claude'));
  const age = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const f = path.join(dir, e.name); if (e.isDirectory()) age(f); fs.utimesSync(f, new Date('2026-10-01'), new Date('2026-10-01')); } };
  age(fixture);
  makeCodexDb(path.join(fixture, 'codex'));
  const db = new DatabaseSync(path.join(fixture, 'codex/thread_history_1.sqlite'));
  const insert = db.prepare('insert into thread_items (thread_id,turn_id,item_id,rollout_ordinal,created_at_ms,item_json,item_type,updated_at_ordinal,started_at_ms,completed_at_ms) values (?,?,?,?,?,?,?,?,?,?)');
  db.exec('BEGIN');
  for (let i = 0; i < 5000; i++) { const t = T0 + 61000 + i * 20; const item = { type: 'commandExecution', id: 'load-' + i, command: 'echo fixture action ' + i, cwd: 'C:\\work\\site', status: 'completed', aggregatedOutput: 'Fixture output', exitCode: 0, durationMs: 10, commandActions: [] }; insert.run(DB_ROOT, 'R1', item.id, i + 100, t, JSON.stringify(item), item.type, 0, t, t + 10); }
  db.exec('COMMIT'); db.close();
  const data = path.join(fixture, 'app');
  const serverSocket = net.createServer();
  await new Promise((r) => serverSocket.listen(0, '127.0.0.1', r));
  const port = serverSocket.address().port;
  await new Promise((r) => serverSocket.close(r));
  const app = cp.spawn(EXE || process.execPath, EXE ? [] : [path.join(ROOT, 'src/main.js')], { cwd: ROOT, windowsHide: true, stdio: 'pipe', env: { ...process.env, LOCALAPPDATA: path.join(fixture, 'local'), APPDATA: path.join(fixture, 'roaming'), GLASSBOX_DATA_DIR: data, CLAUDE_CONFIG_DIR: path.join(fixture, 'claude'), CODEX_HOME: path.join(fixture, 'codex'), GLASSBOX_CLAUDE_APP_DIRS: path.join(fixture, 'no-app'), GLASSBOX_PORT: String(port), GLASSBOX_NO_WINDOW: '1', GLASSBOX_STAY: '1' } });
  const appLog = [];
  app.stdout.on('data', (x) => appLog.push(String(x)));
  app.stderr.on('data', (x) => appLog.push(String(x)));
  let browser, ws;
  const checks = [], errors = [];
  const record = (name, detail = true) => { checks.push({ name, detail }); console.log(`PASS ${name}`); };
  try {
    let inst;
    for (let i = 0; i < 100 && !inst; i++) { try { inst = JSON.parse(fs.readFileSync(path.join(data, 'instance.json'), 'utf8')); await fetch(`http://127.0.0.1:${inst.port}/api/ping`); } catch { inst = null; await sleep(150); } }
    assert(inst, `Private server did not start: ${appLog.join('')}`);
    assert(edgeExe, 'Microsoft Edge not found');
    const base = `http://127.0.0.1:${inst.port}`;
    const bprofile = path.join(fixture, 'browser');
    browser = cp.spawn(edgeExe, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${bprofile}`, '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update', 'about:blank'], { stdio: 'ignore', windowsHide: true });
    let debug;
    for (let i = 0; i < 100 && !debug; i++) { try { const p = fs.readFileSync(path.join(bprofile, 'DevToolsActivePort'), 'utf8').split('\n')[0]; debug = (await fetch(`http://127.0.0.1:${p}/json/list`).then((r) => r.json())).find((t) => t.type === 'page')?.webSocketDebuggerUrl; } catch {} if (!debug) await sleep(100); }
    assert(debug, 'Private browser did not start');
    ws = new WebSocket(debug);
    await new Promise((r, reject) => { ws.addEventListener('open', r, { once: true }); ws.addEventListener('error', reject, { once: true }); });
    let seq = 0;
    const waiting = new Map();
    ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); if (d.id) { const p = waiting.get(d.id); if (p) { waiting.delete(d.id); d.error ? p.reject(new Error(JSON.stringify(d.error))) : p.resolve(d.result); } } if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text); });
    const send = (method, params = {}) => new Promise((resolve, reject) => { const id = ++seq; waiting.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
    const js = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result?.value; };
    const wait = async (expression, label = expression) => { for (let i = 0; i < 100; i++) { if (await js(expression)) return; await sleep(80); } throw new Error(`Timed out: ${label}`); };
    const click = async (expression) => { assert(await js(`(()=>{const e=${expression};if(!e) return false;e.click();return true;})()`), `Missing click target: ${expression}`); await sleep(100); };
    const text = async (selector, value) => { await js(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('No input');e.focus();e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('input',{bubbles:true}));})()`); await sleep(80); };
    const button = (label) => `[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')===${JSON.stringify(label)}||b.textContent.replace(/\\s+/g,' ').trim()===${JSON.stringify(label)}||(b.classList.contains('create-work')&&${JSON.stringify(label)}==='New task'))`;
    const shot = async (name) => { const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }); fs.writeFileSync(path.join(OUT, name + '.png'), Buffer.from(r.data, 'base64')); };
    const bounds = async (name) => { const b = await js(`({w:innerWidth,h:innerHeight,scrollW:document.documentElement.scrollWidth,scrollH:document.documentElement.scrollHeight,bodyW:document.body.scrollWidth,bodyH:document.body.scrollHeight})`); assert(b.scrollW <= b.w + 1 && b.bodyW <= b.w + 1 && b.scrollH <= b.h + 1 && b.bodyH <= b.h + 1, `${name}: overflow ${JSON.stringify(b)}`); return b; };
    await send('Page.enable'); await send('Runtime.enable');
    // Deliberate API failures are local mocks. No real agent is ever launched.
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__qa={};const original=window.fetch.bind(window);window.fetch=async(url,options)=>{const p=String(url);if(p==='/api/launch')window.__qa.lastLaunch=JSON.parse(options.body);if(p.startsWith('/api/accounts'))return new Response(JSON.stringify({codex:{installed:true,signedIn:true},claude:{installed:true,signedIn:true}}),{headers:{'content-type':'application/json'}});if((window.__qa.failLaunch&&p==='/api/launch')||(window.__qa.failMessage&&p==='/api/message')||(window.__qa.failDecision&&p==='/api/decide')||(window.__qa.failControl&&p==='/api/control')||(window.__qa.failSettings&&p==='/api/settings'&&options?.method==='POST')||(window.__qa.failRuns&&p==='/api/runs'))return new Response(JSON.stringify({error:'Test connection failure'}),{status:503,headers:{'content-type':'application/json'}});const r=await original(url,options);if(window.__qa.mockSteer&&p.startsWith('/api/steer?')){const s=await r.json();s.launch={sessionId:'fixture',agent:'claude',state:'working',canFollowUp:true};s.liveControl=true;if(window.__qa.pending)s.control.pending=[{key:'fixture-approval',kind:'pretool',toolName:'Edit',title:'Update badge.svg',sub:'badge.svg',cat:'edit',input:{file_path:'badge.svg'},agentId:null,since:Date.now(),reason:'auto'}];return new Response(JSON.stringify(s),{headers:{'content-type':'application/json'}});}return r;};` });
    await send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
    await send('Page.navigate', { url: `${base}/?t=${inst.token}` });
    await wait(`document.querySelectorAll('.task-card').length >= 3`, 'fixture runs appear');
    record('Private source/profile shows real-format fixtures');
    await shot('home-light-1366'); await bounds('Home 1366');
    await click(button('Settings & connections')); await wait(`!!document.querySelector('dialog[open]')`);
    await click(button('Dark')); await wait(`document.documentElement.dataset.theme==='dark'`);
    await send('Page.reload'); await wait(`document.querySelectorAll('.task-card').length >= 3`);
    assert.equal(await js(`document.documentElement.dataset.theme`), 'dark'); record('Appearance persists after reload');
    await shot('home-dark-1366');
    await click(button('Settings & connections')); await wait(`!!document.querySelector('dialog[open]')`);
    await js(`window.__qa.failSettings=true`); await click(button('Light')); await wait(`document.querySelector('[role="alert"]')?.textContent.includes('Couldn’t save')`);
    assert.equal(await js(`document.documentElement.dataset.theme`), 'dark'); record('Failed preference save rolls back with visible recovery');
    await js(`window.__qa.failSettings=false`); await click(button('Light')); await wait(`document.documentElement.dataset.theme==='light'`);
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' });
    await wait(`!document.querySelector('dialog[open]')`); record('Escape closes modal');
    await click(button('New task')); await wait(`!!document.querySelector('textarea[autofocus]')`);
    const folderFixture=path.join(OUT,'folder-selection'); fs.mkdirSync(path.join(folderFixture,'child'),{recursive:true});
    await click(button('Browse')); await wait(`document.activeElement?.getAttribute('aria-label')==='Folder to browse'`); assert(await js(`(()=>{const r=document.activeElement.getBoundingClientRect(), d=document.querySelector('.task-dialog').getBoundingClientRect(); return r.top>=d.top && r.bottom<=d.bottom;})()`)); record('Folder browser receives focus and is visible after Browse'); await shot('folder-browser'); await text('input[aria-label="Folder to browse"]',folderFixture); await click(button('Open'));
    await wait(`!![...document.querySelectorAll('.folder-browser-list button')].find(b=>b.textContent.includes('child'))`); await click(`[...document.querySelectorAll('.folder-browser-list button')].find(b=>b.textContent.includes('child'))`);
    await wait(`document.querySelector('input[aria-label="Folder to browse"]')?.value===${JSON.stringify(path.join(folderFixture,'child'))}`); await click(button('Choose this folder')); assert.equal(await js(`document.querySelector('.task-dialog input[list]').value`),path.join(folderFixture,'child')); record('Browse opens an in-app folder picker and selects a real folder');
    await text('.task-dialog textarea', 'Review a project\nKeep my draft intact');
    await text('.task-dialog input[list]', 'C:\\work\\preview');
    await js(`document.querySelector('.task-requirements').open=true`); await text('.task-requirements textarea', 'Working page and run instructions');
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' });
    await wait(`!document.querySelector('dialog[open]')`);
    await click(button('New task')); await wait(`document.querySelector('.task-dialog textarea')?.value.includes('Keep my draft')`); record('New task draft survives close and reopen');
    await js(`document.querySelector('.task-dialog textarea').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true}));`);
    assert.equal(await js(`document.querySelector('.task-dialog button[type="submit"]').textContent.includes('Starting')`), false); record('IME Enter does not start a task');
    await wait(`!document.querySelector('.task-dialog button[type="submit"]').disabled`); await js(`window.__qa.failLaunch=true`); await click(`document.querySelector('.task-dialog button[type="submit"]')`); await wait(`document.querySelector('.form-error')?.textContent.includes('Test connection failure')`);
    assert(await js(`document.querySelector('.task-dialog textarea').value.includes('Keep my draft')`)); record('Failed task launch keeps draft and shows error'); assert(await js(`window.__qa.lastLaunch.prompt.includes('Working page and run instructions')`)); record('Guided acceptance criteria are included in the submitted request');
    // Verify native focus containment with actual keyboard events.
    for (let i = 0; i < 18; i++) await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    assert(await js(`document.querySelector('dialog').contains(document.activeElement)`)); record('Modal keyboard focus stays inside');
    await click(`document.querySelector('button[aria-label="Close new task"]')`);
    await send('Page.reload'); await wait(`document.querySelectorAll('.task-card').length >= 3`);
    await click(button('New task')); await wait(`document.querySelector('.task-dialog textarea')?.value.includes('Keep my draft')`); record('Task draft survives reload'); await shot('new-task-light');
    await click(`document.querySelector('button[aria-label="Close new task"]')`);
    await text('input[aria-label="Search work"]', 'no matching task 123'); await wait(`document.querySelector('.work-empty')?.textContent.includes('Nothing here')`); record('Search has a useful empty state');
    await click(button('Show all work')); await wait(`document.querySelectorAll('.task-card').length >= 3`);
    await js(`window.__qa.failRuns=true`); await click(button('Refresh')); await wait(`document.querySelector('.error-state')?.textContent.includes('Test connection failure')`);
    await js(`window.__qa.failRuns=false`); await click(button('Try again')); await wait(`!document.querySelector('.error-state')`); record('List failure has a working retry');
    const runId = '11111111-1111-4111-8111-111111111111';
    await js(`location.hash='#/run/${runId}'`); await wait(`!!document.querySelector('.task-workspace')`); if(!await js(`!!document.querySelector('.overview-content')`)) await click(`[...document.querySelectorAll('.workspace-tabs button')].find(b=>b.textContent==='Overview')`);
    assert.equal(await js(`!!document.querySelector('.workspace-timeline')`), false);
    assert.equal(await js(`!!document.querySelector('.evidence-dialog')`), false); record('Task opens focused, without timeline or inspector');
    await shot('overview-light-1366'); await bounds('Overview');
    await click(`[...document.querySelectorAll('.workspace-tabs button')].find(b=>b.textContent==='Details')`);
    for (const name of ['Activity', 'Results', 'Research', 'Plan', 'Model calls', 'Overview']) { await click(`[...document.querySelectorAll('.workspace-tabs button')].find(b=>b.textContent.trim().startsWith(${JSON.stringify(name)}))`); await wait(`!!document.querySelector('.workspace-body > *')`); await bounds(name); }
    record('All six task views render without page overflow');
    await click(`[...document.querySelectorAll('.workspace-tabs button')].find(b=>b.textContent.startsWith('Results'))`); await wait(`!!document.querySelector('.result-card')`); await shot('results-light-1366');
    await click(`document.querySelector('.result-card')`); await wait(`document.querySelector('.monitor .vthumb')`); await wait(`(()=>{const i=document.querySelector('.stage img.pic');return i&&i.complete&&i.naturalWidth>0;})()`, 'SVG really renders'); record('Artifact versions open and valid SVG actually renders'); await shot('artifact-light-1366');
    await js(`document.querySelector('.stage img.pic').src='data:image/svg+xml,invalid-svg';`); await wait(`!!document.querySelector('.preview-failure')`); await shot('preview-fallback'); await click(button('Try preview again')); await wait(`(()=>{const i=document.querySelector('.stage img.pic');return i&&i.complete&&i.naturalWidth>0;})()`); record('Invalid image has an honest fallback and working retry');
    const versionButtons = await js(`document.querySelectorAll('.vthumb').length`);
    if (versionButtons > 1) { await click(`document.querySelector('.vthumb')`); assert.equal(await js(`!!document.querySelector('.evidence-dialog')`), false); record('Selecting a version keeps the preview unobstructed'); }
    await click(`document.querySelector('button[aria-label="Back to results"]')`); await wait(`!!document.querySelector('.results-page')`);
    await click(`[...document.querySelectorAll('.workspace-tabs button')].find(b=>b.textContent==='Activity')`); await wait(`!!document.querySelector('[data-step]')`);
    await click(`document.querySelector('.item-tool') || document.querySelector('[data-step]')`); await wait(`!!document.querySelector('.evidence-dialog[open]')`); record('Activity opens real evidence in a focused drawer'); await shot('evidence-light-1366');
    await click(`document.querySelector('button[aria-label="Close details"]')`);
    await click(`[...document.querySelectorAll('.review-toolbar button')].find(b=>b.textContent.includes('Timeline'))`); await wait(`!!document.querySelector('.workspace-timeline')`); record('Timeline expands on request');
    await click(`document.querySelector('button[aria-label="Play replay"]')`); await wait(`!!document.querySelector('button[aria-label="Pause replay"]')`); await sleep(250); await click(`document.querySelector('button[aria-label="Pause replay"]')`); record('Replay starts and pauses'); await shot('timeline-light-1366');
    await click(`[...document.querySelectorAll('.review-toolbar button')].find(b=>b.textContent.includes('Timeline'))`);
    await js(`document.activeElement?.blur()`); await send('Input.dispatchKeyEvent',{type:'keyDown',key:' ',code:'Space',windowsVirtualKeyCode:32}); await wait(`!!document.querySelector('button[aria-label="Pause replay"]')`); await send('Input.dispatchKeyEvent',{type:'keyDown',key:'t',code:'KeyT',windowsVirtualKeyCode:84}); await wait(`!document.querySelector('.workspace-timeline')`); await send('Input.dispatchKeyEvent',{type:'keyDown',key:'t',code:'KeyT',windowsVirtualKeyCode:84}); await wait(`!!document.querySelector('button[aria-label="Play replay"]')`); await click(`[...document.querySelectorAll('.review-toolbar button')].find(b=>b.textContent.includes('Timeline'))`); record('Keyboard replay is visible and stops when its timeline closes');
    await js(`window.__qa.mockSteer=true;location.hash='#/';`); await wait(`!!document.querySelector('.home-content')`); await js(`location.hash='#/run/${runId}'`); await wait(`!!document.querySelector('.steer-msg textarea')`);
    await text('.steer-msg textarea', 'Keep this follow-up draft');
    await js(`window.__qa.failMessage=true`); await click(button('Send')); await wait(`document.querySelector('.steer [role="alert"]')?.textContent.includes('Test connection failure')`); assert.equal(await js(`document.querySelector('.steer-msg textarea').value`), 'Keep this follow-up draft'); record('Failed follow-up keeps draft and shows error');
    await js(`window.__qa.failMessage=false;window.__qa.failControl=true`); await click(button('Pause')); await wait(`document.querySelector('.steer [role="alert"]')?.textContent.includes('Test connection failure')`); assert(await js(`!![...document.querySelectorAll('.steer button')].find(b=>b.textContent==='Pause'&&!b.disabled)`)); record('Failed control is visible and can be retried');
    await js(`window.__qa.failControl=false`); await click(button('Pause')); await wait(`!![...document.querySelectorAll('.steer button')].find(b=>b.textContent==='Resume')`); await click(button('Resume')); await wait(`!![...document.querySelectorAll('.steer button')].find(b=>b.textContent==='Pause')`); record('Pause and resume update through real server events');
    await click(button('Send')); await wait(`document.querySelector('.steer-msg textarea').value===''`); await wait(`document.querySelector('.steer-sent')?.textContent.includes('next step')`); record('Accepted follow-up clears draft only after enqueue');
    await js(`window.__qa.pending=true;location.hash='#/';`); await wait(`!!document.querySelector('.home-content')`); await js(`location.hash='#/run/${runId}'`); await wait(`!!document.querySelector('.held-card')`); await js(`document.querySelector('.held-card .note-in').focus();document.querySelector('.held-card .note-in').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));`); assert(await js(`!!document.querySelector('.held-card')`)); record('Enter in an approval note does not decide'); await js(`window.__qa.failDecision=true`); await click(button('Allow')); await wait(`document.querySelector('.held-card [role="alert"]')?.textContent.includes('Test connection failure')`); record('Approval failure keeps the card with a visible error'); await shot('approval-error');
    await js(`window.__qa.failDecision=false`); await click(button('Allow')); await wait(`document.querySelector('.held-card [role="alert"]')?.textContent.includes('no longer waiting')`); record('Expired approval is not presented as accepted');
    await js(`window.__qa.mockSteer=false;window.__qa.pending=false;location.hash='#/';`); await wait(`!!document.querySelector('.home-content')`);
    const started = Date.now(); await js(`location.hash='#/run/${DB_ROOT}'`); await wait(`!!document.querySelector('.task-workspace')`); if(!await js(`!!document.querySelector('.overview-content')`)) await click(`[...document.querySelectorAll('.workspace-tabs button')].find(b=>b.textContent==='Overview')`); const largeOpenMs = Date.now() - started; await click(`[...document.querySelectorAll('.workspace-tabs button')].find(b=>b.textContent==='Activity')`); await wait(`!!document.querySelector('.story [data-step]')`); const renderedSteps = await js(`document.querySelectorAll('.story [data-step]').length`); assert(renderedSteps < 250, 'Large run renders too many steps'); record('5000-action run opens with a bounded activity list', { openMs: largeOpenMs, renderedSteps });
    // Workspace organization, keyboard routes, notes, and actual local downloads.
    await js(`location.hash='#/';`); await wait(`!!document.querySelector('.home-content')`);
    await click(`document.querySelector('.task-pin')`); await click(`[...document.querySelectorAll('.primary-nav button')].find(b=>b.title==='Pinned work')`); await wait(`document.querySelectorAll('.task-card').length===1`); record('Pinning creates a useful saved-work filter');
    await send('Page.reload'); await wait(`!!document.querySelector('.task-pin[aria-pressed="true"]')`); record('Pinned work survives reload');
    await click(`document.querySelector('.task-pin[aria-pressed="true"]')`);
    await click(`document.querySelector('button[aria-label="List layout"]')`); assert(await js(`!!document.querySelector('.task-list-view')`)); await bounds('List layout'); await shot('task-list');
    await click(`document.querySelector('button[aria-label="Grid layout"]')`); record('Task list and grid layouts work');
    await js(`(()=>{const s=document.querySelector('select[aria-label="Sort tasks"]');s.value='name';s.dispatchEvent(new Event('change',{bubbles:true}));})()`); await sleep(100); const names=await js(`[...document.querySelectorAll('.task-card h3')].map(x=>x.textContent)`); assert.deepEqual(names,[...names].sort((a,b)=>a.localeCompare(b))); record('Task sorting changes the actual results');
    await send('Input.dispatchKeyEvent',{type:'keyDown',key:'k',code:'KeyK',modifiers:2,windowsVirtualKeyCode:75}); await send('Input.dispatchKeyEvent',{type:'keyUp',key:'k',code:'KeyK',modifiers:0,windowsVirtualKeyCode:75}); await wait(`!!document.querySelector('.command-dialog[open]')`); await text('input[aria-label="Search commands and tasks"]','Badge'); await wait(`document.querySelectorAll('.command-options [role="option"]').length===1`); await shot('command-palette');
    await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13}); await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13}); await wait(`!!document.querySelector('.task-workspace')`); if(!await js(`!!document.querySelector('.overview-content')`)) await click(`[...document.querySelectorAll('.workspace-tabs button')].find(b=>b.textContent==='Overview')`); record('Ctrl+K search and Enter navigate to the selected task');
    await click(`document.querySelector('button[aria-label="Rename task"]')`); await text('.rename-dialog input','Launch illustration review'); await click(button('Save name')); await wait(`document.querySelector('.task-heading h1')?.textContent==='Launch illustration review'`); await send('Page.reload'); await wait(`document.querySelector('.task-heading h1')?.textContent==='Launch illustration review'`); record('Local task names survive reload');
    await click(`document.querySelector('.notebook-toggle')`); const privateNote='Review the next revision before approval. Private note fixture.'; await text('.notebook textarea',privateNote); await click(`document.querySelector('.notebook-toggle')`); await send('Page.reload'); await wait(`document.querySelector('.notebook textarea')?.value===${JSON.stringify(privateNote)}`); record('Private notes survive reload');
    await js(`window.__qa.savedSetItem=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==='gb.workspace.tasks.v1')throw new Error('storage full');return window.__qa.savedSetItem.call(this,k,v);}`);
    await text('.notebook textarea','Unsaved note remains available'); await wait(`document.querySelector('.notebook')?.textContent.includes('Unsaved changes')`);
    await js(`location.hash='#/'`); await wait(`!!document.querySelector('.home-content')`); await js(`location.hash='#/run/${runId}'`); await wait(`document.querySelector('.notebook textarea')?.value==='Unsaved note remains available'`); record('Unsaved note survives leaving and reopening the task after storage fails');
    await js(`Storage.prototype.setItem=window.__qa.savedSetItem`); await text('.notebook textarea',privateNote); await js(`document.querySelector('.notebook textarea').blur()`); await wait(`document.querySelector('.notebook-toggle')?.textContent.includes('Saved on this device')`);

    await click(`[...document.querySelectorAll('.workspace-tabs button')].find(b=>b.textContent==='Activity')`); await click(`[...document.querySelectorAll('.activity-filters button')].find(b=>b.textContent==='Replies')`); await wait(`!!document.querySelector('.item-say')`); assert.equal(await js(`document.querySelectorAll('.item-tool').length`),0); record('Activity can focus on replies without tool noise');
    await click(`[...document.querySelectorAll('.activity-filters button')].find(b=>b.textContent.startsWith('Issues'))`); await wait(`!!document.querySelector('.item-tool')`); assert(await js(`[...document.querySelectorAll('.story .item:not(.item-you)')].every(x=>['failed','blocked'].includes(x.dataset.state))`)); await shot('issues-filter'); record('Issues filter shows failed and blocked records');
    await click(`[...document.querySelectorAll('.activity-filters button')].find(b=>b.textContent==='Everything')`);
    const downloads=path.join(OUT,'downloads'); fs.mkdirSync(downloads,{recursive:true}); await send('Page.setDownloadBehavior',{behavior:'allow',downloadPath:downloads});
    await click(button('Export report')); for(let i=0;i<100&&!fs.existsSync(path.join(downloads,'glassbox-session.md'));i++) await sleep(50); const reportText=fs.readFileSync(path.join(downloads,'glassbox-session.md'),'utf8'); assert(reportText.includes('Badge test')); assert(!reportText.includes(privateNote)); record('Report downloads contain the original record and exclude private notes');
    assert.equal((await fetch(base+'/api/run/report?id='+runId)).status,401); assert.equal((await fetch(base+'/api/artifact/download?id='+runId)).status,401); record('Export endpoints require the existing local authorization');
    await click(`[...document.querySelectorAll('.workspace-tabs button')].find(b=>b.textContent.startsWith('Results'))`); await click(`[...document.querySelectorAll('.result-type-filters button')].find(b=>b.textContent==='Documents')`); await wait(`!document.querySelector('.result-card')`); await click(`[...document.querySelectorAll('.result-type-filters button')].find(b=>b.textContent==='Images')`); await wait(`!!document.querySelector('.result-card')`); record('Result categories filter actual recorded files');
    await click(`document.querySelector('.result-card')`); await wait(`!!document.querySelector('.vthumb')`); await click(button('Download version')); for(let i=0;i<100&&!fs.existsSync(path.join(downloads,'badge.svg'));i++) await sleep(50); assert(fs.readFileSync(path.join(downloads,'badge.svg'),'utf8').includes('<svg')); record('Selected artifact version downloads as a real file');
    await click(`document.querySelector('button[aria-label="Back to results"]')`); await click(`[...document.querySelectorAll('.workspace-tabs button')].find(b=>b.textContent==='Overview')`);
    await click(button('Hide task')); await js(`location.hash='#/'`); await wait(`!!document.querySelector('.home-content')`); assert(!await js(`[...document.querySelectorAll('.task-card h3')].some(x=>x.textContent==='Launch illustration review')`));
    await click(`[...document.querySelectorAll('.primary-nav button')].find(b=>b.textContent.includes('Hidden tasks'))`); await wait(`document.querySelectorAll('.task-card').length===1`); await click(`document.querySelector('.task-card-open')`); await wait(`!!document.querySelector('.task-workspace')`); await click(button('Restore task')); record('Hidden tasks leave normal lists and can be restored');
    await click(`[...document.querySelectorAll('.workspace-tabs button')].find(b=>b.textContent==='Activity')`); await send('Page.reload'); await wait(`!!document.querySelector('.story')`); record('Task view is restored after reload');
    await click(`[...document.querySelectorAll('.workspace-tabs button')].find(b=>b.textContent==='Overview')`);
    await click(button('Settings & connections')); await wait(`!!document.querySelector('.settings-dialog[open]')`); await click(button('Export workspace'));
    for(let i=0;i<100&&!fs.existsSync(path.join(downloads,'glassbox-workspace-backup.json'));i++) await sleep(50);
    const backup=JSON.parse(fs.readFileSync(path.join(downloads,'glassbox-workspace-backup.json'),'utf8')); assert.equal(backup.tasks[runId].note,privateNote); assert.equal(backup.version,2); assert(Array.isArray(backup.filters)); assert(backup.appearance.theme); record('Workspace backup contains notes, filters and appearance for migration');
    await click(button('Export diagnostics')); for(let i=0;i<100&&!fs.existsSync(path.join(downloads,'glassbox-diagnostics.json'));i++) await sleep(50);
    const diag=fs.readFileSync(path.join(downloads,'glassbox-diagnostics.json'),'utf8'); assert(!diag.includes(privateNote)); assert(!diag.includes('C:\\\\work')); record('Diagnostics download excludes conversations and private notes'); await click(`document.querySelector('button[aria-label="Close settings"]')`);
    await click(`[...document.querySelectorAll('.workspace-tabs button')].find(b=>b.textContent.startsWith('Results'))`); await click(`[...document.querySelectorAll('.deliverable-toggle')][0]`); await click(`[...document.querySelectorAll('.result-type-filters button')].find(b=>b.textContent==='Deliverables')`); await wait(`document.querySelectorAll('.result-card').length===1`); record('User-selected deliverables have their own results filter'); await shot('deliverables');
    await js(`location.hash='#/'`); await wait(`!!document.querySelector('.home-content')`);
    await click(`document.querySelector('.project-dashboard > button')`); await wait(`!!document.querySelector('.project-grid button')`); const expectedFolder=await js(`document.querySelector('.project-grid button span').textContent`); await click(`document.querySelector('.project-grid button')`); await wait(`document.querySelector('select[aria-label="Project"]').value===${JSON.stringify(expectedFolder)}`); record('Project dashboard selects the actual working folder'); await shot('project-dashboard');
    await click(`document.querySelector('.saved-filters > button')`); await text('input[aria-label="Filter name"]','My project view'); await click(button('Save current filters')); await send('Page.reload'); await wait(`!!document.querySelector('.home-content')`); await click(`document.querySelector('.saved-filters > button')`); await wait(`!![...document.querySelectorAll('.saved-filter button')].find(b=>b.textContent==='My project view')`); await click(`[...document.querySelectorAll('.saved-filter button')].find(b=>b.textContent==='My project view')`); assert.equal(await js(`document.querySelector('select[aria-label="Project"]').value`),expectedFolder); record('Saved project filters survive reload and can be applied');
    await click(`document.querySelector('.sidebar-search')`); await wait(`!!document.querySelector('.command-dialog[open]')`); await click(button('Search inside recorded content')); await wait(`!!document.querySelector('.transcript-dialog[open]')`); await text('input[aria-label="Search transcripts"]','badge.svg'); await click(button('Search records')); await wait(`!!document.querySelector('.transcript-hits button')`); await shot('transcript-search'); assert.equal((await fetch(base+'/api/search?q=badge')).status,401); record('Full transcript search returns evidence and requires authorization'); await click(button('Search next page')); await wait(`document.querySelector('.transcript-dialog [role="status"]')?.textContent.includes('Search complete')`); record('Transcript search can finish across multiple pages');
    await click(`document.querySelector('.transcript-hits button')`); await wait(`!!document.querySelector('.evidence-dialog[open]')`); record('Transcript matches open their recorded evidence'); await click(`document.querySelector('button[aria-label="Close details"]')`);
    await js(`location.hash='#/run/${runId}'`); await wait(`!!document.querySelector('.task-workspace')`); await click(`[...document.querySelectorAll('.workspace-tabs button')].find(b=>b.textContent==='Overview')`);
    // Restore the original display name to keep screenshot comparisons readable.
    await click(`document.querySelector('button[aria-label="Rename task"]')`); await text('.rename-dialog input','Badge test'); await click(button('Save name'));
    // Responsive evidence: narrow phones, tablet, laptop, and a large desktop, both themes.
    for (const theme of ['light', 'dark']) for (const [width, height] of [[375, 812], [768, 1024], [1366, 768], [1536, 864], [1920, 1080], [2560, 1440]]) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await js(`document.documentElement.dataset.theme=${JSON.stringify(theme)};location.hash='#/';`); await wait(`!!document.querySelector('.home-content')`); await sleep(100); await bounds(`home ${theme} ${width}`); await shot(`home-${theme}-${width}`);
      await js(`location.hash='#/run/${runId}'`); await wait(`!!document.querySelector('.task-workspace')`); if(!await js(`!!document.querySelector('.overview-content')`)) await click(`[...document.querySelectorAll('.workspace-tabs button')].find(b=>b.textContent==='Overview')`); await sleep(100); await bounds(`overview ${theme} ${width}`); await shot(`overview-${theme}-${width}`);
    }
    record('Home and task layouts fit 375–2560px in light and dark');
    await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false });
    await click(`document.querySelector('button[aria-label="Open navigation"]')`); await wait(`!!document.querySelector('.navigation-dialog[open]')`); await bounds('Mobile navigation'); record('Mobile navigation opens'); await shot('mobile-navigation'); await click(`document.querySelector('button[aria-label="Close navigation"]')`);
    await click(`document.querySelector('button[aria-label="Open navigation"]')`); await wait(`!!document.querySelector('.navigation-dialog[open]')`); await click(`[...document.querySelectorAll('.navigation-dialog button')].find(b=>b.textContent.includes('Settings & connections'))`); await wait(`!!document.querySelector('.settings-dialog[open]')`); assert(await js(`(()=>{const d=document.querySelector('.settings-dialog');return d.scrollWidth<=d.clientWidth+1;})()`)); await shot('settings-mobile'); record('Settings dialog fits a phone viewport'); await click(`document.querySelector('button[aria-label="Close settings"]')`);
    await click(`document.querySelector('button[aria-label="Open navigation"]')`); await wait(`!!document.querySelector('.navigation-dialog[open]')`); await click(`document.querySelector('.navigation-dialog .create-work')`); await wait(`!!document.querySelector('.task-dialog[open]')`); assert(await js(`(()=>{const d=document.querySelector('.task-dialog');return d.scrollWidth<=d.clientWidth+1;})()`)); await shot('new-task-mobile'); record('New task dialog fits a phone viewport'); await click(`document.querySelector('button[aria-label="Close new task"]')`);
    await send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    assert.equal(await js(`getComputedStyle(document.querySelector('.workspace-tabs button')).transitionDuration`), '0s'); record('Reduced motion disables transitions');
    await js(`location.hash='#/run/missing-run'`); await wait(`document.body.textContent.includes('Couldn’t open this task')`); assert(await js(`!![...document.querySelectorAll('button')].find(b=>b.textContent==='Try again')`)); record('Missing task has back and retry actions');
    assert.deepEqual(errors, []); record('No uncaught browser errors');
    const report = { packaged: !!EXE, checks, browserErrors: errors, screenshots: fs.readdirSync(OUT).filter((x) => x.endsWith('.png')), isolation: 'Fresh fixture data, fresh browser profile, loopback-only server; no real agent launches, authentication, hooks, or account changes.' };
    fs.writeFileSync(path.join(OUT, 'qa-report.json'), JSON.stringify(report, null, 2));
    console.log(`${checks.length} checks passed. Evidence: ${OUT}`);
  } finally {
    if (ws) ws.close();
    if (browser && browser.exitCode == null) { try { cp.execFileSync('taskkill', ['/PID', String(browser.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch {} }
    if (app.exitCode == null) { try { cp.execFileSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch {} }
    fs.writeFileSync(path.join(OUT, 'app-stderr.txt'), appLog.join(''));
  }
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
