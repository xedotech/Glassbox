# Glassbox rebuild: the brief for Claude Code

**To Claude Code:** read this whole file, then `docs/HARNESS_MAP.md`, then the designs in `docs/design/` (start with `docs/design/README.md`), before you change anything. This folder holds Glassbox 0.1, a working Windows app. You are rebuilding it into the product described below, on the person's own Windows PC, using their real Claude Code, Codex and Claude app sessions.

**To the person:** open Claude Code in this folder and paste the kickoff prompt at the end of this file. Fill in the direction you picked.

---

## 1. What Glassbox is

Glassbox is a window into everything AI agents do on this PC: Claude Code, Codex and Claude desktop app tasks. It shows what they do and also **how and why they do it**:

- what each agent thought and decided, and every change of direction
- every tool call and every model call, with when it happened and how long it took
- the helper agents it started, and who handed what to whom
- the web research it did, and what it took from each page
- **the things being made, shown being built step by step**: images, websites and app screens, documents, slides, data and code. Every version, when it appeared, which step made it and the thought just before it.

And it lets the person steer: pause, step, have it ask first, block with a note, send a message, answer permission prompts. This must work for Claude Code **and** Codex, which now has hooks (see the harness map).

**The feel the person wants:** the best agent orchestrator UIs. Agents as characters with their own marks, a live view of who is doing what, results front and centre, custom icons and graphics. A product, not a log viewer.

Make it **original**. Take the qualities (clarity, evidence first, agent identity), never another company's distinctive UI.

**The person's own words:**
- "not just code or commands but for a whole lot"
- "if Codex says it's designing an image, I want to see step by step how the image is painted or the pixels created, and why and when"
- "reverse engineer the Claude Code and Codex harnesses first, then understand my plan, then rebuild"

**Earlier feedback that still stands:**
- the old UI was "messy, not user friendly, not intuitive"
- it needs proper sizes, columns, auto-resize, things collapsing and disappearing when they should, and auto-scroll
- design preferences for the visuals
- no duplicated information

## 2. Ground rules

1. **Truth over spectacle.** Show only what the harnesses record or what Glassbox itself captures. Never invent steps, timings, reasons or images. When something can't be seen, say so in the UI, in plain words. Two cases always need this:
   - **Image models.** Codex's `image_gen` saves only the prompt, the revised prompt and the final image. The model's pixel-by-pixel process is not visible to anyone outside OpenAI. Show prompt → revised prompt → inputs → final, plus every later revision. Up to 3 real in-progress previews are only possible if the image call goes through Glassbox's own optional image tool (phase 8).
   - **Thinking.** It is the agent's written reasoning (often summarised, sometimes encrypted or empty), not a readout of the model.
2. **Images made with code are fully visible.** SVG, canvas, HTML/CSS, matplotlib, PIL and the like are files, so every version can be rendered and played back. This is the true "watch it being painted" and must be excellent.
3. **Don't decompile Claude Code.** Use its documented surfaces (transcripts, hooks, OpenTelemetry, stream-json, file-history, plugins) and the real files on disk. Codex is open source (Apache-2.0): read its code when you need to.
4. **Local and private.**
   - Listen on 127.0.0.1 only, with the existing token auth.
   - Upload nothing.
   - Keep the person's sessions out of git (`research/` and samples are gitignored).
   - Mask obvious secrets (API keys, tokens) in what the UI shows.
5. **Opt-in, reversible changes to agent config.** Follow the existing Live control pattern: back up first, add only Glassbox's entries, and remove only those when turned off. This covers Claude `settings.json` hooks and OTel env, and Codex `hooks.json` and `[otel]`.
6. **Plain words in the UI.** Short sentences, no jargon, no unexplained abbreviations, never "Successfully…".
7. **Ask the person at each phase gate** (section 8). Show screenshots. Don't run paid agent sessions or install anything without asking.

## 3. Phase 0: learn the real harnesses on this PC (read-only, do this first)

`docs/HARNESS_MAP.md` was written from Codex's source (commit `c587d6e`) and Claude Code's docs as of 27 Oct 2026. Confirm and extend it against **this PC**.

1. **Inventory.**
   - Run `claude --version` and `codex --version`.
   - Locate `%USERPROFILE%\.claude`, `%USERPROFILE%\.codex` (or `CLAUDE_CONFIG_DIR` / `CODEX_HOME`) and `%APPDATA%\Claude`.
   - Count the sessions, and note their date range and sizes.
2. **Format survey (script it).** Write `research/survey.js`. It scans **all** Claude transcripts (including `subagents/`), `file-history/`, `tool-results/`, `plans/`, `tasks/` and `sessions/`, plus all Codex rollouts, `generated_images/` and Claude app tasks, and writes `research/FORMAT_REPORT.md` covering:
   - every entry `type` / `subtype`, content block type, `toolUseResult` key set per tool name and field, with counts and first/last seen version
   - for Codex: `RolloutItem` types, `ResponseItem` types, persisted `event_msg` types, `TurnItem` types; legacy vs paginated history mode per file
   - unknown fields
   - how file-history snapshots are named, and how to map them to transcript messages
   - where images live (attached, MCP-returned, Codex-generated)
   - short **scrubbed** examples of each shape
3. **Live probes (ask first; they use the person's plan).**
   - **Claude Code:**
     - Add a temporary hooks config that logs **every** event (all 33 in the map) to `research/live/claude-hooks.jsonl`.
     - Point OpenTelemetry at a tiny local OTLP/HTTP-JSON receiver, with `OTEL_LOG_TOOL_DETAILS=1` and `OTEL_LOG_RAW_API_BODIES=file:research/live/bodies`.
     - Run a short real task that edits a small SVG three times, runs a command, does one web search and starts one subagent.
   - **Codex:**
     - Add a temporary `hooks.json` with a command hook that logs every event (including `PreModelRequest` / `PostModelRequest`).
     - Run the same task through `codex app-server` (record the notifications) and once with `codex exec --json`. Include one `image_gen` call if the person's plan allows it.
   - Restore both configs afterwards.
   - Write `research/LIVE_REPORT.md`: event order and timing, what each surface adds (transcript vs hooks vs OTel vs app-server), latency from action to file write, and where each kind of work can be reconstructed.
4. **Update `docs/HARNESS_MAP.md`** with what you found, marking every fact with the version it was seen in.
5. **Gate:** show the person both reports in plain words (what Glassbox will be able to show, and what it won't) and confirm the design direction.

## 4. Architecture

Keep what works in 0.1, and replace the rest.

- **Packaging:** keep the single-file Windows exe (Node 22.23.4 SEA, `build/build.js`, Edge `--app` window, GUI subsystem, icon/version resources, fonts embedded). Keep `src/window.js`, `src/accounts.js` and the build pipeline.
- **UI:** rewrite `ui/` with a component framework, e.g. React or Preact + TypeScript + Vite, bundled into the exe. No CDN at runtime. For the agent map (direction A), `@xyflow/react` (MIT) is fine, or hand-rolled SVG. Timelines and tracks: canvas or SVG with virtualisation.
- **Collectors** (one module each, all feeding one normaliser):
  1. Claude transcripts watcher, including subagents and Claude app tasks (existing `src/store.js` / `src/parsers.js` logic, extended to every shape in the format report).
  2. Claude hooks (existing HTTP hooks in `src/control.js`, extended to every useful event in the map).
  3. Claude OTel receiver (OTLP/HTTP-JSON on the Glassbox port). It turns `api_request` events into **model-call steps**: tokens, duration, model, effort, agent. When raw bodies are enabled, it shows **what the model saw** at each call: context composition and size.
  4. Claude file-history reader (pre-edit snapshots, giving file versions).
  5. Codex rollout watcher (legacy **and** paginated history modes).
  6. Codex hooks via a command shim (`Glassbox.exe --hook <event>` forwards stdin to the local server and prints the reply). This gives pause, step and block for Codex. Codex may ask the person to trust new hooks first; walk them through that.
  7. Codex `app-server` client for agents Glassbox starts (live deltas, approvals).
  8. **Project file watcher**: debounced, ignores `.git`, `node_modules` and build output, has size caps, and snapshots changed files at each PostToolUse and file change. This catches files made by commands (images from scripts, builds, converters).
- **Normaliser + store:** one model for both harnesses, kept with the raw source lines:
  - Run, Agent, Turn, Step (think / say / you / ask-you / tool sub-kinds / model-call / compaction / hook)
  - Artifact, Version, Link (the "why" edges)

  See `docs/HARNESS_MAP.md` §4. Store it in `node:sqlite` (built into Node 22; check it works inside the SEA build) or append-only JSONL plus an index. Cache on disk under `%LOCALAPPDATA%\Glassbox`, with a size limit and cleanup.
- **Artifact engine** (the heart of "watch it being made"):
  - **Version reconstruction:** replay Claude `Edit` / `Write` inputs and Codex patches in order; anchor them with file-history snapshots and file-watcher snapshots; mark gaps honestly.
  - **Renderers**, all writing thumbnails and full previews to the cache:
    - PNG, JPG, GIF and WebP directly
    - SVG, HTML and CSS through headless Edge (system `msedge --headless` or playwright-core driving it)
    - Markdown → HTML
    - CSV / JSON → chart
    - docx / pptx / xlsx → images via LibreOffice if installed, otherwise text
  - **Web pages:** detect a dev server URL in command output (e.g. `localhost:5173`) and screenshot it after each edit that touched its files. That gives a time-lapse of the site coming together.
  - **Player:** play or scrub versions; before / after / overlay / onion skin; diff; "what changed" highlight. Every version links to the step and the thought that made it.
  - **Image-model cards:** the prompt the agent wrote → the revised prompt → input/reference images → the final image; chains of edits as generations.
- **Live control:** keep the tested logic in `src/control.js` (pause, step, ask-me-first by kind, allow / block with note, messages delivered at the next step or by redirect, permission prompts) and add the Codex hook path.
- **API:** HTTP + Server-Sent Events, as now. Target under 300 ms from a file or hook event to the UI. Opening a run with 5,000 steps should take under 1 s, with virtualised lists.

## 5. What the person sees

The direction the person picks decides the visual form. The content and behaviour below apply to all three.

1. **Home:** live runs first (with what each agent is doing right now), then recent runs grouped by day, search, and a filter by source and project.
2. **Run view:**
   - **Agents:** map (A), list of authors (B) or tracks (C). Mark, name, role, model, effort and state for each. Handoffs and messages between agents are visible.
   - **Story / feed:** what each agent thought, then did, in order, with the evidence inline.
   - **Timeline:** tracks for you, thoughts, each agent, model calls, and file versions, with a playhead, replay at 4–32×, and jump to live.
   - **Things being made:** a gallery of every artifact with its version strip, which opens the player.
   - **Research:** queries → pages → what it kept from each.
   - **Calls & context:** each model call (time, duration, tokens, model, which agent) and, when available, how the context window was filled.
   - **Direction:** the plan over time. Every change of plan and what caused it: a failed step, a block note, a new message, a research finding.
   - **Details panel:** the raw record of any step, plus **Explain & fact-check** and **Ask about this step** (keep from 0.1).
3. **Steering bar:** pause / resume, step once, ask me first (commands, file edits, web, every step), message (next step or redirect), allow / block with note, permission prompts. It only shows when it applies.
4. **New agent:** Claude (stream-json) or Codex (app-server): folder, task and approval level.
5. **Inside the run, nothing is duplicated:**
   - Approval cards replace the inline view of the same step.
   - The "now" readout only appears for a picked moment.
   - Older requests fold into one line.
   - Long thinking is cut to a few lines with "Show all".
6. **Layout that looks after itself** (implemented in 0.1's `ui/app.js`; keep the behaviour):
   - columns sized to the window
   - side panels step aside or float when space is short
   - the timeline folds while you read back
   - the story follows live with "jump to live"
   - drafts survive interruptions
   - shortcuts never fire while typing
   - keys: `[` `]` `T` `Space` `/` `Esc`
7. **Appearance settings:** theme, accent, text size, density, motion. These are saved.
8. **Design language:** the chosen direction plus the shared icon and agent language in `docs/design/Language.dc.html`. Every step kind has one icon everywhere; every agent has one mark and colour for the whole run; five states (working, waiting for you, done, failed, blocked by you). Bundle the fonts.

## 6. Design directions (the person picks one)

Read `docs/design/README.md` for the tokens and the `.dc.html` files for exact layout.

- **A · Mission control:** dark, a dot-grid map of live agent nodes, handoff lines, artifacts docked beside their maker, a "why" chain, a bottom multi-track timeline.
- **B · Evidence feed:** light, editorial; each agent posts with proof attached; live browser preview and model-call chart on the right.
- **C · Studio timeline:** an editor for agent work: a bin, a big monitor showing the artifact at the playhead with before / after / overlay, an inspector, and tracks.

Build the chosen one fully. The other two can be alternative layouts later. Don't build three half-apps.

## 7. Inside Claude and inside Codex (after the Windows app)

- **Inside Claude:** rebuild the panel in `mod/glassbox` (a Claude Code plugin, "mod", that draws a pane beside the chat) in the same design language. It shows the current session's agents, steps and things being made (thumbnails), plus "Open in Glassbox". Validate with `claude plugin validate` and `claude plugin test`; the plugin-authoring skill documents the API.
- **Codex:**
  - Glassbox-managed `hooks.json` entries (opt-in, with backup) for watching and steering.
  - An optional **Glassbox MCP server** that both agents can use: `glassbox_image` (image generation through the person's own OpenAI key, capturing up to 3 real in-progress previews, opt-in) and `glassbox_note` (an agent can post a short "why" to the run).
  - A Codex skill telling Codex when to use them.
  - As far as Codex's current source shows, its plugins can't add a panel to its own interface, so watching Codex happens in Glassbox. Check this again in Phase 0 (`codex-rs/plugin*`, `core-plugins`), and tell the person plainly what's possible.

## 8. Phases and gates

Commit to git at the end of every phase. Show the person screenshots and a short plain-words summary, and wait for their go before starting the next phase.

| Phase | Deliverable |
|---|---|
| 0 | Harness research on this PC (section 3): FORMAT_REPORT, LIVE_REPORT, updated HARNESS_MAP |
| 1 | Data core: collectors, normaliser, store; parser tests on scrubbed real samples (golden files, both Codex history modes) |
| 2 | UI shell in the chosen direction: home, run view, story, timeline, details; layout behaviour; appearance |
| 3 | Artifact engine: versions, renderers, page snapshots, the player, image-model cards |
| 4 | Steering for Claude Code and Codex; the Codex hook shim; new-agent launcher (stream-json and app-server) |
| 5 | Research map, calls and context (OTel receiver), direction view, explain / ask |
| 6 | Polish and proof: performance budgets, packaging, screenshots at 1366×768, 1536×864, 1920×1080 and 2560×1440 in light and dark, a recorded walkthrough, zero console errors |
| 7 | Inside-Claude panel |
| 8 | Codex extras: MCP server and skill, optional image tool with previews |

## 9. Testing

- **Unit:** parsers and normaliser against scrubbed real samples from Phase 0 (golden outputs); version reconstruction (edit replay must equal the file-history snapshot).
- **Hooks:** extend `tools/testing/hooktest.js` (37 checks today) to cover the Codex command-hook path and the new events.
- **End to end:** Playwright against the built exe (`tools/testing/record.js` and `shot4.js` show the approach). Use real-format fixtures and the four window sizes, in both themes.
- **Real runs (with the person's OK):** one Claude Code task and one Codex task that each make an SVG, a small web page and a chart. Check that every step appears within a second and every version renders.
- **Honesty checks:** nothing is shown that isn't in a source line or a Glassbox capture, and every "not available" note appears where it should.

## 10. Done means

- Opening Glassbox shows live and recent runs from Claude Code, Codex and the Claude app, without setup.
- In a run, the person can tell within 5 seconds who is working, on what, and why.
- For an SVG, web page, doc or chart an agent makes, the person can play its versions and see the thought and step behind each one.
- For an image-model call, the person sees prompt → revised prompt → inputs → final, with an honest note about previews.
- Pause, step, ask-first, block-with-note, messages and permission prompts work for Claude Code **and** Codex.
- Model calls show timing and tokens, and context composition when enabled.
- The layout adapts from 1366×768 to 2560×1440 with nothing squeezed, duplicated or overlapping.
- The person approves the look against the chosen direction.

## 11. Map of the current code

| Path | Keep / change |
|---|---|
| `src/main.js` | Server, API, SSE, settings, UI prefs, fonts. Keep the shape and split it into modules. |
| `src/parsers.js` | Claude + Codex (legacy) parsers. Extend to every shape found in Phase 0; add Codex paginated. |
| `src/store.js` | Session discovery, Claude app tasks. Replace with collectors + store. |
| `src/control.js` | Live control via hooks (tested). Keep and extend to Codex. |
| `src/agents.js` | Launching Claude (stream-json) and Codex. Switch Codex to app-server. |
| `src/accounts.js`, `src/window.js`, `src/util.js` | Keep. |
| `src/demo.js` | Built-in demo. Rebuild as a richer demo that also makes an SVG and a page, so the player can be tried without an agent. |
| `ui/` | Rewrite in the chosen direction. |
| `build/build.js` | Keep: SEA build, checksum-verified Node runtime, resources. |
| `mod/glassbox/` | In-Claude panel (phase 7). |
| `docs/HARNESS_MAP.md`, `docs/design/` | The research and the designs. |
| `tools/testing/` | Test harnesses from 0.1. |

---

## Kickoff prompt (paste this into Claude Code)

```
Read GLASSBOX_REBUILD.md completely, then docs/HARNESS_MAP.md, docs/design/README.md and the
.dc.html design files. I picked design direction: [A Mission control / B Evidence feed / C Studio timeline].

Start with Phase 0. Read-only research first: inventory, then the format survey script over all my
real Claude Code, Codex and Claude app sessions on this PC. Ask me before any live probe that runs
an agent or changes a config. Keep my session data out of git. When Phase 0 is done, show me
FORMAT_REPORT.md and LIVE_REPORT.md in plain words (what Glassbox will be able to show and what it
won't), and wait for my go before Phase 1.
```
