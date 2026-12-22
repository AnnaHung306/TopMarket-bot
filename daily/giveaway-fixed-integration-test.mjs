import assert from 'node:assert/strict';
import {createMemberGiveawayQualification} from './giveaway-members.mjs';
import {eventTimes} from './time.mjs';

const guildId='10000000000000001',roleId='10000000000000002',boatId='10000000000000003',channelId='10000000000000004',categoryId='10000000000000005',a='10000000000000006',b='10000000000000007';
let time=eventTimes('2026-11-30','giveaway').start-3600000, row, scans=0;
let warnings=[], enoughNewMessages=false;
const held=new Set([a,b]),logs=[];
const makeMember=id=>({id,user:{bot:false},manageable:true,roles:{cache:{has:role=>role===roleId&&held.has(id),keys:()=>[...(held.has(id)?[roleId]:[])].values()},remove:async()=>{logs.push(`remove:${id}`);held.delete(id);},add:async()=>{logs.push(`add:${id}`);held.add(id);}}});
const members=new Map([[a,makeMember(a)],[b,makeMember(b)]]);
const messageId='10000000000000008';
const guild={id:guildId,channels:{fetch:async()=>({guildId,messages:{fetch:async()=>({id:messageId,channelId,author:{id:boatId},content:'🎊 **GIVEAWAY ENDED** 🎊',embeds:[{footer:{text:'Ended at'},timestamp:'2026-11-28T01:00:00Z',description:'No one entered the giveaway!'}],components:[{components:[{customId:'giveaway_message',disabled:true}]}]})}})},roles:{fetch:async()=>({position:1})},members:{me:{permissions:{has:()=>true},roles:{highest:{position:2}}},fetch:async options=>options.user?members.get(options.user):members,list:async({after})=>after?new Map():members},fetch:async()=>({memberCount:2})};
const sql=async (parts,...v)=>{
  const q=parts.join('?');
  if(q.startsWith('SELECT day,action_user_id,action_started_at FROM daily_giveaway_fixed_role_resets')) return row?.action_pending?[{day:'2026-11-30'}]:[];
  if(q.startsWith('SELECT owner_id')) return row?[row]:[];
  if(q.startsWith('SELECT channel_id,message_id')) return [{channel_id:channelId,message_id:messageId}];
  if(q.startsWith('INSERT INTO daily_giveaway_fixed_role_resets')) {row={owner_id:v[1],completed_at:null,lock_version:v[2]};return [{owner_id:v[1]}];}
  if(q.includes('SET action_pending=true')) {row.action_pending=true;return [{owner_id:row.owner_id}];}
  if(q.includes('SET action_pending=false')) {row.action_pending=false;return [{owner_id:row.owner_id}];}
  if(q.startsWith('UPDATE daily_giveaway_fixed_role_resets')) {row.completed_at='done';return [{owner_id:row.owner_id}];}
  if(q.startsWith('SELECT user_id,warned_at')) return warnings;
  if(q.startsWith('SELECT user_id,activity_day')||q.startsWith('SELECT 1 FROM daily_disqualifications')||q.startsWith('SELECT 1 FROM daily_owned_giveaway_entries')||q.startsWith('INSERT INTO daily_giveaway_member_role_grants')) return [];
  throw Error(`unexpected query ${q}`);
};
const service=createMemberGiveawayQualification({guildId,roleId,boatId,channelId,categoryId,client:{guilds:{fetch:async()=>guild}},sql,now:()=>time,fixedResetFrom:'2026-11-30',collect:async()=>{scans++;return [a];}});
await service.tick();assert.deepEqual([...held],[]);assert.equal(scans,0,'09:00-10:00 does not count');
time+=3600000;await service.tick();assert.deepEqual([...held],[a]);assert.equal(scans,1);
await service.tick();assert.deepEqual([...held],[a]);assert.equal(logs.filter(x=>x.startsWith('remove:')).length,2,'same day never resets twice');
row=undefined;time=eventTimes('2026-11-30','giveaway').start-3600000;held.clear();held.add(a);held.add(b);
const owned=createMemberGiveawayQualification({guildId,roleId,channelId,categoryId,client:{guilds:{fetch:async()=>guild}},sql,now:()=>time,fixedResetFrom:'2026-11-30',ownedFrom:'2026-11-30',transitionConfirmed:'2026-11-30',ownedResetLock:async({run})=>run(async()=>{}),
  collect:async({startByUser})=>{
    if(!warnings.length) return [a];
    assert.equal(startByUser.get(a),warnings[0].warned_at.getTime()+1);
    return enoughNewMessages ? [a,b] : [b];
  },
});
await owned.tick();assert.equal(held.size,0,'owned reset works without a Boat identity');
time+=3600000;await owned.tick();assert.deepEqual([...held],[a],'owned eligibility is granted without a Boat identity');
time+=3000;
warnings=[{user_id:a,warned_at:new Date(time-1000)}];
await owned.tick();
assert.deepEqual([...held],[b],'the scan retries removal after a warning while granting unrelated members');
enoughNewMessages=true;
await owned.tick();
assert.deepEqual([...held],[b,a],'the warned member can earn the same role back');
console.log('fixed role reset and same-day requalification passed');
