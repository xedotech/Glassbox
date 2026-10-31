# Glassbox 0.5 — review fixes

This refinement addresses the 0.4 product review. It is a preview; the existing installed app has not been replaced.

- Starting a template or related task creates a fresh draft with safe defaults. A previous complete draft, including its folder, provider, permissions, criteria and constraints, can be swapped back. Recent folders are suggestions, not automatic selections.
- Browse opens an in-app folder navigator with parent and child navigation, direct paths, and visible errors. Starting a task while it is open is blocked. The native dialog endpoint remains for older clients and reports failures.
- Notes that fail to save stay available across navigation in the same window. Imported or externally changed notes refresh clean editors; conflicting unsaved edits require an explicit choice. If storage is unavailable, unsaved text still requires copying before closing or reloading the window.
- Transcript search runs in a separate helper process. Closing or cancelling search stops the helper. A short-lived snapshot of the task list keeps pagination stable while unrelated live tasks change. Excerpts are shorter and highlight the match; source and masking limitations remain.
- Workspace counts exclude hidden tasks and navigation to those views clears stale list filters. One search entry point transfers your query to transcript search. A compact dashboard and more prominent next actions bring work and deliverables forward.
- Version 2 workspace backups include saved filters and appearance as well as task metadata. Version 1 backups remain importable. Import reports when appearance could not be applied; backups contain private notes.

Validation uses synthetic, isolated sessions. Tests cover safe draft defaults and recovery, worker cancellation, recorded search, and the packaged desktop UI. Real account sign-in, paid tasks, long-running use, and assistive technology remain to be validated. Automatic updates and installer migration remain unimplemented.
