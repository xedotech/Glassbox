// Glassbox's state contract: what the pane draws from.
export type GlassboxKind = 'run' | 'edit' | 'read' | 'web' | 'helper' | 'plan' | 'ask' | 'message' | 'app' | 'other'

export type GlassboxStep = {
  id: string
  tool: string
  kind: GlassboxKind
  title: string
  detail: string
  why: string
  startedAt: number
  endedAt: number | null
  status: 'running' | 'ok' | 'error' | 'denied'
  result: string
  agent: string | null
  turn: number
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
      turns: Shaped<GlassboxTurn[]>
      selected: string | null
      askFirst: boolean
      said: string
    }
  }
}
