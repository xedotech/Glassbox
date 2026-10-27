'use strict';
// Glassbox's own MCP tools (src/mcp.js) as they appear in an agent's record. The agent's
// transcript already holds each call and its result, so nothing else needs to be sent:
//   glassbox_note  — the agent says why, in a sentence: shown as a note from that agent
//   glassbox_image — an image made with the person's OpenAI key, with up to 3 real previews
const { oneLine } = require('../util');

// Claude names MCP tools mcp__<server>__<tool> (plugins add a prefix); Codex keeps server and tool apart.
function gbKind(name) {
  const m = /(?:^|__)glassbox_(note|image)$/.exec(String(name || ''));
  return m ? m[1] : null;
}

function noteFields(input) {
  const text = String((input && (input.text || input.why || input.note)) || '').trim();
  return { kind: 'note', sub: null, title: oneLine(text, 140) || 'Note', text: text || null, detail: null };
}

// The tool returns one JSON object as text: { final, previews[], prompt, revisedPrompt, model }.
function imageResult(text) {
  if (!text) return null;
  const i = text.indexOf('{');
  const j = text.lastIndexOf('}');
  if (i < 0 || j <= i) return null;
  try {
    const r = JSON.parse(text.slice(i, j + 1));
    return r && typeof r.final === 'string' ? { final: r.final, previews: Array.isArray(r.previews) ? r.previews.filter((p) => typeof p === 'string') : [], prompt: r.prompt || null, revisedPrompt: r.revisedPrompt || null, model: r.model || null } : null;
  } catch { return null; }
}

// Previews come first (they are what the model showed while drawing), then the final picture.
function addImageVersions(b, s, res, { t, agent }) {
  res.previews.forEach((p, i) => b.version(res.final, { key: `gbimg:${s.id}:p${i}`, t: (t || 0) - (res.previews.length - i), step: s.id, agent, op: 'preview', kind: 'image', ref: { type: 'image', path: p } }));
  b.version(res.final, { key: `gbimg:${s.id}:final`, t, step: s.id, agent, op: 'generate', kind: 'image', ref: { type: 'image', path: res.final } });
}

module.exports = { gbKind, noteFields, imageResult, addImageVersions };
