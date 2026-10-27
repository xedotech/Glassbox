# Interface (`ui/`)

Phase 2 of the rebuild: direction C, **Studio timeline** (`docs/design/Studio.dc.html`), built with Preact, signals, TypeScript and Vite. `npm run ui` builds it into `dist/ui`. The server serves that folder when running from source, and `build/build.js` embeds it in the exe. No CDN: the typefaces (Archivo, JetBrains Mono) are bundled.

## Screens

- **Home** (`Home.tsx`): live runs first (working / waiting for you), then recent runs by day, with search and filters by source and project. Search text and filters survive a reload.
- **Run** (`RunView.tsx`): the Studio grid.
  - **Top bar:** transport (previous step, play/pause, next step), the clock at the playhead, speed (4–32×), and "Jump to live" (only shown when it applies).
  - **Bin** (`Bin.tsx`): things being made, newest change first, plus Research and Plan.
  - **Middle:**
    - **Story** (`Story.tsx`): what each agent thought, then did, grouped by request and by agent. Older requests fold into one line, long text is clamped with "Show all", and only the latest 200 steps of a request are drawn until you ask for more. "Find in this run" filters it.
    - **Monitor** (`Monitor.tsx`), when a thing is picked: its versions, and for the picked version what changed, who made it and the thought just before it. Rendered previews of each version come in phase 3.
  - **Inspector** (`Inspector.tsx`):
    - **With a step picked:** the thought (or words) just before it, the evidence (diff, command and output, pages read, helper hand-off, image prompt), timing, the model call behind it, the next step, and the original record.
    - **With nothing picked:** the run overview, agents, and what these records can't show.
  - **Timeline** (`Timeline.tsx`): tracks for you, thoughts, the lead, helpers (beyond six they fold into "N more helpers"), model calls and the top things being made.
    - Drag to scrub, Ctrl+wheel to zoom, Shift+wheel to pan.
    - Idle stretches longer than 10 minutes are squeezed into marked breaks (`timemap.ts`), and playback moves through squeezed time.

## Layout that looks after itself (`layout.ts`)

- **Columns:** bin and inspector widths follow the window.
- **Narrow windows:** below 1180 px the bin steps aside (`[` brings it back, floating); below 1320 px the inspector floats in when you pick a step.
- **Timeline:** height follows the window. It folds into a strip while you read back through the story, and when the window is under 560 px tall.
- **Your choices win:** a panel opened or closed by hand stays that way.
- **Keys:** `[` bin · `]` details · `T` timeline · `Space` play · `←` `→` steps · `/` search · `Esc` close or clear. Shortcuts never fire while typing.
- **Appearance** (`Settings.tsx`): theme (match Windows / dark / light), accent, text size, density and motion. Saved by the server in Glassbox's config.

## Data

`state.ts` holds the open run as `RunData`, which live deltas from `/api/stream` update in place. The server sends steps trimmed (`src/runs-api.js`), and a step's full text and output are fetched (`/api/run/step`) when it's shown in full. Secrets are masked on the server before anything reaches the window (`src/core/mask.js`).

## Developing

- `npm run ui:watch` rebuilds on change.
- Run the server from source with a scratch data folder, so a real config with 0.1's live control switched on can't reinstall hooks. `.claude/launch.json` has a `glassbox` entry that does this, on port 4399 with a fixed local token.
- `npm run typecheck` checks the interface's types.
