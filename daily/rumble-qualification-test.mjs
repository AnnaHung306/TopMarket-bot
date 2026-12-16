import assert from 'node:assert/strict';
import {createRumbleQualification} from './rumble-qualification.mjs';
const id='10000000000000001', role='10000000000000002', giveaway='10000000000000003', user='10000000000000004';
let time=Date.parse('2026-12-07T10:00:00+08:00'), count=4, adds=0, removes=0;
const roles=new Set([giveaway]), ledger=new Map(), resets=new Set();
const member={manageable:true,user:{bot:false},roles:{cache:{has:id=>roles.has(id)},add:async id=>{roles.add(id);adds++;},remove:async id=>{roles.delete(id);removes++;}}};
const guild={roles:{fetch:async()=>({position:1})},members:{me:{permissions:{has:()=>true},roles:{highest:{position:2}}},fetch:async()=>member}};
const sql=async (parts,...v)=>{
  const q=parts.join('?');
  if(q.startsWith('CREATE TABLE')) return [];
  if(q.startsWith('SELECT completed_at FROM daily_rumble_role_resets')) return resets.has(v[1])?[{completed_at:true}]:[];
  if(q.startsWith('INSERT INTO daily_rumble_role_resets')) {resets.add(v[1]);return [];}
  if(q.startsWith('SELECT user_id,activity_day')) return [...ledger].filter(([,day])=>day<v[1]).map(([user_id,activity_day])=>({user_id,activity_day}));
  if(q.startsWith('SELECT activity_day')) return ledger.has(v[1])?[{activity_day:ledger.get(v[1])}]:[];
  if(q.startsWith('INSERT')) {ledger.set(v[1],v[2]);return [];}
  if(q.startsWith('DELETE')) {if(ledger.get(v[1])===v[2]) ledger.delete(v[1]);return [];}
  throw Error(q);
};
const q=createRumbleQualification({guildId:id,roleId:role,giveawayRoleId:giveaway,categoryId:id,client:{guilds:{fetch:async()=>guild}},sql,now:()=>time,inventory:async()=>new Map([[user,member]]),collect:async ({threshold})=>count>=threshold?[user]:[]});
roles.add(role); // Existing role without a ledger entry from an older deployment.
await q.initialize(); await q.tick(); assert.equal(adds,0,'four minutes are insufficient');
assert.equal(removes,1,'an untracked old Rumble role is removed during reset');
assert(roles.has(giveaway),'reset preserves the unrelated Giveaway role');
count=5; await q.tick(); await q.tick(); assert.equal(adds,1,'five minutes grant only once');
time=Date.parse('2026-12-08T09:00:00+08:00'); await q.tick(); assert.equal(removes,2); assert(roles.has(giveaway),'Giveaway role stays untouched');
await q.tick(); assert.equal(adds,1,'no grant in the 09:00 hour');
count=4; time=Date.parse('2026-12-08T10:00:00+08:00'); await q.tick(); assert.equal(adds,1,'new day requires a fresh threshold');
count=5; await q.tick(); assert.equal(adds,2);
assert.throws(()=>createRumbleQualification({guildId:id,roleId:giveaway,giveawayRoleId:giveaway,categoryId:id}),/RUMBLE_CONFIGURATION_INVALID/);
console.log('Rumble qualification isolated tests passed');
