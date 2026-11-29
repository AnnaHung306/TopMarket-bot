import {createMiningBridge} from './bridge.mjs';

const id=/^\d{17,20}$/;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Disabled unless explicitly configured. Uses the existing bot connection;
// a claimed event is never automatically re-sent after an uncertain result.
export function createWheelNotifier({client,env,permissionFlags,fetchFn=fetch}){
  if(env.MINING_WHEEL_NOTIFY_ENABLED!=='true')return null;
  const guildId=env.MINING_WHEEL_NOTIFY_GUILD_ID,channelId=env.MINING_WHEEL_NOTIFY_CHANNEL_ID;
  if(!id.test(guildId||'')||!id.test(channelId||''))throw Error('MINING_WHEEL_CHANNEL_INVALID');
  const bridge=createMiningBridge({origin:env.MINING_BRIDGE_ORIGIN,token:env.MINING_DISCORD_BRIDGE_TOKEN,fetchFn});
  let running=false,timer=null;
  async function poll(){
    if(running)return;running=true;
    try{
      const channel=await client.channels.fetch(channelId);
      const permissions=channel?.permissionsFor?.(client.user);
      if(!channel||channel.id!==channelId||channel.guildId!==guildId||typeof channel.send!=='function'||!permissions||
        !permissions.has(permissionFlags.ViewChannel)||!permissions.has(permissionFlags.SendMessages)||!permissions.has(permissionFlags.MentionEveryone))return;
      const event=await bridge.claimWheelAnnouncement();
      if(event===null)return;
      if(!event||!uuid.test(event.round_id||'')||!uuid.test(event.claim_id||'')||!Number.isInteger(event.layer_index)||event.layer_index<1||event.layer_index>4||
        typeof event.layer_name!=='string'||event.layer_name.length<1||event.layer_name.length>80||!/^\d+$/.test(String(event.pool_amount))||BigInt(event.pool_amount)<=0n)throw Error('MINING_WHEEL_EVENT_INVALID');
      let messageId=null;
      try{
        const name=event.layer_name.replaceAll('@','＠').replace(/[\r\n]/g,' ');
        const sent=await channel.send({content:`@everyone B${event.layer_index+1} ${name} 已開放！開層轉盤獎池共有 ${event.pool_amount} 把礦鎬，最先進入的 10 位不同玩家各有一次機會。`,allowedMentions:{parse:['everyone']}});
        if(!id.test(sent?.id||''))throw Error('MINING_WHEEL_MESSAGE_INVALID');
        messageId=sent.id;
      }finally{
        await bridge.finishWheelAnnouncement({roundId:event.round_id,claimId:event.claim_id,messageId});
      }
    }finally{running=false}
  }
  function start(){if(timer)return;timer=setInterval(()=>void poll().catch(()=>console.error('MINING_WHEEL_NOTIFY_FAILED')),30000);timer.unref?.();void poll().catch(()=>console.error('MINING_WHEEL_NOTIFY_FAILED'))}
  function stop(){if(timer)clearInterval(timer);timer=null}
  return {poll,start,stop};
}
