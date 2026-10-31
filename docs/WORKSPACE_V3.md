# Glassbox 0.3.0 — audit fixes

Built on 31 October 2026. This is a tested, isolated preview, not an installed upgrade or a claim that every product recommendation is complete.

## Implemented

- Approval notes no longer decide actions on Enter. Full action input is expandable and scrollable.
- New-task and follow-up drafts retain text in memory if persistence fails and visibly explain the reload limitation. Timeout messages no longer promise that drafts are saved or imply that a timed-out task did not start.
- New-task submission uses Ctrl+Enter; Enter inserts a newline. Agent readiness is checked before submission, with retry and Connections recovery. Signed-in status does not imply subscription capacity.
- Settings integration switches disable together during a mutation. Reconnecting reloads control state as well as recorded activity.
- Research matches exact normalized URLs, rather than treating different pages on a website as equivalent. URL lookup uses a map. Plan comparisons keep separate previous plans for each agent.
- Activity search progressively displays all matching loaded entries, with explicit counts and Show more. Task finder supports progressive task results and accurately describes its search scope.
- Overview, Activity, and Results are the primary views. Research, Plan, and Model calls are available under Details. The last selected view is restored for each task in the browser session.
- Tasks can be hidden and restored. Hidden tasks leave normal lists, recent navigation, and task finder. Existing source records are preserved.
- Related tasks start with an editable handoff containing the original request, latest recorded agent statement, and file paths. Private notes are excluded.
- Idle sessions no longer automatically count as needing input. Connection wording distinguishes the Glassbox server from agent readiness. Historical errors are labelled as having unverified resolution.
- Queued messages can be inspected. Optional background attention notifications require an explicit enable action and OS permission.
- Workspace JSON export/import moves local names, pins, hidden state, and private notes between profiles. Import validates data and commits atomically. Backup files contain private notes; session reports continue to exclude them.
- Diagnostics export contains build version, connectivity, task count, and viewport size; it excludes paths, conversations, credentials, and private notes.
- Notes debounce persistence, flush on blur/navigation/page exit, and retain visible failure recovery. Artifact text cache is bounded and failed requests can be retried.
- Smaller dashboard introduction, stronger task hierarchy, fewer overview surfaces, more readable metadata, consistent focus rings, skip navigation, high-contrast support, and radio keyboard improvements.
- Application and package metadata now identify version 0.3.0. Original and preview builds remain separate.

## Verification

- TypeScript and production build passed.
- 35 code tests passed, including failed draft persistence, exact-page research matching, and atomic failed workspace imports.
- 52 checks passed against the packaged Windows executable, with no uncaught browser errors.
- Checks include genuine report/file/backup/diagnostics downloads, view restoration, hidden-task recovery, draft preservation, approval failure recovery, control events, keyboard navigation, and phone-to-desktop bounds in both themes.
- The 5,000-action fixture opened in 448 ms and displayed 201 activity entries. This is one local synthetic measurement, not a general performance guarantee.
- Packaging retained the previously observed postject relocation warning. The resulting executable passed the packaged browser suite.

## Remaining product work and evidence limits

The audit included both defects and longer-term product ideas. The following are still open:

- Real-account task launch, sign-in, permissions, interruption, continuation, subscription limits, and recovery need trials with the user's selected account. No paid task was launched for these checks.
- Global full-transcript search is not implemented. Task finder searches task metadata; Activity searches loaded activity. Recorded payloads can be truncated, so this is not a full-text archive index.
- Project dashboards, saved filter presets, bulk organization, and guided requirement collection remain future features. Current organization uses project filtering, pins, hidden tasks, and templates.
- Deliverable promotion and evidence-linked verification badges remain future features. Recorded files are not automatically certified as final, tested, or delivered.
- Historical failure resolution and a complete success/failed/cancelled lifecycle cannot be reliably inferred from every imported source. The interface retains explicit uncertainty.
- Background notifications are implemented for newly waiting tasks, not certified completion. Actual Windows notification delivery has not been verified.
- Screen-reader certification, large real-account libraries, extended memory-growth tests, crash recovery, and long-running daily use remain unverified. Responsive and focus checks do not establish those outcomes.
- Workspace migration is manual export/import. Automatic installer migration, rollback, and update delivery are not implemented. The installed application was not replaced.
- The visual pass was inspected at desktop and phone sizes. User acceptance of the design remains open.

## Trying the preview

Run **Launch Glassbox 0.3 Preview.cmd** beside this report. It uses isolated example records, a separate browser profile, and port 4499. Close that preview window to quit. Existing app windows are not restarted.
