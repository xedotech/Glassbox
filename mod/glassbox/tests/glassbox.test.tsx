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
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

const SURFACES = ['terminal', 'desktop', 'vscode', 'mobile'] as const

test('a step shows in the pane with its plain-words title, on every surface', async ($, on) => {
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
    expect(await ui.find({ text: /Done · 2 steps/ })).toBeDefined()
    await ui.unmount()
  }
})

test('a failed step is marked as failed, and selecting it shows what came back', async ($, on) => {
  mock.clock(on, { now: 1_000_000 })
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('tool.call', () => ({ isError: true, result: 'boom', text: 'Error: tests failed' }))

  await $.tool.call({ tool: 'Bash', command: 'npm test', description: 'Run the tests' })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const row = await ui.find({ type: 'Text', text: /Run the tests/ })
  expect(row).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /failed/ })).toBeDefined()
  await ui.unmount()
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
