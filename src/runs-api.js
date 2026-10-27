'use strict';
// The interface's view of the data core: the run list, one run in full, the raw records
// behind a step, and live updates over the app's event stream. Secrets are hidden here,
// on the way out, so nothing the window receives contains them.
const { Core } = require('./core');
const { maskedJson } = require('./core/mask');

// Views list thousands of steps but only show a line or two of each. Steps go out trimmed;
// the full step (whole output, whole text) is fetched when someone picks it.
const LITE = { text: 1500, output: 400, input: 800, diff: 1200 };
const cut = (s, n) => (typeof s === 'string' && s.length > n ? s.slice(0, n) : s);
function liteStep(s) {
  let trimmed = false;
  const o = { ...s };
  if (typeof s.text === 'string' && s.text.length > LITE.text) { o.text = cut(s.text, LITE.text); trimmed = true; }
  if (typeof s.output === 'string' && s.output.length > LITE.output) { o.output = cut(s.output, LITE.output); trimmed = true; }
  if (s.input != null) { const j = JSON.stringify(s.input); if (j.length > LITE.input) { o.input = null; trimmed = true; } }
  const m = s.meta || {};
  if (m.changes || m.patch || (m.research && m.research.kept) || (typeof m.plan === 'string' && m.plan.length > LITE.text) || (m.handoff && m.handoff.length > LITE.text)) {
    o.meta = { ...m };
    if (m.changes) { o.meta.changes = m.changes.map((c) => ({ ...c, diff: cut(c.diff, LITE.diff) })); trimmed = true; }
    if (m.patch) { o.meta.patch = m.patch.slice(0, 40); trimmed = true; }
    if (m.research && m.research.kept) { o.meta.research = { ...m.research, kept: cut(m.research.kept, 300) }; trimmed = true; }
    if (typeof m.plan === 'string' && m.plan.length > LITE.text) { o.meta.plan = cut(m.plan, LITE.text); trimmed = true; }
    if (m.handoff && m.handoff.length > LITE.text) { o.meta.handoff = cut(m.handoff, LITE.text); trimmed = true; }
  }
  delete o.src; delete o.key;
  if (trimmed) o.trimmed = true;
  return o;
}
function lite(snapOrDelta) { return { ...snapOrDelta, steps: snapOrDelta.steps.map(liteStep), sources: undefined }; }

class RunsApi {
  constructor(app, opts = {}) {
    this.app = app;
    this.core = opts.core || new Core();
  }

  start() {
    this.core.start();
    this.core.on('runs', (list) => this.app.broadcastRaw('runs', maskedJson({ runs: list })));
    this.core.on('delta', (id, d) => this.app.broadcastRaw('delta', maskedJson({ id, d: lite(d) })));
  }

  stop() { this.core.stop(); }

  // GET handlers. Each returns JSON text, or undefined when the path isn't ours.
  get(p, url) {
    if (p === '/api/runs') {
      return maskedJson({ runs: this.core.list({ source: url.searchParams.get('source') || null, q: url.searchParams.get('q') || null }) });
    }
    if (p === '/api/run') {
      const id = url.searchParams.get('id');
      const b = id && this.core.open(id);
      if (!b) throw Object.assign(new Error('That run could not be found. It may have been cleaned up.'), { userFacing: true });
      return maskedJson(lite(b.snapshot()));
    }
    if (p === '/api/run/step') {
      const id = url.searchParams.get('id');
      const b = id && this.core.open(id);
      const s = b && b.steps.find((x) => x.id === url.searchParams.get('step'));
      if (!s) throw Object.assign(new Error('That step could not be found.'), { userFacing: true });
      const full = { ...s };
      delete full.src;
      return maskedJson(full);
    }
    if (p === '/api/run/raw') {
      const id = url.searchParams.get('id');
      if (!this.core.open(id)) throw Object.assign(new Error('That run could not be found.'), { userFacing: true });
      const raw = this.core.raw(id, url.searchParams.get('step'));
      if (!raw) throw Object.assign(new Error('That step could not be found.'), { userFacing: true });
      return maskedJson({ records: raw });
    }
    return undefined;
  }
}

module.exports = { RunsApi, liteStep };
