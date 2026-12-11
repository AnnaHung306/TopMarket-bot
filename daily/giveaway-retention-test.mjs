import assert from 'node:assert/strict';
import {pruneOwnedGiveaways} from './giveaway-store.mjs';

const sql=(strings,...values)=>({text:strings.join('?'),values});
let queries;
sql.transaction=async statements=>{queries=statements;};
assert.equal(await pruneOwnedGiveaways(sql,Date.parse('2027-01-15T10:00:00+08:00')),'2026-12-15');
assert.equal(queries.length,3);
for (const query of queries) {
  assert.match(query.text,/state='drawn'/);
  assert.match(query.text,/result_message_id IS NOT NULL/);
  assert.match(query.text,/mod_message_id IS NOT NULL/);
  assert.deepEqual(query.values,['2026-12-15']);
}
await assert.rejects(pruneOwnedGiveaways({},Date.now()),/RETENTION_INVALID/);
console.log('giveaway retention cutoff and unfinished-event protection passed');
