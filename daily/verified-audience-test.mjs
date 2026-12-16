import assert from 'node:assert/strict';
import {Collection,PermissionFlagsBits} from 'discord.js';
import {assertUnverifiedCannotView,stableMemberInventory} from './verified-audience.mjs';

const unverified='unverified',verified='verified';
const member=(id,roles)=>({id,roles:{cache:new Set(roles)}});
const safe=member('1',[unverified]),normal=member('2',[]);
let visible=false;
const channel={permissionsFor:m=>({has:permission=>{assert.equal(permission,PermissionFlagsBits.ViewChannel);return m.id===safe.id && visible;}})};
const pageOf=(members,after,limit=1000)=>new Collection(members.filter(m=>!after||BigInt(m.id)>BigInt(after)).slice(0,limit).map(m=>[m.id,m]));
const guild={memberCount:999,members:{list:async({after})=>pageOf([safe,normal],after)}};
await assertUnverifiedCannotView({guild,channel,unverifiedRoleId:unverified});
visible=true;
await assert.rejects(assertUnverifiedCannotView({guild,channel,unverifiedRoleId:unverified}),/DAILY_UNVERIFIED_MEMBER_CAN_VIEW/);
visible=false;
guild.members.list=async()=>{throw Error('MISSING_PRIVILEGED_INTENT');};
await assert.rejects(assertUnverifiedCannotView({guild,channel,unverifiedRoleId:unverified}),/MISSING_PRIVILEGED_INTENT/);

// Fetch until an empty page, including after short pages; never rely on the
// order of members within a page when choosing the next cursor.
const all=Array.from({length:2646},(_,i)=>member(String(i+10000),[]));
const cursors=[];
const large={memberCount:2648,members:{list:async({after})=>{
  cursors.push(after||null);
  return new Collection([...pageOf(all,after).entries()].reverse());
}}};
await assertUnverifiedCannotView({guild:large,channel,unverifiedRoleId:unverified});
assert.deepEqual(cursors,[null,'10999','11999','12645',null,'10999','11999','12645']);
all[2645]=member('12645',[unverified]);
const lastPageChannel={permissionsFor:m=>({has:()=>m.id==='12645'})};
await assert.rejects(assertUnverifiedCannotView({guild:large,channel:lastPageChannel,unverifiedRoleId:unverified}),/DAILY_UNVERIFIED_MEMBER_CAN_VIEW/);
all[2645]=member('12645',[]);
const interrupted={memberCount:2646,members:{list:async({after})=>{if(after)throw Error('CONNECTION_LOST');return pageOf(all,after);}}};
await assert.rejects(assertUnverifiedCannotView({guild:interrupted,channel,unverifiedRoleId:unverified}),/CONNECTION_LOST/);
const short={memberCount:3,members:{list:async({after})=>pageOf([member('11',[]),member('12',[]),member('13',[])],after,1)}};
await assertUnverifiedCannotView({guild:short,channel,unverifiedRoleId:unverified});
const duplicate={memberCount:2,members:{list:async()=>new Collection([[normal.id,normal]])}};
await assert.rejects(assertUnverifiedCannotView({guild:duplicate,channel,unverifiedRoleId:unverified}),/DAILY_MEMBER_SCAN_INCOMPLETE/);

// Member IDs and the permissions relevant to this check must agree.
let walk=0,current=[];
const changing={memberCount:2,members:{list:async({after})=>{
  if(!after) {walk++;current=walk===1?[normal]:[safe,normal];}
  return pageOf(current,after);
}}};
await assertUnverifiedCannotView({guild:changing,channel,unverifiedRoleId:unverified});
assert.equal(walk,4,'unstable inventory triggers a fresh pair of complete scans');
walk=0;
changing.members.list=async({after})=>{
  if(!after) {walk++;current=walk%2?[normal]:[safe,normal];}
  return pageOf(current,after);
};
await assert.rejects(assertUnverifiedCannotView({guild:changing,channel,unverifiedRoleId:unverified}),/DAILY_MEMBER_SCAN_INCOMPLETE/);
assert.equal(walk,4,'continually changing member lists fail closed');
walk=0;
changing.members.list=async({after})=>{
  if(!after) {walk++;current=walk%2?[member('11',[])]:[member('12',[])];}
  return pageOf(current,after);
};
await assert.rejects(assertUnverifiedCannotView({guild:changing,channel,unverifiedRoleId:unverified}),/DAILY_MEMBER_SCAN_INCOMPLETE/);
assert.equal(walk,4,'equal totals with different users are not accepted');
walk=0;
const mutable=member('2',[]);
changing.members.list=async({after})=>{
  if(!after) {walk++;mutable.roles.cache=walk%2?new Set():new Set([unverified]);}
  return pageOf([mutable],after);
};
await assert.rejects(assertUnverifiedCannotView({guild:changing,channel,unverifiedRoleId:unverified}),/DAILY_MEMBER_SCAN_INCOMPLETE/);
assert.equal(walk,4,'role changes are detected even if member counts match');

walk=0;
changing.members.list=async({after})=>{
  if(!after) {
    walk++;
    current=[member('1',[unverified,`xp-${walk}`]),member('2',[verified,`xp-${walk}`])];
  }
  return pageOf(current,after);
};
await assertUnverifiedCannotView({guild:changing,channel,unverifiedRoleId:unverified,verifiedRoleId:verified});
assert.equal(walk,2,'experience roles with no effect on access do not restart the scan');
const xpCanView={permissionsFor:m=>({has:()=>m.roles.cache.has('xp-4')||m.roles.cache.has('xp-6')})};
await assert.rejects(assertUnverifiedCannotView({guild:changing,channel:xpCanView,unverifiedRoleId:unverified,verifiedRoleId:verified}),/DAILY_MEMBER_SCAN_INCOMPLETE/);
assert.equal(walk,6,'roles that alter Unverified access are still checked');

walk=0;
const roleKey=m=>m.roles.cache.has('activity-role');
await stableMemberInventory(changing,roleKey);
assert.equal(walk,2,'experience roles do not interrupt eligibility-role resets');
walk=0;
changing.members.list=async({after})=>{
  if(!after) current=[member('1',++walk%2?[]:['activity-role'])];
  return pageOf(current,after);
};
await assert.rejects(stableMemberInventory(changing,roleKey),/DAILY_MEMBER_SCAN_INCOMPLETE/);

// Only an overlapping verified/unverified role is removed, followed by a
// fresh check; failed reconciliation never authorizes the channel.
const removed=[];
const overlap={id:'3',roles:{cache:new Map([[verified,{}],[unverified,{}]]),remove:async id=>removed.push(id)}};
const remaining={id:'3',roles:{cache:new Map([[verified,{}]])}};
let fetchCount=0;
const overlapGuild={memberCount:1,members:{list:async({after})=>pageOf([overlap],after),fetch:async({user,force})=>{assert.equal(user,overlap.id);assert.equal(force,true);return ++fetchCount%2?overlap:remaining;}}};
await assertUnverifiedCannotView({guild:overlapGuild,channel,unverifiedRoleId:unverified,verifiedRoleId:verified});
assert.deepEqual(removed,[unverified]);
overlapGuild.members.fetch=async()=>overlap;
await assert.rejects(assertUnverifiedCannotView({guild:overlapGuild,channel,unverifiedRoleId:unverified,verifiedRoleId:verified}),/DAILY_UNVERIFIED_ROLE_RECONCILIATION_FAILED/);
overlap.roles.remove=async()=>{throw Error('missing permission');};
await assert.rejects(assertUnverifiedCannotView({guild:overlapGuild,channel,unverifiedRoleId:unverified,verifiedRoleId:verified}),/DAILY_UNVERIFIED_ROLE_RECONCILIATION_FAILED/);
let restored=false,step=0;
overlap.roles.remove=async()=>{};
const changed={id:overlap.id,roles:{cache:new Map(),add:async id=>{assert.equal(id,unverified);restored=true;}}};
overlapGuild.members.fetch=async()=>++step===1?overlap:changed;
await assert.rejects(assertUnverifiedCannotView({guild:overlapGuild,channel,unverifiedRoleId:unverified,verifiedRoleId:verified}),/DAILY_UNVERIFIED_ROLE_RECONCILIATION_FAILED/);
assert.equal(restored,true);
console.log('complete double-snapshot, churn, permission and reconciliation tests passed');
