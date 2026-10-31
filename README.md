# Glassbox

See and steer what your AI agents are doing, live.

Glassbox turns a Claude Code, Codex or Claude app session into something you can watch: what the agent was thinking, every command and edit, and any experiment it runs, laid out as a story with a timeline above it. You can make it stop and ask you before commands or edits, pause it, step it one action at a time, block a step with a note, send it a message, and have your own AI explain any moment and fact-check what the agent said against what it actually ran.

## Run it (Windows 10/11, 64-bit)

1. Double-click **Glassbox.exe**. Nothing to install.
2. Windows may say "Windows protected your PC" because the app isn't code-signed yet. Click **More info → Run anyway**.
3. Glassbox opens in its own window (it uses the Microsoft Edge that comes with Windows, in app mode). Closing the window quits Glassbox.

Open **Demo — watch an agent run an experiment** (under *Try it* in the sessions list) to try everything before using a real agent.

## Sign in

Click **Claude** or **ChatGPT** at the top right.

- **Claude** uses Claude Code with your Claude Pro, Max, Team or Enterprise plan.
- **ChatGPT** uses Codex with your ChatGPT plan.

Sign-in happens in the official Claude Code and Codex tools, in a terminal window, exactly as if you ran `claude auth login` or `codex login` yourself. Glassbox never sees your password or tokens; it only asks those tools whether you're signed in. If a tool isn't installed, the Install button runs the official installer in a terminal.

## What shows up

- Every **Claude Code** session on this computer (terminal, VS Code, the desktop app's Code tab), read from `%USERPROFILE%\.claude\projects`.
- Every **Codex** session, read from `%USERPROFILE%\.codex\sessions`.
- **Claude desktop app tasks** (the ones that work in a folder on your PC), read from the app's own folder in `%APPDATA%\Claude`.
- Ordinary **claude.ai or chatgpt.com chats** live on those websites, not on your PC, so they can't appear here.

## Workspace preview (31 October 2026)

The current source replaces the Studio interface with a focused workspace:

- **All work**, **Live activity**, and **Needs you** in the sidebar.
- **New task**: describe the work, choose Codex or Claude, and choose a folder. Drafts are saved locally; permissions start at Ask before changes.
- A task opens on **Overview**. **Activity**, **Results**, **Research**, **Plan**, and **Model calls** give each part of the work its own space.
- Open a result to review its versions. Select an action for its evidence. Open **Timeline** when you want to replay the session.
- **Settings & connections** separates appearance, account status, and control setup.

See [the redesign and validation notes](docs/WORKSPACE_REDESIGN.md). This is a review preview; the installed copy is not automatically replaced.

The [second refinement](docs/WORKSPACE_V2.md) adds a compact dashboard, pins, local task names and notes, Ctrl+K navigation, activity/result filters, selected-version downloads, session reports, and cached session summaries.

## Earlier 0.2 interface notes

One window, three columns: **sessions** on the left, the **story** in the middle, **details** on the right (only when you ask for them).

- **The header** says what the agent was asked, where, how many steps and how many failed. **Story / Files** switch the view; the agent picker appears when it used helper agents.
- **The timeline** (top): one row per agent. Each block is one step: where it sits is when it happened, its width is how long it took, its colour is the kind (yellow command, green edit, blue read, violet web, pink helper). Diamonds are thoughts. Long idle gaps are squeezed so bursts of work stay readable. Hover a block to see what it was; click it to jump the story there.
- **The story**: what it thought, then what it did, one short row per step. Rows open by themselves when something is running, failed, or waiting for you; click any row to open it, or **All details** for the full record in the side panel.
- **Files** shows every file it touched, grouped by folder; click one to see only the steps that touched it.
- **Replay** plays the whole session back (4× to 32×, or press Space).
- When the agent says it is comparing two things, Glassbox lays out both arms, what it says it keeps the same, and charts the numbers from its output.

### It makes room for itself

- **The timeline folds into a thin strip** while you scroll back through the story, and opens again when you're back at the latest step. Press **T** or the arrow to fold or open it yourself.
- **The columns size themselves to the window.** On a narrower window, opening the details panel moves the sessions list aside (the button at the top left brings it back); on a small one, panels float over the story instead of squeezing it. Drag an edge to set your own width; double-click it to go back to automatic.
- **Long sessions stay short.** When you've asked the agent several things, each earlier request folds into one line (what you asked, how many steps, what it answered). Click it to open it again.
- **Long thinking is trimmed** to a few lines with **Show all**.
- **The story follows the agent** while it works, and stays where you are if you scroll up to read; **Jump to live** brings you back.

### Appearance

The palette button (top right) sets the theme (match Windows, light or dark), accent colour, text size, spacing, the agent's thinking font, the timeline height, how much each step shows, whether clicking a step opens the details panel, and motion. Choices are saved.

Keys: **[** sessions · **]** details · **T** timeline · **Space** replay · **/** search · **Esc** close or go back to live.

## Steer (Claude Code)

Turn on **Live control** (top right). It adds Glassbox's hooks to `%USERPROFILE%\.claude\settings.json` using Claude Code's official HTTP hooks; a backup is saved first as `settings.json.before-glassbox`, and turning it off removes only Glassbox's entries. Start or restart a Claude Code session to pick it up. When Glassbox is closed, the hooks do nothing.

With Live control on, the bar at the bottom of a live session lets you:

- **Ask me first**: pick commands, file edits, web access or every step, and it stops and asks you before each one.
- **Pause**: it stops before its next step. **Step once** lets exactly one step through.
- **Allow / Block** a step it's waiting on, with an optional note it reads.
- **Message it**: at its next step, or **stop it and redirect**.
- **Answer permission prompts in Glassbox** (Settings) instead of in the terminal.

Agents you start with **New agent** are always controllable and ask you here before changing files or running commands (unless you pick a looser approval mode). You can send follow-ups when they finish.

Codex sessions and Claude app tasks can be watched but not paused: Codex has no live hooks, and app tasks run in their own sandbox.

## Explain & fact-check

On any thought or step, **Explain & fact-check** asks your own Claude (or Codex) to turn that moment into plain words (the goal, the pieces being compared, what's kept the same, what's measured) and to check each claim the agent made against the commands it actually ran and their output. **Ask about this step** answers free-form questions the same way. These run through your signed-in tool with no file or command access.

## Good to know

- The "thinking" you see is the agent's own written summary of its reasoning, as saved in its log. It is not a readout of the model's internals, and it isn't always a faithful account of what the model computed, which is why the fact-check compares it with what was actually run.
- Glassbox listens only on 127.0.0.1 and uploads nothing itself. Its settings and log are in `%LOCALAPPDATA%\Glassbox`.
- To quit without closing the window: Settings → Quit Glassbox.

## Build from source

Needs Node.js 22.23.4 (the Windows runtime is fetched from nodejs.org for the same version and checked against its published SHA-256).

```
npm install
npm start            # run from source on any OS (opens Chrome/Edge in app mode)
node build/build.js  # makes dist/Glassbox.exe
```
