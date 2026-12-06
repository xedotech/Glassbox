# Security Policy

## Reporting a Vulnerability

Please do **not** report security vulnerabilities through public GitHub issues.

Instead, report vulnerabilities privately via GitHub Security Advisories:

- **GitHub Security Advisories:** <https://github.com/xedotech/Glassbox/security/advisories/new>

Please include a clear description of the issue, reproduction steps, affected component(s), and potential impact.

## Security Model & Boundaries

Glassbox runs as a local-only control plane:

- **Loopback binding & Host checks:** The HTTP server binds strictly to `127.0.0.1` and rejects requests whose `Host` header does not match `127.0.0.1:<port>` or `localhost:<port>`.
- **Session authentication:** API endpoints require a per-instance random token (`gb` cookie, `x-glassbox-token` header, or initial `?t=` bootstrap parameter). Hook and OTLP telemetry endpoints require the per-install `hookKey`.
- **Sandboxed previews:** Rendered artifact previews under `/p/<previewKey>/...` are served with `Content-Security-Policy: sandbox allow-scripts; default-src 'self' data: blob: 'unsafe-inline' 'unsafe-eval'; connect-src 'none'` and bounded path resolution inside the run's artifact/working directory.
- **Credential masking:** Displayed records, search snippets, previews, and Markdown reports apply pattern-based masking (`src/core/mask.js`) for common token formats. Masking is a defense-in-depth layer and does not guarantee every possible secret format is detected.
- **Database & subprocess hygiene:** Codex SQLite inspection (`node:sqlite`, read-only) uses bound parameters, and external CLIs/browsers are invoked with argument arrays and `shell: false` (or validated quoting for Windows `.cmd`/`.bat` shims).
- **Local storage:** Workspace backups exported from Settings include private notes and workspace metadata and should be stored safely.
