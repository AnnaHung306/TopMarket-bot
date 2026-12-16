import {PermissionFlagsBits} from 'discord.js';

// The gateway's memberCount is a cached value. It cannot prove that a REST
// list is incomplete. Require two complete consecutive REST walks to agree
// on every member ID and each caller's security check. Even a short page requires a final empty
// page; unstable or malformed walks fail closed.
async function snapshot(guild,memberKey) {
  const result=new Map();
  let after;
  for(let page=0;page<100;page++) {
    const members=await guild.members.list({limit:1000,after,cache:false});
    if(!members || typeof members.values!=='function' || !Number.isInteger(members.size) || members.size>1000) throw Error('DAILY_MEMBER_SCAN_INCOMPLETE');
    if(members.size===0) {
      if(!result.size) throw Error('DAILY_MEMBER_SCAN_INCOMPLETE');
      return result;
    }
    let highest;
    for(const member of members.values()) {
      if(!member?.roles?.cache || typeof member.roles.cache.keys!=='function' || !/^\d+$/.test(member.id||'') || result.has(member.id) || (after && BigInt(member.id)<=BigInt(after))) throw Error('DAILY_MEMBER_SCAN_INCOMPLETE');
      const roles=[...member.roles.cache.keys()];
      if(roles.some(id=>typeof id!=='string')) throw Error('DAILY_MEMBER_SCAN_INCOMPLETE');
      result.set(member.id,{member,key:memberKey(member)});
      if(!highest || BigInt(member.id)>BigInt(highest)) highest=member.id;
    }
    if(!highest || (after && BigInt(highest)<=BigInt(after))) throw Error('DAILY_MEMBER_SCAN_INCOMPLETE');
    after=highest;
  }
  throw Error('DAILY_MEMBER_SCAN_INCOMPLETE');
}

function sameSnapshot(first,second) {
  if(first.size!==second.size) return false;
  for(const [id,item] of first) {
    const other=second.get(id);
    if(!other || other.key!==item.key) return false;
  }
  return true;
}

// A complete, stable inventory is required before any permission or role
// reconciliation. One new pair is allowed if members change during the walk.
export async function stableMemberInventory(guild,memberKey) {
  let stable;
  for(let attempt=0;attempt<2;attempt++) {
    const first=await snapshot(guild,memberKey),second=await snapshot(guild,memberKey);
    if(sameSnapshot(first,second)) {stable=second;break;}
    if(attempt===1) throw Error(`DAILY_MEMBER_SCAN_INCOMPLETE first=${first.size} second=${second.size} gateway=${guild.memberCount ?? 'unknown'}`);
  }
  return new Map([...stable].map(([id,item])=>[id,item.member]));
}

export async function assertUnverifiedCannotView({guild,channel,unverifiedRoleId,verifiedRoleId}) {
  const view=PermissionFlagsBits.ViewChannel;
  const stable=await stableMemberInventory(guild,member=>{
    if(!member.roles.cache.has(unverifiedRoleId)) return 'outside-check';
    // Other roles still matter if they alter actual access, e.g. Administrator.
    return JSON.stringify([
      Boolean(verifiedRoleId && member.roles.cache.has(verifiedRoleId)),
      channel.permissionsFor(member)?.has(view)===false,
    ]);
  });
  for(const item of stable.values()) {
    let member=item;
    if(verifiedRoleId && member.roles.cache.has(verifiedRoleId) && member.roles.cache.has(unverifiedRoleId)) {
      try {
        member=await guild.members.fetch({user:member.id,force:true,cache:false});
        if(!member?.roles?.cache) throw Error('member roles unavailable');
        if(!member.roles.cache.has(verifiedRoleId) || !member.roles.cache.has(unverifiedRoleId)) {
          if(member.roles.cache.has(unverifiedRoleId) && channel.permissionsFor(member)?.has(PermissionFlagsBits.ViewChannel)!==false) throw Error('unverified member can view');
          continue;
        }
        await member.roles.remove(unverifiedRoleId,'Reconcile verified and unverified roles for daily activities');
        member=await guild.members.fetch({user:member.id,force:true,cache:false});
        if(member?.roles?.cache && !member.roles.cache.has(verifiedRoleId) && !member.roles.cache.has(unverifiedRoleId)) {
          await member.roles.add(unverifiedRoleId,'Restore unverified role after concurrent verification change');
          throw Error('verification changed during reconciliation');
        }
      } catch(cause) {throw new Error('DAILY_UNVERIFIED_ROLE_RECONCILIATION_FAILED',{cause});}
      if(!member?.roles?.cache || member.roles.cache.has(unverifiedRoleId)) throw Error('DAILY_UNVERIFIED_ROLE_RECONCILIATION_FAILED');
    }
    if(member.roles.cache.has(unverifiedRoleId) && channel.permissionsFor(member)?.has(PermissionFlagsBits.ViewChannel)!==false) throw Error('DAILY_UNVERIFIED_MEMBER_CAN_VIEW');
  }
}
