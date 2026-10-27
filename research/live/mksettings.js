const ev = ["SessionStart","Setup","UserPromptSubmit","UserPromptExpansion","PreToolUse","PermissionRequest","PermissionDenied","PostToolUse","PostToolUseFailure","PostToolBatch","Notification","MessageDisplay","SubagentStart","SubagentStop","TaskCreated","TaskCompleted","Stop","StopFailure","TeammateIdle","InstructionsLoaded","ConfigChange","CwdChanged","DirectoryAdded","FileChanged","WorktreeCreate","WorktreeRemove","PreCompact","PostCompact","PreModelSwitch","PostModelSwitch","Elicitation","ElicitationResult","SessionEnd"];
const hl = __dirname.split(require('path').sep).join('/') + '/hooklog.js';
const hooks = {};
for (const e of ev) hooks[e] = [{ hooks: [{ type: 'command', command: `node "${hl}" claude ${e}`, timeout: 10 }] }];
require('fs').writeFileSync(__dirname + '/claude-probe-settings.json', JSON.stringify({ hooks }, null, 1));
console.log(ev.length, 'events ->', hl);
