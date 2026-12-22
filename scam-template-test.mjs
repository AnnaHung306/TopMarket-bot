import assert from 'node:assert/strict';
import {MessageFlags} from 'discord.js';
import {createScamTestHandler,createScamUpdateHandler} from './discord-scam-test.mjs';
import {knownScamTemplate,scamEvidence,scamEvidenceReply} from './discord-scam-templates.mjs';
import {createDailyModule} from './daily/index.mjs';

const guildId='1541304826674155550', modChannelId='1572821315507855430', channelId='1548950663008878683';
const categoryId='10000000000000001', modRoleId='10000000000000002', botRoleId='10000000000000003';
const userId='10000000000000004', messageId='10000000000000005';
const notices=[], templates=new Map();
let deletions=0, lookupUnavailable=false;
const templateStore={
  async initialize(){},
  async record({sample,reason}){
    const key=sample.replace(/\s+/gu,' ').trim().toLowerCase();
    const existing=templates.get(key);
    if(existing) return {id:existing.id,isNew:false};
    const row={id:templates.size+4,sample,reason};
    templates.set(key,row);
    return {id:row.id,isNew:true};
  },
};
const options={
  inScope:value=>value.guildId===guildId && value.channelId===channelId,
  getModChannel:async()=>({send:async notice=>{notices.push(notice);}}),
  checkLinks:async()=>lookupUnavailable ? {unavailable:true} : {reason:null,unavailable:false},
  templateStore,
};
const handler=createScamTestHandler(options);
const message=content=>({
  guildId,channelId,id:messageId,content,author:{id:userId,username:'sample-member'},
  member:{roles:{cache:new Map()},permissions:{has:()=>false}},
  delete:async()=>{deletions++;},
});

for(const [text,id] of [
  ['# REACH OUT HERE\n> https://discord.test/invite/example',null],
  ['# REACH OUT HERE\n> discord.gg/example\n─ ─',1],
  ['➠ ASK here Please 0P£N-A-TlCk£T\n> discord.gg/example',2],
  ['https://discord.gg/complaint?tracking=test',2],
  ['http://openn02.unaux.com/',3],
  ['# REACH OUT HERE\n> discord.gg/example\n另請匯款',null],
]) assert.equal(knownScamTemplate(text,scamEvidence(text))?.id ?? null,id);

const original='Free Nitro for all members, claim here https://example.test/prize?token=private-value @everyone <@123456789012345678>';
await handler(message(original));
assert.equal(deletions,1);
assert.match(notices.at(-1).content,/新樣式，已保留為詐騙模板 4/);
assert.match(notices.at(-1).content,/Free Nitro for all members/);
assert.match(notices.at(-1).content,/example\[\.\]test\/prize/);
assert.doesNotMatch(notices.at(-1).content,/https?:\/\/|private-value|@everyone|<@\d+>/);
assert.deepEqual(notices.at(-1).allowedMentions,{parse:[]});
assert.equal(notices.at(-1).flags,MessageFlags.SuppressEmbeds);
await handler(message(original.replace('members, claim','members,\nclaim').replace('private-value','new-token')));
assert.match(notices.at(-1).content,/符合詐騙模板 4/);
assert.doesNotMatch(notices.at(-1).content,/Free Nitro for all members/);
assert.equal(templates.size,1);

await handler(message(original.replace('example.test','other.test')));
assert.match(notices.at(-1).content,/新樣式，已保留為詐騙模板 5/);
assert.equal(templates.size,2);
const blocked='https://discord.gg/complaint';
await createScamUpdateHandler(options)({content:'原內容'},message(blocked));
assert.match(notices.at(-1).content,/詐騙模板 2/);
assert.doesNotMatch(notices.at(-1).content,/complaint|「尚無模板編號」/);
assert.equal(templates.size,2);
await handler({...message(blocked),member:{roles:{cache:new Map()},permissions:{has:()=>true}}});
assert.match(notices.at(-1).content,/未刪除/);
assert.equal(templates.size,2);
await handler(message('普通發言'));
assert.equal(templates.size,2);
assert.equal(deletions,4);

lookupUnavailable=true;
await handler(message('https://example.test'));
assert.equal(templates.size,2,'a DNS outage is not evidence of a scam');
const newBlockedWrapper = `提交不同的表單 ${blocked}`;
await createScamTestHandler({...options,getModChannel:async()=>{throw Error('test MOD channel temporarily unavailable');}})(message(newBlockedWrapper));
assert.equal(templates.size,3,'a blocked message is retained even if the MOD channel cannot be reached');

const failingStore={...templateStore,record:async()=>{throw Error('test storage unavailable');}};
await createScamTestHandler({...options,templateStore:failingStore})(message(original));
assert.match(notices.at(-1).content,/模板外文案（尚無模板編號）/);
assert.match(notices.at(-1).content,/Free Nitro for all members/);
const long='安全文字'.repeat(400);
assert.equal(scamEvidenceReply('原文',long).files[0].attachment.toString('utf8'),long);

let queries=0;
const rows=[...templates.values()];
const sql=async(parts,...values)=>{
  queries++;
  assert.equal(values[0],guildId);
  const text=parts.join('?');
  if(text.includes('id>?')) return rows.filter(row=>row.id>values[1]).slice(0,values[2]);
  if(text.includes('id=?')) return rows.filter(row=>row.id===values[1]);
  throw Error(text);
};
const daily=createDailyModule({client:{},sql,env:{
  DAILY_GUILD_ID:guildId,DAILY_CHANNEL_ID:channelId,DAILY_MOD_CHANNEL_ID:modChannelId,DAILY_GROUP_CATEGORY_ID:categoryId,
  DAILY_MODERATOR_ROLE_ID:modRoleId,DAILY_BOT_ROLE_ID:botRoleId,DAILY_GIVEAWAY_BOAT_ID:'10000000000000006',
}});
assert.ok(daily.commands.some(command=>command.name==='scam-template'));
const command=(channel,member,id=null,after=null)=>({
  guildId,channelId:channel,member:{roles:{cache:new Map(member?[[modRoleId,true]]:[])}},
  commandName:'scam-template',isChatInputCommand:()=>true,options:{getInteger:name=>name==='id' ? id : after},
  reply:async function(value){this.output=value;},
  deferReply:async function(value){this.defer=value;},
  editReply:async function(value){this.output=value;},
});
for(const denied of [command(channelId,true),command(modChannelId,false)]) {
  await daily.handle(denied);
  assert.match(denied.output.content,/僅限 MOD/);
}
assert.equal(queries,0);
const list=command(modChannelId,true);
await daily.handle(list);
assert.match(list.output.content,/詐騙模板 1/);
assert.match(list.output.content,/詐騙模板 5/);
assert.equal(list.defer.flags,MessageFlags.Ephemeral);
const builtIn=command(modChannelId,true,3);
await daily.handle(builtIn);
assert.match(builtIn.output.content,/假冒 OpenSea 免費 Mint/);
assert.doesNotMatch(builtIn.output.content,/https?:\/\//);
const read=command(modChannelId,true,4);
await daily.handle(read);
assert.match(read.output.content,/Free Nitro for all members/);
assert.deepEqual(read.output.allowedMentions,{parse:[]});
const next=command(modChannelId,true,null,4);
await daily.handle(next);
assert.match(next.output.content,/詐騙模板 5/);
assert.doesNotMatch(next.output.content,/詐騙模板 4/);
console.log('Scam template matching, evidence deduplication and MOD-only lookup tests passed');
