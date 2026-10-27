'use strict';
// Renders a page (a version of an HTML file, or a running dev server) to a PNG with the
// Edge that ships with Windows, headless. Results are cached by what was rendered.
// One render at a time; each takes a second or two.
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { runTool } = require('../util');

function findEdge() {
  const c = [
    process.env['ProgramFiles(x86)'] && path.join(process.env['ProgramFiles(x86)'], 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/usr/bin/microsoft-edge', '/usr/bin/chromium', '/usr/bin/google-chrome',
  ].filter(Boolean);
  return c.find((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } }) || null;
}

// Resolves true once `file` exists and its size has stopped changing, false after `ms`.
async function settled(file, ms) {
  const end = Date.now() + ms;
  let last = -1;
  while (Date.now() < end) {
    let size = -1;
    try { size = fs.statSync(file).size; } catch { /* not yet */ }
    if (size > 0 && size === last) return true;
    last = size;
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

class Renderer {
  constructor(cacheDir) {
    this.dir = path.resolve(cacheDir, 'renders');
    fs.mkdirSync(this.dir, { recursive: true });
    this.edge = findEdge();
    this.queue = Promise.resolve();
    this.profile = path.join(os.tmpdir(), `glassbox-render-${process.pid}`);
  }

  available() { return !!this.edge; }

  // Screenshot `url` at width×height; `key` names the cache entry (e.g. content hash).
  shot(url, key, { width = 1280, height = 800 } = {}) {
    if (!this.edge) return Promise.resolve(null);
    const name = crypto.createHash('sha1').update(`${key}|${width}x${height}`).digest('hex').slice(0, 20) + '.png';
    const out = path.join(this.dir, name);
    if (fs.existsSync(out)) return Promise.resolve(out);
    const job = this.queue.then(async () => {
      if (fs.existsSync(out)) return out;
      // Which headless mode writes screenshots differs between Edge builds (on this PC only
      // "old" does, Edge 14x): try them in order and remember the one that works.
      // Edge's launcher can exit before the screenshot is written, so wait for the file.
      const modes = this.mode ? [this.mode] : ['--headless=old', '--headless=new'];
      for (const mode of modes) {
        await runTool(this.edge, [mode, '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--mute-audio',
          `--user-data-dir=${this.profile}`, `--window-size=${width},${height}`, `--screenshot=${out}`, '--virtual-time-budget=4000', url], { timeout: 30000 });
        if (await settled(out, 10000)) { this.mode = mode; return out; }
      }
      return null;
    });
    this.queue = job.catch(() => null);
    return job;
  }
}

module.exports = { Renderer, findEdge };
