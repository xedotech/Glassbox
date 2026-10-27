# Data core (`src/core/`)

Phase 1 of the rebuild. It turns every agent record on this PC into one shape, and it is what the UI and the API read from. For what each harness records, see `HARNESS_MAP.md`.

## The model (`model.js`)

- **Run**: one session or thread. Its source is one of `claude-code`, `claude-app`, `cowork` or `codex`. It holds the title, the folder, the models, stats (tokens, cost, counts) and `limits`: plain-words notes about what this run's records cannot show.
- **Agent**: the lead, then helpers in the order they appear. Each has `mark` (0 = lead's hexagon, then the next marks), `parent`, `spawnedBy` (the step that started it), its model, effort, `task` and `state`.
- **Turn**: one request from the person and everything it caused.
- **Step**: `kind` is one of think, say, you, ask-you, tool, model-call, compaction, hook or note. Tool steps also have a `sub`: command, edit, read, search, web, image-gen, image-view, mcp, spawn-agent, message-agent, plan or other. Each step has a `status` (working, waiting, done, failed or blocked), start and end times, a title, and clipped input and output.
  - `meta.why` points at the thought (or, if no thinking was kept, the words) just before the step.
  - `src` points at the raw records the step came from. `Core.raw()` reads them back.
- **Artifact**: a thing being made (a file or a generated image). It holds its versions. Each version's `ref` says where its content can be rebuilt from: an edit, a write, a patch, a file-history backup or a saved image. "Before" snapshots carry no number. Refused or failed edits keep the number of the version they left in place.
- **Link**: why-edges: thought-before, said-before, made, spawned, messaged.

## Sources

| Source | Read by | Live updates |
|---|---|---|
| Claude Code transcripts and helper transcripts (`subagents/`, including `subagents/workflows/wf_*/`) | `claude.js` | Byte-offset tail, every 500 ms. New helper files are picked up. |
| Claude app Code-tab sessions (`Claude-Data\claude_*\claude-code-sessions`) | Same transcripts, with the app's title | Same |
| Cowork tasks (`local-agent-mode-sessions`) | Same | Same |
| Codex history database (`thread_history_N.sqlite`) plus thread index (`state_N.sqlite`) | `codexdb.js` → `codex.js` `item()` | New and changed items by ordinal, every 500 ms |
| Codex rollouts, paginated (`item_completed`) and legacy (`response_item` + `event_msg`) | `codex.js` `rolloutLine()` | Byte-offset tail |
| Codex rollout token records, used when the database has the items | `rolloutLine()` with `callsOnly` | Same |

Still to come: hooks (phase 4), OTel and model calls with durations (phase 5), the file watcher and version content (phase 3), and app-server for agents Glassbox starts (phase 4). Each feeds the same builder.

## Run list cache

Run summaries are cached in `%LOCALAPPDATA%\Glassbox\index.sqlite`, keyed by file size and time. Bump `SUMMARY_VERSION` in `index.js` whenever `summaryOf` changes.

## Tools and tests

- `npm run core -- list | show <id> [n] | raw <id> <stepId> | check`: look at real data without the app. `check` opens every run and reports problems and unknown record types.
- `npm test`: golden tests on hand-made fixtures in every format (`tests/fixtures`, `tests/golden`). Live-tail tests cover a half-written line, a new helper file and Codex items changed in place. Raw-record lookup is tested too.
- `npm run make-samples`: scrubbed copies of real runs from this PC go into `tests/samples` (gitignored; the letters are swapped, the structure is kept). `tests/samples.test.js` checks them against their own golden files.
- Update golden files after a deliberate change with `UPDATE_GOLDEN=1 npm test`, then read the diff.

Measured on this PC on 27 Oct 2026: 111 runs listed in about 0.3 s (cold); all 41,482 steps opened in about 5 s in total; the slowest run opened in 0.62 s, and the largest (6,154 steps) in about 0.46 s.
