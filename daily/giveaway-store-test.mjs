import assert from 'node:assert/strict';
import {prepareGiveaway,freezeAndDrawGiveaway} from './giveaway-store.mjs';

const day='2026-12-14';let event,drawWrites=0;
const users=['10000000000000001','10000000000000002','10000000000000003'];
const sql=async (strings,...v)=>{
  const q=strings.join('?').replace(/\s+/g,' ').trim();
  if(q.startsWith('INSERT INTO daily_owned_giveaways')) {event ||= {day:v[0],seed:v[1],commitment:v[2],state:'open',message_id:'10000000000000004',result:null};return [];}
  if(q.startsWith('SELECT * FROM daily_owned_giveaways')) return event?[event]:[];
  if(q.startsWith("UPDATE daily_owned_giveaways SET state='frozen'")) {if(event?.message_id) event.state='frozen';return [];}
  if(q.startsWith('SELECT e.user_id')) return users.map(user_id=>({user_id}));
  if(q.startsWith("UPDATE daily_owned_giveaways SET state='drawn'")) {event={...event,state:'drawn',result:JSON.parse(v[0])};drawWrites++;return [event];}
  throw Error(`unexpected query ${q}`);
};
const before=await prepareGiveaway(sql,day), seed=before.seed,commitment=before.commitment;
const after=await prepareGiveaway(sql,day);
assert.equal(after.seed,seed,'restart preserves the precommitted seed');
assert.equal(after.commitment,commitment);
const first=await freezeAndDrawGiveaway(sql,day);
assert.equal(first.result.candidates.length,3);
assert.equal(first.result.winners.length,2);
assert.equal(first.result.commitment,commitment);
const repeated=await freezeAndDrawGiveaway(sql,day);
assert.deepEqual(repeated.result,first.result);
assert.equal(drawWrites,1,'retries do not re-draw');
event={...event,state:'open',message_id:null,result:null};
await assert.rejects(freezeAndDrawGiveaway(sql,day),/NOT_READY/);
assert.equal(drawWrites,1,'unpublished events do not draw');
console.log('owned giveaway restart and draw persistence tests passed');
