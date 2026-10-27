'use strict';
// Glassbox's MCP server (`Glassbox.exe --mcp`), for Claude Code and Codex. Speaks MCP over
// stdin/stdout (one JSON-RPC message per line). Two tools:
//   glassbox_note  — the agent posts a short "why". The call itself is the record: Glassbox
//                    reads it from the agent's own transcript, so this works even when
//                    Glassbox is closed.
//   glassbox_image — opt-in (Settings): makes an image with the person's own OpenAI key and
//                    keeps up to 3 real in-progress previews the model streams back. Listed
//                    only when turned on and a key is available.
const fs = require('fs');
const path = require('path');
const os = require('os');

const VERSION = (() => { try { return require('../package.json').version; } catch { return '0'; } })();
const PROTOCOL = '2025-06-18';

function dataDir() {
  if (process.env.GLASSBOX_DATA_DIR) return path.resolve(process.env.GLASSBOX_DATA_DIR);
  if (process.platform === 'win32') return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Glassbox');
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'Glassbox');
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'Glassbox');
}
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const config = () => readJson(path.join(dataDir(), 'config.json')) || {};

// The person's own OpenAI key: from the environment, or Codex's sign-in file when Codex uses a key.
function openaiKey() {
  if (process.env.OPENAI_API_KEY) return process.env.OPENAI_API_KEY;
  const auth = readJson(path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'auth.json'));
  return auth && typeof auth.OPENAI_API_KEY === 'string' && auth.OPENAI_API_KEY ? auth.OPENAI_API_KEY : null;
}
const imageOn = () => !!config().imageTool && !!openaiKey();

const NOTE = {
  name: 'glassbox_note',
  description: 'Post a short note to the person watching this run in Glassbox: why you are about to do something, or why you changed course. One or two plain sentences. It does not change anything.',
  inputSchema: { type: 'object', properties: { text: { type: 'string', description: 'The note, in plain words (max 400 characters).' } }, required: ['text'] },
  annotations: { readOnlyHint: true, openWorldHint: false },
};
const IMAGE = {
  name: 'glassbox_image',
  description: "Make a picture with OpenAI's image model, using the person's own OpenAI key (it costs them a little). Saves the PNG in the project and keeps up to 3 previews from while it was being drawn, so the person can watch it form in Glassbox. Use it for raster pictures; for diagrams, icons and charts prefer SVG or code.",
  inputSchema: {
    type: 'object',
    properties: {
      prompt: { type: 'string', description: 'What to draw.' },
      path: { type: 'string', description: 'Where to save the PNG, relative to the working folder. Default: images/<words from the prompt>.png' },
      size: { type: 'string', enum: ['1024x1024', '1536x1024', '1024x1536', 'auto'], description: 'Default 1024x1024.' },
      quality: { type: 'string', enum: ['low', 'medium', 'high', 'auto'], description: 'Default auto.' },
      background: { type: 'string', enum: ['transparent', 'opaque', 'auto'] },
    },
    required: ['prompt'],
  },
  annotations: { readOnlyHint: false, openWorldHint: true },
};

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'image';

// Reads OpenAI's streamed image response (server-sent events) and saves each picture as it arrives.
async function makeImage(args, cwd = process.cwd()) {
  const key = openaiKey();
  if (!key) throw new Error('No OpenAI key found. Set OPENAI_API_KEY, or sign Codex in with an API key.');
  const prompt = String(args.prompt || '').trim();
  if (!prompt) throw new Error('The prompt is empty.');
  const cfg = config();
  const model = cfg.imageModel || 'gpt-image-1';
  const final = path.resolve(cwd, args.path || path.join('images', `${slug(prompt)}.png`));
  const stamp = `${Date.now().toString(36)}-${slug(prompt).slice(0, 20)}`;
  const prevDir = path.join(dataDir(), 'cache', 'image-previews');
  fs.mkdirSync(prevDir, { recursive: true });
  fs.mkdirSync(path.dirname(final), { recursive: true });
  const body = { model, prompt, n: 1, size: args.size || '1024x1024', stream: true, partial_images: 3 };
  if (args.quality) body.quality = args.quality;
  if (args.background) body.background = args.background;
  const url = (process.env.GLASSBOX_OPENAI_URL || 'https://api.openai.com/v1') + '/images/generations';
  const res = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) {
    let msg = `OpenAI answered ${res.status}`;
    try { const j = await res.json(); if (j && j.error && j.error.message) msg += `: ${j.error.message}`; } catch { /* keep status */ }
    throw new Error(msg);
  }
  const previews = [];
  let done = false; let revisedPrompt = null; let usage = null;
  const handle = (ev) => {
    if (!ev || !ev.b64_json) return;
    if (ev.revised_prompt) revisedPrompt = ev.revised_prompt;
    if (/partial_image/.test(ev.type || '')) {
      const p = path.join(prevDir, `${stamp}-${(ev.partial_image_index != null ? ev.partial_image_index : previews.length) + 1}.png`);
      fs.writeFileSync(p, Buffer.from(ev.b64_json, 'base64'));
      previews.push(p);
    } else if (/completed/.test(ev.type || '') || !ev.type) {
      fs.writeFileSync(final, Buffer.from(ev.b64_json, 'base64'));
      usage = ev.usage || null; done = true;
    }
  };
  const ctype = res.headers.get('content-type') || '';
  if (!/event-stream/.test(ctype)) {
    // Not streamed (an older model): one JSON answer with the final picture only.
    const j = await res.json();
    const d = j && Array.isArray(j.data) && j.data[0];
    if (d) handle({ type: 'completed', b64_json: d.b64_json, revised_prompt: d.revised_prompt, usage: j.usage });
  } else {
    let buf = '';
    const dec = new TextDecoder();
    for await (const chunk of res.body) {
      buf += dec.decode(chunk, { stream: true });
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, i); buf = buf.slice(i + 2);
        const data = block.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('');
        if (data && data !== '[DONE]') { try { handle(JSON.parse(data)); } catch { /* skip a bad event */ } }
      }
    }
  }
  if (!done) throw new Error('OpenAI finished without sending the picture.');
  return { final, previews, prompt, revisedPrompt, model, usage };
}

async function callTool(name, args) {
  if (name === 'glassbox_note') {
    const text = String((args && args.text) || '').trim();
    if (!text) return { isError: true, content: [{ type: 'text', text: 'The note is empty.' }] };
    return { content: [{ type: 'text', text: 'Noted. The person watching in Glassbox can see it.' }] };
  }
  if (name === 'glassbox_image') {
    if (!config().imageTool) return { isError: true, content: [{ type: 'text', text: 'The Glassbox image tool is turned off. The person can turn it on in Glassbox settings.' }] };
    try {
      const r = await makeImage(args || {});
      const line = `Saved ${r.final}${r.previews.length ? ` (with ${r.previews.length} preview${r.previews.length > 1 ? 's' : ''} from while it was drawn)` : ''}.`;
      return { content: [{ type: 'text', text: `${line}\n${JSON.stringify({ final: r.final, previews: r.previews, prompt: r.prompt, revisedPrompt: r.revisedPrompt, model: r.model })}` }] };
    } catch (e) { return { isError: true, content: [{ type: 'text', text: e.message }] }; }
  }
  return { isError: true, content: [{ type: 'text', text: `Unknown tool ${name}` }] };
}

async function answer(msg) {
  const { id, method, params } = msg;
  switch (method) {
    case 'initialize':
      return { protocolVersion: (params && params.protocolVersion) || PROTOCOL, capabilities: { tools: {} }, serverInfo: { name: 'glassbox', title: 'Glassbox', version: VERSION },
        instructions: 'Glassbox lets the person watch this run. Use glassbox_note for a one-line "why" before a non-obvious step or a change of plan.' };
    case 'ping': return {};
    case 'tools/list': return { tools: imageOn() ? [NOTE, IMAGE] : [NOTE] };
    case 'tools/call': return callTool(params && params.name, params && params.arguments);
    default: {
      if (id === undefined) return undefined; // a notification
      const e = new Error(`Method not found: ${method}`); e.code = -32601; throw e;
    }
  }
}

function run() {
  const send = (o) => process.stdout.write(JSON.stringify(o) + '\n');
  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); continue; }
      Promise.resolve().then(() => answer(msg)).then((result) => {
        if (msg.id !== undefined && result !== undefined) send({ jsonrpc: '2.0', id: msg.id, result });
      }, (e) => { if (msg.id !== undefined) send({ jsonrpc: '2.0', id: msg.id, error: { code: e.code || -32603, message: e.message } }); });
    }
  });
  process.stdin.on('end', () => process.exit(0));
}

module.exports = { run, answer, makeImage, openaiKey };
