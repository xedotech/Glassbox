'use strict';
// One program, three jobs: the app (default), the hook command agents run
// (--glassbox-hook), and the MCP server agents can talk to (--mcp).
if (process.argv.includes('--search-worker')) require('./core/search-worker').run();
else if (process.argv.includes('--glassbox-hook')) require('./hook-shim').run();
else if (process.argv.includes('--mcp')) require('./mcp').run();
else require('./main').run();
