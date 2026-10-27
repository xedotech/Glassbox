# Glassbox 0.2: polish and proof (phase 6)

Measured on this PC (Windows 11, Node 24.18 inside the exe) against the real sessions on it:
4 Claude Code runs, 16 Claude app runs and 92 Codex runs.

## Performance budgets

| What | Budget | Measured |
|---|---|---|
| Home list (all runs) | under 500 ms | 193 ms first, 15 ms after |
| Opening a run, typical | under 300 ms | median 27 ms over all 112 runs |
| Opening the largest runs | under 1 s | 0.6 to 1.0 s (1,000 to 3,400 steps); one cold open took 4.4 s while all 112 were opened back to back, and 0.8 s when reopened |
| A Codex run from its history database | under 300 ms | 34 ms |
| Memory | under 400 MB | 190 MB idle, 295 MB after opening every run |
| Exe size | — | 89 MB (Node.js runtime + app) |

## Screens

`node tools/testing/shots.js <run id>` takes the home page, a run, Calls & context and the
player at 1366×768, 1536×864, 1920×1080 and 2560×1440, in light and dark (32 pictures). It
also fails if the console shows any error or if the page scrolls as a whole.

Result on the built exe: 32 screenshots, **0 console errors**, nothing too big for any window.

The pictures show the person's own sessions, so they are written to `research/screenshots/`,
which git ignores.

## Walkthrough

`node tools/testing/walkthrough.js <run id>` records Edge's own screencast frames while a script
tours a run (home, a run, a step, a thing being made, Play the build, Changes, Calls & context,
Direction, Research) and writes `research/walkthrough/index.html`, which plays the frames back
at their recorded times with a caption for each part. There is no ffmpeg on this PC, so it is
frames and a player page rather than a video file.

## The exe

`node build/build.js` builds `dist/Glassbox.exe`: the official Node.js for Windows (SHA-256
checked against nodejs.org's list), Glassbox's icon and file details, windowed (no console),
with the app injected. postject prints "Relocation corrupted: BlockSize is out of bound"; the
exe still runs the injected app (checked: `--mcp`, the hook shim, and the full app headless).
`node:sqlite` works inside the exe: Codex runs open from `thread_history_1.sqlite`.
