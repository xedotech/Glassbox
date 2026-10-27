# Design references

## Chosen: C · Studio timeline (27 Oct 2026)

Picked for the rebuild because it puts the thing being made at the centre: the monitor shows the artifact at the playhead, with the thought just before each change beside it, and every agent has its own track underneath. That covers "watch it being painted, and why and when" directly. It also stays simple: each piece of information lives in exactly one place (bin, monitor, inspector, tracks). The other directions' best parts fit inside this frame without a second layout:
- **from A:** agents as characters. Each track header carries the agent's mark, name, role, model and a live "doing now" line, and handoffs are drawn between tracks.
- **from B:** a readable story. The inspector has a Story tab that lists, in order, what each agent thought and then did, with the evidence inline.

The shared icon and agent language (`Language.dc.html`) applies unchanged.

Three directions for the rebuilt Glassbox, all showing the same live run: a lead agent and three helpers building a launch page for "Tidepool", a made-up notes app. A fourth board holds the shared icon and agent language. The person picks one direction; the icon language applies to whichever is picked.

The `.dc.html` files are design-canvas source: ordinary HTML with inline styles inside an `<x-dc>` wrapper. Read them for exact colours, type, spacing and layout. They are mockups (static, sample content), not app code. The person can also export each board as an image from the design page and drop the PNGs into this folder.

| File | Direction | In one line |
|---|---|---|
| `Main.dc.html` | **A · Mission control** | A dark command centre. The agents are live nodes on a map, with lines for handoffs and the work they are making docked beside them. A "why" chain sits on the right and a multi-track timeline runs along the bottom. |
| `Feed.dc.html` | **B · Evidence feed** | Light and editorial. Each agent posts as it works, and every post carries its proof (research map, image prompt → final, a strip of versions). A live browser preview and a model-call chart sit on the right. |
| `Studio.dc.html` | **C · Studio timeline** | A video editor for agent work: a bin of things being made, a big monitor showing the selected thing at the playhead (before / after / overlay), an inspector with the thought and the code change, and tracks for you, thoughts, each agent, model calls and file versions. |
| `Language.dc.html` | Shared | Step-kind icons (24 px grid, 1.7 px stroke, round ends), agent marks (hexagon = lead, then triangle, circle, square, diamond… solid fills in assigned colours), five states, and "things being made are always shown as versions". |

## Tokens

**A · Mission control**
- Fonts: Geist, Geist Mono
- Ground `#090B0E` with a 22 px dot grid (`#1C232C`); panels `#0C0F13` / `#10151B`; lines `#1F2730` / `#2A3440`
- Text `#E7EDF2`, muted `#8D99A6`
- Agents: lead `#F5B54A`, helpers `#45C8EE`, `#F07AB8`, `#9BDB4D`, `#B48CFF`
- Primary button: amber on near-black text

**B · Evidence feed**
- Fonts: Bricolage Grotesque (display), Hanken Grotesk (UI), IBM Plex Mono
- Ground `#F4F3EF`, side panels `#FAFAF7`, cards `#FFFFFF`, lines `#E4E2DB`
- Ink `#121316` / `#4B4F57` / `#6E727A`
- Accent `#2B54F0`
- Agents: `#D99A2B`, `#1C9CC7`, `#D9468F`, `#4E9A1E`
- The live card gets a 2 px ink border

**C · Studio timeline**
- Fonts: Archivo (condensed for the wordmark), JetBrains Mono
- Ground `#141414`, panels `#181818` / `#1B1B1B`, monitor `#0F0F0F`, lines `#2C2C2C`
- Text `#EDEDED` / `#A0A0A0`
- Playhead and primary `#FF6A2B`
- Thoughts track `#2B2640` / `#B9AEFF`
- Agents: `#E8A33D`, `#3CB4DC`, `#E06AA6`, `#8CC63F`

In all three, the artwork the agent is making keeps its own colours. The UI never tints it.

Ship the fonts inside the app (as `src/main.js` already does for the current fonts): no font downloads at runtime.
