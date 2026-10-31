'use strict';
const { maskText } = require('./mask');

// Search complete parsed entries, before the UI's lite payload truncation.
// Each page has a bounded run budget and resumes within a task when needed.
async function searchRecords(core, params, options = {}) {
  const query = String(params.get('q') || '').trim().slice(0, 200).toLowerCase();
  if (query.length < 2) throw Object.assign(new Error('Enter at least two characters.'), { userFacing: true });
  const cursor = String(params.get('cursor') || '0:0');
  if (!/^\d{1,8}:\d{1,8}(?::[a-f0-9]{12})?$/.test(cursor)) throw Object.assign(new Error('Invalid search position. Start a new search.'), { userFacing: true });
  let [runIndex, stepIndex] = cursor.split(':').map(Number);
  const list = (options.list || core.list()).filter((r) => !params.get('project') || r.cwd === params.get('project'));
  const signature = require('node:crypto').createHash('sha256').update(query + '\n' + list.map((r) => r.id).join('\n')).digest('hex').slice(0, 12);
  if (cursor.split(':')[2] && cursor.split(':')[2] !== signature) throw Object.assign(new Error('The task library changed during search. Start a new search for consistent results.'), { userFacing: true });
  const results = []; let scanned = 0; const limitations = new Set();
  while (runIndex < list.length && scanned < 3 && results.length < 40) {
    const summary = list[runIndex];
    const b = core.open(summary.id);
    if (!b) { runIndex++; stepIndex = 0; continue; }
    const snap = b.snapshot();
    for (const limit of snap.run.limits || []) limitations.add(limit.text);
    while (stepIndex < snap.steps.length && results.length < 40) {
      const step = snap.steps[stepIndex++];
      const text = maskText([step.title, step.text, step.detail, step.output, JSON.stringify(step.input), ...(step.files || [])].filter(Boolean).join('\n'));
      const at = text.toLowerCase().indexOf(query);
      if (at >= 0) results.push({ run: summary.id, task: summary.title || summary.firstPrompt || 'Untitled task', step: step.id, title: step.title, kind: step.kind, snippet: (at > 100 ? '…' : '') + text.slice(Math.max(0, at - 100), at + query.length + 180), project: summary.cwd, t: step.t });
    }
    if (stepIndex >= snap.steps.length) { runIndex++; stepIndex = 0; }
    core.close(summary.id); scanned++;
    await new Promise((resolve) => setImmediate(resolve));
  }
  return { results, cursor: runIndex < list.length ? `${runIndex}:${stepIndex}:${signature}` : null, scanned: runIndex, total: list.length, limitations: [...limitations], scope: 'Searching task identities captured at search start; live records may change between pages. Missing or source-limited records cannot be searched.' };
}
module.exports = { searchRecords };
