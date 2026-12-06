import {createMiningBridge} from './bridge.mjs';

const snowflake=/^\d{17,20}$/;
const marker=id=>`mining-layer:${id}`;
const error=code=>Object.assign(Error(code),{code});
const needed=['ViewChannel','SendMessages','ReadMessageHistory','EmbedLinks','MentionEveryone'];

function validateNotification(data,gameUrl){
  if(!data||!/^[a-f0-9]{64}$/.test(data.id||'')||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(data.claimId||'')||
    data.generation!=='event-2026'||!Number.isInteger(data.layer)||data.layer<1||data.layer>4||
    typeof data.name!=='string'||!data.name.trim()||data.name.length>100||/[\r\n@]/.test(data.name)||
    !Number.isSafeInteger(data.availableAt)||data.gameUrl!==gameUrl||typeof data.recovery!=='boolean'||
    !(data.sendStartedAt===null||Number.isSafeInteger(data.sendStartedAt))||data.recovery!==(data.sendStartedAt!==null))throw error('MINING_LAYER_PAYLOAD_INVALID');
  return data;
}

export function layerMessage(notification){
  return {content:`@everyone ⛏️ B${notification.layer+1} ${notification.name} 已開放！\n前往已開啟的下礦門，繼續探索下一層。\n${notification.gameUrl}`,
    allowedMentions:{parse:['everyone'],users:[],roles:[],repliedUser:false},
    nonce:notification.id.slice(0,24),enforceNonce:true,
    embeds:[{color:0x32dcf4,footer:{text:marker(notification.id)}}]};
}

// Reconcile an interrupted send by its durable event marker. Absence from a
// bounded history scan is NOT proof of non-delivery, so it never causes a ping.
async function findDelivery(channel,notification,botId){
  const since=notification.sendStartedAt-5000;let before;
  for(let page=0;page<10;page++){
    const messages=await channel.messages.fetch({limit:100,...(before?{before}:{}),cache:false});
    const batch=[...messages.values()];
    const found=batch.find(message=>message.author?.id===botId&&message.embeds?.some(embed=>embed.footer?.text===marker(notification.id)));
    if(found)return found;
    if(batch.length<100||batch.some(message=>message.createdTimestamp<since))return null;
    const oldest=batch.reduce((a,b)=>BigInt(a.id)<BigInt(b.id)?a:b);
    if(oldest.id===before)throw error('MINING_LAYER_HISTORY_CURSOR_INVALID');
    before=oldest.id;
  }
  return null;
}

export function createLayerNotifier({client,env,PermissionsBitField,fetchFn=fetch,logger=console}){
  if(env.MINING_LAYER_NOTIFICATIONS_ENABLED!=='true')return null;
  const mode=env.MINING_LAYER_NOTIFICATIONS_MODE||'dry-run';
  if(!['dry-run','send'].includes(mode)||mode==='send'&&(env.MINING_BRIDGE_TEST_ENABLED==='true'||env.RAILWAY_ENVIRONMENT_NAME==='testing'||env.MINING_TEST_X_ID))throw error('MINING_LAYER_MODE_INVALID');
  const guildId=env.MINING_LAYER_NOTIFICATION_GUILD_ID,channelId=env.MINING_LAYER_NOTIFICATION_CHANNEL_ID;
  if(!snowflake.test(guildId||'')||!snowflake.test(channelId||''))throw error('MINING_LAYER_TARGET_INVALID');
  const channelName=env.MINING_LAYER_NOTIFICATION_CHANNEL_NAME||'event-announcement';
  if(typeof channelName!=='string'||channelName.length>100||!channelName.endsWith('event-announcement')||/[\r\n\p{Cc}\p{Cf}]/u.test(channelName))throw error('MINING_LAYER_TARGET_NAME_INVALID');
  const gameUrl=env.MINING_LAYER_NOTIFICATION_GAME_URL;
  let url;try{url=new URL(gameUrl)}catch{throw error('MINING_LAYER_URL_INVALID')}
  if(url.protocol!=='https:'||url.search||url.hash||url.username||url.password)throw error('MINING_LAYER_URL_INVALID');
  const bridge=createMiningBridge({origin:env.MINING_BRIDGE_ORIGIN,token:env.MINING_DISCORD_BRIDGE_TOKEN,fetchFn});
  let busy=false,timer,stopped=true,errors=0,lastDryRun=null;
  async function preflight(){
    const guild=await client.guilds.fetch(guildId),member=await guild.members.fetchMe({force:true});
    // A reconnect may have missed role updates; use fresh role permissions.
    await guild.roles.fetch();
    const channel=await client.channels.fetch(channelId,{force:true});
    if(!channel||channel.id!==channelId||channel.guildId!==guildId||![0,5].includes(channel.type)||channel.name!==channelName)throw error('MINING_LAYER_CHANNEL_MISMATCH');
    const permissions=channel.permissionsFor(member);
    for(const name of needed)if(!permissions?.has(PermissionsBitField.Flags[name]))throw error(`MINING_LAYER_PERMISSION_${name.toUpperCase()}`);
    return channel;
  }
  async function recordDelivery(notification,message){
    if(!snowflake.test(message?.id||'')||message.author?.id!==client.user.id)throw error('MINING_LAYER_RECEIPT_INVALID');
    const result=await bridge.finishLayerNotification({eventId:notification.id,claimId:notification.claimId,messageId:message.id});
    if(result.recorded!==true)throw error('MINING_LAYER_RECEIPT_NOT_RECORDED');
    if(message.mentions?.everyone!==true)logger.error('MINING_LAYER_DELIVERED_WITHOUT_EVERYONE');
    return {delivered:true,messageId:message.id};
  }
  async function poll(){
    if(busy)return {busy:true};busy=true;
    try{
      const channel=await preflight();
      if(mode==='dry-run'){
        const result=await bridge.layerNotifications();
        if(typeof result.enabled!=='boolean'||!Array.isArray(result.notifications))throw error('MINING_LAYER_PREVIEW_INVALID');
        const digest=JSON.stringify(result.notifications.map(item=>[item.id,item.status]));
        if(digest!==lastDryRun){lastDryRun=digest;logger.info('MINING_LAYER_DRY_RUN_READY',JSON.stringify({enabled:result.enabled,count:result.notifications.length}));}
        return {mode,permissions:true,...result};
      }
      const data=await bridge.claimLayerNotification();if(data===null)return {idle:true};
      const notification=validateNotification(data,gameUrl);
      if(notification.recovery){
        const message=await findDelivery(channel,notification,client.user.id);
        if(message)return await recordDelivery(notification,message);
        await bridge.failLayerNotification({eventId:notification.id,claimId:notification.claimId,reason:'delivery_uncertain',httpStatus:null});
        throw error('MINING_LAYER_DELIVERY_UNCERTAIN_REVIEW_REQUIRED');
      }
      const started=await bridge.startLayerNotification({eventId:notification.id,claimId:notification.claimId});
      if(started.recorded!==true)throw error('MINING_LAYER_SEND_NOT_RECORDED');
      let message;
      try{message=await channel.send(layerMessage(notification))}
      catch(cause){
        if([400,401,403,404,429].includes(cause.status))await bridge.failLayerNotification({eventId:notification.id,claimId:notification.claimId,reason:'discord_rejected',httpStatus:cause.status});
        // Timeouts, disconnects and 5xx may have already created the message.
        // Leave the durable sending state for reconciliation after its lease.
        throw error('MINING_LAYER_DISCORD_SEND_FAILED');
      }
      return await recordDelivery(notification,message);
    }finally{busy=false}
  }
  function start(){
    if(!stopped)return;stopped=false;
    const tick=async()=>{
      try{await poll();errors=0}catch(cause){errors++;logger.error('MINING_LAYER_POLL_FAILED',cause.code||cause.name)}
      if(!stopped){timer=setTimeout(tick,Math.min(300000,30000*2**Math.min(errors,4)));timer.unref?.()}
    };
    void tick();
  }
  function stop(){stopped=true;clearTimeout(timer)}
  return {mode,preflight,poll,start,stop};
}
