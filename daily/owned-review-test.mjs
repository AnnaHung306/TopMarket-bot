import assert from 'node:assert/strict';
import {createDailyModule} from './index.mjs';
import {eventTimes} from './time.mjs';

const ids=Array.from({length:10},(_,i)=>String(10000000000000001n+BigInt(i)));
const [guildId,channelId,modChannelId,moderatorRoleId,categoryId,botRoleId,boatId,userId]=ids;
const day='2026-12-14', time=eventTimes(day,'giveaway').start+3600000;
let queries=0;
const sql=async(parts)=>{
  queries++;
  const q=parts.join('?');
  if(q.startsWith('SELECT message_id,state FROM daily_owned_giveaways')) return [{message_id:ids[8],state:'open'}];
  if(q.startsWith('SELECT user_id FROM daily_owned_giveaway_entries')) return [{user_id:userId}];
  throw Error(`unexpected query ${q}`);
};
const incidentSql=async()=>[{user_id:userId,warnings:2,pending:1}];
const env={DAILY_GUILD_ID:guildId,DAILY_CHANNEL_ID:channelId,DAILY_MOD_CHANNEL_ID:modChannelId,DAILY_GROUP_CATEGORY_ID:categoryId,DAILY_MODERATOR_ROLE_ID:moderatorRoleId,DAILY_BOT_ROLE_ID:botRoleId,DAILY_GIVEAWAY_BOAT_ID:boatId,DAILY_OWNED_GIVEAWAY_START_DAY:day};
const daily=createDailyModule({client:{},sql,incidentSql,env,now:()=>time});
function interaction(channel,role) {
  return {guildId,channelId:channel,member:{roles:{cache:new Map(role?[[moderatorRoleId,true]]:[])}},commandName:'activity-review',options:{getString:name=>name==='activity'?'giveaway':null},isButton:()=>false,isChatInputCommand:()=>true,reply:async function(v){this.output=v;},deferReply:async()=>{},editReply:async function(v){this.output=v;}};
}
for(const denied of [interaction(channelId,true),interaction(modChannelId,false)]) {
  await daily.handle(denied);assert.match(denied.output.content,/僅限 MOD/);
}
assert.equal(queries,0,'unauthorized requests never query participants');
const allowed=interaction(modChannelId,true);
await daily.handle(allowed);
assert.match(allowed.output.content,/Giveaway參賽者/);
assert.match(allowed.output.content,/2 次提示（1 次待審核）/);
assert.deepEqual(allowed.output.allowedMentions,{parse:[]});
console.log('owned giveaway participant review access and incident tests passed');
