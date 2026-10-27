// The shapes the data core sends (src/core/model.js). Keep in step with it.

export type Source = 'claude-code' | 'claude-app' | 'cowork' | 'codex';
export type Kind = 'think' | 'say' | 'you' | 'ask-you' | 'tool' | 'model-call' | 'compaction' | 'hook' | 'note';
export type Sub = 'command' | 'edit' | 'read' | 'search' | 'web' | 'image-gen' | 'image-view' | 'mcp' | 'spawn-agent' | 'message-agent' | 'plan' | 'other';
export type State = 'working' | 'waiting' | 'done' | 'failed' | 'blocked';

export interface RunSummary {
  id: string; source: Source; title: string | null; firstPrompt: string | null; cwd: string | null; project: string | null;
  model: string | null; startedAt: number | null; updatedAt: number; helpers: number; live: boolean; liveState: string | null; branch: string | null;
}

export interface Stats {
  steps: number; tools: number; commands: number; edits: number; web: number; errors: number; thoughts: number; modelCalls: number;
  inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number; costUsd: number | null;
}

export interface Run {
  id: string; source: Source; app: string | null; title: string | null; aiTitle: string | null; firstPrompt: string | null;
  cwd: string | null; branch: string | null; startedAt: number | null; updatedAt: number | null; live: boolean;
  versions: string[]; models: string[]; stats: Stats; limits: { code: string; text: string }[]; unknown: Record<string, number>;
  costState?: { apiMs: number | null; toolMs: number | null; linesAdded: number; linesRemoved: number; durationMs: number | null };
  pr?: { number: number; url: string; repo: string };
}

export interface Agent {
  id: string; name: string | null; role: string | null; nickname: string | null; kind: 'lead' | 'helper'; parent: string | null;
  model: string | null; effort: string | null; mark: number; state: State; startedAt: number | null; endedAt: number | null;
  spawnedBy: string | null; path: string | null; doing: string | null; task?: string | null; workflow?: string | null;
}

export interface Turn { id: string; agent: string; startedAt: number | null; endedAt: number | null; status: State; prompt: string | null; durationMs: number | null; error?: string | null }

export interface Research { action?: string; query?: string | null; queries?: string[] | null; url?: string | null; pattern?: string | null; code?: number | null; bytes?: number | null; seconds?: number | null; ms?: number | null; kept?: string; pages?: { title: string | null; url: string | null; domain?: string | null; snippet?: string | null }[] }

export interface StepMeta {
  why?: string; hidden?: boolean; whileWorking?: boolean; images?: number; noResult?: boolean; interrupted?: boolean;
  command?: string; exitCode?: number | null; durationMs?: number | null; cwd?: string | null;
  patch?: string[]; changes?: { path: string; kind: string; movePath: string | null; diff: string }[];
  research?: Research; plan?: { text: string; status: string }[] | string;
  helper?: string | { agent: string; durationMs: number | null; tokens: number | null; toolUses: number | null };
  helperType?: string; handoff?: string; workflowRun?: string; workflowName?: string | null;
  revisedPrompt?: string | null; savedPath?: string | null; resultBytes?: number | null;
  model?: string | null; tokens?: { input: number; output: number; cacheRead: number; cacheWrite?: number; reasoning?: number }; timing?: string;
  prompt?: string | null; previews?: number;
  ttftMs?: number | null; costUsd?: number | null; querySource?: string | null; requestId?: string | null;
  context?: { systemChars: number; tools: number; toolChars: number; messages: number; userChars: number; assistantChars: number; otherChars: number; images: number; unknown: number; effort?: string | null; model?: string | null; querySource?: string | null };
  final?: boolean; answers?: Record<string, string>; receivers?: string[]; server?: string; background?: string; fullOutputFile?: string;
}

export interface Step {
  id: string; key: string | null; kind: Kind; sub: Sub | null; agent: string; turn: string | null;
  t: number | null; end: number | null; status: State; title: string; text: string | null; detail: string | null;
  tool: string | null; input: unknown; output: string | null; files: string[]; meta: StepMeta;
  trimmed?: boolean; // only the first part of its text and output came with the run; fetch the rest when shown in full
}

export interface Version { n: number; key: string | null; t: number | null; step: string | null; agent: string | null; op: string; ref: { type: string; [k: string]: unknown } | null; before: boolean; status: State }
export interface Artifact { id: string; path: string; name: string; kind: string; versions: Version[]; madeBy: string[] }
export interface Link { from: string; to: string; kind: string }

export interface Snapshot { run: Run; agents: Agent[]; turns: Turn[]; steps: Step[]; artifacts: Artifact[]; links: Link[] }
export interface Delta { run: Run | null; agents: Agent[]; turns: Turn[]; steps: Step[]; artifacts: Artifact[]; links: Link[] }

export interface Prefs { theme: 'system' | 'light' | 'dark'; accent: 'signal' | 'blue' | 'green' | 'violet' | 'pink' | 'amber'; textSize: 's' | 'm' | 'l' | 'xl'; density: 'comfortable' | 'compact'; motion: 'full' | 'reduced' }
