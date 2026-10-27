# Glassbox

A live pane beside the chat that shows what Claude is doing, when, and how.

Every step Claude takes (running a command, reading or editing a file, searching the web, starting a helper) appears the moment it starts:

- **The trace** draws each step as a pulse along a time line. Its width is how long the step took, and its colour is the kind of step: yellow for commands, green for edits, blue for reads, violet for the web, pink for helpers. A red outline means the step failed or was blocked, and a white dot marks a step still running.
- **Now** shows the current step in plain words, the exact command or file, how long it has been running, and what Claude said just before it ("Why").
- **Steps** lists everything in the current task with its start time (from the start of the task) and how long it took. Tap a step to see what came back, and tap **Back to live** to follow along again.
- **Ask me before changes** hands every step that would change something (commands, edits, web actions, connected apps, helpers) to your own approval card first. Reading and searching still run on their own. It only asks where someone can answer; otherwise the step runs as usual.

## Use

The pane opens by itself when the session starts. To open it again, type `/glassbox`.

## Good to know

- It shows the session it runs in. It doesn't read other chats or other apps.
- "Why" is the last thing Claude wrote before the step. It is Claude's own words, not a readout of the model's internals.
- Clear empties the list. Nothing leaves the session.
