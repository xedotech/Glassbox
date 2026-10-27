// Glassbox inside Claude: a live pane beside the chat that shows every step Claude takes,
// what it is, when it started, how long it took, how it ended, and what Claude said just before.
import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { GlassboxKind, GlassboxStep, GlassboxTurn } from '../types'

const PANE = 'glassbox'
const TITLE = 'Glassbox'

// Change a shape tag when the stored fields change: it declines what an older version kept.
const steps = atom({ plugin: 'glassbox', key: 'steps' } as const, [], { shape: 'steps-1' })
const turns = atom({ plugin: 'glassbox', key: 'turns' } as const, [], { shape: 'turns-1' })
const selected = atom({ plugin: 'glassbox', key: 'selected' } as const, null)
const askFirst = atom({ plugin: 'glassbox', key: 'askFirst' } as const, false)
const said = atom({ plugin: 'glassbox', key: 'said' } as const, '')

const KEEP = 300

// What each kind of step is called, and its trace colour (bright, for the dark trace).
const KIND: Record<GlassboxKind, { name: string; color: string; height: number }> = {
  run: { name: 'Command', color: '#f2d13a', height: 1 },
  edit: { name: 'Edit', color: '#5be37a', height: 0.8 },
  read: { name: 'Read', color: '#3fd3e8', height: 0.45 },
  web: { name: 'Web', color: '#b58cff', height: 0.65 },
  helper: { name: 'Helper', color: '#f054b8', height: 0.9 },
  plan: { name: 'Plan', color: '#c9d4d6', height: 0.3 },
  ask: { name: 'Question', color: '#ff9f43', height: 0.55 },
  message: { name: 'Message', color: '#8fe3c4', height: 0.35 },
  app: { name: 'App', color: '#9fb0b4', height: 0.55 },
  other: { name: 'Tool', color: '#9fb0b4', height: 0.4 },
}

// ---------- describing a call in plain words ----------
type Args = Record<string, unknown>
const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : JSON.stringify(v))
const cut = (s: string, n: number): string => {
  const one = s.replace(/\s+/g, ' ').trim()
  return one.length > n ? one.slice(0, n - 1) + '…' : one
}
const base = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() ?? p
const host = (u: string): string => {
  try { return new URL(u).hostname.replace(/^www\./, '') } catch { return u }
}

export function kindOf(tool: string): GlassboxKind {
  if (/^(Bash|BashOutput|KillShell|PowerShell)$/.test(tool) || /device_bash$/.test(tool)) return 'run'
  if (/^(Edit|MultiEdit|Write|NotebookEdit)$/.test(tool)) return 'edit'
  if (/^(Read|Grep|Glob|LS|NotebookRead)$/.test(tool)) return 'read'
  if (/^(WebSearch|WebFetch)$/.test(tool) || /claude-in-chrome|Claude_Browser/.test(tool)) return 'web'
  if (/^(Agent|Task|SendMessage)$/.test(tool)) return 'helper'
  if (/^(TaskCreate|TaskUpdate|TaskList|TaskGet|TodoWrite|EnterPlanMode|ExitPlanMode|ScheduleWakeup)$/.test(tool)) return 'plan'
  if (tool === 'AskUserQuestion') return 'ask'
  if (/^(SendUserMessage|SendUserFile|PushNotification)$/.test(tool)) return 'message'
  if (tool.startsWith('mcp__') || /^(Artifact|ArtifactData|ArtifactComments|Skill)$/.test(tool)) return 'app'
  return 'other'
}

export function describe(tool: string, a: Args): { title: string; detail: string } {
  const file = str(a.file_path || a.notebook_path || a.path)
  switch (tool) {
    case 'Bash': case 'PowerShell': {
      const cmd = str(a.command)
      return { title: a.description ? cut(str(a.description), 80) : `Run ${cut(cmd, 60)}`, detail: cmd }
    }
    case 'Read': return { title: `Read ${base(file)}`, detail: file }
    case 'Edit': case 'MultiEdit': return { title: `Edit ${base(file)}`, detail: file }
    case 'Write': return { title: `Write ${base(file)}`, detail: file }
    case 'NotebookEdit': return { title: `Edit notebook ${base(file)}`, detail: file }
    case 'Grep': return { title: `Search the code for “${cut(str(a.pattern), 40)}”`, detail: file || 'project' }
    case 'Glob': return { title: `Find files matching ${cut(str(a.pattern), 40)}`, detail: file }
    case 'WebSearch': return { title: `Search the web: ${cut(str(a.query), 60)}`, detail: str(a.query) }
    case 'WebFetch': return { title: `Read a web page on ${host(str(a.url))}`, detail: str(a.url) }
    case 'Agent': case 'Task': return { title: `Helper: ${cut(str(a.description || a.subagent_type || 'a task'), 60)}`, detail: cut(str(a.prompt), 400) }
    case 'Skill': return { title: `Use the ${str(a.skill)} skill`, detail: str(a.args) }
    case 'ToolSearch': return { title: 'Look up tools', detail: str(a.query) }
    case 'TaskCreate': return { title: `Add to-do: ${cut(str(a.subject), 60)}`, detail: str(a.description) }
    case 'TaskUpdate': return { title: `Mark to-do ${str(a.status) || 'updated'}`, detail: str(a.taskId) }
    case 'TodoWrite': return { title: 'Update its to-do list', detail: '' }
    case 'AskUserQuestion': {
      const q = Array.isArray(a.questions) ? (a.questions[0] as Args | undefined) : undefined
      return { title: 'Ask you a question', detail: q ? str(q.question) : '' }
    }
    case 'SendUserMessage': return { title: 'Message you', detail: cut(str(a.message), 300) }
    case 'SendUserFile': return { title: 'Send you a file', detail: Array.isArray(a.files) ? a.files.map((f) => base(str(f))).join(', ') : '' }
    case 'Artifact': return { title: `${str(a.action) === 'read' ? 'Read' : str(a.action) === 'list' ? 'List' : 'Publish'} a page`, detail: str(a.file_path || a.url) }
    default: {
      const m = tool.match(/^mcp__([^_]+(?:_[^_]+)*?)__(.+)$/)
      if (m) return { title: `${m[2]!.replace(/[_-]+/g, ' ')} (${m[1]!.replace(/[_-]+/g, ' ')})`, detail: cut(JSON.stringify(a), 300) }
      return { title: tool, detail: cut(JSON.stringify(a), 300) }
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

// The steps worth showing: the latest task's, or the latest steps when no task is known.
function inView(all: readonly GlassboxStep[], ts: readonly GlassboxTurn[]): { list: GlassboxStep[]; turn: GlassboxTurn | null } {
  for (let i = ts.length - 1; i >= 0; i--) {
    const t = ts[i]!
    const list = all.filter((s) => s.turn === t.n)
    if (list.length || i === ts.length - 1) return { list: list.length ? list : [], turn: t }
  }
  return { list: all.slice(-60), turn: null }
}

// The trace: one pulse per step on a squeezed time axis (idle gaps capped), drawn as SVG.
export function traceSvg(list: readonly GlassboxStep[], now: number, width: number, sel: string | null): string {
  const W = Math.max(240, Math.min(820, Math.round(width)))
  const H = 96; const L = 10; const R = 12; const T = 12; const B = 20
  const base0 = H - B
  const amp = base0 - T
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="ui-monospace,Menlo,Consolas,monospace" font-size="10">`
  svg += `<rect x="0" y="0" width="${W}" height="${H}" rx="8" fill="#0b1416"/>`
  for (let i = 1; i < 10; i++) { const x = L + ((W - L - R) * i) / 10; svg += `<line x1="${x.toFixed(1)}" y1="${T - 4}" x2="${x.toFixed(1)}" y2="${base0}" stroke="#16282c" stroke-width="1"/>` }
  svg += `<line x1="${L}" y1="${base0 + 0.5}" x2="${W - R}" y2="${base0 + 0.5}" stroke="#2f4b4c" stroke-width="1.4"/>`
  if (!list.length) {
    svg += `<text x="${W / 2}" y="${H / 2}" fill="#7f9c99" text-anchor="middle">Waiting for the first step…</text></svg>`
    return svg
  }
  // squeeze idle time so bursts of work stay readable
  const times: number[] = []
  for (const s of list) { times.push(s.startedAt, s.endedAt ?? now) }
  times.sort((a, b) => a - b)
  const t0 = times[0]!
  const knots: Array<[number, number]> = [[t0, 0]]
  for (const t of times) {
    const [pt, pv] = knots[knots.length - 1]!
    if (t > pt) knots.push([t, pv + Math.min(t - pt, 6000)])
  }
  const vmax = Math.max(knots[knots.length - 1]![1], 1)
  const vOf = (t: number): number => {
    for (let i = 1; i < knots.length; i++) {
      const [a, va] = knots[i - 1]!; const [b, vb] = knots[i]!
      if (t <= b) return va + ((t - a) / Math.max(1, b - a)) * (vb - va)
    }
    return vmax
  }
  const X = (t: number): number => L + (vOf(t) / vmax) * (W - L - R)
  for (const s of list) {
    const k = KIND[s.kind]
    const x0 = X(s.startedAt); const x1 = Math.max(x0 + 3, X(s.endedAt ?? now))
    const top = base0 - amp * k.height
    const stroke = s.status === 'error' || s.status === 'denied' ? '#ff5a4f' : k.color
    const on = s.id === sel
    svg += `<rect x="${x0.toFixed(1)}" y="${top.toFixed(1)}" width="${(x1 - x0).toFixed(1)}" height="${(base0 - top).toFixed(1)}" fill="${k.color}" fill-opacity="${on ? 0.42 : 0.2}"/>`
    svg += `<path d="M${x0.toFixed(1)} ${base0}V${top.toFixed(1)}H${x1.toFixed(1)}V${base0}" fill="none" stroke="${stroke}" stroke-width="${on ? 2.4 : 1.6}"/>`
    if (s.status === 'running') svg += `<circle cx="${x1.toFixed(1)}" cy="${top.toFixed(1)}" r="3" fill="#ffffff"/>`
  }
  const total = (list[list.length - 1]!.endedAt ?? now) - list[0]!.startedAt
  svg += `<text x="${L}" y="${H - 6}" fill="#7f9c99">0:00</text>`
  svg += `<text x="${W - R}" y="${H - 6}" fill="#7f9c99" text-anchor="end">${esc(list.some((s) => s.status === 'running') ? 'now' : clockOf(total))}</text>`
  return svg + '</svg>'
}

let running = 0

export const register: Register = (on) => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'glassbox', description: 'Show the Glassbox pane: a live trace of what Claude is doing' })
    void $.ui.open({ id: PANE, title: TITLE })
    // While a step runs, redraw once a second so its timer and pulse move.
    $.clock.every(1000, () => { if (running > 0) $.ui.invalidate('ui.render') })
    return next(e)
  })

  on('command.run', { command: 'glassbox' }, async ($) => {
    await $.ui.open({ id: PANE, title: TITLE })
    return { text: 'Glassbox is open beside the chat.' }
  })

  // A new task starts when the person sends a prompt.
  on('prompt.submit', async ($, e, next) => {
    if (!e.isMeta && !e.command) {
      try {
        const now = await $.clock.now()
        await update($, turns, (l) => [...l, { n: (l[l.length - 1]?.n ?? 0) + 1, prompt: e.text.slice(0, 400), startedAt: now, endedAt: null }].slice(-50))
        await update($, said, () => '')
        await update($, selected, () => null)
      } catch { /* the trace is best effort: never stand in the way of the prompt */ }
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('turn.complete', async ($, e, next) => {
    try {
      const now = await $.clock.now()
      await update($, turns, (l) => l.map((t, i) => (i === l.length - 1 && t.endedAt == null ? { ...t, endedAt: now } : t)))
    } catch { /* best effort */ }
    return next(e)
  })

  // What Claude says (or thinks, where the row carries it) just before a step: the "why".
  on('session.append', { door: 'response' }, async ($, e, next) => {
    try {
      if (!e.agentId) {
        const content = (e.message as { content?: unknown }).content
        let text = ''
        if (Array.isArray(content)) {
          for (const b of content as Array<Record<string, unknown>>) {
            if (b.type === 'text' && typeof b.text === 'string' && b.text.trim()) text = b.text
            else if (b.type === 'thinking' && typeof b.thinking === 'string' && b.thinking.trim()) text = b.thinking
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
    let noted = false
    try {
      const now = await $.clock.now()
      const args = e as unknown as Args
      const { title, detail } = describe(e.tool, args)
      const ts = await read($, turns)
      const why = await read($, said)
      const step: GlassboxStep = {
        id, tool: e.tool, kind: kindOf(e.tool), title, detail: cut(detail, 1200), why, startedAt: now, endedAt: null,
        status: 'running', result: '', agent: e.agentId ?? null, turn: ts[ts.length - 1]?.n ?? 0,
      }
      await update($, steps, (l) => [...l, step].slice(-KEEP))
      noted = true; running += 1
    } catch { /* best effort */ }
    const ran = await next(e)
    if (noted) {
      running = Math.max(0, running - 1)
      try {
        const now = await $.clock.now()
        const status: GlassboxStep['status'] = ran.deny !== undefined ? 'denied' : ran.isError ? 'error' : 'ok'
        const out = ran.deny !== undefined ? ran.deny : str(ran.text ?? '')
        await update($, steps, (l) => l.map((s) => (s.id === id ? { ...s, endedAt: now, status, result: out.slice(0, 1500) } : s)))
      } catch { /* best effort */ }
    }
    return ran
  }).catch(($, e, next) => next(e))

  // "Ask me before changes": hands a step that changes something to the person's own approval card.
  on('tool.check', async ($, e, next) => {
    const verdict = await next(e)
    try {
      const k = kindOf(e.tool)
      const asking = await read($, askFirst)
      const canAsk = e.approver === 'person' || e.approver === 'host'
      if (asking && canAsk && e.tool_use_id && !e.isReadOnly && verdict.decision === 'allow' && ['run', 'edit', 'web', 'app', 'helper'].includes(k)) {
        return { decision: 'ask', reason: 'Glassbox: you asked to approve each step that changes something.' }
      }
    } catch { /* best effort: fall through to the engine's own verdict */ }
    return verdict
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const all = await read($, steps)
    const ts = await read($, turns)
    const sel = await read($, selected)
    const asking = await read($, askFirst)
    const now = await $.clock.now()
    const { list, turn } = inView(all, ts)
    const live = list.filter((s) => s.status === 'running')
    const last = list[list.length - 1] ?? null
    const focus = (sel && all.find((s) => s.id === sel)) || live[live.length - 1] || last
    const cols = e.props.bodyColumns
    const rows = e.props.scroll.bodyRows
    const t0 = list[0]?.startedAt ?? now
    const working = live.length > 0 || (turn != null && turn.endedAt == null)

    const status = live.length
      ? `Working · ${live[live.length - 1]!.title} · ${dur(now - live[live.length - 1]!.startedAt)}`
      : working ? 'Working · thinking…'
        : last ? `Done · ${list.length} step${list.length === 1 ? '' : 's'} in ${dur((last.endedAt ?? now) - t0)}` : 'Ready · nothing has run yet'
    const lamp = live.length || working ? 'warning' : last ? 'success' : 'subtle'

    const room = Math.max(3, rows - 18)
    const shown = list.slice(-room)
    const hidden = list.length - shown.length

    if (e.surface === 'terminal') {
      const { Box, Text, Button } = $.ui.resolve(e)
      return (
        <Box flexDirection="column">
          <Text color={lamp} weight="semibold">● {status}</Text>
          {turn && <Text dimColor wrap="truncate">Task: {cut(turn.prompt, 120)}</Text>}
          <Text>{list.slice(-Math.max(8, cols - 4)).map((s) => (s.status === 'running' ? '▶' : s.status === 'ok' ? '▮' : '✕')).join('')}</Text>
          {shown.map((s) => (
            <Button key={s.id} plain onPress={() => update($, selected, (v) => (v === s.id ? null : s.id))}>
              {clockOf(s.startedAt - t0)} {KIND[s.kind].name}: {cut(s.title, Math.max(20, cols - 28))} <Text dimColor>{s.status === 'running' ? 'running' : dur((s.endedAt ?? now) - s.startedAt)}{s.status === 'error' ? ' failed' : s.status === 'denied' ? ' blocked' : ''}</Text>
            </Button>
          ))}
          {focus && <Text dimColor wrap="truncate">{focus.detail}</Text>}
          <Button key="ask" label={asking ? 'Ask before changes: on' : 'Ask before changes: off'} onPress={() => update($, askFirst, (v) => !v)} />
        </Box>
      )
    }

    const { Box, Text, Button, Svg, Code } = $.ui.resolve(e)
    const outcome = (s: GlassboxStep): string => (s.status === 'running' ? `running ${dur(now - s.startedAt)}` : `${dur((s.endedAt ?? now) - s.startedAt)}${s.status === 'error' ? ' · failed' : s.status === 'denied' ? ' · blocked' : ''}`)
    const mark = (s: GlassboxStep): string => (s.status === 'running' ? '…' : s.status === 'ok' ? '✓' : '✕')
    return (
      <Box flexDirection="column" gap="sm">
        <Box flexDirection="column" gap="xs">
          <Text color={lamp} weight="semibold" wrap="truncate">● {status}</Text>
          {turn && <Text dimColor size="footnote" wrap="truncate">Task: {cut(turn.prompt, 140)}</Text>}
        </Box>
        <Svg source={traceSvg(list, now, cols * 8, focus?.id ?? null)} alt={`Trace of ${list.length} steps`} width={Math.max(240, Math.min(820, cols * 8))} />
        <Box flexDirection="row" flexWrap="wrap" columnGap="sm">
          {(['run', 'edit', 'read', 'web', 'helper'] as const).map((k) => (
            <Text size="caption"><Text color={KIND[k].color}>■</Text> <Text dimColor>{KIND[k].name}</Text></Text>
          ))}
        </Box>
        {focus && (
          <Box flexDirection="column" gap="xs">
            <Text size="caption" dimColor weight="semibold">{sel ? 'SELECTED STEP' : focus.status === 'running' ? 'NOW' : 'LAST STEP'} · {clockOf(focus.startedAt - t0)} · {outcome(focus)}</Text>
            <Text weight="semibold"><Text color={KIND[focus.kind].color}>■</Text> {KIND[focus.kind].name}: {focus.title}</Text>
            {focus.detail && focus.detail !== focus.title && <Text mono size="footnote" wrap="wrap">{cut(focus.detail, 400)}</Text>}
            {focus.why && <Text italic dimColor size="footnote" wrap="wrap">Why: “{focus.why}”</Text>}
            {sel && focus.result && <Code source={focus.result.slice(0, 1200)} />}
            {sel && <Button key="live" label="Back to live" onPress={() => update($, selected, () => null)} />}
          </Box>
        )}
        <Box flexDirection="column">
          <Text size="caption" dimColor weight="semibold">STEPS{turn ? ' IN THIS TASK' : ''} · {list.length}{hidden ? ` (latest ${shown.length})` : ''}</Text>
          {shown.length === 0 && <Text dimColor>No steps yet. They appear here as Claude works.</Text>}
          {shown.map((s) => (
            <Button key={s.id} plain onPress={() => update($, selected, (v) => (v === s.id ? null : s.id))}>
              <Text mono dimColor>{clockOf(s.startedAt - t0).padStart(5, ' ')} </Text>
              <Text color={KIND[s.kind].color}>■ </Text>
              {cut(s.title, Math.max(18, cols - 22))}
              <Text dimColor> {mark(s)} {s.status === 'running' ? 'running' : dur((s.endedAt ?? now) - s.startedAt)}</Text>
            </Button>
          ))}
        </Box>
        <Box flexDirection="row" gap="sm" flexWrap="wrap">
          <Button key="ask" variant={asking ? 'primary' : 'secondary'} label={asking ? 'Asking before changes · on' : 'Ask me before changes'} onPress={() => update($, askFirst, (v) => !v)} />
          <Button key="clear" label="Clear" onPress={async () => { await update($, steps, () => []); await update($, selected, () => null) }} />
        </Box>
      </Box>
    )
  })
}
