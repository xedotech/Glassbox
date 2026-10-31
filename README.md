# Glassbox

A local Windows workspace for following Claude Code, Codex, and saved Claude app activity. Start supported agent tasks, inspect recorded evidence, review file versions, and keep related work organized.

## Current workspace: 0.5.0

- Overview, Activity, and Results are the main task views. Research, plans, and model calls are under Details.
- Start a task with an existing official agent account. New task checks readiness and supports optional acceptance criteria and constraints.
- Project dashboards group tasks by their actual working folder. Pin, rename, hide, and restore tasks; save useful filters.
- Ctrl+K finds tasks and commands. The unified search can search parsed local transcripts, including recorded inputs and outputs, and opens the matching evidence.
- Mark files as deliverables, review recorded versions, download a selected version, or export a session report. Selecting a deliverable does not certify that it was tested.
- Local notes, pins, names, hidden state, and deliverable selections can be exported and imported as a workspace backup. Session reports exclude private notes. Workspace backups also include saved filters and appearance settings.
- Pause, approvals, messages, and stop depend on the source and available live control. Agent permissions and plan limits still apply.

## Develop and build

Requires Node.js 24.18.0 and npm. The UI uses Preact, TypeScript, and Vite; the server uses Node.js and local recorded activity.

```sh
npm ci
npm run typecheck
npm test
npm run ui
npm start
```

On Windows, `npm run build` produces `dist/Glassbox.exe` using the official Node.js runtime, checked against its published checksum. The app opens Microsoft Edge in app mode. Closing its window quits the ordinary desktop instance after its idle grace period.

Source and dependencies are separate from generated binaries: `dist`, caches, node_modules, real session records, and scrubbed private samples are ignored by Git.

## Accounts and privacy

Open Settings → Connections to check official tools and account status. Sign-in happens through the official tools. Saved activity can be reviewed without starting a new paid task. Starting agent work uses the user's selected account and may be subject to usage limits.

Live-control setup is optional and changes the relevant tool configuration only when enabled. Glassbox backs up the changed configuration and removes its own entries when disabled. Review Controls before enabling integrations.

Glassbox serves its interface on loopback with a local authorization token. Obvious credentials are masked in displayed records and text exports; masking is not a guarantee that every possible secret is detected. Workspace backups include private notes and should be stored accordingly.

## Validation and limitations

Tests cover transcript readers, version reconstruction, masking, control delivery, draft persistence, workspace import failure, and transcript-search pagination. The isolated browser harness is `tools/testing/workspace-qa.js`; it uses synthetic records and its own server and browser profile.

A passing fixture suite does not establish real-account sign-in, paid task execution, actual OS notifications, long-running stability, or accessibility certification. Some source transcripts omit details; the app displays recorded evidence and its limitations rather than inferring unrecorded success.

Automatic updates and installer migration are not implemented. Preview builds use separate profiles; migrate local workspace metadata using Settings → Export workspace / Import workspace.

See [0.3 audit fixes](docs/WORKSPACE_V3.md) and [0.4 continuation](docs/WORKSPACE_V4.md) for implementation and validation details.
