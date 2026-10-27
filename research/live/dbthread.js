const { DatabaseSync } = require('node:sqlite'); const H = process.env.USERPROFILE + '/.codex/'; const id = process.argv[2];
const st = new DatabaseSync(H + 'state_5.sqlite', { readOnly: true });
const t = st.prepare('select id, source, history_mode, agent_nickname, agent_role, model, reasoning_effort, rollout_path from threads where id = ? or source like ?').all(id, `%${id}%`);
console.log('threads:', t.map((r) => ({ ...r, rollout_path: r.rollout_path.split(/[\/]/).pop() })));
console.log('edges:', st.prepare('select * from thread_spawn_edges where parent_thread_id = ?').all(id).map((r) => ({ ...r })));
const hi = new DatabaseSync(H + 'thread_history_1.sqlite', { readOnly: true });
for (const th of t) {
  const items = hi.prepare('select item_type, rollout_ordinal, created_at_ms, started_at_ms, completed_at_ms, length(item_json) n from thread_items where thread_id = ? order by rollout_ordinal').all(th.id);
  console.log('\n' + th.id.slice(-6), items.length, 'items');
  const t0 = items.length ? items[0].created_at_ms : 0;
  for (const i of items) console.log(' ', i.rollout_ordinal, i.item_type.padEnd(20), 'created+' + (i.created_at_ms - t0), 'start', i.started_at_ms ? i.started_at_ms - t0 : '-', 'end', i.completed_at_ms ? i.completed_at_ms - t0 : '-', i.n + 'B');
  console.log(' turns:', hi.prepare('select status, started_at, completed_at, duration_ms from thread_turns where thread_id = ?').all(th.id).map((r) => ({ ...r })));
}
