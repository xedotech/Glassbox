# Harness map: what Claude Code and Codex record and expose

Researched 27 Oct 2026. Codex facts come from reading its open-source code (github.com/openai/codex, commit `c587d6e`, 27 Oct 2026). Claude Code facts come from its official docs (code.claude.com/docs: hooks, monitoring-usage, checkpointing, claude-directory) and from the transcript parser already in `src/parsers.js`. Claude Code is closed source: work only from its documented surfaces and from real files on disk. Do not decompile it.

Both tools change fast, so before relying on any detail below, check it against the installed versions on this PC (`claude --version`, `codex --version`) and against real session files.

---

## Checked on this PC (27 Oct 2026, Phase 0)

Read-only survey by `research/survey.js` (full tallies in `research/FORMAT_REPORT.md`, gitignored). Installed: **Claude Code 2.1.308** (transcripts span 2.1.216 → 2.1.308), **Codex CLI 0.164.0-alpha.11.1** (threads span 0.140.0-alpha.19 → 0.164.0-alpha.11.1). Facts below are tagged `[CC x]` / `[CX x]` with the version seen. They override the sections further down where they differ.

**Where things are**
- Neither `claude` nor `codex` is on PATH. Claude Code ships inside the Claude desktop app: `%LOCALAPPDATA%\Claude-Data\claude_<pkg>\claude-code\<ver>\<hash>\claude.exe`. Codex: `%LOCALAPPDATA%\OpenAI\Codex\bin\<hash>\codex.exe`. Glassbox must find them there.
- The Claude desktop app (MSIX) keeps its data in **`%LOCALAPPDATA%\Claude-Data\claude_<pkg>\`**, not `%APPDATA%\Claude` (which is empty). Code-tab sessions: `claude-code-sessions\<org>\<user>\local_<id>.json`, each pointing (by `cliSessionId`) to an ordinary transcript in `~\.claude\projects`. Cowork tasks would be in `local-agent-mode-sessions\` (none on this PC). 0.1's `store.js` looks in the wrong place for the app.
- `~\.claude\plans`, `tasks`, `todos`, `history.jsonl`, `stats-cache.json` do not exist here `[CC 2.1.308]`. Plans and tasks must come from the transcript (tool calls) instead.

**Claude Code transcripts** `[CC 2.1.216–2.1.308]`
- Entry types beyond the list in 1.1: `last-prompt`, `custom-title`, `ai-title`, `agent-name`, `queue-operation` (queued messages), `file-history-delta` `[CC 2.1.286+]`, `cost-state` (session totals: cost, API time, tool time, lines added/removed, per-model usage), `mode`, `relocated`, `bridge-session`, `atis-latch`, `frame-link`, `pr-link`, `artifact-*`, `started` / `result` (keyed by `agentId`), and **`api-request` / `api-request-blob` / `api-request-shape`** `[CC 2.1.308]`: per-model-call records written into the transcript itself (`querySource`, `params`, `shapeHash`, `requestDigest`). These may give model-call steps without OTel; confirm in the live probe.
- New per-entry fields: `effort`, `perTurnEffort`, `promptId`, `sourceToolAssistantUUID` (links a tool result to the assistant message that called it), `attributionAgent` / `attributionSkill` / `attributionMcpServer` / `attributionMcpTool`, `advisorModel`, `permissionMode`, `permissionDecision`, `origin`, `turnOrigin`.
- `attachment` entries are common (~2,000): `queued_command`, `edited_text_file` (the person edited a file), `hook_additional_context`, `hook_non_blocking_error`, `thinking_drop`, `prompt_snapshot`, `environment`, `date_change`, `model`, `task_reminder`, and others. Most are harness context, not steps; show `queued_command`, `edited_text_file`, hook ones and `thinking_drop`.
- Content blocks: `text`, `thinking` (+ `signature`), `tool_use` (+ `caller`), `tool_result` (inner `text`, `image`, `tool_reference`), `image`, `document`. No `redacted_thinking` seen.
- Images: 274 came back from tools (browser screenshots), 3 were attached by the person; `tool-results\` holds `.jpg` spills.
- `toolUseResult` shapes match 1.1, plus: Bash `backgroundTaskId`, `persistedOutputPath`, `gitOperation`, `bashEditDiff`; Edit `contentNotInModelContext`; WebSearch `durationSeconds`, `searchCount`; WebFetch `bytes`, `codeText`. MCP tools return arrays or plain strings (errors).
- Helper agents: `subagents\agent-*.jsonl` plus a `.json` side file each; entries carry `isSidechain` and `agentId`.
- **File-history mapping, confirmed:** `file-history-snapshot.snapshot.trackedFileBackups[path] = { backupFileName: "<hash16>@v<n>", version, backupTime }`, keyed to the turn by `messageId`. Every named backup was found on disk; `backupFileName: null` means the file did not exist yet. Files: `file-history\<sessionId>\<hash16>@v<n>`, median 2 versions per file.
- Retention is visible: transcripts older than ~30 days are gone while some subagent files remain.

**Codex** `[CX 0.140–0.164]`
- **Most history is no longer in rollout files.** `state_5.sqlite` lists 218 threads (80 desktop, 9 exec, 128 helper threads, 1 guardian) but only 5 rollout files exist. The full history of 156 threads is in **`thread_history_1.sqlite`**: tables `thread_turns` (status, `started_at`, `completed_at`, `duration_ms`) and `thread_items` (`item_type`, `item_json`, `rollout_ordinal`, `started_at_ms`, `completed_at_ms`). `item_json` is the app-server `ThreadItem` (camelCase): `reasoning`, `agentMessage`, `commandExecution`, `mcpToolCall`, `fileChange` (`changes[] {path, kind add/update/delete, diff}`), `webSearch` (`action` search / openPage / findInPage), `userMessage`, `subAgentActivity` (started / interacted / completed / interrupted), `imageView`, `contextCompaction`, `imageGeneration` (`revisedPrompt`, `result` = base64, `savedPath`), `collabAgentToolCall`, `functionCallOutput`, `sleep`. **Glassbox must read this database** (read-only; the database is in WAL mode, so reading while Codex writes is safe; a full scan of `thread_items` takes about 1 s here).
- `state_5.sqlite` `threads` has agent identity (`agent_nickname`, `agent_role`, `agent_path`, `model`, `reasoning_effort`), and `thread_spawn_edges` gives parent → helper links.
- Rollouts: `paginated` (3) and `legacy` (2) both present `[CX 0.163–0.164]`. New line types: `token_usage_record` (per response: `response_id`, usage, turn and thread totals) and `world_state`. `item_completed` carries `started_at_ms` / `completed_at_ms`. `TurnItem` in rollouts is PascalCase (`CommandExecution`, `FileChange`, `McpToolCall`, `Extension`…), unlike the DB's camelCase.
- Tool names in rollouts: `custom_tool_call:exec` (shell), `function_call:js`, `wait`. The legacy `apply_patch` name was not seen in current files.
- `generated_images\<session>\*.png`: 65 images, 120 MB. The final image is also inline (base64) in the DB item.
- No `hooks.json` and no `[otel]` in `config.toml` yet.

**Live probes** (details in `research/LIVE_REPORT.md`)
- `[CC 2.1.308]` Transcript `api-request` entries record each model call's settings and the hashes of the messages sent; `api-request-blob` stores each message once by hash, and `api-request-shape` stores the system prompt + tools. Together they say what context each call saw, with no OTel needed. Duration and ttft still need OTel `api_request`.
- `[CC 2.1.308]` Headless `-p` runs write **no file-history snapshots**. Interactive / desktop sessions do.
- `[CC 2.1.308]` Hooks seen: PostToolBatch (once per batch), **MessageDisplay** (streamed text deltas with `turn_id`, `message_id`, `final`), SubagentStop (+ `agent_transcript_path`, `last_assistant_message`). PostToolUse has `duration_ms`. All 33 event names are accepted.
- `[CC 2.1.308]` Delays: model emits tool → PreToolUse hook ≈ 340 ms; PreToolUse → file on disk ≈ 90 ms; OTel batches export ≈ 1 s later. OTel traces add `tool.blocked_on_user` spans (time waiting for approval). Web search runs as a separate Haiku call (`query_source: web_search_tool`).
- `[CX 0.164]` Hooks run only after the person trusts them in Codex's `/hooks` screen; `--dangerously-bypass-hook-trust` exists but Glassbox must not use it. The documented events are the 12 listed in 2.2 **without** `PreModelRequest` / `PostModelRequest` (untested).
- `[CX 0.164]` `codex exec --json` events have no timestamps, no reasoning and no deltas. `codex app-server` streams everything, including helper threads on the same connection, with approvals as server requests; `item/completed` arrives ≈ 20–30 ms after the disk write. History is available via `thread/turns/list` + `thread/items/list` (`thread/read` with `includeTurns` is deprecated for paginated threads).
- `[CX 0.164]` A file write can appear on disk as an empty file a few ms before its content. The watcher must debounce.

**Glassbox 0.1 is still hooked in**: `~\.claude\settings.json` has Glassbox HTTP hooks (to `127.0.0.1:4377`) for 11 events. When Glassbox isn't running, every tool call logs `connect ECONNREFUSED` as a non-blocking hook error (49 such attachments today). The rebuild should make "watch" mode tolerate Glassbox being closed (e.g. a command hook that exits quietly) or remove the hooks when Glassbox quits.

---

## 0. What no harness exposes (be honest about this in the UI)

- **The model's internals.** Glassbox can show what the agent said, thought (as written), did and produced. It cannot show neurons, attention or "why" beyond the agent's own words.
- **Raw chain of thought.**
  - Claude Code stores `thinking` blocks in transcripts. Depending on model and version, the text can be summarized, partial or empty, and API request and response bodies redact extended thinking.
  - Codex stores reasoning *summaries* (`Reasoning.summary`). The full reasoning is usually `encrypted_content`, which isn't readable.
- **Pixels being painted by an image model.** Codex's `image_gen` records the prompt, the model-revised prompt, any input or reference images, status and the final image. It never requests or stores partial previews (there is no `partial_image` anywhere in codex-rs).
  - OpenAI's image API *can* stream 0–3 partial previews (`partial_images`, event `response.image_generation_call.partial_image`).
  - Glassbox can only capture those previews if the image call goes through Glassbox itself. One option is an optional Glassbox MCP image tool that agents can use instead of the built-in tool.
- **Ordinary claude.ai / chatgpt.com chats.** These live on the servers, not the PC.

---

## 1. Claude Code

### 1.1 Files on disk (`%USERPROFILE%\.claude`, or `CLAUDE_CONFIG_DIR`)

| Path | What it holds | Use in Glassbox |
|---|---|---|
| `projects/<project>/<session>.jsonl` | Full transcript: every message, tool call and tool result | Main timeline |
| `projects/<project>/<session>/subagents/agent-*.jsonl` | Subagent transcripts | One lane / node per subagent |
| `projects/<project>/<session>/tool-results/` | Large tool outputs spilled to files; full-size images returned by MCP tools | Image evidence, big outputs |
| `file-history/<session>/` | **Pre-edit snapshots of files Claude changed** (checkpoints; last 100 checkpoints, plus each file's first snapshot) | **Time-lapse of every file edited with Edit/Write** |
| `plans/` | Plan-mode plan files | "Direction" view |
| `tasks/` | Task lists from the task tools, one dir per list | Plan / to-do progress |
| `sessions/` | One small file per *running* session | Reliable "live now" detection |
| `history.jsonl` | Prompts typed, with time and project path | Prompt history |
| `stats-cache.json` | Aggregated tokens/cost for `/usage` | Usage totals |
| `debug/<session>.txt` | Debug log (only with `--debug` / `/debug`) | Optional deep view |
| `%TEMP%\claude\<project>\<session-id>\scratchpad\` | Per-session scratchpad (claude.ai sign-in only) | Files the agent drafted |
| Claude desktop app tasks (Cowork): `%APPDATA%\Claude\local-agent-mode-sessions\<org>\<user>\local_<id>.json` + `local_<id>\.claude\projects\…\<cliSessionId>.jsonl` | Same transcript format inside the app's folder (already supported in `src/store.js`) | App tasks |

Retention: the sweep deletes these after `cleanupPeriodDays` (default 30).

**Transcript entries** (JSON per line). The format is internal and changes between versions (the docs say so). Parse defensively and keep unknown entries.

- Common fields: `type`, `uuid`, `parentUuid` (the messages form a tree, so rewinds and branches exist), `isSidechain`, `agentId`, `sessionId`, `cwd`, `gitBranch`, `version`, `timestamp`, `requestId`, `isMeta`, `isCompactSummary`.
- Entry types seen: `user`, `assistant`, `system` (subtypes include `compact_boundary`, `api_error`), `summary`, `custom-title` / `ai-title`, `file-history-snapshot`, attachments. Expect more.
- `message.content` blocks: `text`, `thinking` (+ `signature`), `redacted_thinking`, `tool_use` {id, name, input}, `tool_result` {tool_use_id, content, is_error}, `image` (base64).
- `message.model`, `message.usage` (input / output / cache tokens) on assistant entries.
- `toolUseResult` holds a structured result per tool. Examples:
  - Edit: `structuredPatch`, `oldString` / `newString`, `originalFile`
  - Write: `type` create|update, `content`
  - Bash: `stdout`, `stderr`, `interrupted`, `isImage`
  - Read: `file{content,numLines,…}`
  - WebFetch: `url`, `code`, `result`, `durationMs`
  - WebSearch: results
  - Agent/Task: `totalDurationMs`, `totalTokens`, `totalToolUseCount`
  - TodoWrite: `oldTodos` / `newTodos`
  - ExitPlanMode: `plan`

### 1.2 Hooks: live events and control (`settings.json` → `hooks`)

- **Handler types:** `command`, `http` (POST JSON to a URL; Glassbox already uses this), `mcp_tool`, `prompt`, `agent`.
- **Common input fields:** `session_id`, `prompt_id`, `transcript_path`, `cwd`, `scratchpad_dir`, `permission_mode`, `effort{level}`, `hook_event_name`; plus `agent_id`, `agent_type` inside subagents.

**The 33 events:** `SessionStart`, `Setup`, `UserPromptSubmit`, `UserPromptExpansion`, `PreToolUse`, `PermissionRequest`, `PermissionDenied`, `PostToolUse`, `PostToolUseFailure`, `PostToolBatch`, `Notification`, `MessageDisplay`, `SubagentStart`, `SubagentStop`, `TaskCreated`, `TaskCompleted`, `Stop`, `StopFailure`, `TeammateIdle`, `InstructionsLoaded`, `ConfigChange`, `CwdChanged`, `DirectoryAdded`, `FileChanged`, `WorktreeCreate`, `WorktreeRemove`, `PreCompact`, `PostCompact`, `PreModelSwitch`, `PostModelSwitch`, `Elicitation`, `ElicitationResult`, `SessionEnd`.

**The ones that matter most:**

- `PreToolUse` can hold or decide a step: `permissionDecision` allow / deny / ask / defer, plus `updatedInput` and `additionalContext`. This is how Glassbox pauses, steps and blocks.
- `PermissionRequest`: `decision.behavior` allow / deny, so permission prompts can be answered in Glassbox.
- `PostToolUse` / `PostToolUseFailure`: exact results and timing. `additionalContext` delivers your messages; `updatedToolOutput` exists too.
- `PostToolBatch` can stop the loop before the next model call.
- `Stop` can keep it working (that's how queued messages get delivered); its input includes `last_assistant_message`.
- `SubagentStart` / `SubagentStop`, `TaskCreated` / `TaskCompleted` and `TeammateIdle` give the orchestration graph.
- `FileChanged`, `CwdChanged` and `DirectoryAdded` show file activity, including changes made by shell commands.
- `PreCompact` / `PostCompact` mark memory compaction.
- `PreModelSwitch` / `PostModelSwitch` mark model changes.
- `Notification` and `MessageDisplay` show what the person sees.

### 1.3 OpenTelemetry (per-call detail: "calls", tokens, cost, timing)

Enable with:
```
CLAUDE_CODE_ENABLE_TELEMETRY=1
OTEL_LOGS_EXPORTER=otlp
OTEL_METRICS_EXPORTER=otlp
OTEL_EXPORTER_OTLP_PROTOCOL=http/json
OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:<glassbox port>
```
Glassbox can be a small local OTLP/HTTP-JSON receiver. Opt-in content flags: `OTEL_LOG_USER_PROMPTS=1`, `OTEL_LOG_ASSISTANT_RESPONSES=1`, `OTEL_LOG_TOOL_DETAILS=1`.

**Log events:**

- `claude_code.user_prompt`
- `claude_code.assistant_response`
- `claude_code.tool_result` (`duration_ms`, `success`, `tool_use_id`, sizes)
- **`claude_code.api_request`** — one per model call: `model`, `duration_ms`, input / output / cache tokens, `cost_usd`, `effort`, `query_source` (main / subagent / compact…), `agent.name`, `skill.name`, `mcp_tool.name`
- `claude_code.api_error`
- `claude_code.api_refusal`
- `claude_code.tool_decision` (who approved: config / hook / user, plus classifier verdict)
- `claude_code.safety_event`
- `claude_code.permission_mode_changed`

**Raw bodies:** `OTEL_LOG_RAW_API_BODIES=file:<dir>` writes the **exact request sent to the model at every call** (system prompt, messages, tools) and its response, with extended thinking redacted, plus `<dir>/index.jsonl` linking them to transcript messages.

That makes a "context window" view possible: what the harness fed the model at each step, and how full the window was. This is the closest thing to reverse-engineering the harness live.

**Correlation keys:** `prompt.id`, `message.uuid` (matches the transcript `uuid`), `request_id` (transcript `requestId`), `tool_use_id` (matches the hooks).

### 1.4 Agents Glassbox starts itself

- `claude -p --output-format stream-json --input-format stream-json` with partial messages (`--include-partial-messages`) gives token-level streaming: text, thinking and tool-input deltas. It is already used in `src/agents.js`; verify the flags with `claude --help`.
- The Agent SDK (TypeScript / Python) is an alternative.

### 1.5 Inside Claude

The mod in `mod/glassbox` (Claude Code plugin with function hooks: `tool.call`, `session.append`, `ui.render` Pane) draws a panel beside the chat.

---

## 2. Codex (from source, commit `c587d6e`)

### 2.1 Files on disk (`%USERPROFILE%\.codex`, or `CODEX_HOME`)

| Path | What it holds |
|---|---|
| `sessions/YYYY/MM/DD/rollout-*.jsonl` | Session "rollout": one `{timestamp, type, payload}` per line |
| `generated_images/<session_id>/<call_id>.png` | Images made by the built-in `image_gen` tool (or `<cwd>/generated_images/…` when run in an executor environment) |
| state SQLite DB (`state` crate) | Thread metadata / index |
| `hooks.json` (+ project, plugin `hooks/hooks.json` and managed layers) | Lifecycle hooks |
| `config.toml` | Config, including `[otel]` |

**Rollout line types (`RolloutItem`):** `session_meta`, `response_item`, `event_msg`, `compacted`, `turn_context`. Newer types: inter-agent communication, token usage records, world state, security risk score, retained context, realtime items.

**Two history modes** (`ThreadHistoryMode`); support both:

- **legacy**: `response_item` lines plus a few legacy `event_msg`s (user_message, agent_message, agent_reasoning, patch_apply_end, mcp_tool_call_end, web_search_end, **image_generation_end**, context_compacted, …). This is what `src/parsers.js` handles today.
- **paginated** (newer): `event_msg` → `item_completed` carrying a `TurnItem`. Command output in this mode is truncated to a maximum size when persisted.

**`ResponseItem` variants:** `message` (role, content, `phase`: commentary / final_answer), `agent_message` (author → recipient, between agents), `reasoning` (summary + encrypted content), `local_shell_call`, `function_call` / `function_call_output`, `custom_tool_call` / output (e.g. `apply_patch`), `tool_search_call` / output, `web_search_call` (actions: `search` {query/queries}, `open_page` {url}, `find_in_page`), **`image_generation_call`** (status, `revised_prompt`, `result` = base64 final image), `compaction`, `context_compaction`, `configuration_update`.

**`TurnItem` variants (paginated):** UserMessage, AgentMessage, Reasoning, Plan, CommandExecution, FileChange, McpToolCall, DynamicToolCall, WebSearch, ImageView, **ImageGeneration**, CollabAgentToolCall, SubAgentActivity, HookPrompt, Entered/ExitedReviewMode, ContextCompaction, Extension (standalone image generation, web search, sleep).

**Event types (live, many not persisted):** TurnStarted/Complete, TokenCount, ExecCommandBegin/**OutputDelta**/End, PatchApplyBegin/Updated/End, TurnDiff, McpToolCallBegin/End, WebSearchBegin/End, **ImageGenerationBegin/End** (End: `revised_prompt`, `saved_path`, `input_images`, `transparent_background`, `failure`), ViewImageToolCall, PlanUpdate/PlanDelta, ReasoningContentDelta, AgentMessageContentDelta, Exec/ApplyPatch approval requests, RequestPermissions, RequestUserInput, HookStarted/Completed, ContextCompacted, ModelReroute.

**Multi-agent (orchestrator data):** CollabAgentSpawnBegin/End (`new_thread_id`, `new_agent_nickname`, `new_agent_role`, `prompt`, `model`, `reasoning_effort`, `status`), CollabAgentInteractionBegin/End (sender → receiver, prompt), CollabWaitingBegin/End, CollabClose, CollabResume, SubAgentActivity (`agent_path`, kind).

### 2.2 Hooks: Codex now has them (so Glassbox can steer Codex too)

- **Config:** `$CODEX_HOME/hooks.json`, same shape as Claude Code: `{ "hooks": { "PreToolUse": [ { "matcher": "^Bash$", "hooks": [ { "type": "command", "command": "...", "commandWindows": "...", "timeout": 10 } ] } ] } }`. `command_windows` is accepted as an alias. TOML is also accepted, and plugins can ship `hooks/hooks.json`.
- **Trust:** Codex keeps a trusted hash per hook (`trusted_hash` in its hook state), so it may ask the person to review and trust new or changed hooks before they run. Check how this works on the installed version, and tell the person in plain words when Codex will ask.
- **Handler types:** `command` and `mcp_tool`. There is **no http type**, so Glassbox needs a small command shim (e.g. `Glassbox.exe --hook`) that forwards stdin to the local server and prints its answer.
- **Events:** `PreToolUse`, `PermissionRequest`, `PostToolUse`, `PreCompact`, `PostCompact`, `SessionStart`, `SessionEnd`, `UserPromptSubmit`, `SubagentStart`, `SubagentStop`, `Stop`, `Interrupt`, **`PreModelRequest` / `PostModelRequest`** (model-call timing).
- **Input fields** use the same names as Claude Code: `session_id`, `transcript_path`, `cwd`, `hook_event_name`, `model`, `permission_mode`, `turn_id`, `tool_name`, `tool_input`, `tool_use_id`, `agent_id`, `agent_type`.
- **PreToolUse output:** `hookSpecificOutput.permissionDecision` allow / deny / ask, `permissionDecisionReason`, `updatedInput`, `additionalContext`; legacy `decision` approve / block; universal `continue`, `stopReason`, `systemMessage`.
- JSON schemas for every event's input and output live in `codex-rs/hooks/schema/generated/`.

### 2.3 Agents Glassbox starts itself

- **`codex app-server`** (JSON-RPC over stdio, which the IDE extension uses) streams `item/started`, `item/completed`, `item/agentMessage/delta`, `item/reasoning/summaryTextDelta`, `item/reasoning/textDelta`, `item/commandExecution/outputDelta`, `item/fileChange/patchUpdated`, `item/plan/delta`, `item/mcpToolCall/progress`, plus approval requests (`item/commandExecution/requestApproval`, `item/fileChange/requestApproval`). This is the richest live source for Codex.
- `codex exec --json` gives JSONL events for one-shot runs.

### 2.4 Telemetry

`codex-rs/otel`: OTLP exporters configured under `[otel]` in `config.toml`. Check the config docs for the exact keys.

---

## 3. Where each kind of work can be watched step by step

| Work | Real sources | How Glassbox shows it |
|---|---|---|
| Files edited by the agent | Claude: Edit/Write inputs + `file-history/` snapshots; Codex: `apply_patch` / FileChange patches applied in order | Every version of every file, scrubbable; diff between any two |
| Files changed by commands (scripts, converters, builds) | Not captured by the harnesses. Use Claude's `FileChanged` hook plus **Glassbox's own file watcher** on the project folder, snapshotting at each PostToolUse | Same version history |
| Images made with code (SVG, canvas, HTML/CSS, matplotlib, PIL…) | The file versions above | **Render each version** (headless WebView2/Chromium for SVG/HTML; the image file itself for PNG/JPG) into a film strip: the picture actually being built, step by step, with the thought before each change |
| Images from an image model | Codex `image_generation_call` / ImageGenerationEnd: prompt → revised prompt → input images → final; MCP image tools' results in `tool-results/` | Prompt card → revised prompt → final; chains of edits shown as generations. Partial previews **only if** the call goes through a Glassbox image tool |
| Websites & app screens | File versions + dev-server URL seen in command output (e.g. `localhost:5173`) | Screenshot the page after each edit that touched it: a time-lapse of the UI coming together |
| Documents, slides, sheets, data | File versions (md, html, csv, json; docx/pptx/xlsx via LibreOffice if installed) | Rendered page or chart per version |
| Web research | Claude WebSearch/WebFetch (query, URL, result, duration); Codex `web_search_call` actions (search / open_page / find_in_page) | Research map: queries → pages → what it took from each |
| Thoughts & direction | thinking / reasoning summaries, plans (`plans/`, TodoWrite, `update_plan`), your blocks / redirects / messages, compactions | A "direction" track: each change of plan and what caused it |
| Model calls | Claude OTel `api_request` (+ raw bodies); Codex Pre/PostModelRequest hooks, TokenCount | A call track: when each model call happened, how long it took, tokens, cost, what context was sent |
| Agents & handoffs | Claude subagent transcripts, SubagentStart/Stop, Task events; Codex Collab* events, agent_message author→recipient | Live agent graph: who spawned whom, who's waiting on whom, messages between them |

---

## 4. Suggested unified model (one shape for both harnesses)

- **Run**: one session or thread. Source, folder, model(s), started/ended, live state.
- **Agent**: main or helper. Id, name / nickname, role, model, effort, parent agent, colour / mark.
- **Turn**: one request from the person and everything it caused.
- **Step**: one thing that happened, with kind, agent, start/end times, status, title and raw payload. Kinds:
  - `think` (reasoning text, summarized or not)
  - `say`
  - `ask-you` (permission or question)
  - `you` (your prompt, message or block note)
  - `tool` (command, edit, read, search, web, image-gen, image-view, mcp, spawn-agent, message-agent, plan)
  - `model-call`
  - `compaction`
  - `hook`
- **Artifact**: a thing being made (file, image, page, doc, dataset, research). It has **Versions**: content or snapshot reference, rendered preview, the step that produced it, and time.
- **Link**: why-edges between items, e.g. a thought leads to a step leads to a version, a block note leads to a change of plan, an agent spawns an agent.

Keep the raw payload of every source line, so new fields are never lost when a tool updates.
