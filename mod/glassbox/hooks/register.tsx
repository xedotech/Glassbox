// Glassbox inside Claude: a pane beside the chat in the Glassbox app's own language. It shows
// who is working (the session and its helpers, one colour each), every step with its state,
// the things being made (with thumbnails where the file can be drawn), and "Open in Glassbox"
// for the full run: versions, the player, research, calls and steering.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { GlassboxAgent, GlassboxKind, GlassboxMade, GlassboxState, GlassboxStep, GlassboxTurn } from '../types'

const PANE = 'glassbox'
const TITLE = 'Glassbox'
const MAIN = 'main'

// Change a shape tag when the stored fields change: it declines what an older version kept.
const steps = atom({ plugin: 'glassbox', key: 'steps' } as const, [], { shape: 'steps-2' })
const agents = atom({ plugin: 'glassbox', key: 'agents' } as const, [], { shape: 'agents-1' })
const made = atom({ plugin: 'glassbox', key: 'made' } as const, [], { shape: 'made-1' })
const turns = atom({ plugin: 'glassbox', key: 'turns' } as const, [], { shape: 'turns-1' })
const selected = atom({ plugin: 'glassbox', key: 'selected' } as const, null)
const askFirst = atom({ plugin: 'glassbox', key: 'askFirst' } as const, false)
const said = atom({ plugin: 'glassbox', key: 'said' } as const, '')
const opening = atom({ plugin: 'glassbox', key: 'opening' } as const, '')

const KEEP = 400
const KEEP_MADE = 24
const THUMBS = 6
const THUMB_MAX = 90_000

// One colour per agent for the whole run, as in the app (its dark-theme agent palette).
export const AGENT_COLORS = ['#E8A33D', '#3CB4DC', '#E06AA6', '#8CC63F', '#B48CFF', '#4FD1A5', '#F2D45C', '#FF8F6B']
const STATE: Record<GlassboxState, { word: string; color: string; mark: string }> = {
  working: { word: 'Working', color: 'warning', mark: '●' },
  waiting: { word: 'Waiting for you', color: 'suggestion', mark: '◆' },
  done: { word: 'Done', color: 'success', mark: '✓' },
  failed: { word: 'Failed', color: 'error', mark: '✕' },
  blocked: { word: 'Blocked by you', color: 'error', mark: '⊘' },
}
// One sign per step kind, the same everywhere in the pane.
const KIND: Record<GlassboxKind, { name: string; sign: string }> = {
  command: { name: 'Command', sign: '›' },
  edit: { name: 'Edit', sign: '✎' },
  read: { name: 'Read', sign: '▤' },
  search: { name: 'Search', sign: '⌕' },
  web: { name: 'Web', sign: '◎' },
  helper: { name: 'Helper', sign: '◇' },
  plan: { name: 'Plan', sign: '☰' },
  ask: { name: 'Question', sign: '?' },
  note: { name: 'Note', sign: '✦' },
  image: { name: 'Image', sign: '▣' },
  app: { name: 'App', sign: '⬡' },
  other: { name: 'Tool', sign: '·' },
}

// ---------- describing a call in plain words ----------
type Args = Record<string, unknown>
const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : JSON.stringify(v))
export const cut = (s: string, n: number): string => {
  const one = s.replace(/\s+/g, ' ').trim()
  return one.length > n ? one.slice(0, n - 1) + '…' : one
}
export const base = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() ?? p
const host = (u: string): string => {
  try { return new URL(u).hostname.replace(/^www\./, '') } catch { return u }
}
const ext = (p: string): string => (/\.([a-z0-9]+)$/i.exec(p)?.[1] ?? '').toLowerCase()

export function kindOf(tool: string): GlassboxKind {
  if (/^(Bash|BashOutput|KillShell|PowerShell|Monitor)$/.test(tool)) return 'command'
  if (/^(Edit|MultiEdit|Write|NotebookEdit)$/.test(tool)) return 'edit'
  if (/^(Read|NotebookRead)$/.test(tool)) return 'read'
  if (/^(Grep|Glob|LS|ToolSearch)$/.test(tool)) return 'search'
  if (/^(WebSearch|WebFetch)$/.test(tool) || /claude-in-chrome|Claude_Browser/.test(tool)) return 'web'
  if (/^(Agent|Task|SendMessage)$/.test(tool)) return 'helper'
  if (/^(TaskCreate|TaskUpdate|TodoWrite|EnterPlanMode|ExitPlanMode)$/.test(tool) || /update_plan$/.test(tool)) return 'plan'
  if (tool === 'AskUserQuestion') return 'ask'
  if (/glassbox_note$/.test(tool)) return 'note'
  if (/glassbox_image$/.test(tool)) return 'image'
  if (tool.startsWith('mcp__') || /^(Artifact|Skill)$/.test(tool)) return 'app'
  return 'other'
}

export function describe(tool: string, a: Args): { title: string; detail: string; file: string | null } {
  const file = str(a.file_path || a.notebook_path)
  const f = (title: string, detail: string = file): { title: string; detail: string; file: string | null } => ({ title, detail, file: file || null })
  switch (tool) {
    case 'Bash': case 'PowerShell': {
      const cmd = str(a.command)
      return { title: a.description ? cut(str(a.description), 80) : `Run ${cut(cmd, 60)}`, detail: cmd, file: null }
    }
    case 'Read': return f(`Read ${base(file)}`)
    case 'Edit': case 'MultiEdit': return f(`Edit ${base(file)}`)
    case 'Write': return f(`Write ${base(file)}`)
    case 'NotebookEdit': return f(`Edit notebook ${base(file)}`)
    case 'Grep': return { title: `Search the code for “${cut(str(a.pattern), 40)}”`, detail: str(a.path) || 'the project', file: null }
    case 'Glob': return { title: `Find files matching ${cut(str(a.pattern), 40)}`, detail: str(a.path), file: null }
    case 'WebSearch': return { title: `Search the web for “${cut(str(a.query), 60)}”`, detail: str(a.query), file: null }
    case 'WebFetch': return { title: `Read ${host(str(a.url))}`, detail: str(a.url), file: null }
    case 'Agent': case 'Task': return { title: `Start a helper: ${cut(str(a.description || a.subagent_type || 'a task'), 60)}`, detail: cut(str(a.prompt), 400), file: null }
    case 'SendMessage': return { title: 'Message a helper', detail: cut(str(a.message), 300), file: null }
    case 'Skill': return { title: `Use the ${str(a.skill)} skill`, detail: str(a.args), file: null }
    case 'ToolSearch': return { title: 'Look up tools', detail: str(a.query), file: null }
    case 'TaskCreate': return { title: `Add to its plan: ${cut(str(a.subject), 60)}`, detail: str(a.description), file: null }
    case 'TaskUpdate': return { title: `Mark a plan step ${str(a.status) || 'changed'}`, detail: str(a.taskId), file: null }
    case 'TodoWrite': return { title: 'Update its plan', detail: '', file: null }
    case 'ExitPlanMode': return { title: 'Propose a plan', detail: cut(str(a.plan), 400), file: null }
    case 'AskUserQuestion': {
      const q = Array.isArray(a.questions) ? (a.questions[0] as Args | undefined) : undefined
      return { title: 'Ask you a question', detail: q ? str(q.question) : '', file: null }
    }
    default: {
      if (/update_plan$/.test(tool)) return { title: 'Update its plan', detail: '', file: null }
      if (/glassbox_note$/.test(tool)) return { title: cut(str(a.text), 140) || 'Note', detail: str(a.text), file: null }
      if (/glassbox_image$/.test(tool)) return { title: 'Make an image', detail: str(a.prompt), file: null }
      const m = /^mcp__(.+?)__(.+)$/.exec(tool)
      if (m) return { title: `${m[2]!.replace(/[_-]+/g, ' ')} (${m[1]!.replace(/^plugin_/, '').replace(/[_-]+/g, ' ')})`, detail: cut(JSON.stringify(a), 300), file: null }
      return { title: tool, detail: cut(JSON.stringify(a), 300), file: null }
    }
  }
}

// ---------- formatting ----------
export function dur(ms: number): string {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))}ms`
  const s = ms / 1000
  if (s < 60) return `${s.toFixed(s < 10 ? 1 : 0)}s`
  const m = Math.floor(s / 60)
  return `${m}m${String(Math.round(s % 60)).padStart(2, '0')}s`
}
const clockOf = (ms: number): string => {
  const s = Math.max(0, Math.round(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c)
const plural = (n: number, w: string): string => `${n} ${w}${n === 1 ? '' : 's'}`

// ---------- thumbnails: only what can be drawn exactly ----------
const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }
export function thumbOf(path: string, text: string | null, base64: string | null): string | null {
  const e = ext(path)
  if (e === 'svg' && text && text.length <= THUMB_MAX && /<svg[\s>]/i.test(text)) {
    // Drawn as an image inside a frame, so its scripts and links never run here.
    return `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="90" viewBox="0 0 120 90"><image href="data:image/svg+xml;base64,${b64(text)}" x="0" y="0" width="120" height="90" preserveAspectRatio="xMidYMid meet"/></svg>`
  }
  if (MIME[e] && base64 && base64.length <= THUMB_MAX) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="90" viewBox="0 0 120 90"><image href="data:${MIME[e]};base64,${base64}" x="0" y="0" width="120" height="90" preserveAspectRatio="xMidYMid meet"/></svg>`
  }
  return null
}
function b64(s: string): string {
  const bytes = new TextEncoder().encode(s)
  let bin = ''
  for (const x of bytes) bin += String.fromCharCode(x)
  return btoa(bin)
}

// The steps in view: the latest request's, or the latest steps when no request is known.
function inView(all: readonly GlassboxStep[], ts: readonly GlassboxTurn[]): { list: GlassboxStep[]; turn: GlassboxTurn | null } {
  const t = ts[ts.length - 1]
  if (!t) return { list: all.slice(-80), turn: null }
  return { list: all.filter((s) => s.turn === t.n), turn: t }
}

// The timeline: one lane per agent, one block per step on squeezed time (idle gaps capped),
// in the agent's colour; failed and blocked steps are outlined red.
export function timelineSvg(list: readonly GlassboxStep[], ags: readonly GlassboxAgent[], now: number, width: number, sel: string | null): string {
  const lanes = ags.filter((a) => list.some((s) => s.agent === a.id)).slice(0, 5)
  const W = Math.max(240, Math.min(820, Math.round(width)))
  const LANE = 16; const T = 6; const B = 16; const L = 4; const R = 6
  const H = T + Math.max(1, lanes.length) * LANE + B
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="ui-monospace,Menlo,Consolas,monospace" font-size="9">`
  if (!list.length) return svg + `<text x="${W / 2}" y="${H / 2 + 3}" fill="#8a8f98" text-anchor="middle">Steps appear here as they start</text></svg>`
  const times: number[] = []
  for (const s of list) times.push(s.startedAt, s.endedAt ?? now)
  times.sort((a, b) => a - b)
  const knots: Array<[number, number]> = [[times[0]!, 0]]
  for (const t of times) {
    const [pt, pv] = knots[knots.length - 1]!
    if (t > pt) knots.push([t, pv + Math.min(t - pt, 5000)])
  }
  const vmax = Math.max(knots[knots.length - 1]![1], 1)
  const X = (t: number): number => {
    let v = vmax
    for (let i = 1; i < knots.length; i++) {
      const [a, va] = knots[i - 1]!; const [b, vb] = knots[i]!
      if (t <= b) { v = va + ((t - a) / Math.max(1, b - a)) * (vb - va); break }
    }
    return L + (v / vmax) * (W - L - R)
  }
  lanes.forEach((a, i) => { svg += `<line x1="${L}" y1="${T + i * LANE + LANE - 2}" x2="${W - R}" y2="${T + i * LANE + LANE - 2}" stroke="#8a8f98" stroke-opacity=".25"/>` })
  for (const s of list) {
    const li = lanes.findIndex((a) => a.id === s.agent)
    if (li < 0) continue
    const a = lanes[li]!
    const c = AGENT_COLORS[a.color % AGENT_COLORS.length]!
    const x0 = X(s.startedAt); const x1 = Math.max(x0 + 3, X(s.endedAt ?? now))
    const y = T + li * LANE + 2
    const bad = s.state === 'failed' || s.state === 'blocked'
    const on = s.id === sel
    svg += `<rect x="${x0.toFixed(1)}" y="${y}" width="${(x1 - x0).toFixed(1)}" height="${LANE - 6}" rx="2" fill="${c}" fill-opacity="${on ? 1 : s.state === 'working' ? 0.85 : 0.55}"${bad ? ' stroke="#E5484D" stroke-width="1.6"' : on ? ' stroke="#ffffff" stroke-width="1.4"' : ''}/>`
  }
  const total = (list[list.length - 1]!.endedAt ?? now) - list[0]!.startedAt
  svg += `<text x="${L}" y="${H - 4}" fill="#8a8f98">0:00</text><text x="${W - R}" y="${H - 4}" fill="#8a8f98" text-anchor="end">${esc(list.some((s) => s.state === 'working') ? 'now' : clockOf(total))}</text>`
  return svg + '</svg>'
}

// Who is working right now, in one line.
function runState(list: readonly GlassboxStep[], turn: GlassboxTurn | null): GlassboxState | null {
  if (list.some((s) => s.state === 'waiting')) return 'waiting'
  if (list.some((s) => s.state === 'working') || (turn && turn.endedAt == null)) return 'working'
  const last = list[list.length - 1]
  if (!last) return null
  return last.state === 'failed' || last.state === 'blocked' ? last.state : 'done'
}

let running = 0

// Every agent gets the next colour the first time it is seen, and keeps it for the session.
async function ensureAgent($: EngineInterface, id: string, name?: string): Promise<void> {
  const list = await read($, agents)
  const had = list.find((a) => a.id === id)
  if (had) { if (name && had.name !== name) await update($, agents, (l) => l.map((a) => (a.id === id ? { ...a, name } : a))); return }
  await update($, agents, (l) => [...l, { id, name: name ?? (id === MAIN ? 'Claude' : `Helper ${l.length}`), color: l.length, state: 'working' as GlassboxState }].slice(-12))
}

// An agent's state is what its steps say: working while one runs, else how its last one ended.
function agentState(a: GlassboxAgent, list: readonly GlassboxStep[], main: GlassboxState | null): GlassboxState {
  if (a.id === MAIN) return main ?? 'done'
  const mine = list.filter((s) => s.agent === a.id)
  if (mine.some((s) => s.state === 'working' || s.state === 'waiting')) return 'working'
  const last = mine[mine.length - 1]
  return last && (last.state === 'failed' || last.state === 'blocked') ? last.state : 'done'
}

export const register: Register = (on) => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'glassbox', description: 'Show the Glassbox pane: who is working, every step, and what is being made' })
    void $.ui.open({ id: PANE, title: TITLE })
    // While a step runs, redraw once a second so its timer and block move.
    $.clock.every(1000, () => { if (running > 0) $.ui.invalidate('ui.render') })
    return next(e)
  })

  on('command.run', { command: 'glassbox' }, async ($) => {
    await $.ui.open({ id: PANE, title: TITLE })
    return { text: 'Glassbox is open beside the chat.' }
  })

  // A new request starts when the person sends a prompt.
  on('prompt.submit', async ($, e, next) => {
    if (!e.isMeta && !e.command) {
      try {
        const now = await $.clock.now()
        await update($, turns, (l) => [...l, { n: (l[l.length - 1]?.n ?? 0) + 1, prompt: e.text.slice(0, 400), startedAt: now, endedAt: null }].slice(-50))
        await update($, said, () => '')
        await update($, selected, () => null)
        await ensureAgent($, MAIN)
        await update($, agents, (l) => l.map((a) => (a.id === MAIN ? { ...a, state: 'working' as GlassboxState } : a)))
      } catch { /* best effort: never stand in the way of the prompt */ }
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('turn.complete', async ($, e, next) => {
    try {
      const now = await $.clock.now()
      await update($, turns, (l) => l.map((t, i) => (i === l.length - 1 && t.endedAt == null ? { ...t, endedAt: now } : t)))
      await update($, agents, (l) => l.map((a) => (a.id === MAIN && a.state === 'working' ? { ...a, state: 'done' as GlassboxState } : a)))
    } catch { /* best effort */ }
    return next(e)
  })

  // What Claude wrote just before a step: shown as "Said just before" (its own words).
  on('session.append', { door: 'response' }, async ($, e, next) => {
    try {
      if (!e.agentId) {
        const content = (e.message as { content?: unknown }).content
        let text = ''
        if (Array.isArray(content)) {
          for (const b of content as Array<Record<string, unknown>>) {
            if (b.type === 'text' && typeof b.text === 'string' && b.text.trim()) text = b.text
          }
        }
        if (text) await update($, said, () => cut(text, 260))
      }
    } catch { /* best effort */ }
    return next(e)
  }).catch(($, e, next) => next(e))

  // Every step: noted as it starts, closed with its outcome when it ends.
  on('tool.call', async ($, e, next) => {
    const id = e.tool_use_id || `call-${Math.random().toString(36).slice(2)}`
    const agent = e.agentId || MAIN
    const args = e as unknown as Args
    const kind = kindOf(e.tool)
    let noted = false
    let file: string | null = null
    try {
      const now = await $.clock.now()
      await ensureAgent($, agent)
      const d = describe(e.tool, args)
      file = d.file
      const ts = await read($, turns)
      const why = agent === MAIN ? await read($, said) : ''
      const step: GlassboxStep = {
        id, tool: e.tool, kind, title: d.title, detail: cut(d.detail, 1200), why, startedAt: now, endedAt: null,
        state: kind === 'ask' ? 'waiting' : 'working', result: '', agent, turn: ts[ts.length - 1]?.n ?? 0, file,
      }
      await update($, steps, (l) => [...l, step].slice(-KEEP))
      noted = true; running += 1
    } catch { /* best effort */ }
    const ran = await next(e)
    if (noted) {
      running = Math.max(0, running - 1)
      try {
        const now = await $.clock.now()
        const state: GlassboxState = ran.deny !== undefined ? 'blocked' : ran.isError ? 'failed' : 'done'
        const out = ran.deny !== undefined ? ran.deny : str(ran.text ?? '')
        await update($, steps, (l) => l.map((s) => (s.id === id ? { ...s, endedAt: now, state, result: out.slice(0, 1500) } : s)))
        // A thing being made: a file written or edited (or a picture from Glassbox's image tool).
        let target = state === 'done' && kind === 'edit' ? file : null
        if (state === 'done' && kind === 'image') target = /"final":"((?:[^"\\]|\\.)*)"/.exec(out)?.[1]?.replace(/\\\\/g, '\\') ?? null
        if (target) await noteMade($, target, id, agent, now)
      } catch { /* best effort */ }
    }
    return ran
  }).catch(($, e, next) => next(e))

  // A helper starting: named by the description it was given.
  on('agent.spawn', async ($, e, next) => {
    const r = await next(e)
    try { if (r.agentId) await ensureAgent($, r.agentId, cut(e.description || 'Helper', 28)) } catch { /* best effort */ }
    return r
  }).catch(($, e, next) => next(e))

  // "Ask me before changes": hands a step that changes something to the person's own approval card.
  on('tool.check', async ($, e, next) => {
    const verdict = await next(e)
    try {
      const k = kindOf(e.tool)
      const asking = await read($, askFirst)
      const canAsk = e.approver === 'person' || e.approver === 'host'
      if (asking && canAsk && e.tool_use_id && !e.isReadOnly && verdict.decision === 'allow' && ['command', 'edit', 'web', 'app', 'helper', 'image'].includes(k)) {
        return { decision: 'ask', reason: 'Glassbox: you asked to approve each step that changes something.' }
      }
    } catch { /* best effort: fall through to the engine's own verdict */ }
    return verdict
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const all = await read($, steps)
    const ags = await read($, agents)
    const things = await read($, made)
    const ts = await read($, turns)
    const selRaw = await read($, selected)
    const sel = typeof selRaw === 'string' ? selRaw : null
    const asking = (await read($, askFirst)) === true
    const noteRaw = await read($, opening)
    const note = typeof noteRaw === 'string' ? noteRaw : ''
    const now = await $.clock.now()
    const { list, turn } = inView(all, ts)
    const st = runState(list, turn)
    const stateOf = (a: GlassboxAgent): GlassboxState => agentState(a, list, st)
    const live = list.filter((s) => s.state === 'working' || s.state === 'waiting')
    const last = list[list.length - 1] ?? null
    const focus = (sel && all.find((s) => s.id === sel)) || live[live.length - 1] || last
    const cols = e.props.bodyColumns
    const rows = e.props.scroll.bodyRows
    const t0 = list[0]?.startedAt ?? now
    const agentOf = (id: string): GlassboxAgent | undefined => ags.find((a) => a.id === id)
    const colorOf = (id: string): string => AGENT_COLORS[(agentOf(id)?.color ?? 0) % AGENT_COLORS.length]!
    const nameOf = (id: string): string => agentOf(id)?.name ?? (id === MAIN ? 'Claude' : 'Helper')
    const headline = st === 'working' && live.length
      ? `${nameOf(live[live.length - 1]!.agent)} · ${live[live.length - 1]!.title}`
      : st === 'working' ? 'Claude · thinking' : st === 'waiting' ? 'Claude is waiting for your answer'
        : last ? `${plural(list.length, 'step')} in ${dur((last.endedAt ?? now) - t0)}` : 'Nothing has run yet'
    const stateWord = st ? STATE[st] : { word: 'Ready', color: 'subtle', mark: '○' }
    const room = Math.max(4, rows - 22)
    const shown = list.slice(-room)
    const hidden = list.length - shown.length
    const pick = (id: string) => update($, selected, (v) => (v === id ? null : id))
    const open = async (): Promise<void> => {
      try {
        const sid = await $.session.id()
        const r = await $.process.run(['cmd', '/d', '/c', `if exist "%LOCALAPPDATA%\\Programs\\Glassbox\\Glassbox.exe" (start "" "%LOCALAPPDATA%\\Programs\\Glassbox\\Glassbox.exe" --open ${sid.replace(/[^\w.-]/g, '')}) else (exit 3)`], { timeoutMs: 10_000 })
        await update($, opening, () => (r.exitCode === 0 ? 'Opening this session in Glassbox…' : 'Glassbox isn’t installed in its usual place (your programs folder), so it couldn’t be opened.'))
      } catch {
        await update($, opening, () => 'Glassbox couldn’t be opened from here. Open it from its icon; this session is listed first.')
      }
    }
    const outcome = (s: GlassboxStep): string => (s.state === 'working' ? `running ${dur(now - s.startedAt)}` : s.state === 'waiting' ? 'waiting for you' : `${dur((s.endedAt ?? now) - s.startedAt)}${s.state === 'failed' ? ' · failed' : s.state === 'blocked' ? ' · blocked' : ''}`)
    const mark = (s: GlassboxStep): string => STATE[s.state].mark

    if (e.surface === 'terminal') {
      const { Box, Text, Button } = $.ui.resolve(e)
      return (
        <Box flexDirection="column">
          <Text color={stateWord.color} weight="semibold" wrap="truncate">{stateWord.mark} {stateWord.word} · {headline}</Text>
          {ags.length > 0 && <Text wrap="truncate">{ags.map((a) => <Text color={AGENT_COLORS[a.color % AGENT_COLORS.length]}>● {a.name} {STATE[stateOf(a)].mark}  </Text>)}</Text>}
          {turn && <Text dimColor wrap="truncate">You asked: {cut(turn.prompt, 120)}</Text>}
          {shown.map((s) => (
            <Button key={s.id} plain onPress={() => pick(s.id)}>
              <Text color={colorOf(s.agent)}>●</Text> {clockOf(s.startedAt - t0)} {KIND[s.kind].sign} {cut(s.title, Math.max(20, cols - 26))} <Text dimColor>{mark(s)} {outcome(s)}</Text>
            </Button>
          ))}
          {things.length > 0 && <Text dimColor wrap="truncate">Made: {things.slice(-6).map((m) => `${base(m.path)} (v${m.versions})`).join(' · ')}</Text>}
          {focus && <Text dimColor wrap="truncate">{focus.detail}</Text>}
          <Box flexDirection="row" gap={1}>
            <Button key="open" label="Open in Glassbox" onPress={open} />
            <Button key="ask" label={asking ? 'Ask before changes: on' : 'Ask before changes: off'} onPress={() => update($, askFirst, (v) => !v)} />
          </Box>
          {note && <Text dimColor>{note}</Text>}
        </Box>
      )
    }

    const { Box, Text, Button, Svg, Code } = $.ui.resolve(e)
    const thumbs = things.slice(-THUMBS).reverse()
    return (
      <Box flexDirection="column" gap="sm">
        <Box flexDirection="column" gap="xs">
          <Text size="caption" weight="semibold" color={stateWord.color}>{stateWord.mark} {stateWord.word.toUpperCase()}</Text>
          <Text weight="semibold" wrap="truncate">{headline}</Text>
          {turn && <Text dimColor size="footnote" wrap="truncate">You asked: {cut(turn.prompt, 140)}</Text>}
        </Box>
        {ags.length > 0 && (
          <Box flexDirection="row" flexWrap="wrap" columnGap="md">
            {ags.map((a) => <Text size="footnote"><Text color={AGENT_COLORS[a.color % AGENT_COLORS.length]}>●</Text> {a.name} <Text dimColor>{STATE[stateOf(a)].word.toLowerCase()}</Text></Text>)}
          </Box>
        )}
        <Svg source={timelineSvg(list, ags, now, cols * 8, focus?.id ?? null)} alt={`Timeline of ${plural(list.length, 'step')}`} width={Math.max(240, Math.min(820, cols * 8))} />
        {things.length > 0 && (
          <Box flexDirection="column" gap="xs">
            <Text size="caption" dimColor weight="semibold">THINGS BEING MADE · {things.length}</Text>
            <Box flexDirection="row" flexWrap="wrap" gap="sm">
              {thumbs.map((m) => (
                <Box flexDirection="column" gap="xs">
                  {m.thumb ? <Svg source={m.thumb} alt={base(m.path)} width={120} /> : <Text mono dimColor size="caption">[{ext(m.path) || 'file'}]</Text>}
                  <Button key={`made-${m.path}`} plain onPress={() => pick(m.step)}>
                    <Text color={colorOf(m.agent)}>●</Text> {cut(base(m.path), 18)} <Text dimColor>v{m.versions}</Text>
                  </Button>
                </Box>
              ))}
            </Box>
            {things.length > THUMBS && <Text dimColor size="caption">and {plural(things.length - THUMBS, 'more')} in Glassbox</Text>}
          </Box>
        )}
        {focus && (
          <Box flexDirection="column" gap="xs">
            <Text size="caption" dimColor weight="semibold">{sel ? 'SELECTED STEP' : focus.state === 'working' || focus.state === 'waiting' ? 'NOW' : 'LAST STEP'} · {clockOf(focus.startedAt - t0)} · {outcome(focus)}</Text>
            <Text weight="semibold"><Text color={colorOf(focus.agent)}>●</Text> {KIND[focus.kind].sign} {focus.title}</Text>
            {focus.detail && focus.detail !== focus.title && <Text mono size="footnote" wrap="wrap">{cut(focus.detail, 400)}</Text>}
            {focus.why && <Text italic dimColor size="footnote" wrap="wrap">Said just before: “{focus.why}”</Text>}
            {sel && focus.result && <Code source={focus.result.slice(0, 1200)} />}
            {sel && <Button key="live" label="Back to live" onPress={() => update($, selected, () => null)} />}
          </Box>
        )}
        <Box flexDirection="column">
          <Text size="caption" dimColor weight="semibold">STEPS{turn ? ' FOR THIS REQUEST' : ''} · {list.length}{hidden ? ` (latest ${shown.length})` : ''}</Text>
          {shown.length === 0 && <Text dimColor>No steps yet. They appear here as Claude works.</Text>}
          {shown.map((s) => (
            <Button key={s.id} plain onPress={() => pick(s.id)}>
              <Text color={colorOf(s.agent)}>● </Text>
              <Text mono dimColor>{clockOf(s.startedAt - t0).padStart(5, ' ')} {KIND[s.kind].sign} </Text>
              {cut(s.title, Math.max(18, cols - 24))}
              <Text dimColor color={s.state === 'failed' || s.state === 'blocked' ? 'error' : undefined}> {mark(s)} {outcome(s)}</Text>
            </Button>
          ))}
        </Box>
        <Box flexDirection="row" gap="sm" flexWrap="wrap">
          <Button key="open" variant="primary" label="Open in Glassbox" onPress={open} />
          <Button key="ask" variant={asking ? 'primary' : 'secondary'} label={asking ? 'Asking before changes · on' : 'Ask me before changes'} onPress={() => update($, askFirst, (v) => !v)} />
        </Box>
        {note && <Text dimColor size="footnote" wrap="wrap">{note}</Text>}
        <Text dimColor size="caption" wrap="wrap">Versions, the player, research and model calls are in the Glassbox app.</Text>
      </Box>
    )
  })
}

// Notes a file made or changed, and draws a thumbnail when it is a picture this pane can show exactly.
async function noteMade($: EngineInterface, path: string, step: string, agent: string, now: number): Promise<void> {
  let thumb: string | null = null
  const e = ext(path)
  try {
    if (e === 'svg') thumb = thumbOf(path, await $.fs.read(path), null)
    else if (MIME[e]) thumb = thumbOf(path, null, (await $.fs.read(path, { as: 'bytes' })).base64)
  } catch { /* gone or too big: no thumbnail */ }
  await update($, made, (l: readonly GlassboxMade[]) => {
    const old = l.find((m) => m.path === path)
    const rest = l.filter((m) => m.path !== path)
    const next: GlassboxMade = { path, versions: (old?.versions ?? 0) + 1, lastAt: now, step, agent, thumb: thumb ?? (e === 'svg' || MIME[e] ? null : old?.thumb ?? null) }
    // Keep thumbnails only on the latest few, so the stored state stays small.
    return [...rest, next].slice(-KEEP_MADE).map((m, i, arr) => (i < arr.length - THUMBS ? { ...m, thumb: null } : m))
  })
}
