import assert from 'node:assert/strict';
import {createRumbleQualification} from './rumble-qualification.mjs';
const id='10000000000000001', role='10000000000000002', giveaway='10000000000000003', user='10000000000000004';
let time=Date.parse('2026-12-07T10:00:00+08:00'), count=5, adds=0, removes=0;
const roles=new Set([giveaway]), ledger=new Map();
const member={manageable:true,user:{bot:false},roles:{cache:{has:id=>roles.has(id)},add:async id=>{roles.add(id);adds++;},remove:async id=>{roles.delete(id);removes++;}}};
const guild={roles:{fetch:async()=>({position:1})},members:{me:{permissions:{has:()=>true},roles:{highest:{position:2}}},fetch:async()=>member}};
const sql=async (parts,...v)=>{
  const q=parts.join('?');
  if(q.startsWith('CREATE TABLE')) return [];
  if(q.startsWith('SELECT user_id,activity_day')) return [...ledger].filter(([,day])=>day<v[1]).map(([user_id,activity_day])=>({user_id,activity_day}));
  if(q.startsWith('SELECT activity_day')) return ledger.has(v[1])?[{activity_day:ledger.get(v[1])}]:[];
  if(q.startsWith('INSERT')) {ledger.set(v[1],v[2]);return [];}
  if(q.startsWith('DELETE')) {if(ledger.get(v[1])===v[2]) ledger.delete(v[1]);return [];}
  throw Error(q);
};
const q=createRumbleQualification({guildId:id,roleId:role,giveawayRoleId:giveaway,categoryId:id,client:{guilds:{fetch:async()=>guild}},sql,now:()=>time,collect:async ({threshold})=>count>=threshold?[user]:[]});
await q.initialize(); await q.tick(); assert.equal(adds,0,'five messages are insufficient');
count=6; await q.tick(); await q.tick(); assert.equal(adds,1,'six messages grant only once');
time=Date.parse('2026-12-08T09:00:00+08:00'); await q.tick(); assert.equal(removes,1); assert(roles.has(giveaway),'Giveaway role stays untouched');
await q.tick(); assert.equal(adds,1,'no grant in the 09:00 hour');
count=5; time=Date.parse('2026-12-08T10:00:00+08:00'); await q.tick(); assert.equal(adds,1,'new day requires a fresh threshold');
count=6; await q.tick(); assert.equal(adds,2);
assert.throws(()=>createRumbleQualification({guildId:id,roleId:giveaway,giveawayRoleId:giveaway,categoryId:id}),/RUMBLE_CONFIGURATION_INVALID/);
console.log('Rumble qualification isolated tests passed');
