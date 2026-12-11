import assert from 'node:assert/strict';
import {Collection,PermissionFlagsBits} from 'discord.js';
import {assertUnverifiedCannotView} from './verified-audience.mjs';
const unverified='unverified';
const member=(id,roles)=>({id,roles:{cache:new Set(roles)}});
const safe=member('1',[unverified]), normal=member('2',[]);
let visible=false, calls=0;
const guild={memberCount:2,members:{list:async()=>{calls++; return new Collection([[safe.id,safe],[normal.id,normal]]);}}};
const channel={permissionsFor:m=>({has:permission=>{assert.equal(permission,PermissionFlagsBits.ViewChannel);return m===safe && visible;}})};
await assertUnverifiedCannotView({guild,channel,unverifiedRoleId:unverified});
visible=true;
await assert.rejects(()=>assertUnverifiedCannotView({guild,channel,unverifiedRoleId:unverified}),/DAILY_UNVERIFIED_MEMBER_CAN_VIEW/);
visible=false; guild.memberCount=3;
await assert.rejects(()=>assertUnverifiedCannotView({guild,channel,unverifiedRoleId:unverified}),/DAILY_MEMBER_SCAN_INCOMPLETE/);
guild.memberCount=2; guild.members.list=async()=>{throw Error('MISSING_PRIVILEGED_INTENT');};
await assert.rejects(()=>assertUnverifiedCannotView({guild,channel,unverifiedRoleId:unverified}),/MISSING_PRIVILEGED_INTENT/);
console.log('verified audience safety tests passed');

// Pagination must inspect beyond the first 1000 members and reject duplicates.
const bulk=Array.from({length:1000},(_,i)=>member(String(i+10),[]));
const last=member('1010',[unverified]);
const paged={memberCount:1001,members:{list:async({after})=>after ? new Collection([[last.id,last]]) : new Collection(bulk.map(m=>[m.id,m]))}};
let denyLast=true;
const pgChannel={permissionsFor:m=>({has:()=>m===last && !denyLast})};
await assertUnverifiedCannotView({guild:paged,channel:pgChannel,unverifiedRoleId:unverified});
let cursor;
paged.members.list=async({after})=>{
  if(after) {cursor=after; return new Collection([[last.id,last]]);}
  return new Collection([...bulk].reverse().map(m=>[m.id,m]));
};
await assertUnverifiedCannotView({guild:paged,channel:pgChannel,unverifiedRoleId:unverified});
assert.equal(cursor,'1009','pagination uses the greatest ID even when a page is not ordered');
paged.members.list=async({after})=>after ? new Collection([[last.id,last]]) : new Collection(bulk.map(m=>[m.id,m]));
denyLast=false;
await assert.rejects(()=>assertUnverifiedCannotView({guild:paged,channel:pgChannel,unverifiedRoleId:unverified}),/DAILY_UNVERIFIED_MEMBER_CAN_VIEW/);
paged.members.list=async({after})=>after ? new Collection([[bulk[0].id,bulk[0]]]) : new Collection(bulk.map(m=>[m.id,m]));
await assert.rejects(()=>assertUnverifiedCannotView({guild:paged,channel:pgChannel,unverifiedRoleId:unverified}),/DAILY_MEMBER_SCAN_INCOMPLETE/);
console.log('verified audience pagination tests passed');

// A member joining during a scan causes one new full scan, never approval of
// the incomplete first snapshot. Stable discrepancies must still fail closed.
let attempts=0;
const joining={memberCount:1,members:{list:async()=>{
  attempts++;
  if(attempts===1) {joining.memberCount=2;return new Collection([[normal.id,normal]]);}
  return new Collection([[normal.id,normal],[safe.id,safe]]);
}}};
await assertUnverifiedCannotView({guild:joining,channel,unverifiedRoleId:unverified});
assert.equal(attempts,2);
joining.memberCount=3;attempts=0;
joining.members.list=async()=>{attempts++;return new Collection([[normal.id,normal],[safe.id,safe]]);};
await assert.rejects(()=>assertUnverifiedCannotView({guild:joining,channel,unverifiedRoleId:unverified}),/expected=3 scanned=2 current=3 pages=1/);
assert.equal(attempts,1,'stable mismatches do not bypass or repeatedly rescan');
const threePages=Array.from({length:2646},(_,i)=>member(String(i+10000),[]));
const starts=[];
const largeGuild={memberCount:threePages.length,members:{list:async({after})=>{
  starts.push(after||null);
  return new Collection(threePages.filter(m=>!after||BigInt(m.id)>BigInt(after)).slice(0,1000).map(m=>[m.id,m]));
}}};
await assertUnverifiedCannotView({guild:largeGuild,channel,unverifiedRoleId:unverified});
assert.deepEqual(starts,[null,'10999','11999'],'a 2646-member guild must scan every page');
const changing={memberCount:1,members:{list:async()=>{changing.memberCount++;return new Collection([[normal.id,normal]]);}}};
await assert.rejects(()=>assertUnverifiedCannotView({guild:changing,channel,unverifiedRoleId:unverified}),/DAILY_MEMBER_SCAN_INCOMPLETE/);

// Reconcile only overlapping roles, then verify Discord's freshly fetched state.
const verified='verified', removed=[];
const overlap={id:'overlap',roles:{cache:new Map([[verified,{}],[unverified,{}]]),remove:async(id)=>removed.push(id)}};
const remaining={id:'remaining',roles:{cache:new Map([[verified,{}]])}};
let fetchCount=0;
const overlapGuild={memberCount:1,members:{list:async()=>new Collection([[overlap.id,overlap]]),fetch:async({user,force})=>{assert.equal(user,overlap.id);assert.equal(force,true);return ++fetchCount%2 ? overlap : remaining;}}};
await assertUnverifiedCannotView({guild:overlapGuild,channel,unverifiedRoleId:unverified,verifiedRoleId:verified});
assert.deepEqual(removed,[unverified]);
overlapGuild.members.fetch=async()=>overlap;
await assert.rejects(()=>assertUnverifiedCannotView({guild:overlapGuild,channel,unverifiedRoleId:unverified,verifiedRoleId:verified}),/DAILY_UNVERIFIED_ROLE_RECONCILIATION_FAILED/);
overlap.roles.remove=async()=>{throw Error('missing permission');};
await assert.rejects(()=>assertUnverifiedCannotView({guild:overlapGuild,channel,unverifiedRoleId:unverified,verifiedRoleId:verified}),/DAILY_UNVERIFIED_ROLE_RECONCILIATION_FAILED/);
let restored=false, step=0;
overlap.roles.remove=async()=>{};
const changed={id:overlap.id,roles:{cache:new Map(),add:async id=>{assert.equal(id,unverified);restored=true;}}};
overlapGuild.members.fetch=async()=>++step===1 ? overlap : changed;
await assert.rejects(()=>assertUnverifiedCannotView({guild:overlapGuild,channel,unverifiedRoleId:unverified,verifiedRoleId:verified}),/DAILY_UNVERIFIED_ROLE_RECONCILIATION_FAILED/);
assert.equal(restored,true);
console.log('verified and unverified role reconciliation tests passed');
