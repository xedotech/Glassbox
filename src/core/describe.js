'use strict';
// Plain-words names for steps, shared by every adapter: which step kind and tool sub-kind
// a tool call is (one icon per kind, everywhere), and a short title for it.
const { describeTool, category } = require('../tools');
const { oneLine, base } = require('../util');

const SEARCH = new Set(['Grep', 'Glob', 'grep_files', 'list_dir', 'LS', 'ToolSearch']);
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|avif)$/i;

function toolSub(name, input) {
  const i = input && typeof input === 'object' ? input : {};
  if (name === 'view_image') return 'image-view';
  if (name === 'Workflow') return 'spawn-agent';
  if (/^(image_gen|image_generation|generate_image)$/.test(name) || (/^mcp__/.test(name) && /image/i.test(name) && /generat|create|edit_image|paint/i.test(name))) return 'image-gen';
  switch (category(name)) {
    case 'read': return SEARCH.has(name) ? 'search' : IMAGE_EXT.test(i.file_path || i.path || '') ? 'image-view' : 'read';
    case 'edit': return 'edit';
    case 'run': return 'command';
    case 'web': return 'web';
    case 'delegate': return name === 'SendMessage' ? 'message-agent' : 'spawn-agent';
    case 'plan': return 'plan';
    case 'mcp': return 'mcp';
    default: return 'other';
  }
}

// Step kind + sub-kind + title for one tool call.
function describe(name, input) {
  const d = describeTool(name, input);
  if (name === 'Workflow') {
    const m = String((input && input.script) || '').match(/name:\s*['"]([^'"]+)['"]/);
    d.title = m ? `Run the ${m[1]} workflow (several helpers)` : 'Run a workflow of helpers';
  }
  const kind = category(name) === 'ask' ? 'ask-you' : 'tool';
  return { kind, sub: kind === 'tool' ? toolSub(name, input) : null, title: d.title, detail: d.sub || null, files: d.files || [], d };
}

// Friendly model names: "claude-sonnet-5-5" → "Sonnet 5.5", "gpt-6.1-sol" stays as is.
function modelLabel(m) {
  if (!m) return null;
  const c = String(m).match(/^claude-(opus|sonnet|haiku|fable)-(\d+)(?:-(\d+))?/i);
  if (c) return `${c[1][0].toUpperCase()}${c[1].slice(1)} ${c[2]}${c[3] ? '.' + c[3] : ''}`;
  return String(m);
}

function shortCmd(cmd) { return oneLine(String(cmd || '').split('\n')[0], 90); }

module.exports = { describe, toolSub, modelLabel, shortCmd, base };
