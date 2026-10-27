# Glassbox

The Glassbox pane beside the chat, in the same language as the Glassbox app.

- **The state** at the top: working, waiting for you, done, failed or blocked by you, and what is happening right now.
- **Who is working**: Claude and each helper it starts, with one colour each for the whole session. Helpers are named by the description they were given.
- **The timeline**: one lane per agent, one block per step on squeezed time (long pauses are shortened). Failed and blocked steps are outlined in red.
- **Things being made**: every file Claude writes or edits, with how many versions so far. SVG files and small pictures get a thumbnail drawn from the file itself; other files show their type.
- **Steps for this request**, each with its sign, start time and how long it took. Tap one to see its command or file, what Claude said just before it, and what came back.
- **Open in Glassbox** opens this session in the Glassbox app, with versions you can play, research, model calls and steering.
- **Ask me before changes** hands every step that would change something to your own approval card first. It only asks where someone can answer.

The plugin also connects Glassbox's MCP server (`glassbox_note`, and `glassbox_image` when you turn it on in Glassbox), so Claude can post a short "why" to the run. It expects Glassbox in its usual place, `%LOCALAPPDATA%\Programs\Glassbox\Glassbox.exe`.

## Use

The pane opens by itself when a session starts. To open it again, type `/glassbox`.

## Good to know

- It shows the session it runs in. It doesn't read other chats.
- "Said just before" is the last thing Claude wrote before the step: Claude's own words, not a readout of the model's internals.
- Nothing leaves your computer.
