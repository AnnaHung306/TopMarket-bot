import test from 'node:test';
import assert from 'node:assert/strict';
import {createWheelNotifier} from './wheel-notifier.mjs';

const flags={ViewChannel:1n,SendMessages:2n,MentionEveryone:4n};
const env={MINING_WHEEL_NOTIFY_ENABLED:'true',MINING_WHEEL_NOTIFY_GUILD_ID:'100000000000000001',MINING_WHEEL_NOTIFY_CHANNEL_ID:'100000000000000002',MINING_BRIDGE_ORIGIN:'https://example.test',MINING_DISCORD_BRIDGE_TOKEN:'test-token-with-32-or-more-characters'};
const event={round_id:'550e8400-e29b-41d4-a716-446655440000',claim_id:'550e8400-e29b-41d4-a716-446655440001',layer_index:1,layer_name:'水晶礦區',pool_amount:'35'};
const json=data=>({ok:true,json:async()=>data});
function setup({permissions=true,sendFailure=false}={}){
  const requests=[],messages=[];
  const channel={id:env.MINING_WHEEL_NOTIFY_CHANNEL_ID,guildId:env.MINING_WHEEL_NOTIFY_GUILD_ID,permissionsFor:()=>({has:()=>permissions}),send:async message=>{messages.push(message);if(sendFailure)throw Error('send failed');return {id:'300000000000000001'}}};
  const client={user:{id:'200000000000000001'},channels:{fetch:async()=>channel}};
  const fetchFn=async (url,options)=>{requests.push({path:url.pathname,body:options.body&&JSON.parse(options.body)});return json(url.pathname.endsWith('/claim')?{announcement:event}:{recorded:true})};
  return {notifier:createWheelNotifier({client,env,permissionFlags:flags,fetchFn}),requests,messages,channel};
}

test('wheel notifications stay disabled unless explicitly enabled',()=>{
  assert.equal(createWheelNotifier({env:{},client:{},permissionFlags:flags}),null);
});
test('missing channel permissions leave the server event unclaimed',async()=>{
  const x=setup({permissions:false});await x.notifier.poll();assert.equal(x.requests.length,0);assert.equal(x.messages.length,0);
  x.channel.guildId='100000000000000003';await x.notifier.poll();assert.equal(x.requests.length,0);
});
test('one claimed event is sent and its Discord message receipt is stored',async()=>{
  const x=setup();await x.notifier.poll();assert.equal(x.messages.length,1);
  assert.match(x.messages[0].content,/B2 水晶礦區 已開放/);assert.deepEqual(x.messages[0].allowedMentions,{parse:['everyone']});
  assert.deepEqual(x.requests.map(r=>r.path),['/internal/discord/wheel-announcements/claim','/internal/discord/wheel-announcements/result']);
  assert.deepEqual(x.requests[1].body,{roundId:event.round_id,claimId:event.claim_id,messageId:'300000000000000001'});
});
test('an uncertain Discord send is marked uncertain instead of automatically re-sending',async()=>{
  const x=setup({sendFailure:true});await assert.rejects(x.notifier.poll());assert.equal(x.messages.length,1);assert.equal(x.requests[1].body.messageId,null);
});
test('overlapping polls cannot send the same claimed event twice',async()=>{
  const x=setup();let release;const wait=new Promise(resolve=>{release=resolve});
  x.channel.send=async message=>{x.messages.push(message);await wait;return {id:'300000000000000001'}};
  const first=x.notifier.poll();await new Promise(resolve=>setImmediate(resolve));await x.notifier.poll();assert.equal(x.messages.length,1);release();await first;
});
