# Glassbox workspace — second refinement

Built on 31 October 2026 in response to the request to improve design, usability, capabilities, and efficiency.

## What changed

- A compact dashboard replaces the welcome illustration. It shows counts from recorded session states and brings recent work into a shared grid. Sorting by name or age and a saved grid/list choice make larger collections easier to navigate.
- Tasks can be pinned and given local names. A pinned-work view keeps recurring projects close. These are local workspace choices; the source agent records are untouched.
- Ctrl+K opens a keyboard-accessible command palette for tasks and common actions. Arrow keys select and Enter opens. Search works across local names and project folders.
- Private task notes save across reloads in the current browser profile. They are not sent to agents or included in exported reports. Storage failures are visible; notes remain editable for copying.
- Task templates help with building, reviewing, and understanding projects. Starting a related task reuses the project folder. If a template replaces an unsent task prompt, the previous prompt can be restored.
- Activity can focus on actions, replies, recorded reasoning, or failed/blocked steps. Results can be filtered by file type.
- The file player downloads the selected reconstructed version. Missing content produces an error rather than an empty download. Text exports use the interface's credential-masking rules.
- A Markdown session report exports recorded activity, file versions, and limitations. It distinguishes agent statements from evidence, excludes local notes/names, and explicitly labels long-report truncation.
- Replay shortcuts now correspond to the visible interface. Starting replay shows the timeline; hiding it stops playback. The `[` key opens Results.
- Derived overview data, file ordering, and historical time ranges are cached until a live update. Full step details have a bounded cache. New tests cover invalidation after live changes and prevent old replies being shown as answers to a newer request.

## Validation

TypeScript and the production build pass. The code suite now has 32 passing tests, including recorded-version downloads, report masking/truncation, live-cache invalidation, and local-storage persistence/failure handling.

The expanded browser suite checks persistence through actual reloads, Ctrl+K/Enter navigation, genuine browser downloads, auth checks on export endpoints, note exclusion from exported reports, activity/result filters, and the earlier interaction and responsive checks. It uses isolated synthetic source records and a new Edge profile. The final packaged results are in `Glassbox-v2-QA.json` beside the preview.

Screenshots cover light and dark at phone, tablet, laptop, and desktop sizes. The compact home, task overview, command palette, and phone layouts were visually inspected.

## Trying the build

Use **Launch Glassbox Next.cmd** in this chat's outputs. It has its own executable, example records, port, application data, and browser profile. The earlier preview window is not restarted. Close the new window to quit it.

The installed version and real Claude/Codex configuration have not been replaced. Authentication, launching real paid tasks, and live-account control still require an integration trial; fixture checks do not establish those outcomes. This build is ready for design feedback, not a claim of user acceptance.
