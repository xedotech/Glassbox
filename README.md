# Glassbox

[![CI](https://github.com/xedotech/Glassbox/actions/workflows/ci.yml/badge.svg)](https://github.com/xedotech/Glassbox/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-22%20%7C%2024-339933.svg)](package.json)

**Glassbox** is a local control plane for monitoring, inspecting, and steering AI coding agent runs across Claude Code, OpenAI Codex, and saved Claude desktop app sessions.

Everything runs on `127.0.0.1` against your local transcripts, SQLite history, and official agent CLI accounts—nothing leaves your machine except what your own configured agents send.

---

## Key Capabilities

- **Focused Task Workspace (`0.5.0`)** — **Overview**, **Activity**, and **Results** views with **Research**, **Direction/Plans**, and **Model Calls** under Details.
- **Launch & Live Steering** — Start tasks using your existing official Claude Code or Codex sign-in with optional acceptance criteria and constraints. Pause, step once, auto-pause by tool category, block actions with feedback, queue follow-up messages, and answer permission prompts in-app (depending on source and live-control support).
- **Project Dashboards & Organization** — Group runs by working folder, pin/rename/hide/restore tasks, save custom filters, and launch quick search across tasks and commands with `Ctrl+K`.
- **Full Transcript Search** — Search parsed local transcripts (including inputs, outputs, and file paths) via an isolated paginated search worker that opens directly to matching evidence.
- **Artifacts, Versions & Reports** — Mark files as deliverables, reconstruct file versions from edits/patches/backups/file-watcher snapshots, preview web artifacts in a sandboxed iframe, download selected versions, or export sanitized Markdown session reports.
- **Workspace Backups** — Export and import local workspace metadata (notes, pins, custom names, hidden state, deliverables, saved filters, appearance settings) as JSON backups. (Session reports exclude private notes.)
- **MCP Tools (`--mcp`)** — Exposes `glassbox_note` (record agent "why" notes in the transcript) and opt-in `glassbox_image` (with streamed intermediate previews).

---

## Architecture

```text
Glassbox/
├── src/
│   ├── entry.js            # Entrypoint dispatcher (app server, --glassbox-hook, --mcp, --search-worker)
│   ├── main.js             # Loopback HTTP/SSE server, token auth, UI asset serving, REST API
│   ├── runs-api.js         # Run inspection, sandboxed /p/ artifact previews, paginated search, downloads
│   ├── control.js          # Live hook management (Claude settings.json, Codex hooks.json/config.toml)
│   ├── agents.js           # Agent launcher & follow-ups (Claude stream-json, Codex app-server, explain)
│   ├── codex-app.js        # JSON-RPC client for `codex app-server`
│   ├── accounts.js         # Official CLI discovery & auth status checks
│   ├── mcp.js              # Local stdio MCP server (glassbox_note, glassbox_image)
│   ├── otel.js             # Local OTLP/HTTP-JSON receiver for model-call latency & token telemetry
│   └── core/
│       ├── index.js        # Session discovery, live file/DB tailing, summary cache
│       ├── claude.js       # Claude Code JSONL transcript adapter
│       ├── codex.js        # Codex rollout & history adapter
│       ├── codexdb.js      # Read-only node:sqlite reader for Codex state & thread history DBs
│       ├── versions.js     # Exact & diff-rebuilt file version reconstruction
│       ├── mask.js         # Pattern-based secret masking for UI, search, previews, and reports
│       └── search.js       # Paginated transcript search
├── ui/                     # Preact + Signals + TypeScript + Vite web application
├── mod/glassbox/           # Companion Claude pane plugin
├── tests/                  # node:test suite & synthetic fixtures
├── build/                  # Windows single-executable (SEA) packager
└── docs/                   # Design notes and audit history
```

---

## Getting Started

### Requirements

- **Node.js** `22.13+` or `24+` (built-in `node:sqlite` and `node:test`)
- **npm**

### Install, Verify, and Run

```sh
npm ci
npm run typecheck
npm test
npm run ui
npm start
```

### Available Scripts

| Script | Command | Description |
|---|---|---|
| `npm start` | `node src/main.js` | Start the local Glassbox server and open the app window |
| `npm test` | `node --test tests/*.test.js` | Run unit and integration tests against synthetic fixtures |
| `npm run typecheck` | `tsc -p ui` | Type-check the Preact/TypeScript UI |
| `npm run ui` | `vite build` | Build production UI assets into `dist/ui/` |
| `npm run ui:watch` | `vite build --watch` | Watch and rebuild UI assets during development |
| `npm run build` | `node build/build.js` | Package `dist/Glassbox.exe` on Windows (downloads & verifies official Node.js SHA-256) |
| `npm run core` | `node src/core/cli.js` | Inspect local runs directly from the terminal (`list`, `show`, `raw`, `check`) |

On Windows, `npm run build` produces `dist/Glassbox.exe` using the official Node.js runtime checked against its published SHA-256 checksum. Generated artifacts (`dist/`, `.cache/`, `node_modules/`, `src/assets.generated.js`, and local `tests/samples/`) are ignored by Git.

---

## Accounts, Privacy & Security

- **Official sign-in only:** Open **Settings → Connections** to inspect installed CLIs (`claude`, `codex`) and account status. Sign-in runs inside the official tools; Glassbox never handles account passwords.
- **Opt-in live control:** Enabling hooks or Codex MCP tools modifies only Glassbox-managed entries and saves `.before-glassbox` backups first so disabling restores the prior configuration.
- **Local auth & loopback isolation:** The server binds to `127.0.0.1`, enforces `Host` header checks, and protects API endpoints with a per-session token (`gb` cookie / `x-glassbox-token`).
- **Sandboxed previews & secret masking:** Previewed files are served under a restrictive `Content-Security-Policy` (`sandbox allow-scripts; connect-src 'none'`). Obvious API keys/tokens are masked in displayed records, search snippets, previews, and text exports (`src/core/mask.js`), though masking is not a guarantee that every secret format is caught.
- **Vulnerability reporting:** See [SECURITY.md](SECURITY.md) for responsible disclosure via GitHub Security Advisories.

---

## Validation and Limitations

Tests cover transcript readers, version reconstruction, credential masking, control hook installation/delivery, MCP protocol handling, search pagination and worker cancellation, draft persistence, workspace import atomicity, and path/input security checks. An isolated browser harness lives in `tools/testing/workspace-qa.js` using synthetic fixtures.

A passing fixture suite does not establish real-account sign-in, paid task execution, OS notification delivery, long-running stability, or assistive-technology certification. Automatic updates and installer migration are not implemented; use **Settings → Export workspace / Import workspace** to migrate local workspace metadata across profiles.

See [0.3 audit fixes](docs/WORKSPACE_V3.md), [0.4 continuation](docs/WORKSPACE_V4.md), and [0.5 review fixes](docs/WORKSPACE_V5.md) for detailed implementation and validation notes.

---

## Contributing & License

Contributions are welcome! Please read [CONTRIBUTING.md](CONTRIBUTING.md) before submitting a pull request.

Licensed under the [MIT License](LICENSE).
