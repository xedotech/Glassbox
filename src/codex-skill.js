'use strict';
// The Codex skill Glassbox adds (to $CODEX_HOME/skills/glassbox/SKILL.md) when the person turns
// on "Glassbox tools for Codex". It tells Codex when to use the tools from src/mcp.js.
module.exports = `---
name: glassbox
description: The person may be watching this run in Glassbox. Use the glassbox_note tool to say why before a non-obvious step or a change of plan, and glassbox_image (when it is available) for raster pictures they asked for.
---

# Glassbox

Glassbox shows the person what you are doing, step by step. It reads your session record, so
everything you do already appears there. These tools add what the record can't show.

## glassbox_note

Post one or two plain sentences saying **why**:

- before a step whose reason isn't obvious (deleting files, rewriting a module, a slow command);
- when you change your plan, and what made you change it;
- when you decide not to do something the person asked for, and why.

Don't narrate every step, and don't repeat what the step itself already says.

## glassbox_image

Only listed when the person turned it on in Glassbox. It uses their own OpenAI key, so each
call costs them a little. Use it for raster pictures they asked for (illustrations, photos,
textures). For diagrams, icons, logos and charts, write SVG or code instead: those can be
replayed version by version.

Give a clear prompt and, if the project has an images folder, a \`path\` inside it.
`;
