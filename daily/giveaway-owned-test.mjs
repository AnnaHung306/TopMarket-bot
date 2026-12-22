import assert from 'node:assert/strict';
import {createOwnedGiveaway} from './giveaway-owned.mjs';
import {eventTimes} from './time.mjs';

const day='2026-12-14',ids=['10000000000000001','10000000000000002','10000000000000003','10000000000000004','10000000000000005'];
let time=eventTimes(day,'giveaway').start+60000, event=null, eligible=true,roleVerified=true, saves=0,cancelled=false, warning, countStart;
const registered=new Set(), messages=[];
const sql=async (strings,...v)=>{
  const q=strings.join('?').replace(/\s+/g,' ').trim();
  if(q.startsWith('INSERT INTO daily_owned_giveaways')) {event ||= {day:v[0],seed:v[1],commitment:v[2],message_id:null,state:'open'};return [];}
  if(q.startsWith('SELECT * FROM daily_owned_giveaways')) return event?[event]:[];
  if(q.startsWith('SELECT message_id,state FROM daily_owned_giveaways')) return event?[event]:[];
  if(q.startsWith('SELECT entered_at,cancelled_by,warned_at,warning_id FROM daily_owned_giveaway_entries')) {
    return registered.has(v[1]) || warning ? [{entered_at:registered.has(v[1])?'2026-12-14T02:01:00Z':null,cancelled_by:cancelled?ids[0]:null,...warning}] : [];
  }
  if(q.startsWith('UPDATE daily_owned_giveaways SET announcement_id')) {event.announcement_id=v[0];return [];}
  if(q.startsWith('UPDATE daily_owned_giveaways SET message_id')) {event.message_id=v[0];return [];}
  if(q.startsWith('SELECT day FROM daily_owned_giveaways')) return event?[{day:event.day}]:[];
  if(q.startsWith('WITH locked AS') && q.includes('INSERT INTO daily_owned_giveaway_entries')) {
    const user=v[1],had=registered.has(user);
    if (warning && v[4]!==warning.warning_id) return [{entered:false,open:true}];
    registered.add(user);saves+=had?0:1;return [{entered:!had,open:true}];
  }
  throw Error(`unexpected query ${q}`);
};
const send=async(_channel,payload)=>{messages.push(payload);return {id:payload.embeds?ids[4]:'10000000000000020'};};
const guild={members:{fetch:async()=>({user:{bot:false},roles:{cache:{has:()=>!roleVerified}}})}};
const service=createOwnedGiveaway({sql,guildId:ids[0],channelId:ids[1],modChannelId:ids[2],moderatorRoleId:ids[3],unverifiedRoleId:'unverified',enabledFrom:day,eligible:async(_guild,_user,_target,_now,start)=>{countStart=start;return eligible;},preflight:async()=>{},send,now:()=>time});
await service.tick({channel:{},modChannel:{}});
assert.equal(messages.length,2); assert.equal(event.message_id,ids[4]);
assert.match(messages[0].content,/2026 年 12 月 14 日 10:00 開始/);
assert.match(messages[0].content,/2026 年 12 月 15 日 09:00/);
assert.doesNotMatch(messages[0].content,/Giveaway Boat/);
assert.doesNotMatch(messages[0].content,/抽獎承諾|SHA-256/);
assert.equal(messages[1].embeds.length,1);assert.match(messages[1].embeds[0].data.description,/2U × 2 位/);
assert.doesNotMatch(messages[1].embeds[0].data.description,/20 則|抽獎承諾/);
assert.equal(messages[1].components[0].components[0].data.custom_id,`owned-giveaway:${day}:join:${event.commitment}`);
const makeInteraction=()=>({guildId:ids[0],channelId:ids[1],guild,user:{id:ids[3]},message:{id:ids[4]},customId:`owned-giveaway:${day}:join:${event.commitment}`,isButton:()=>true,async deferReply(){},async editReply(text){this.response=text;}});
let i=makeInteraction();eligible=false;await service.handle(i);assert.match(i.response,/尚未達 20/);assert.equal(saves,0);
eligible=true;roleVerified=false;i=makeInteraction();await service.handle(i);assert.match(i.response,/驗證/);assert.equal(saves,0);
roleVerified=true;i=makeInteraction();await service.handle(i);assert.match(i.response,/報名成功/);assert.equal(saves,1);
i=makeInteraction();await service.handle(i);assert.match(i.response,/已成功報名/);assert.equal(saves,1);
cancelled=true;i=makeInteraction();await service.handle(i);assert.match(i.response,/資格已被取消/);assert.equal(saves,1);
time=eventTimes(day,'giveaway').end;i=makeInteraction();await service.handle(i);assert.match(i.response,/截止/);assert.equal(saves,1);
time=eventTimes(day,'giveaway').start+120000;
cancelled=false;
registered.clear();
warning={warning_id:'10000000000000024',warned_at:new Date(time-1000)};
eligible=false;
i=makeInteraction();await service.handle(i);
assert.match(i.response,/警告後重新累積/);
assert.equal(countStart,time-999,'a warning excludes messages up to its own millisecond');
assert.equal(saves,1);
eligible=true;
i=makeInteraction();await service.handle(i);
assert.match(i.response,/報名成功/);
assert.equal(saves,2);
time=eventTimes(day,'giveaway').start+60000;event=null;
const retries=[];let failPost=true;
const retryService=createOwnedGiveaway({sql,guildId:ids[0],channelId:ids[1],modChannelId:ids[2],moderatorRoleId:ids[3],enabledFrom:day,eligible:async()=>true,preflight:async()=>{},now:()=>time,logger:{error:()=>{}},send:async(_channel,payload)=>{
  retries.push(payload);
  if(payload.embeds&&failPost){failPost=false;throw Error('simulated Discord send failure');}
  return {id:payload.embeds?ids[4]:'10000000000000020'};
}});
const modChannel={send:async()=>({id:'10000000000000021'})};
await retryService.tick({channel:{},modChannel});
await retryService.tick({channel:{},modChannel});
assert.equal(retries.filter(x=>!x.embeds).length,1,'restarting after post failure does not resend the rules');
assert.equal(retries.filter(x=>x.embeds).length,2,'the giveaway post is retried');
assert.equal(event.message_id,ids[4]);
// A completed Friday giveaway keeps its result and entries without posting a MOD roster.
const finishedDay='2026-12-18', finishedTime=eventTimes(finishedDay,'giveaway').end+3600000;
const completed={day:finishedDay,state:'drawn',message_id:ids[4],result:{winners:[ids[3]],candidates:[ids[3]],version:'test',candidateHash:'hash',seed:'seed'},result_message_id:null,button_disabled:false};
const sentDestinations=[], errors=[];
const closingSql=async(parts,...v)=>{
  const q=parts.join('?').replace(/\s+/g,' ').trim();
  if(q.startsWith('SELECT day FROM daily_owned_giveaways')) return completed.result_message_id && completed.button_disabled ? [] : [{day:finishedDay}];
  if(q.startsWith('SELECT message_id,commitment FROM daily_owned_giveaways')) return [completed];
  if(q.startsWith("UPDATE daily_owned_giveaways SET state='frozen'")) return [];
  if(q.startsWith('SELECT * FROM daily_owned_giveaways')) return [completed];
  if(q.startsWith('UPDATE daily_owned_giveaways SET result_message_id')) {completed.result_message_id=v[0];return [];}
  if(q.startsWith('UPDATE daily_owned_giveaways SET button_disabled')) {completed.button_disabled=true;return [];}
  throw Error(`unexpected query ${q}`);
};
const closingChannel={messages:{fetch:async()=>({edit:async()=>{}})}};
const closingMod={send:async()=>{throw Error('unexpected MOD message');}};
const closing=createOwnedGiveaway({sql:closingSql,guildId:ids[0],channelId:ids[1],modChannelId:ids[2],moderatorRoleId:ids[3],enabledFrom:finishedDay,eligible:async()=>true,preflight:async()=>{},now:()=>finishedTime,logger:{error:(...e)=>errors.push(e)},send:async(channel)=>{sentDestinations.push(channel);return {id:ids[4]};}});
await closing.tick({channel:closingChannel,modChannel:closingMod});
await closing.tick({channel:closingChannel,modChannel:closingMod});
assert.deepEqual(errors,[]);
assert.deepEqual(sentDestinations,[closingChannel],'result is posted once and no MOD list is sent');
assert.equal(completed.button_disabled,true);
assert.equal(completed.result.candidates[0],ids[3],'stored candidates remain available');
console.log('owned giveaway entry, duplicate, verification and deadline tests passed');
