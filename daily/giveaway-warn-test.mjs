import assert from 'node:assert/strict';
import {ChannelType, Collection, MessageFlags, MessageType, SnowflakeUtil} from 'discord.js';
import {createDailyModule} from './index.mjs';
import {qualifyingMembers} from './giveaway-members.mjs';
import {giveawayMessageStart} from './giveaway-count-window.mjs';
import {eventTimes} from './time.mjs';

const [guildId,channelId,modChannelId,categoryId,modRoleId,botRoleId,roleId,userId,modId,commandId,otherId] =
  Array.from({length:11},(_,index)=>String(10000000000000001n+BigInt(index)));
const day='2026-12-22';
const {start,end}=eventTimes(day,'giveaway');
let time=start+1000, held=true, writes=0, removes=0, cancellations=0;
let outcome={active:true,warned:true};
const member={
  manageable:true,
  roles:{cache:{has:()=>held},remove:async(selected,reason)=>{
    assert.equal(selected,roleId);
    assert.match(reason,/reset Giveaway|cancelled daily activity/);
    held=false;
    removes++;
  }},
};
const guild={
  roles:{fetch:async()=>({position:1})},
  members:{fetchMe:async()=>({permissions:{has:()=>true},roles:{highest:{position:2}}}),fetch:async()=>member},
};
const env={
  DAILY_GUILD_ID:guildId,DAILY_CHANNEL_ID:channelId,DAILY_MOD_CHANNEL_ID:modChannelId,
  DAILY_GROUP_CATEGORY_ID:categoryId,DAILY_MODERATOR_ROLE_ID:modRoleId,DAILY_BOT_ROLE_ID:botRoleId,
  DAILY_OWNED_GIVEAWAY_START_DAY:day,DAILY_GIVEAWAY_ENABLED:'true',
  DAILY_GIVEAWAY_ROLE_ID:roleId,DAILY_GIVEAWAY_PERSIST_SAFE_START_DAY:day,
};
const sql=async (parts,...values)=>{
  const query = parts.join('?');
  if (query.includes('SET cancelled_by=excluded.cancelled_by')) {
    cancellations++;
    assert.equal(values[1],userId);
    return [{active:true}];
  }
  assert.match(query,/SET entered_at=NULL/);
  assert.deepEqual(values,[day,new Date(end).toISOString(),userId,modId,commandId]);
  writes++;
  return [outcome];
};
const daily=createDailyModule({client:{guilds:{fetch:async()=>guild}},sql,env,now:()=>time});
assert.equal(daily.commands.find(command=>command.name==='warn').default_member_permissions,'0');
const interaction=(selectedChannel,hasModRole,target={id:userId,username:'example.member'},commandName='warn')=>({
  id:commandId,guildId,channelId:selectedChannel,user:{id:modId},commandName,
  member:{roles:{cache:new Map(hasModRole?[[modRoleId,true]]:[])}},
  options:{getUser:()=>target,getString:()=>'giveaway'},isChatInputCommand:()=>true,isButton:()=>false,
  reply:async function(value){this.response=value;},
  deferReply:async function(value){this.deferred=value;},
  editReply:async function(value){this.response=value;},
});
for (const denied of [interaction(channelId,true),interaction(modChannelId,false)]) {
  await daily.handle(denied);
  assert.match(denied.response.content,/僅限 MOD/);
}
const botTarget=interaction(modChannelId,true,{id:userId,bot:true});
await daily.handle(botTarget);
assert.match(botTarget.response.content,/請選擇一位成員/);
assert.equal(writes,0,'permission checks happen before any mutation');

const valid=interaction(modChannelId,true);
await daily.handle(valid);
assert.equal(valid.deferred.flags,MessageFlags.Ephemeral);
assert.match(valid.response.content,/重新累積 20 則後，可再報名同一場/);
assert.ok(valid.response.content.startsWith(`**對象：** <@${userId}>（@example.member）`));
assert.deepEqual(valid.response.allowedMentions,{parse:[]});
assert.equal(writes,1);
assert.equal(removes,1);
assert.equal(held,false);
outcome={active:true,warned:false};
const cancelled=interaction(modChannelId,true);
await daily.handle(cancelled);
assert.match(cancelled.response.content,/已被取消本場資格/);
assert.equal(removes,1);
time=end;
const closed=interaction(modChannelId,true);
await daily.handle(closed);
assert.match(closed.response.content,/沒有進行中的 Giveaway/);
assert.equal(writes,2);
time=start+1000;
held=true;
const cancel=interaction(modChannelId,true,{id:userId,username:'example.member'},'cancel');
await daily.handle(cancel);
assert.equal(cancellations,1);
assert.equal(cancel.deferred.flags,MessageFlags.Ephemeral);
assert.ok(cancel.response.content.startsWith(`**對象：** <@${userId}>（@example.member）`));
assert.match(cancel.response.content,/已取消.*參賽資格/);
assert.deepEqual(cancel.response.allowedMentions,{parse:[]});

const warnedAt=start+250;
const message=(user,timestamp)=>{
  const id=String(SnowflakeUtil.generate({timestamp}));
  return {id,createdTimestamp:timestamp,type:MessageType.Default,author:{id:user,bot:false}};
};
const oldMessages=Array.from({length:20},(_,index)=>message(userId,start+index+1));
const otherMessages=Array.from({length:20},(_,index)=>message(otherId,start+index+1));
const newMessages=Array.from({length:20},(_,index)=>message(userId,warnedAt+index+1));
let freshCount=19;
const chat={type:ChannelType.GuildText,parentId:categoryId,permissionsFor:()=>({has:()=>true}),messages:{
  fetch:async()=>new Collection([...oldMessages,...otherMessages,messageAtWarning,...newMessages.slice(0,freshCount)]
    .sort((a,b)=>b.createdTimestamp-a.createdTimestamp).map(item=>[item.id,item])),
}};
const messageAtWarning=message(userId,warnedAt);
const scan={
  guild:{...guild,channels:{fetch:async()=>new Collection([['chat',chat]])}},
  categoryId,start,end:start+1000,startByUser:new Map([[userId,giveawayMessageStart(start,warnedAt)]]),
};
assert.deepEqual(await qualifyingMembers(scan),[otherId],'old or same-millisecond messages do not restore the warned role');
freshCount=20;
assert.deepEqual(new Set(await qualifyingMembers(scan)),new Set([userId,otherId]),'the warned user qualifies after 20 new messages');
console.log('Giveaway warning authorization, role removal, and renewed qualification tests passed');
