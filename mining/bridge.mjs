const snowflake=/^\d{17,20}$/;
const activityKey=/^[a-z0-9][a-z0-9_-]{0,63}$/;

// This client does not log credentials or accept wallet / X information.
export function createMiningBridge({origin,token,fetchFn=fetch}){
  const base=new URL(origin);
  if(base.origin!==origin||!(base.protocol==='https:'||(base.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(base.hostname))))throw Error('MINING_BRIDGE_ORIGIN_INVALID');
  if(typeof token!=='string'||token.length<32)throw Error('MINING_BRIDGE_TOKEN_INVALID');
  async function request(path,options={}){
    const response=await fetchFn(new URL(path,base),{...options,headers:{Authorization:`Bearer ${token}`,...(options.body?{'Content-Type':'application/json'}:{})},signal:AbortSignal.timeout(10000)});
    const body=await response.json().catch(()=>null);
    if(!response.ok){const error=Error('MINING_BRIDGE_REQUEST_FAILED');error.status=response.status;throw error}
    if(!body||typeof body!=='object'||Array.isArray(body))throw Error('MINING_BRIDGE_RESPONSE_INVALID');
    return body;
  }
  return {
    async layerNotifications(){return request('/internal/discord/layer-notifications')},
    async claimLayerNotification(){
      const data=await request('/internal/discord/layer-notifications/claim',{method:'POST',body:'{}'});
      if(!Object.hasOwn(data,'notification'))throw Error('MINING_BRIDGE_RESPONSE_INVALID');
      return data.notification;
    },
    async startLayerNotification(data){return request('/internal/discord/layer-notifications/sending',{method:'POST',body:JSON.stringify(data)})},
    async finishLayerNotification(data){return request('/internal/discord/layer-notifications/result',{method:'POST',body:JSON.stringify(data)})},
    async failLayerNotification(data){return request('/internal/discord/layer-notifications/failure',{method:'POST',body:JSON.stringify(data)})},
    async player(discordId){
      if(typeof discordId!=='string'||!snowflake.test(discordId))throw Error('MINING_DISCORD_ID_INVALID');
      const data=await request(`/internal/discord/players/${discordId}`);
      if(Object.keys(data).sort().join(',')!=='digs,nickname,pickaxes,trackedSince'||!(data.nickname===null||typeof data.nickname==='string')||!Number.isSafeInteger(data.pickaxes)||data.pickaxes<0||
        !(data.digs===null||(Number.isSafeInteger(data.digs)&&data.digs>=0))||
        !(data.trackedSince===null||(Number.isSafeInteger(data.trackedSince)&&data.trackedSince>=0)))throw Error('MINING_BRIDGE_RESPONSE_INVALID');
      return data;
    },
    async record({discordId,interactionId,activityKey:key}){
      if(typeof discordId!=='string'||!snowflake.test(discordId)||typeof interactionId!=='string'||!snowflake.test(interactionId)||typeof key!=='string'||!activityKey.test(key))throw Error('MINING_INTERACTION_INVALID');
      const data=await request('/internal/discord/interactions',{method:'POST',body:JSON.stringify({discordId,interactionId,activityKey:key})});
      if(data.recorded!==true)throw Error('MINING_BRIDGE_RESPONSE_INVALID');
      return data;
    },
  };
}
