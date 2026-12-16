import assert from 'node:assert/strict';
import {resetFixedGiveawayRole,giveawayResetDay} from './giveaway-fixed-reset.mjs';
import {eventTimes} from './time.mjs';

const roleId='10000000000000001',ownerId='11111111-1111-1111-1111-111111111111',otherOwner='22222222-2222-2222-2222-222222222222';
const round=eventTimes('2026-11-27','giveaway');
assert.equal(giveawayResetDay(round.end-1),'2026-11-27');
assert.equal(giveawayResetDay(round.end),'2026-11-28');
let time=round.end, row, removes=0, size=2, memberCount=2, confirmed=true, registered=true;
const boatId='10000000000000003',channelId='10000000000000004',messageId='10000000000000005';
const members=[{id:'10000000000000011',manageable:true,roles:{cache:{has:id=>id===roleId,keys:()=>[roleId].values()},remove:async()=>{removes++;}}},{id:'10000000000000012',manageable:true,roles:{cache:{has:()=>false,keys:()=>[].values()}}}];
const guild={id:'guild',channels:{fetch:async()=>({guildId:'guild',messages:{fetch:async()=>({id:messageId,channelId,author:{id:boatId},content:confirmed?'🎊 **GIVEAWAY ENDED** 🎊':'open',embeds:[{footer:{text:'Ended at'},timestamp:'2026-11-28T01:00:00Z',description:'No one entered the giveaway!'}],components:[{components:[{customId:'giveaway_message',disabled:true}]}]})}})},roles:{fetch:async()=>({position:1})},members:{me:{permissions:{has:()=>true},roles:{highest:{position:2}}},list:async({after})=>size!==2?new Map([[members[0].id,members[0]]]):after?new Map():new Map(members.map(m=>[m.id,m]))},fetch:async()=>({memberCount})};
const sql=async (parts,...values)=>{
  const q=parts.join('?');
  if(q.startsWith('SELECT day,action_user_id,action_started_at FROM daily_giveaway_fixed_role_resets')) return row?.action_pending?[{day:'2026-11-28',action_user_id:row.action_user_id}]:[];
  if(q.startsWith('SELECT owner_id')) return row?[row]:[];
  if(q.startsWith('SELECT channel_id,message_id')) return registered?[{channel_id:channelId,message_id:messageId}]:[];
  if(q.startsWith('INSERT INTO daily_giveaway_fixed_role_resets')) {
    if(row && row.owner_id!==values[1] && !(row.lock_version===1&&values[2]===1)) return [];
    row={owner_id:values[1],completed_at:null,lock_version:values[2]};return [{owner_id:values[1]}];
  }
  if(q.includes('SET action_pending=true')) {row.action_pending=true;row.action_user_id=values[0];return [{owner_id:row.owner_id}];}
  if(q.includes('SET action_pending=false')) {row.action_pending=false;row.action_user_id=null;return [{owner_id:row.owner_id}];}
  if(q.startsWith('UPDATE daily_giveaway_fixed_role_resets')) {row.completed_at='done';return [{owner_id:row.owner_id}];}
  throw Error(q);
};
const args={guild,sql,roleId,enabledFrom:'2026-11-28',ownerId,boatId,channelId,now:()=>time};
registered=false;
await assert.rejects(resetFixedGiveawayRole(args),/PRIOR_DRAW_UNCONFIRMED/);
assert.equal(removes,0,'missing registration never removes eligibility');
registered=true;confirmed=false;
await assert.rejects(resetFixedGiveawayRole(args),/PRIOR_DRAW_UNCONFIRMED/);
assert.equal(removes,0,'active draw never removes eligibility');
confirmed=true;
assert.deepEqual(await resetFixedGiveawayRole(args),{day:'2026-11-28',active:true,removed:1});
await resetFixedGiveawayRole(args);assert.equal(removes,1,'never reset twice after new grants');
row=undefined;size=1;
await assert.rejects(resetFixedGiveawayRole(args),/DAILY_MEMBER_SCAN_INCOMPLETE/);
assert.equal(removes,1,'incomplete member list must not remove any role');
size=2;members[0].manageable=false;
await assert.rejects(resetFixedGiveawayRole(args),/HOLDER_NOT_MANAGEABLE/);
assert.equal(removes,1,'unmanageable holder blocks before any removal');
members[0].manageable=true;row={owner_id:otherOwner,completed_at:null};
await assert.rejects(resetFixedGiveawayRole(args),/RESET_NEEDS_REVIEW/);
assert.equal(removes,1,'another instance pending reset cannot race');
time=round.end-1;row=undefined;
assert.deepEqual(await resetFixedGiveawayRole(args),{day:'2026-11-27',active:false});
assert.equal(removes,1,'activation date protects the existing activity');
time=round.end;row=undefined;registered=false;
await assert.rejects(resetFixedGiveawayRole({...args,ownedFrom:'2026-11-28'}),/TRANSITION_NOT_CONFIRMED/);
assert.equal(removes,1,'unconfirmed transition never removes old roles');
const ownedResetLock=async({run})=>run(async()=>{});
await resetFixedGiveawayRole({...args,ownedFrom:'2026-11-28',transitionConfirmed:'2026-11-28',ownedResetLock});
assert.equal(removes,2,'owned giveaway resets without depending on an external draw');
row={owner_id:otherOwner,completed_at:null,lock_version:1};
await resetFixedGiveawayRole({...args,ownedFrom:'2026-11-28',transitionConfirmed:'2026-11-28',ownedResetLock});
assert.equal(row.owner_id,ownerId,'a lock-protected incomplete reset is reclaimed');
row={owner_id:otherOwner,completed_at:null,lock_version:0};
await assert.rejects(resetFixedGiveawayRole({...args,ownedFrom:'2026-11-28',transitionConfirmed:'2026-11-28',ownedResetLock}),/RESET_NEEDS_REVIEW/);
row=undefined;
members[1].roles.cache.has=id=>id===roleId;
members[1].roles.cache.keys=()=>[roleId].values();
members[0].roles.remove=async()=>{removes++;time+=86400000;};
await assert.rejects(resetFixedGiveawayRole({...args,ownedFrom:'2026-11-28',transitionConfirmed:'2026-11-28',ownedResetLock}),/RESET_DAY_CHANGED/);
assert.equal(row.completed_at,null,'a reset crossing 09:00 cannot be marked complete');
// The reset SQL stub recognizes only its own reset ledger: any attempt to
// modify an activity entry or result would fail this test.
console.log('fixed-role reset, isolation and activation tests passed');
