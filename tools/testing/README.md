# Test tools from the earlier builds

These were used to test Glassbox 0.1 without real accounts. They take a working folder as their first argument and expect the layout described in each file's header. Adjust the paths before reusing them.

| File | What it does |
|---|---|
| `hooktest.js` | Plays the part of Claude Code: sends real hook requests (PreToolUse, PostToolUse, PermissionRequest, Stop…) to a running Glassbox and checks every answer (pause, step, block with note, auto-pause, messages, permission prompts, auth). 37 checks. |
| `fake-claude.js` | A stand-in for the `claude` CLI (`auth status`, `-p --output-format json`, stream-json with hooks) so "New agent" and "Explain" can be tested offline. |
| `terminal-agent.js` | Plays a Claude Code session started in a terminal: writes a real-format transcript and calls the installed hooks, so pausing, blocking, messages and permission prompts can be tested end to end. |
| `make_history.py` | Writes realistic sample Claude Code transcripts and Codex rollouts (legacy format) with Windows paths and recent times. |
| `record.js` | Drives the app like a person (visible cursor, captions, clicks, typing), records a walkthrough video and saves screenshots. |
| `shot4.js` | Layout check at a given window size: folding, column sizes, details panel, multi-request sessions. |

Replace the sample data with scrubbed copies of real sessions from this PC as soon as Phase 0 has collected them. Real formats beat invented ones.
