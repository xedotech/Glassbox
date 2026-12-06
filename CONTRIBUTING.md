# Contributing to Glassbox

Thank you for contributing to Glassbox!

## Prerequisites

- **Node.js** 22.13+ or 24+ (uses built-in `node:sqlite` and `node:test`)
- **npm**

## Local Development Setup

```sh
git clone https://github.com/xedotech/Glassbox.git
cd Glassbox
npm ci
npm run typecheck
npm test
npm run ui
npm start
```

## Project Layout

- `src/` — Local HTTP/SSE server (`main.js`), agent adapters & steering (`agents.js`, `control.js`, `codex-app.js`, `accounts.js`), MCP server (`mcp.js`), and runs API (`runs-api.js`)
- `src/core/` — Transcript readers (`claude.js`, `codex.js`, `codexdb.js`), unified run model (`model.js`), version reconstruction (`versions.js`), search (`search.js`), and masking (`mask.js`)
- `ui/` — Preact + TypeScript + Vite web interface
- `tests/` — `node:test` unit and integration suite with synthetic fixtures
- `mod/glassbox/` — Claude pane plugin
- `build/` — Windows single-executable packager (`npm run build`)

## Guidelines

1. **Keep changes focused** and include tests in `tests/` for new behavior or bug fixes.
2. **Verify locally before opening a pull request:**
   - `npm test`
   - `npm run typecheck`
   - `npm run ui`
3. **Never commit sensitive or machine-specific data:**
   - Do not commit real session transcripts, `tests/samples/`, `research/` outputs, API tokens, personal emails, or local home-directory paths.
   - Use OS-neutral paths (such as `/workspace/demo/...`) in demo generators or test fixtures unless testing Windows-specific path handling.
4. **Security:** Follow [SECURITY.md](SECURITY.md) when handling subprocesses, SQLite queries, path resolution, or credential masking.
