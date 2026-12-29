import assert from 'node:assert/strict';
import pg from 'pg';
import {ChannelType,Collection,MessageFlags,MessageType,PermissionFlagsBits} from 'discord.js';
import {postgresSql} from '../worker/history/store.js';
import {createDailyModule} from './index.mjs';
import {eventTimes} from './time.mjs';
import {quizJoinId,verifyQuizDrawProof} from './quiz-draw.mjs';

const connectionString=process.env.DAILY_QUIZ_FLOW_TEST_DATABASE_URL;
if(!connectionString) {console.log('isolated quiz interaction test skipped: test database not configured');process.exit(0);}
const target=new URL(connectionString);
if(target.protocol!=='postgresql:'||target.hostname!=='127.0.0.1'||target.port!=='25489'||target.pathname!=='/daily_quiz_flow_isolated_test') throw Error('ISOLATED_QUIZ_DATABASE_REQUIRED');
const pool=new pg.Pool({connectionString});
const sql=postgresSql(pool);
const guildId='10000000000000001',channelId='10000000000000002',modChannelId='10000000000000003',modRole='10000000000000004',botRole='10000000000000005',boat='10000000000000006',category='10000000000000007',botId='10000000000000008';
const users=Array.from({length:4},(_,i)=>String(10000000000000020n+BigInt(i)));
const env={DAILY_GUILD_ID:guildId,DAILY_CHANNEL_ID:channelId,DAILY_MOD_CHANNEL_ID:modChannelId,DAILY_GROUP_CATEGORY_ID:category,DAILY_MODERATOR_ROLE_ID:modRole,DAILY_BOT_ROLE_ID:botRole,DAILY_GIVEAWAY_BOAT_ID:boat};
const future='2030-01-09',past='2020-01-07';
let time=eventTimes(future,'quiz').start+60000,nextId=20000000000000000n;
const sent=[],errors=[];
const overwrites=new Map([[guildId,{id:guildId,deny:{has:bit=>bit===PermissionFlagsBits.ViewChannel},allow:{has:()=>false}}],[modRole,{id:modRole,allow:{has:bit=>bit===PermissionFlagsBits.ViewChannel}}]]);
const componentJson=components=>(components||[]).map(row=>row.toJSON());
const messages=new Collection();
const channel={id:channelId,type:ChannelType.GuildText,permissionOverwrites:{cache:overwrites},permissionsFor:()=>({has:()=>true}),
  messages:{fetch:async arg=>typeof arg==='string'?messages.get(arg):messages},
  async send(payload){
    const id=String(++nextId);
    const message={id,author:{id:botId},content:payload.content,components:componentJson(payload.components),createdTimestamp:time,
      async edit(values){message.components=componentJson(values.components);return message;}};
    messages.set(id,message);sent.push(message);return message;
  },
};
const modChannel={...channel,id:modChannelId};
const chat={id:'10000000000000010',parentId:category,type:ChannelType.GuildText,permissionsFor:()=>({has:()=>true}),messages:{fetch:async()=>new Collection(users.flatMap(user=>Array.from({length:10},(_,i)=>{
  const id=`${user}-${i}`;return [id,{id,author:{id:user,bot:false},type:MessageType.Default,createdTimestamp:time-1000-i}];
})))}};
const guild={id:guildId,members:{me:{}},channels:{fetch:async id=>id===channelId?channel:id===modChannelId?modChannel:new Collection([[chat.id,chat]])}};
const client={user:{id:botId},guilds:{fetch:async()=>guild}};
const daily=createDailyModule({client,sql,env,now:()=>time,logger:{info:()=>{},error:(...args)=>errors.push(args)}});

function button(customId,user,messageId){
  const calls=[];
  return {guildId,channelId,guild,user:{id:user},message:{id:messageId},customId,isChatInputCommand:()=>false,isButton:()=>true,
    reply:async value=>calls.push(value),deferReply:async value=>calls.push(value),deferUpdate:async()=>{},editReply:async value=>calls.push(value),calls};
}
function verifyCommand(day,authorized=true,channel=modChannelId){
  const calls=[];
  return {guildId,channelId:channel,member:{roles:{cache:new Map(authorized?[[modRole,true]]:[])}},commandName:'dailyquiz',isChatInputCommand:()=>true,
    options:{getSubcommand:()=> 'verify',getString:()=>day},reply:async value=>calls.push(value),deferReply:async value=>calls.push(value),editReply:async value=>calls.push(value),calls};
}
const loadEvent=async day=>(await sql`SELECT * FROM daily_events WHERE day=${day} AND kind='quiz'`)[0];

try {
  await daily.initialize();
  for(const day of [future,past]) await sql`INSERT INTO daily_quiz_questions(day,question,options,correct,created_by) VALUES (${day},${`Isolated ${day}`},${'["one","two","three","four"]'}::jsonb,'B',${users[0]})`;
  await daily.tick();
  const open=await loadEvent(future),message=messages.get(open.message_id),customId=quizJoinId(future,open.draw_config.commitment);
  assert.equal(message.components[0].components[0].custom_id,customId);
  assert.ok(!message.content.includes(open.draw_config.seed));
  assert.ok(!JSON.stringify(message.components).includes(open.draw_config.seed));
  assert.equal(sent.length,1);

  // Recover a post whose send succeeded before its ID was persisted.
  await sql`UPDATE daily_events SET message_id=NULL WHERE day=${future} AND kind='quiz'`;
  await daily.tick();
  const recovered=await loadEvent(future);
  assert.equal(recovered.message_id,open.message_id);
  assert.deepEqual(recovered.draw_config,open.draw_config);
  assert.equal(sent.length,1);

  const wrong=button(quizJoinId(future,'a'.repeat(64)),users[1],message.id);
  await daily.handle(wrong);
  assert.match(wrong.calls.at(-1).content,/無法確認本場活動的抽獎承諾/);
  const join=button(customId,users[0],message.id);
  await daily.handle(join);
  assert.equal(join.calls[0].flags,MessageFlags.Ephemeral);
  assert.match(join.calls.at(-1).content,/B\. two/);
  assert.ok(!join.calls.at(-1).content.includes(open.draw_config.seed));
  const choose=join.calls.at(-1).components[0].components[1].data.custom_id;
  const answer=button(choose,users[0],'20000000000000099');
  await daily.handle(answer);
  assert.match(answer.calls.at(-1).content,/已提交答案 B/);
  assert.equal((await sql`SELECT answer FROM daily_entries WHERE day=${future} AND user_id=${users[0]}`)[0].answer,'B');
  const early=verifyCommand(future);
  await daily.handle(early);
  assert.match(early.calls[0].content,/尚未截止/);
  assert.ok(!JSON.stringify(early.calls).includes(open.draw_config.seed));

  // Rehearse the real settlement entry point using a past fixture because
  // PostgreSQL enforces the actual cutoff clock independently of the test clock.
  time=eventTimes(past,'quiz').start+60000;
  await daily.tick();
  const begun=await loadEvent(past),post=messages.get(begun.message_id);
  assert.notEqual(begun.draw_config.seed,open.draw_config.seed);
  await sql`INSERT INTO daily_entries(day,kind,user_id,answer) VALUES (${past},'quiz',${users[0]},'B'),(${past},'quiz',${users[1]},'A'),(${past},'quiz',${users[2]},'B'),(${past},'quiz',${users[3]},'B')`;
  time=eventTimes(past,'quiz').end;
  await daily.tick();
  const settled=await loadEvent(past),proof=settled.result.draw;
  assert.equal(settled.result.candidates,3);
  assert.equal(proof.answers.length,4);
  assert.ok(verifyQuizDrawProof(proof));
  assert.ok(!proof.winners.includes(users[1]));
  const resultMessage=messages.get(settled.result_message_id);
  assert.match(resultMessage.content,/正確答案：B．two/);
  assert.match(resultMessage.content,/獎項：每人 2U/);
  assert.equal(post.components[0].components[0].disabled,true);
  assert.equal(post.components[0].components[0].custom_id,quizJoinId(past,begun.draw_config.commitment));
  const sentCount=sent.length;
  await daily.tick();
  assert.equal(sent.length,sentCount);
  assert.deepEqual((await loadEvent(past)).result,settled.result);

  for(const denied of [verifyCommand(past,false),verifyCommand(past,true,channelId)]){
    await daily.handle(denied);assert.match(denied.calls[0].content,/僅限 MOD/);assert.equal(denied.calls[0].files,undefined);
  }
  const query=verifyCommand(past);
  await daily.handle(query);
  assert.equal(query.calls[0].flags,MessageFlags.Ephemeral);
  const response=query.calls[1];
  assert.match(response.content,/已提交 4 人、答對 3 人、中獎 2 人/);
  assert.deepEqual(JSON.parse(response.files[0].attachment.toString('utf8')),proof);
  assert.equal(verifyQuizDrawProof(JSON.parse(response.files[0].attachment.toString('utf8'))),true);
  assert.deepEqual(errors,[]);
  console.log('isolated quiz normal open, recovery, private answer, settlement and MOD proof command passed');
} finally {await pool.end();}
