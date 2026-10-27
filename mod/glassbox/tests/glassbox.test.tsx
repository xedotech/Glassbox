import { expect, mock, test } from 'claude-code/testing'

const PANE = {
  plugin: 'glassbox',
  component: 'Pane',
  requestId: 'glassbox',
  props: {
    title: 'Glassbox',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 48 },
    view: {},
  },
} as const

const SURFACES = ['terminal', 'desktop', 'vscode', 'mobile'] as const
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="red"/></svg>'

test('steps show with their plain-words titles and the run state, on every surface', async ($, on) => {
  mock.clock(on, { now: 1_000_000 })
  on('command.register', () => ({ value: { command: 'glassbox' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.call', () => ({ result: {}, text: '8 passed' }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: 'Bash', command: 'npm test -- --run', description: 'Run the tests' })
  await $.tool.call({ tool: 'Read', file_path: '/repo/src/cart.ts' })

  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ text: /Run the tests/ })).toBeDefined()
    expect(await ui.find({ text: /Read cart\.ts/ })).toBeDefined()
    expect(await ui.find({ text: /done/i })).toBeDefined()
    expect(await ui.find({ text: /Claude/ })).toBeDefined()
    await ui.unmount()
  }
})

test('a helper is named by its description and its steps are its own', async ($, on) => {
  mock.clock(on, { now: 1_000_000 })
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('agent.spawn', () => ({ agentId: 'a-77', model: 'claude' }))
  on('tool.call', () => ({ result: {}, text: 'ok' }))

  await $.tool.call({ tool: 'Read', file_path: '/repo/a.ts' })
  await $.agent.spawn({ prompt: 'Find the bug', description: 'Hunt the cart bug' } as never)
  await $.tool.call({ tool: 'Grep', pattern: 'total', agentId: 'a-77' })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /Hunt the cart bug/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Search the code for “total”/ })).toBeDefined()
  await ui.unmount()
})

test('a failed step is marked as failed', async ($, on) => {
  mock.clock(on, { now: 1_000_000 })
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('tool.call', () => ({ isError: true, result: 'boom', text: 'Error: tests failed' }))

  await $.tool.call({ tool: 'Bash', command: 'npm test', description: 'Run the tests' })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /Run the tests/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /failed/i })).toBeDefined()
  await ui.unmount()
})

test('an SVG being made gets a thumbnail and a version count', async ($, on) => {
  mock.clock(on, { now: 1_000_000 })
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('tool.call', () => ({ result: {}, text: 'ok' }))
  on('fs.read', () => ({ value: SVG }))

  await $.tool.call({ tool: 'Write', file_path: '/repo/logo.svg', content: SVG })
  await $.tool.call({ tool: 'Edit', file_path: '/repo/logo.svg', old_string: 'red', new_string: 'blue' })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /THINGS BEING MADE · 1/ })).toBeDefined()
  expect(await ui.find({ type: 'Svg' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /v2/ })).toBeDefined()
  await ui.unmount()
})

test('Open in Glassbox starts the app on this session, and says so', async ($, on) => {
  mock.clock(on, { now: 1_000_000 })
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.id', () => ({ value: 'abc-123' }))
  let argv: readonly string[] = []
  on('process.run', (_, e) => { argv = (e as { argv: readonly string[] }).argv; return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } } })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'open' })
  await ui.unmount()
  expect(argv.join(' ')).toContain('--open abc-123')

  const again = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await again.find({ type: 'Text', text: /Opening this session in Glassbox/ })).toBeDefined()
  await again.unmount()
})

test('with no one to ask, "ask before changes" never blocks a step', async ($, on) => {
  mock.clock(on, { now: 1_000_000 })
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('tool.call', () => ({ result: {}, text: 'done' }))

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'ask' })
  await ui.unmount()

  const ran = await $.tool.call({ tool: 'Bash', command: 'rm -rf build' })
  expect(ran.deny).toBeUndefined()

  const again = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await again.find({ type: 'Text', text: /Run rm -rf build/ })).toBeDefined()
  await again.unmount()
})

test('a value an older version stored is declined', async ($, on) => {
  mock.clock(on, { now: 1_000_000 })
  on('state.get', () => ({ value: { value: [{ tool: 'Bash' }], version: 1 } }))
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /No steps yet/ })).toBeDefined()
  await ui.unmount()
})
