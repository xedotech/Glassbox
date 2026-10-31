# Glassbox 0.4.0 — search, projects, and deliverables

Built on 31 October 2026 after the 0.3 audit fixes.

## New capabilities

- Search content searches full parsed local transcript entries: requests, replies, actions, recorded inputs/outputs, and file paths. It searches before lightweight UI truncation. Each result opens the matching task's recorded evidence.
- Search is paginated with a maximum of three tasks or 40 matches per request. A cursor resumes within a long task. A changed task library invalidates the cursor and asks for a fresh search. Separate readers avoid evicting the task currently being watched. Credentials are masked before matching and snippets are returned through the normal local authorization boundary.
- Project dashboards group tasks by actual working folder rather than project name alone. They show task counts, recorded active counts, and requests for input. Selecting a project filters the work list to that folder.
- Date filters and named saved filters preserve useful combinations of project, source, query, sort, and date range. Filters persist in this browser profile and can be removed individually.
- Files can be explicitly marked as deliverables. A Deliverables filter separates chosen outputs from incidental changed files. Selected deliverables are prioritized on Overview. This is a local user selection, not a test or delivery certification.
- Deliverable selections persist with the workspace metadata and are included in workspace backup/import. Private notes remain excluded from session reports. Saved filter presets are currently separate browser-profile preferences and are not included in workspace backups.
- Optional desired-result/acceptance-criteria and constraints fields guide task setup. These fields persist in the task draft and are included in the request sent to the selected agent.
- README and build metadata now describe version 0.4.0 and the current interface.

## Validation

- TypeScript and production UI build passed.
- All 37 code tests passed. Search tests cover content beyond UI truncation, resuming within a task, folder scope, invalid/stale cursors, and masking credentials before matching.
- All 59 packaged browser checks passed, with no uncaught browser errors. New checks cover guided criteria in a submitted mocked request, selected deliverables, actual folder filtering, saved filters after reload, authorized transcript search across pages, and opening result evidence.
- Existing checks continue to cover drafts, failed approvals, control delivery, real browser downloads, workspace migration exports, and responsive layouts from 375 to 2560 pixels.
- Project, transcript-search, and deliverable screenshots were visually inspected. This does not establish user acceptance.
- Windows packaging retains the previously observed postject relocation warning; the produced executable passed the full packaged suite.

## Remaining boundaries

Search covers the parsed records available locally. It cannot recover absent, deleted, or source-limited transcript content and does not index binary file contents or private workspace notes. Search pages are explicitly bounded rather than silently skipping matches.

Real-account task execution, authentication, permission trials, OS notification delivery, long-running daily stability, and screen-reader certification remain unverified. The test environment uses isolated synthetic records and never launches paid tasks.

Automatic updates, installer migration/rollback, bulk task organization, and automatic evidence-linked success certification are not implemented. Use manual workspace export/import when moving profiles. Historical activity ending is not treated as proof that a task succeeded.

The 0.4 preview has its own executable, examples, port, data directory, and browser profile. It does not replace the installed app or restart earlier preview windows.
