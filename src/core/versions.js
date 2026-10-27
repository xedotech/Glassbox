'use strict';
// Rebuilds the content of every version of a thing being made, from the original records
// (never from the clipped copies the views use):
//   Claude Write        → the content it wrote                                   (exact)
//   Claude Edit         → the file before the edit (toolUseResult.originalFile) with the
//                         replacement applied                                     (exact)
//   file-history backup → the backup file in ~/.claude/file-history                (exact)
//   Codex add / update  → full text, or a unified diff applied to the version before (rebuilt)
//   legacy apply_patch  → its hunks applied to the version before                 (rebuilt)
//   generated image     → the saved file, or the copy inside Codex's database      (exact)
//   changed on disk     → Glassbox's own snapshot taken by the file watcher        (exact)
// When something can't be rebuilt, the version says so instead of guessing.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { parseApplyPatch } = require('../tools');
const { fromTurnItem } = require('./codex');

const MAX_TEXT = 4 * 1024 * 1024;
const IMAGE_MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', avif: 'image/avif', svg: 'image/svg+xml' };
const TEXT_MIME = { svg: 'image/svg+xml', html: 'text/html', htm: 'text/html', css: 'text/css', md: 'text/markdown', markdown: 'text/markdown', csv: 'text/csv', tsv: 'text/tab-separated-values', json: 'application/json', js: 'text/javascript', mjs: 'text/javascript', ts: 'text/plain', tsx: 'text/plain', jsx: 'text/plain', txt: 'text/plain', xml: 'application/xml', yaml: 'text/plain', yml: 'text/plain' };

function ext(p) { return ((String(p).match(/\.([a-z0-9]+)$/i) || [])[1] || '').toLowerCase(); }
function mimeOf(p) { const e = ext(p); return IMAGE_MIME[e] || TEXT_MIME[e] || 'text/plain'; }
function isBinaryPath(p) { const e = ext(p); return !!IMAGE_MIME[e] && e !== 'svg'; }
const sha = (b) => crypto.createHash('sha1').update(b).digest('hex').slice(0, 16);

// Apply diff hunks (unified "@@ -a,b +c,d @@", or Codex patch "@@ context") to a text.
// Each hunk's old lines are found in order; returns null if a hunk doesn't fit.
function applyHunks(text, patchLines) {
  const lines = text.split('\n');
  const hunks = [];
  let cur = null;
  for (const raw of patchLines) {
    const l = raw.replace(/\r$/, '');
    if (/^(---|\+\+\+) /.test(l) && !cur) continue;
    if (l.startsWith('@@')) { cur = { old: [], neu: [], hint: null }; hunks.push(cur); const m = l.match(/^@@ -(\d+)/); if (m) cur.hint = +m[1] - 1; continue; }
    if (l.startsWith('\\ No newline')) continue;
    if (!cur) { cur = { old: [], neu: [], hint: null }; hunks.push(cur); }
    const c = l[0], body = l.slice(1);
    if (c === ' ' || l === '') { cur.old.push(body); cur.neu.push(body); }
    else if (c === '-') cur.old.push(body);
    else if (c === '+') cur.neu.push(body);
  }
  let pos = 0;
  for (const h of hunks) {
    if (!h.old.length) { // pure insertion: at the hinted line, or the end
      const at = h.hint != null ? Math.min(lines.length, Math.max(pos, h.hint)) : lines.length;
      lines.splice(at, 0, ...h.neu); pos = at + h.neu.length; continue;
    }
    const fits = (i) => h.old.every((o, k) => lines[i + k] === o || (lines[i + k] || '').trimEnd() === o.trimEnd());
    let found = -1;
    if (h.hint != null && h.hint >= pos && fits(h.hint)) found = h.hint;
    for (let i = pos; found < 0 && i <= lines.length - h.old.length; i++) if (fits(i)) found = i;
    if (found < 0) return null;
    lines.splice(found, h.old.length, ...h.neu);
    pos = found + h.neu.length;
  }
  return lines.join('\n');
}

function replaceOnce(text, oldS, newS, all) {
  if (typeof text !== 'string' || typeof oldS !== 'string') return null;
  if (oldS === '') return newS + text;
  if (!text.includes(oldS)) return null;
  return all ? text.split(oldS).join(newS) : text.replace(oldS, () => newS);
}

class Versions {
  constructor(core, opts = {}) {
    this.core = core;
    this.claudeHome = core.claudeHome;
    this.cacheDir = opts.cacheDir || null; // where the file watcher keeps its snapshots
    this.memo = new Map(); // `${run}/${artifact}` -> { sig, list }
  }

  // All versions of one artifact, with content, in order. Cached until the artifact changes.
  build(runId, artifactId) {
    const b = this.core.open(runId);
    if (!b) return null;
    const a = [...b.artifacts.values()].find((x) => x.id === artifactId);
    if (!a) return null;
    const sig = a.versions.map((v) => `${v.key}:${v.status}`).join('|');
    const k = `${runId}/${artifactId}`;
    const m = this.memo.get(k);
    if (m && m.sig === sig) return m.list;
    const list = [];
    let state = null; // the file's content after the previous version (null = unknown)
    for (const v of a.versions) {
      let r;
      try { r = this.one(runId, b, a, v, state); } catch (e) { r = { status: 'missing', note: `Couldn't rebuild this version: ${e.message}` }; }
      if (v.status === 'failed' || v.status === 'blocked') r = { status: 'unchanged', note: v.status === 'blocked' ? 'You refused this change, so the file stayed as it was.' : 'This change failed, so the file stayed as it was.', text: state };
      else if (r.text != null) state = r.text;
      else if (r.deleted) state = '';
      else if (r.status === 'missing' && !r.binary) state = null;
      list.push({ n: v.n, before: v.before, op: v.op, step: v.step, t: v.t, mime: mimeOf(a.path), ...r, hash: r.text != null ? sha(r.text) : r.buf ? sha(r.buf) : null });
    }
    this.backwards(a, list);
    this.memo.set(k, { sig, list });
    if (this.memo.size > 200) this.memo.delete(this.memo.keys().next().value);
    return list;
  }

  // Versions recorded only as diffs, of a file that existed before the run: start from the
  // file as it is on disk now and undo each diff from the latest back. Every undo must fit,
  // or nothing is filled in. Marked as rebuilt from today's file, since it may have changed since.
  backwards(a, list) {
    if (!list.some((v) => v.status === 'missing' && v.diff != null)) return;
    let cur;
    try { cur = fs.readFileSync(a.path, 'utf8'); } catch { return; }
    if (cur.length > MAX_TEXT) return;
    cur = cur.replace(/\r\n/g, '\n');
    const fill = [];
    for (let i = list.length - 1; i >= 0; i--) {
      const v = list[i];
      if (v.before || v.status === 'unchanged') continue;
      if (v.status !== 'missing' || v.diff == null) break; // reached a known version: forward rebuild already covers the rest
      fill.push([v, cur]);
      const undone = applyHunks(cur, String(v.diff).split('\n').map((l) => (l[0] === '+' && !l.startsWith('+++') ? '-' + l.slice(1) : l[0] === '-' && !l.startsWith('---') ? '+' + l.slice(1) : l)));
      if (undone == null) return;
      cur = undone;
    }
    for (const [v, text] of fill) Object.assign(v, { text, status: 'rebuilt', note: 'Rebuilt backwards from the file as it is on disk now. If the file changed after this run, this version may differ.', hash: sha(text) });
  }

  one(runId, b, a, v, state) {
    const ref = v.ref || {};
    if (ref.type === 'backup') {
      const f = path.join(this.claudeHome, 'file-history', ref.session, ref.file);
      if (!fs.existsSync(f)) return { status: 'missing', note: 'Claude Code no longer keeps this backup.' };
      return isBinaryPath(a.path) ? { status: 'exact', buf: fs.readFileSync(f), binary: true } : { status: 'exact', text: fs.readFileSync(f, 'utf8') };
    }
    if (ref.type === 'disk') {
      const f = ref.file && this.cacheDir ? path.join(this.cacheDir, ref.file) : null;
      if (!f || !fs.existsSync(f)) return { status: 'missing', note: 'The snapshot of this change is gone.' };
      if (ref.mime) return { status: 'exact', buf: fs.readFileSync(f), binary: true, mime: ref.mime, note: ref.mime === 'image/png' && a.kind === 'page-shot' ? 'Screenshot Glassbox took of the running page.' : undefined };
      return isBinaryPath(a.path) ? { status: 'exact', buf: fs.readFileSync(f), binary: true } : { status: 'exact', text: fs.readFileSync(f, 'utf8') };
    }
    if (ref.type === 'image') {
      if (ref.path && fs.existsSync(ref.path)) return { status: 'exact', buf: fs.readFileSync(ref.path), binary: true };
      if (ref.thread && ref.item) {
        const b64 = this.core.db.imageResult(ref.thread, ref.item);
        if (b64) return { status: 'exact', buf: Buffer.from(b64, 'base64'), binary: true, note: 'The saved file is gone; this is the copy Codex kept in its history.' };
      }
      return { status: 'missing', note: 'The image file is no longer on this computer.' };
    }
    const raws = this.core.raw(runId, ref.step) || [];
    if (ref.type === 'write' || ref.type === 'edit') return this.claude(raws, ref.type, state);
    if (ref.type === 'patch') return this.codexPatch(raws, ref.index, state);
    if (ref.type === 'apply_patch') return this.legacyPatch(raws, ref.index, state);
    return { status: 'missing', note: 'Glassbox can\'t rebuild this kind of change yet.' };
  }

  claude(raws, type, state) {
    const recs = raws.map((r) => r.record).filter(Boolean);
    const use = recs.map((o) => (o.message && Array.isArray(o.message.content) ? o.message.content.find((c) => c && c.type === 'tool_use') : null)).find(Boolean);
    const res = recs.find((o) => o.toolUseResult && typeof o.toolUseResult === 'object');
    const tur = res ? res.toolUseResult : null;
    const input = (use && use.input) || {};
    if (type === 'write') {
      const text = typeof input.content === 'string' ? input.content : tur && typeof tur.content === 'string' ? tur.content : null;
      return text == null ? { status: 'missing', note: 'The record of this write doesn\'t include what was written.' } : { status: 'exact', text };
    }
    const before = tur && typeof tur.originalFile === 'string' ? tur.originalFile : state;
    const exact = !!(tur && typeof tur.originalFile === 'string');
    if (before == null) return { status: 'missing', note: 'The file as it was before this edit isn\'t in the records, so this version can\'t be rebuilt.' };
    let text = before;
    const edits = Array.isArray(input.edits) ? input.edits : [{ old_string: input.old_string ?? (tur && tur.oldString), new_string: input.new_string ?? (tur && tur.newString), replace_all: input.replace_all ?? (tur && tur.replaceAll) }];
    for (const e of edits) {
      const next = replaceOnce(text, e.old_string, e.new_string ?? '', !!e.replace_all);
      if (next == null) return { status: 'missing', note: 'The edit didn\'t fit the file as Glassbox rebuilt it.' };
      text = next;
    }
    return { status: exact ? 'exact' : 'rebuilt', text };
  }

  codexPatch(raws, index, state) {
    let item = null;
    for (const r of raws) {
      const o = r.record;
      if (!o) continue;
      if (o.type === 'fileChange' || o.changes) { item = o; break; }
      if (o.type === 'event_msg' && o.payload && o.payload.item) { item = fromTurnItem(o.payload.item); break; }
    }
    const ch = item && Array.isArray(item.changes) ? item.changes[index] : null;
    if (!ch) return { status: 'missing', note: 'The record of this change is gone.' };
    const kind = (ch.kind && (ch.kind.type || ch.kind)) || 'update';
    if (kind === 'delete') return { status: 'exact', deleted: true, text: null, note: 'The file was deleted.' };
    if (kind === 'add' && !/^@@/m.test(ch.diff || '')) return { status: 'exact', text: ch.diff || '' };
    if (state == null) return { status: 'missing', note: 'Only the change is recorded, and the version before it isn\'t known, so the whole file can\'t be rebuilt here.', diff: ch.diff };
    const text = applyHunks(state, String(ch.diff || '').split('\n'));
    return text == null ? { status: 'missing', note: 'The change didn\'t fit the version before it.', diff: ch.diff } : { status: 'rebuilt', text };
  }

  legacyPatch(raws, index, state) {
    const o = raws.map((r) => r.record).find((x) => x && x.payload && (x.payload.type === 'custom_tool_call' || x.payload.type === 'function_call'));
    if (!o) return { status: 'missing', note: 'The record of this patch is gone.' };
    const p = o.payload;
    let text = typeof p.input === 'string' ? p.input : '';
    if (!text && p.arguments) { try { const j = JSON.parse(p.arguments); text = j.input || j.patch || ''; } catch { /* not JSON */ } }
    const f = parseApplyPatch(text)[index];
    if (!f) return { status: 'missing', note: 'This patch couldn\'t be read.' };
    if (f.op === 'delete') return { status: 'exact', deleted: true, text: null };
    if (f.op === 'add') return { status: 'exact', text: f.lines.map((l) => l.replace(/^\+/, '')).join('\n') };
    if (state == null) return { status: 'missing', note: 'Only the change is recorded, and the version before it isn\'t known.', diff: f.lines.join('\n') };
    const out = applyHunks(state, f.lines);
    return out == null ? { status: 'missing', note: 'The patch didn\'t fit the version before it.', diff: f.lines.join('\n') } : { status: 'rebuilt', text: out };
  }
}

module.exports = { Versions, applyHunks, mimeOf, isBinaryPath, ext };
