# Glassbox workspace preview — 31 October 2026

The Studio interface was rejected as cluttered, complicated, unattractive, and unresponsive. This preview changes the product hierarchy and fixes failed-action handling while retaining the existing collectors, version reconstruction, local preview sandbox, and control protocols.

## The new journey

1. All work shows recent tasks, source and project search, plus Live activity and Needs you filters.
2. New task starts with the request, then the agent and project folder. Codex is the fresh-profile default. Permissions start at Ask before changes; broader permissions are under an explicit disclosure.
3. A task opens on Overview: the latest request, the latest recorded reply after that request, results, agent identities, and recorded issues. A saved session is labelled Recorded session rather than assumed complete.
4. Activity, Results, Research, Plan, and Model calls are separate full-width views. A result opens its version player. Activity opens evidence in a dismissible drawer. The timeline starts closed and expands on request.
5. Settings separates appearance, account connections, and live control. Contextual account/control links open the relevant section.

## Interaction changes

- New-task and follow-up drafts persist locally across navigation, closing, and reloads. Clear them only after accepted enqueue. Failed requests preserve the text.
- Requests report connection and timeout failures. Task creation, messages, approvals, and control actions guard against repeated submission.
- Approval failures remain visible. A stale approval returning `ok:false` is not shown as accepted.
- Codex follow-ups wait for app-server acceptance; failed Claude pipe writes propagate. Delivery is recorded after acceptance instead of before the send.
- Native dialogs contain focus, restore focus to the opener, and support Escape. Shortcuts do not intercept native button activation or IME Enter.
- Appearance persistence errors roll back and explain the failure. Run and steering requests cannot install an older response over a newer navigation.
- Broken image previews show a readable fallback and a retry. Valid standalone SVGs are checked for actual decoded pixels. The player fits images inside its stage.
- Replay updates at a readable cadence, skips hidden-window work, and cancels its animation loop on teardown. Activity bounds the rendered rows in long requests.
- Mobile navigation, scrolling task tabs, light/dark themes, larger type, reduced motion, and touch targets are included.
- Glassbox-started working agents expose Stop task. Monitoring external sessions does not imply that their process can be stopped.

## Verification

`npm run typecheck`, `npm run ui`, `npm test`, and the single-executable build are required. The test suite includes message-acceptance and pipe-failure regressions.

`node tools/testing/workspace-qa.js <evidence folder> [exe path]` runs the browser checks against a private server, independent app data, a new headless Edge profile, and copied real-format fixtures. It never attaches to a user's manual window. The copies are synthetic test records, not a demonstration of new work by a real agent.

The checks cover failed launch, failed preferences, failed messages, failed controls, stale and failed approvals, server-event pause/resume, draft retention, focus containment, IME, search, retry, valid and invalid previews, version selection, replay, all task views, phone dialogs, reduced motion, and missing tasks. Layout screenshots cover 375×812, 768×1024, 1366×768, 1536×864, 1920×1080, and 2560×1440 in light and dark.

A source-build test of a synthetic 5,000-action run opened Overview in 470 ms and rendered 201 Activity rows. This is an observed result on this PC with fixtures, not a real-workload performance guarantee. The packaged run's measurements and final results are recorded separately in its QA report.

Final packaged verification: 33 browser checks passed with no uncaught browser errors. Its 5,000-action fixture opened in 313 ms, with 201 Activity rows rendered. All 28 code tests and TypeScript checking passed. Screenshots were visually inspected, including the full SVG preview and both phone dialogs. These are fixture results, not proof of live account integrations or user acceptance.

## Remaining validation and boundaries

- No real paid Claude or Codex task, sign-in, hook installation, permission change, or external publication was performed for this preview. Real account launch, approval, follow-up, and stop behavior still need a user-authorized integration trial.
- Historical version completeness depends on the source records. Unknown records, missing files, absent model timing, and unrecoverable versions retain their existing honest limitations.
- Glassbox cannot show a model's private internals or invent intermediate image-generation pixels.
- This preview is ready for the user to evaluate; it is not evidence that the new design has been accepted.
- The installed executable and the user's original profile stay unchanged until the user approves replacement.

## Build note

The existing postject injection step prints a relocation warning. Successful packaging alone is insufficient: run the resulting executable and repeat the browser checks. The Windows runtime is checked against its cached official SHA-256 manifest.
