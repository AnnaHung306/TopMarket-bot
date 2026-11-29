import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {once} from 'node:events';
import {createMiningBridge} from './bridge.mjs';
import {createMiningTestModule} from './module.mjs';

test('bridge client exchanges minimal data and rejects invalid input',async t=>{
  const seen=[];
  const server=http.createServer(async(req,res)=>{
    let body='';for await(const chunk of req)body+=chunk;
    seen.push({method:req.method,url:req.url,auth:req.headers.authorization,body:body?JSON.parse(body):null});
    res.writeHead(200,{'content-type':'application/json'});
    res.end(JSON.stringify(req.method==='GET'?{nickname:'礦工',pickaxes:10,digs:null,trackedSince:null}:{recorded:true}));
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const token='bridge-test-token-not-for-production-123456';
  const client=createMiningBridge({origin:`http://127.0.0.1:${server.address().port}`,token});
  assert.equal((await client.player('200000000000000001')).pickaxes,10);
  await client.record({discordId:'200000000000000001',interactionId:'300000000000000001',activityKey:'test_activity'});
  assert.deepEqual(seen.map(item=>[item.method,item.url]),[['GET','/internal/discord/players/200000000000000001'],['POST','/internal/discord/interactions']]);
  assert.equal(seen[1].auth,`Bearer ${token}`);
  assert.deepEqual(seen[1].body,{discordId:'200000000000000001',interactionId:'300000000000000001',activityKey:'test_activity'});
  await assert.rejects(client.record({discordId:'invalid',interactionId:'300000000000000001',activityKey:'test_activity'}));
  assert.equal(seen.length,2);
  assert.throws(()=>createMiningBridge({origin:'http://example.com',token}));
});

test('private test command records only its invoking Discord user in the configured channel',async t=>{
  const seen=[];
  const server=http.createServer(async(req,res)=>{
    let body='';for await(const chunk of req)body+=chunk;
    seen.push({method:req.method,url:req.url,body:body?JSON.parse(body):null});
    res.writeHead(200,{'content-type':'application/json'});
    res.end(JSON.stringify(req.method==='GET'?{nickname:null,pickaxes:7,digs:2,trackedSince:1}:{recorded:true}));
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  class Builder{setName(v){this.name=v;return this}setDescription(){return this}setDefaultMemberPermissions(v){this.permissions=v;return this}toJSON(){return {name:this.name,default_member_permissions:this.permissions}}}
  const env={MINING_BRIDGE_TEST_ENABLED:'true',MINING_BRIDGE_TEST_GUILD_ID:'100000000000000001',MINING_BRIDGE_TEST_CHANNEL_ID:'100000000000000002',MINING_BRIDGE_ORIGIN:`http://127.0.0.1:${server.address().port}`,MINING_DISCORD_BRIDGE_TOKEN:'bridge-test-token-not-for-production-123456'};
  assert.equal(createMiningTestModule({env:{},SlashCommandBuilder:Builder}),null);
  const module=createMiningTestModule({env,SlashCommandBuilder:Builder});
  assert.equal(module.commandData.default_member_permissions,0);
  const replies=[];
  const interaction={isChatInputCommand:()=>true,commandName:'mining-bridge-test',guildId:env.MINING_BRIDGE_TEST_GUILD_ID,channelId:env.MINING_BRIDGE_TEST_CHANNEL_ID,
    guild:{roles:{everyone:{}}},channel:{name:'mod-only',permissionsFor:()=>({has:()=>false})},
    user:{id:'200000000000000001'},id:'300000000000000001',deferReply:async value=>replies.push(value),editReply:async value=>replies.push(value),reply:async value=>replies.push(value)};
  await module.handle({...interaction,channelId:'100000000000000003'});
  assert.equal(seen.length,0);assert.match(replies[0].content,/私人頻道/);
  await module.handle({...interaction,channel:{name:'mod-only',permissionsFor:()=>({has:()=>true})}});
  assert.equal(seen.length,0);assert.match(replies[1].content,/無法確認/);
  await module.handle(interaction);
  assert.equal(seen.length,2);assert.equal(seen[1].body.discordId,interaction.user.id);
  assert.equal(seen[1].body.interactionId,interaction.id);assert.match(replies.at(-1),/不發放獎勵/);
});
