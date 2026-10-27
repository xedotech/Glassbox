'use strict';
// A recorded walkthrough: Edge's own screencast frames (with their real timestamps) while a
// script tours a run: home, the run, playing the build, a thing being made, the views. Writes
// the frames and a small player page (index.html) that plays them back at recorded speed.
//   GLASSBOX_DATA_DIR=.cache/dev-data node tools/testing/walkthrough.js <run id> [out dir]
// Frames show the person's own sessions, so the default out dir (research/) is gitignored.
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');

const RUN = process.argv[2];
const OUT = path.resolve(process.argv[3] || path.join(__dirname, '..', '..', 'research', 'walkthrough'));
const DATA = path.resolve(process.env.GLASSBOX_DATA_DIR || path.join(process.env.LOCALAPPDATA, 'Glassbox'));
const EDGE = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA]
  .filter(Boolean).map((d) => path.join(d, 'Microsoft', 'Edge', 'Application', 'msedge.exe')).find((f) => fs.existsSync(f));
const W = 1536; const H = 864;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  if (!RUN || !EDGE) throw new Error('Pass a run id; Microsoft Edge must be installed.');
  const inst = JSON.parse(fs.readFileSync(path.join(DATA, 'instance.json'), 'utf8'));
  const base = `http://127.0.0.1:${inst.port}`;
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(path.join(OUT, 'frames'), { recursive: true });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'gb-walk-'));
  const dport = 9800 + Math.floor(Math.random() * 150);
  const edge = cp.spawn(EDGE, ['--headless=new', `--remote-debugging-port=${dport}`, `--user-data-dir=${profile}`, '--no-first-run', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
  let wsUrl = null;
  for (let i = 0; i < 50 && !wsUrl; i++) { try { wsUrl = (await fetch(`http://127.0.0.1:${dport}/json/list`).then((r) => r.json())).find((x) => x.type === 'page')?.webSocketDebuggerUrl; } catch { /* starting */ } if (!wsUrl) await wait(200); }
  const ws = new WebSocket(wsUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let id = 0; const waiting = new Map(); const frames = []; const captions = [];
  const send = (method, params = {}) => new Promise((r) => { const n = ++id; waiting.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
  ws.addEventListener('message', (m) => {
    const d = JSON.parse(m.data);
    if (d.id && waiting.has(d.id)) { waiting.get(d.id)(d); waiting.delete(d.id); }
    if (d.method === 'Page.screencastFrame') {
      const f = `frames/${String(frames.length).padStart(4, '0')}.jpg`;
      fs.writeFileSync(path.join(OUT, f), Buffer.from(d.params.data, 'base64'));
      frames.push({ f, t: d.params.metadata.timestamp });
      send('Page.screencastFrameAck', { sessionId: d.params.sessionId });
    }
  });
  const js = (expr) => send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  const say = (text) => captions.push({ t: Date.now() / 1000, text });
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await send('Page.navigate', { url: `${base}/?t=${inst.token}` }); await wait(2000);
  await send('Page.startScreencast', { format: 'jpeg', quality: 70, maxWidth: W, maxHeight: H, everyNthFrame: 1 });

  say('Home: live runs first, then recent runs from Claude Code, Codex and the Claude app.'); await wait(3000);
  await send('Page.navigate', { url: `${base}/#/run/${encodeURIComponent(RUN)}` });
  say('A run: the story in the middle, things being made on the left, the details on the right, the timeline below.'); await wait(4000);
  await js(`(document.querySelectorAll('.story [data-step], .story .step')[3]||{click(){}}).click()`);
  say('Pick any step to see why it happened and what it did.'); await wait(3000);
  await js(`(document.querySelector('.bin-row:not([disabled])')||{click(){}}).click()`);
  say('A thing being made: its versions, the step and thought behind each one.'); await wait(3500);
  await js(`([...document.querySelectorAll('button')].find(b=>/Play the build/.test(b.textContent))||{click(){}}).click()`);
  say('Play the build: every version in order.'); await wait(6000);
  await js(`([...document.querySelectorAll('button')].find(b=>/Changes/.test(b.textContent))||{click(){}}).click()`); await wait(2500);
  await js(`(document.querySelector('.monitor .back, button[aria-label="Back"]')||{click(){}}).click()`); await js(`location.hash='#/run/${encodeURIComponent(RUN)}'`); await wait(800);
  await js(`(()=>{const a=document.querySelector('.bin-row.on'); if(a) a.click()})()`); await wait(800);
  await js(`(document.querySelectorAll('.view-tabs button')[2]||{click(){}}).click()`);
  say('Calls & context: every model call, its tokens, and what it was sent.'); await wait(1200);
  await js(`(()=>{const b=[...document.querySelectorAll('.cbar')];(b[b.length-3]||{dispatchEvent(){}}).dispatchEvent(new MouseEvent('click',{bubbles:true}))})()`); await wait(3000);
  await js(`(document.querySelectorAll('.view-tabs button')[3]||{click(){}}).click()`);
  say('Direction: each change of plan, and what came just before it.'); await wait(4000);
  await js(`(document.querySelectorAll('.view-tabs button')[1]||{click(){}}).click()`);
  say('Research: what it searched for and the pages it read.'); await wait(3500);
  await send('Page.stopScreencast'); await wait(300);
  ws.close(); edge.kill();
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* Edge may still hold it */ }

  const t0 = frames.length ? frames[0].t : 0;
  const data = { frames: frames.map((x) => ({ f: x.f, t: +(x.t - t0).toFixed(3) })), captions: captions.map((c) => ({ t: +(c.t - t0).toFixed(3), text: c.text })) };
  fs.writeFileSync(path.join(OUT, 'index.html'), `<!doctype html><meta charset="utf-8"><title>Glassbox walkthrough</title>
<style>body{margin:0;background:#111;color:#ddd;font:15px system-ui;display:grid;place-items:center;min-height:100vh}#v{max-width:96vw;max-height:84vh;border:1px solid #333}#c{min-height:1.5em;margin:10px}button{font:inherit}</style>
<img id="v" alt="Glassbox walkthrough"><div id="c"></div><div><button id="p">Play again</button> <span id="n"></span></div>
<script>const D=${JSON.stringify(data)};const v=document.getElementById('v'),c=document.getElementById('c'),n=document.getElementById('n');
function play(){const s=performance.now();let i=0;(function tick(){const t=(performance.now()-s)/1000;while(i<D.frames.length-1&&D.frames[i+1].t<=t)i++;v.src=D.frames[i].f;const cap=D.captions.filter(x=>x.t<=t+0.2).pop();c.textContent=cap?cap.text:'';n.textContent=t.toFixed(1)+' s';if(i<D.frames.length-1)requestAnimationFrame(tick)})()}
document.getElementById('p').onclick=play;play();</script>`);
  const last = data.frames.length ? data.frames[data.frames.length - 1].t : 0;
  console.log(`${frames.length} frames over ${last.toFixed(1)} s in ${OUT} (open index.html to play)`);
}

main().catch((e) => { console.error(e.message); process.exit(2); });
