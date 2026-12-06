import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {once} from 'node:events';
import {createLayerNotifier,layerMessage} from './layer-notifier.mjs';

const guildId='1541304826674155550',channelId='1555611580656525322',botId='1555611580656525300';
const permissions=['ViewChannel','SendMessages','ReadMessageHistory','EmbedLinks','MentionEveryone'];
const PermissionsBitField={Flags:Object.fromEntries(permissions.map((name,index)=>[name,1n<<BigInt(index)]))};
const original={id:'1'.repeat(64),claimId:'a'.repeat(8)+'-aaaa-aaaa-aaaa-'+'a'.repeat(12),generation:'event-2026',layer:1,name:'水晶礦區',availableAt:1796558400000,openAt:'2026-12-06T20:00:00+08:00',gameUrl:'https://topmarket.website/mining',recovery:false,sendStartedAt:null};

async function setup(t,{mode='send',missing=[],recovery=false,sendError=null,finishError=false,messages=[],notification=original}={}){
  const seen=[],sent=[],logs=[];let claimed=false;
  const server=http.createServer(async(req,res)=>{
    let text='';for await(const chunk of req)text+=chunk;
    const body=text?JSON.parse(text):null;seen.push({path:req.url,body,auth:req.headers.authorization});
    let data;
    if(req.url.endsWith('/claim')){data={notification:claimed?null:{...notification,recovery,sendStartedAt:recovery?original.availableAt:null}};claimed=true}
    else if(req.url.endsWith('/result')&&finishError){res.writeHead(503,{'Content-Type':'application/json'});res.end('{}');return}
    else if(req.method==='GET')data={enabled:true,notifications:[{id:notification.id,status:'pending'}]};
    else data={recorded:true};
    res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(data));
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(resolve=>server.close(resolve)));
  const channel={id:channelId,guildId,name:'event-announcement',type:5,permissionsFor:()=>({has:flag=>!missing.some(name=>PermissionsBitField.Flags[name]===flag)}),
    messages:{fetch:async()=>new Map(messages.map(message=>[message.id,message]))},
    async send(data){sent.push(data);if(sendError)throw sendError;return {id:'1555611580656525323',author:{id:botId},mentions:{everyone:true}}}};
  const client={user:{id:botId},guilds:{fetch:async()=>({members:{fetchMe:async()=>({id:botId})},roles:{fetch:async()=>{}}})},channels:{fetch:async()=>channel}};
  const env={MINING_LAYER_NOTIFICATIONS_ENABLED:'true',MINING_LAYER_NOTIFICATIONS_MODE:mode,MINING_LAYER_NOTIFICATION_GUILD_ID:guildId,MINING_LAYER_NOTIFICATION_CHANNEL_ID:channelId,MINING_LAYER_NOTIFICATION_GAME_URL:original.gameUrl,MINING_BRIDGE_ORIGIN:`http://127.0.0.1:${server.address().port}`,MINING_DISCORD_BRIDGE_TOKEN:'local-contract-token-never-production-123456789'};
  const logger={info:(...items)=>logs.push(items),error:(...items)=>logs.push(items)};
  return {module:createLayerNotifier({client,env,PermissionsBitField,logger}),env,client,channel,seen,sent,logs,logger};
}

test('disabled and dry-run modes cannot claim, mark sending, or issue a Discord message',async t=>{
  assert.equal(createLayerNotifier({env:{}}),null);
  const f=await setup(t,{mode:'dry-run'});const result=await f.module.poll();
  assert.equal(result.mode,'dry-run');assert.equal(result.permissions,true);assert.equal(f.sent.length,0);
  assert.deepEqual(f.seen.map(request=>request.path),['/internal/discord/layer-notifications']);
  await f.module.poll();assert.equal(f.logs.length,1,'unchanged dry-run does not spam logs');
});

test('all channel permissions are checked before claiming, including MentionEveryone and history',async t=>{
  for(const name of permissions){const f=await setup(t,{missing:[name]});await assert.rejects(f.module.poll(),{code:`MINING_LAYER_PERMISSION_${name.toUpperCase()}`});assert.equal(f.sent.length,0);assert.equal(f.seen.length,0)}
});

test('wrong guild, channel, name or channel type cannot send',async t=>{
  for(const change of [{guildId:'1555611580656525321'},{id:'1555611580656525321'},{name:'general'},{type:11}]){
    const f=await setup(t);Object.assign(f.channel,change);await assert.rejects(f.module.poll(),{code:'MINING_LAYER_CHANNEL_MISMATCH'});assert.equal(f.sent.length,0);assert.equal(f.seen.length,0);
  }
});

test('verified decorated channel names use an exact configured match while retaining fixed channel and guild IDs',async t=>{
  const f=await setup(t,{mode:'dry-run'});f.channel.name='🕶️｜event-announcement';
  await assert.rejects(f.module.poll(),{code:'MINING_LAYER_CHANNEL_MISMATCH'});
  const env={...f.env,MINING_LAYER_NOTIFICATION_CHANNEL_NAME:f.channel.name};
  const notifier=createLayerNotifier({client:f.client,env,PermissionsBitField,logger:f.logger});
  assert.equal((await notifier.poll()).permissions,true);assert.equal(f.sent.length,0);
  f.channel.id='1555611580656525321';await assert.rejects(notifier.poll(),{code:'MINING_LAYER_CHANNEL_MISMATCH'});
  for(const name of ['general','event-announcement\n','🕶️｜event-announcement\u200b'])assert.throws(()=>createLayerNotifier({client:f.client,env:{...env,MINING_LAYER_NOTIFICATION_CHANNEL_NAME:name},PermissionsBitField}));
});

test('production message has one explicit everyone mention, fixed game link and enforced stable nonce',async t=>{
  const f=await setup(t),result=await f.module.poll();assert.equal(result.delivered,true);assert.equal(f.sent.length,1);
  const message=f.sent[0];assert.match(message.content,/^@everyone.*B2 水晶礦區/);assert.match(message.content,/https:\/\/topmarket.website\/mining$/);
  assert.deepEqual(message.allowedMentions,{parse:['everyone'],users:[],roles:[],repliedUser:false});assert.equal(message.enforceNonce,true);assert.equal(message.nonce.length,24);
  assert.equal(message.nonce,layerMessage(original).nonce);assert.equal(message.embeds[0].footer.text,`mining-layer:${original.id}`);
  assert.deepEqual(f.seen.map(request=>request.path.split('/').at(-1)),['claim','sending','result']);
  assert.equal(f.seen.at(-1).body.messageId,result.messageId);await f.module.poll();assert.equal(f.sent.length,1);
});

test('send rejection is explicitly retryable; timeout/5xx are left for recovery, never blindly replayed',async t=>{
  for(const status of [400,401,403,404,429,500,undefined]){
    const f=await setup(t,{sendError:Object.assign(Error('private upstream detail'),{status})});
    await assert.rejects(f.module.poll(),{code:'MINING_LAYER_DISCORD_SEND_FAILED'});
    const failure=f.seen.find(item=>item.path.endsWith('/failure'));
    if([400,401,403,404,429].includes(status)){assert.equal(failure.body.reason,'discord_rejected');assert.equal(failure.body.httpStatus,status)}else assert.equal(failure,undefined);
    assert.equal(f.sent.length,1);
  }
});

test('response lost after sending: persisted event marker reconciles original message without a second ping',async t=>{
  const message={id:'1555611580656525323',author:{id:botId},mentions:{everyone:true},embeds:[{footer:{text:`mining-layer:${original.id}`}}],createdTimestamp:original.availableAt};
  const f=await setup(t,{recovery:true,messages:[message]});const result=await f.module.poll();
  assert.equal(result.messageId,message.id);assert.equal(f.sent.length,0);
  assert.deepEqual(f.seen.map(item=>item.path.split('/').at(-1)),['claim','result']);
});

test('unproven recovery or someone else copying the marker is held for review without another ping',async t=>{
  for(const messages of [[],[{id:'1555611580656525323',author:{id:'1555611580656525399'},embeds:[{footer:{text:`mining-layer:${original.id}`}}]}]]){
    const f=await setup(t,{recovery:true,messages});await assert.rejects(f.module.poll(),{code:'MINING_LAYER_DELIVERY_UNCERTAIN_REVIEW_REQUIRED'});
    assert.equal(f.sent.length,0);assert.deepEqual(f.seen.at(-1).body,{eventId:original.id,claimId:original.claimId,reason:'delivery_uncertain',httpStatus:null});
  }
});

test('ack failure does not initiate another send; invalid payloads and test slash mode cannot enable public pings',async t=>{
  const failed=await setup(t,{finishError:true});await assert.rejects(failed.module.poll());assert.equal(failed.sent.length,1);assert.equal(failed.seen.at(-1).path.endsWith('/result'),true);
  for(const change of [{gameUrl:'https://evil.invalid/'},{generation:'pre-2026'},{name:'@here'},{layer:0}]){
    const f=await setup(t,{notification:{...original,...change}});await assert.rejects(f.module.poll(),{code:'MINING_LAYER_PAYLOAD_INVALID'});assert.equal(f.sent.length,0);
  }
  assert.throws(()=>createLayerNotifier({client:failed.client,env:{...failed.env,MINING_BRIDGE_TEST_ENABLED:'true'},PermissionsBitField}),{code:'MINING_LAYER_MODE_INVALID'});
  assert.throws(()=>createLayerNotifier({client:failed.client,env:{...failed.env,RAILWAY_ENVIRONMENT_NAME:'testing'},PermissionsBitField}),{code:'MINING_LAYER_MODE_INVALID'});
  assert.throws(()=>createLayerNotifier({client:failed.client,env:{...failed.env,MINING_TEST_X_ID:'42'},PermissionsBitField}),{code:'MINING_LAYER_MODE_INVALID'});
});

test('overlapping polls have one in-flight delivery and do not claim a second copy',async t=>{
  const f=await setup(t);const outcomes=await Promise.all([f.module.poll(),f.module.poll(),f.module.poll()]);
  assert.equal(f.sent.length,1);assert.equal(outcomes.filter(value=>value.busy).length,2);
});
