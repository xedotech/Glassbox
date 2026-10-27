// Glassbox's state contract: what the pane draws from.
export type GlassboxKind = 'command' | 'edit' | 'read' | 'search' | 'web' | 'helper' | 'plan' | 'ask' | 'note' | 'image' | 'app' | 'other'

// The five states, as in the Glassbox app.
export type GlassboxState = 'working' | 'waiting' | 'done' | 'failed' | 'blocked'

export type GlassboxStep = {
  id: string
  tool: string
  kind: GlassboxKind
  title: string
  detail: string
  why: string
  startedAt: number
  endedAt: number | null
  state: GlassboxState
  result: string
  agent: string
  turn: number
  file: string | null
}

export type GlassboxAgent = {
  id: string
  name: string
  color: number
  state: GlassboxState
}

export type GlassboxMade = {
  path: string
  versions: number
  lastAt: number
  step: string
  agent: string
  thumb: string | null
}

export type GlassboxTurn = {
  n: number
  prompt: string
  startedAt: number
  endedAt: number | null
}

declare module 'claude-code' {
  interface PluginState {
    glassbox: {
      steps: Shaped<GlassboxStep[]>
      agents: Shaped<GlassboxAgent[]>
      made: Shaped<GlassboxMade[]>
      turns: Shaped<GlassboxTurn[]>
      selected: string | null
      askFirst: boolean
      said: string
      opening: string
    }
  }
}
