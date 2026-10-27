'use strict';
// Turns raw tool calls from Claude Code and Codex into one shared shape:
// a category, a plain-words title, the files involved, diffs and plans.
const { oneLine, base, clip } = require('./util');

const READ = new Set(['Read', 'Glob', 'Grep', 'LS', 'NotebookRead', 'view_image', 'read_file', 'list_dir', 'grep_files', 'ToolSearch', 'ListMcpResourcesTool', 'ReadMcpResourceTool']);
const EDIT = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'apply_patch', 'write_file']);
const RUN = new Set(['Bash', 'PowerShell', 'BashOutput', 'KillShell', 'KillBash', 'Monitor', 'shell', 'exec_command', 'shell_command', 'local_shell', 'local_shell_call', 'write_stdin', 'unified_exec']);
const WEB = new Set(['WebSearch', 'WebFetch', 'web_search', 'web_search_call', 'web_fetch']);
const DELEGATE = new Set(['Task', 'Agent', 'spawn_agent', 'SendMessage']);
const PLAN = new Set(['TodoWrite', 'update_plan', 'TaskCreate', 'TaskUpdate', 'ExitPlanMode', 'EnterPlanMode']);

function category(name) {
  if (READ.has(name)) return 'read';
  if (EDIT.has(name)) return 'edit';
  if (RUN.has(name)) return 'run';
  if (WEB.has(name)) return 'web';
  if (DELEGATE.has(name)) return 'delegate';
  if (PLAN.has(name)) return 'plan';
  if (name === 'AskUserQuestion' || name === 'request_user_input') return 'ask';
  if (/^mcp__/.test(name)) return 'mcp';
  return 'other';
}

function codexCommand(input) {
  if (!input) return '';
  let c = input.command != null ? input.command : input.cmd != null ? input.cmd : input.commands;
  if (Array.isArray(c)) {
    if (c.length >= 3 && /^(bash|sh|zsh|pwsh|powershell(\.exe)?|cmd(\.exe)?)$/i.test(base(c[0])) && /^(-l?c|-Command|\/c)$/i.test(c[1])) c = c.slice(2).join(' ');
    else c = c.join(' ');
  }
  return c == null ? '' : String(c);
}

// "*** Begin Patch" format used by Codex apply_patch.
function parseApplyPatch(text) {
  const files = [];
  let cur = null;
  for (const line of String(text || '').split('\n')) {
    let m;
    if ((m = line.match(/^\*\*\* (Update|Add|Delete) File: (.+)$/))) {
      cur = { file: m[2].trim(), op: m[1].toLowerCase(), lines: [] };
      files.push(cur);
    } else if ((m = line.match(/^\*\*\* Move to: (.+)$/)) && cur) {
      cur.moveTo = m[1].trim();
    } else if (cur && /^[+\- ]/.test(line) && !/^\*\*\*/.test(line)) {
      cur.lines.push(line);
    } else if (cur && /^@@/.test(line)) {
      cur.lines.push(line);
    }
  }
  return files;
}

function simplePatch(oldStr, newStr) {
  const lines = [];
  for (const l of String(oldStr || '').split('\n')) lines.push('-' + l);
  for (const l of String(newStr || '').split('\n')) lines.push('+' + l);
  return lines.slice(0, 400);
}

function humanize(name) {
  const t = String(name || 'tool').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim().toLowerCase();
  return t ? t[0].toUpperCase() + t.slice(1) : 'Tool';
}

function describeTool(name, input) {
  const i = input && typeof input === 'object' ? input : {};
  const d = { name, cat: category(name), title: name, sub: '', files: [] };
  const fp = i.file_path || i.path || i.notebook_path || i.filePath;
  switch (name) {
    case 'Read': case 'NotebookRead': case 'read_file':
      d.title = `Read ${base(fp)}`; d.sub = fp || ''; if (fp) d.files.push(fp); break;
    case 'Glob': case 'list_dir':
      d.title = i.pattern ? `Find files matching ${i.pattern}` : `List ${base(fp) || 'folder'}`; d.sub = i.path || fp || ''; break;
    case 'Grep': case 'grep_files':
      d.title = `Search the code for “${oneLine(i.pattern || i.query || '', 60)}”`; d.sub = [i.path, i.glob || i.type].filter(Boolean).join(' · '); break;
    case 'LS': d.title = `List ${base(fp) || 'folder'}`; d.sub = fp || ''; break;
    case 'view_image': d.title = `Look at image ${base(fp)}`; d.sub = fp || ''; break;
    case 'Edit': case 'MultiEdit':
      d.title = `Edit ${base(fp)}`; d.sub = fp || ''; if (fp) d.files.push(fp);
      if (name === 'Edit') d.patch = simplePatch(i.old_string, i.new_string);
      else if (Array.isArray(i.edits)) d.patch = i.edits.flatMap((e) => simplePatch(e.old_string, e.new_string)).slice(0, 400);
      break;
    case 'Write': case 'write_file':
      d.title = `Write ${base(fp)}`; d.sub = fp || ''; if (fp) d.files.push(fp);
      d.patch = String(i.content || '').split('\n').slice(0, 400).map((l) => '+' + l); break;
    case 'NotebookEdit': d.title = `Edit notebook ${base(fp)}`; d.sub = fp || ''; if (fp) d.files.push(fp); break;
    case 'apply_patch': {
      const text = typeof input === 'string' ? input : i.input || i.patch || '';
      const files = parseApplyPatch(text);
      d.files = files.map((f) => f.file);
      d.title = files.length === 1 ? `${files[0].op === 'add' ? 'Create' : files[0].op === 'delete' ? 'Delete' : 'Edit'} ${base(files[0].file)}` : `Edit ${files.length || 'some'} files`;
      d.sub = d.files.join(', ');
      d.patchFiles = files.map((f) => ({ file: f.file, op: f.op, lines: f.lines.slice(0, 300) }));
      d.patch = files.length ? files[0].lines.slice(0, 400) : [];
      break;
    }
    case 'Bash': case 'PowerShell': {
      const cmd = String(i.command || '');
      d.title = i.description ? oneLine(i.description, 90) : oneLine(cmd.split('\n')[0], 90) || 'Run a command';
      d.sub = cmd; d.command = cmd; d.background = !!i.run_in_background; break;
    }
    case 'BashOutput': case 'Monitor': d.title = 'Check on a background command'; d.sub = i.bash_id || i.shell_id || ''; break;
    case 'KillShell': case 'KillBash': d.title = 'Stop a background command'; break;
    case 'shell': case 'exec_command': case 'shell_command': case 'local_shell': case 'local_shell_call': case 'unified_exec': {
      const cmd = codexCommand(i.action || i);
      d.title = oneLine(cmd.split('\n')[0], 90) || 'Run a command'; d.sub = cmd; d.command = cmd;
      if (i.workdir) d.cwd = i.workdir; break;
    }
    case 'write_stdin': d.title = 'Type into a running command'; d.sub = oneLine(i.chars || '', 80); break;
    case 'WebSearch': case 'web_search': case 'web_search_call':
      d.title = `Search the web for “${oneLine(i.query || (i.action && i.action.query) || '', 70)}”`; break;
    case 'WebFetch': case 'web_fetch': {
      let host = i.url || '';
      try { host = new URL(i.url).hostname; } catch { /* keep raw */ }
      d.title = `Read ${host || 'a web page'}`; d.sub = i.url || ''; break;
    }
    case 'Task': case 'Agent': case 'spawn_agent':
      d.title = `Hand off to ${i.subagent_type || i.agent_type || 'a helper agent'}${i.description ? ': ' + oneLine(i.description, 60) : ''}`;
      d.delegate = { type: i.subagent_type || i.agent_type || 'agent', prompt: clip(i.prompt || i.message || '', 4000), description: i.description || '' };
      d.sub = oneLine(i.prompt || '', 140); break;
    case 'SendMessage': d.title = 'Message a helper agent'; d.sub = oneLine(i.message || i.content || '', 120); break;
    case 'TodoWrite':
      d.title = 'Update its to-do list';
      d.plan = (i.todos || []).map((t) => ({ text: t.content || t.activeForm || '', status: t.status || 'pending' })); break;
    case 'update_plan':
      d.title = 'Update its plan';
      d.plan = (i.plan || []).map((t) => ({ text: t.step || t.content || '', status: t.status || 'pending' }));
      if (i.explanation) d.sub = oneLine(i.explanation, 160); break;
    case 'TaskCreate': d.title = `Add task: ${oneLine(i.subject || i.description || '', 70)}`; d.plan = [{ text: i.subject || '', status: 'pending' }]; break;
    case 'TaskUpdate': d.title = `Update task ${i.taskId || ''}${i.status ? ' → ' + i.status : ''}`; break;
    case 'ExitPlanMode': d.title = 'Propose a plan'; d.sub = clip(i.plan || '', 3000); break;
    case 'EnterPlanMode': d.title = 'Switch to planning'; break;
    case 'AskUserQuestion': {
      const q = (i.questions || [])[0];
      d.title = 'Ask you a question'; d.sub = q ? oneLine(q.question, 140) : ''; break;
    }
    case 'Skill': d.title = `Use the ${i.skill || i.command || ''} skill`; break;
    default:
      if (/^mcp__/.test(name)) {
        const [, server, tool] = name.split('__');
        d.title = `${humanize(tool)} (${(server || '').replace(/_/g, ' ')})`;
        d.sub = oneLine(JSON.stringify(i), 140);
      } else if (name === 'SendUserMessage' || name === 'SendUserFile') {
        d.title = name === 'SendUserFile' ? 'Send you a file' : 'Send you a message';
        d.sub = oneLine(i.message || i.caption || (Array.isArray(i.files) ? i.files.join(', ') : '') || '', 160);
      } else {
        d.title = humanize(name);
        d.sub = oneLine(typeof input === 'string' ? input : JSON.stringify(i), 140);
      }
  }
  return d;
}

module.exports = { describeTool, category, parseApplyPatch, codexCommand };
