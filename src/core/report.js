'use strict';
const { maskText } = require('./mask');
const single = (s) => String(s || '').replace(/[\r\n]+/g, ' ').trim();
const stamp = (t) => t ? new Date(t).toISOString() : 'Not recorded';

function runReport(snap) {
  const { run, agents, steps, artifacts } = snap;
  const lines = [`# ${single(run.title || run.aiTitle || run.firstPrompt || 'Glassbox session')}`, '',
    '> Exported from the local record. Agent statements are claims; recorded actions are evidence. This report does not establish testing, delivery, or publication.', '',
    `Source: ${single(run.source)}`, `Started: ${stamp(run.startedAt)}`, `Project folder: ${single(run.cwd) || 'Not recorded'}`, '', '## Agents', ''];
  for (const a of agents) lines.push(`- ${single(a.name || a.id)} — ${single(a.model || 'Model not recorded')} · ${single(a.state)}`);
  lines.push('', '## Files and versions', '');
  for (const a of artifacts) lines.push(`- ${single(a.name)} — ${a.versions.filter((v) => !v.before).length} recorded versions · ${single(a.path)}`);
  if (!artifacts.length) lines.push('No file versions were recorded.');
  lines.push('', '## Activity', '');
  const readable = steps.filter((s) => !['model-call', 'hook'].includes(s.kind) && !(s.kind === 'think' && s.meta.hidden));
  for (const s of readable.slice(0, 2000)) {
    lines.push(`### ${stamp(s.t)} · ${single(s.kind)} · ${single(s.status)}`, '', single(s.title), '');
    if (['say', 'you', 'think', 'note'].includes(s.kind) && s.text) lines.push(String(s.text).slice(0, 4000), s.text.length > 4000 ? '\n[Text shortened for this report.]' : '', '');
    else if (s.detail) lines.push(single(s.detail).slice(0, 1000), '');
  }
  if (readable.length > 2000) lines.push(`Activity shortened: ${readable.length - 2000} additional entries remain in Glassbox.`, '');
  lines.push('## Record limitations', '');
  for (const limit of run.limits || []) lines.push(`- ${single(limit.text)}`);
  lines.push('- Local workspace names, pins, and private notes are not included.', '- Obvious credentials are masked using the same rules as the interface.', '');
  return maskText(lines.join('\n'));
}
module.exports = { runReport };
