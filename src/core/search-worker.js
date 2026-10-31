'use strict';
const { Core } = require('./index');
const { searchRecords } = require('./search');
function run() {
  process.once('message', async (request) => {
    let core;
    try {
      core = new Core({ ...request.roots, cacheFile: null, cacheDir: null, watch: false });
      core.runs = new Map(request.descriptors);
      const page = await searchRecords(core, new URLSearchParams(request.params), { list: request.list });
      if (process.connected) process.send({ page });
    } catch (err) {
      if (process.connected) process.send({ error: err.userFacing ? err.message : 'Search could not read the local records.', userFacing: true });
    } finally { if (core) core.stop(); if (process.connected) process.disconnect(); }
  });
}
module.exports = { run };
