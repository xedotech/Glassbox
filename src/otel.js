'use strict';
// A small OpenTelemetry (OTLP/HTTP-JSON) receiver on Glassbox's own port. Claude Code sends it,
// when model-call timing is turned on, one record per model call: model, how long the call
// took, time to first token, tokens and cost. Glassbox keeps the call records per session and
// fills them into the run's model-call steps. Nothing else in the telemetry is kept.
const fs = require('fs');
const path = require('path');

const attrs = (a) => Object.fromEntries((a || []).map((x) => [x.key, x.value.stringValue ?? (x.value.intValue != null ? Number(x.value.intValue) : undefined) ?? x.value.doubleValue ?? x.value.boolValue]));
const num = (v) => (v == null || v === '' ? null : Number(v));

class Otel {
  constructor(app, cacheDir) {
    this.app = app;
    this.dir = path.join(cacheDir, 'otel');
    fs.mkdirSync(this.dir, { recursive: true });
  }

  file(sid) { return path.join(this.dir, `${String(sid).replace(/[^\w-]/g, '_')}.jsonl`); }

  records(sid) {
    try { return fs.readFileSync(this.file(sid), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; }
  }

  // body: an OTLP logs export. Returns how many model-call records were kept.
  logs(body) {
    let kept = 0;
    for (const rl of (body && body.resourceLogs) || []) for (const sl of rl.scopeLogs || []) for (const r of sl.logRecords || []) {
      const a = attrs(r.attributes);
      if (a['event.name'] !== 'api_request' || !a['session.id']) continue;
      const end = Date.parse(a['event.timestamp']) || (r.timeUnixNano ? Number(BigInt(r.timeUnixNano) / 1000000n) : Date.now());
      const rec = {
        kind: 'call', t: end, requestId: a.request_id || null, model: a.model || null, durationMs: num(a.duration_ms), ttftMs: num(a.ttft_ms),
        input: num(a.input_tokens), output: num(a.output_tokens), cacheRead: num(a.cache_read_tokens), cacheWrite: num(a.cache_creation_tokens),
        costUsd: num(a.cost_usd), querySource: a.query_source || null, agent: a['agent.name'] || null, effort: a.effort || null,
      };
      fs.appendFileSync(this.file(a['session.id']), JSON.stringify(rec) + '\n');
      this.app.runs.core.addOtel(a['session.id'], rec);
      kept++;
    }
    return kept;
  }
}

module.exports = { Otel };
