import {PermissionFlagsBits} from 'discord.js';
import {dateKey,midnight,isActivityDay} from './time.mjs';
import {fetchConfirmedBoatResult} from './giveaway-boat-result.mjs';
import {stableMemberInventory} from './verified-audience.mjs';

const DAY=86400000;
const validDate=day=>/^\d{4}-\d{2}-\d{2}$/.test(day||'') && Number.isFinite(midnight(day)) && dateKey(midnight(day))===day;
const uncertainReset=row=>Object.assign(Error('DAILY_GIVEAWAY_RESET_ACTION_UNCERTAIN'),{resetDay:row.day,memberId:row.action_user_id||null,startedAt:row.action_started_at||null});

export function giveawayResetDay(now) {
  if(!Number.isFinite(now)) throw Error('DAILY_GIVEAWAY_TIME_INVALID');
  const today=dateKey(now);
  return now>=midnight(today)+9*3600000 ? today : dateKey(midnight(today)-DAY);
}

// Require confirmation before removing any role. Interrupted resets are
// retried before grants and the role itself is never recreated.
export async function resetFixedGiveawayRole({guild,sql,roleId,enabledFrom,ownerId,boatId,channelId,ownedFrom=null,transitionConfirmed=null,now=Date.now,ownedResetLock=null}) {
  if(!validDate(enabledFrom)) throw Error('DAILY_GIVEAWAY_PERSISTENCE_START_REQUIRED');
  if(!/^[a-f0-9-]{36}$/i.test(ownerId||'')) throw Error('DAILY_GIVEAWAY_RESET_OWNER_INVALID');
  const day=giveawayResetDay(now());
  if(day<enabledFrom) return {day,active:false};
  if(ownedFrom && day>=ownedFrom && transitionConfirmed!==ownedFrom) throw Error('DAILY_GIVEAWAY_TRANSITION_NOT_CONFIRMED');
  const owned=Boolean(ownedFrom && day>=ownedFrom);
  if(owned) {
    const [done]=await sql`SELECT owner_id,completed_at,lock_version,action_pending FROM daily_giveaway_fixed_role_resets WHERE day=${day}`;
    if(done?.completed_at) {
      const [uncertain]=await sql`SELECT day,action_user_id,action_started_at FROM daily_giveaway_fixed_role_resets WHERE action_pending=true AND completed_at IS NULL ORDER BY day LIMIT 1`;
      if(uncertain) throw uncertainReset(uncertain);
      return {day,active:true,alreadyComplete:true};
    }
    if(typeof ownedResetLock!=='function') throw Error('DAILY_GIVEAWAY_RESET_LOCK_REQUIRED');
    return ownedResetLock({day,run:assertHeld=>performReset(assertHeld,true)});
  }
  return performReset(async()=>{},false);

  async function performReset(assertHeld,recoverable) {
  const ensureCurrent=async()=>{
    await assertHeld();
    if(giveawayResetDay(now())!==day) throw Error('DAILY_GIVEAWAY_RESET_DAY_CHANGED');
  };
  await ensureCurrent();
  if(recoverable) {
    const [uncertain]=await sql`SELECT day,action_user_id,action_started_at FROM daily_giveaway_fixed_role_resets WHERE action_pending=true AND completed_at IS NULL ORDER BY day LIMIT 1`;
    if(uncertain) throw uncertainReset(uncertain);
  }
  const [existing]=await sql`SELECT owner_id,completed_at,lock_version,action_pending FROM daily_giveaway_fixed_role_resets WHERE day=${day}`;
  if(existing?.completed_at) return {day,active:true,alreadyComplete:true};
  // A database connection can die while a Discord request is still in flight.
  // The server may apply that request later, so do not grant new roles until
  // a moderator has resolved the uncertain outcome.
  if(recoverable && existing?.action_pending) throw Error('DAILY_GIVEAWAY_RESET_ACTION_UNCERTAIN');
  // Never take over a legacy reset: it did not hold the new session lock.
  if(existing && existing.owner_id!==ownerId && (!recoverable || existing.lock_version!==1)) throw Error('DAILY_GIVEAWAY_RESET_NEEDS_REVIEW');
  // Fail closed: the previous weekday must be explicitly registered and the
  // original Boat message must show a completed draw before role removal.
  if(!ownedFrom || day<ownedFrom) {
    let previous=dateKey(midnight(day)-DAY);
    while(!isActivityDay(previous)) previous=dateKey(midnight(previous)-DAY);
    const [session]=await sql`SELECT channel_id,message_id FROM daily_giveaway_sessions WHERE day=${previous}`;
    let confirmed=false;
    if(session && session.channel_id===channelId && boatId) {
      try { confirmed=await fetchConfirmedBoatResult(guild,session,boatId); } catch { /* Unknown is unsafe. */ }
    }
    if(!confirmed) throw Error('DAILY_GIVEAWAY_PRIOR_DRAW_UNCONFIRMED');
  }
  const role=await guild.roles.fetch(roleId);
  if(!role || !guild.members.me?.permissions.has(PermissionFlagsBits.ManageRoles) || role.position>=guild.members.me.roles.highest.position) throw Error('DAILY_GIVEAWAY_ROLE_NOT_MANAGEABLE');
  const all=await stableMemberInventory(guild,member=>member.roles.cache.has(roleId));
  if([...all.values()].some(member=>!member.roles?.cache)) throw Error('DAILY_GIVEAWAY_MEMBER_ROLES_UNAVAILABLE');
  const holders=[...all.values()].filter(member=>member.roles?.cache?.has(roleId));
  if(holders.some(member=>!member.manageable)) throw Error('DAILY_GIVEAWAY_ROLE_HOLDER_NOT_MANAGEABLE');
  await ensureCurrent();
  const version=recoverable?1:0;
  const [claim]=await sql`INSERT INTO daily_giveaway_fixed_role_resets(day,owner_id,lock_version) VALUES (${day},${ownerId},${version}) ON CONFLICT(day) DO UPDATE SET owner_id=excluded.owner_id,lock_version=excluded.lock_version WHERE (daily_giveaway_fixed_role_resets.owner_id=excluded.owner_id OR (daily_giveaway_fixed_role_resets.lock_version=1 AND excluded.lock_version=1)) AND daily_giveaway_fixed_role_resets.completed_at IS NULL RETURNING owner_id`;
  if(!claim) throw Error('DAILY_GIVEAWAY_RESET_NEEDS_REVIEW');
  for(const member of holders) {
    await ensureCurrent();
    if(recoverable) {
      if(!/^\d{17,20}$/.test(member.id||'')) throw Error('DAILY_GIVEAWAY_MEMBER_ID_INVALID');
      const [pending]=await sql`UPDATE daily_giveaway_fixed_role_resets SET action_pending=true,action_user_id=${member.id},action_started_at=now() WHERE day=${day} AND owner_id=${ownerId} AND completed_at IS NULL AND action_pending=false RETURNING owner_id`;
      if(!pending) throw Error('DAILY_GIVEAWAY_RESET_ACTION_UNCERTAIN');
      await ensureCurrent();
    }
    await member.roles.remove(roleId,'Daily giveaway qualification reset');
    // Once Discord has acknowledged the request it is no longer in flight.
    // Clear its marker even if the advisory connection died while waiting;
    // another worker cannot take over while that marker remains set.
    if(recoverable) {
      const [cleared]=await sql`UPDATE daily_giveaway_fixed_role_resets SET action_pending=false,action_user_id=NULL,action_started_at=NULL WHERE day=${day} AND owner_id=${ownerId} AND completed_at IS NULL AND action_pending=true RETURNING owner_id`;
      if(!cleared) throw Error('DAILY_GIVEAWAY_RESET_ACTION_UNCERTAIN');
    }
    await ensureCurrent();
  }
  const [finished]=await sql`UPDATE daily_giveaway_fixed_role_resets SET completed_at=now() WHERE day=${day} AND owner_id=${ownerId} AND completed_at IS NULL AND action_pending=false RETURNING owner_id`;
  if(!finished) throw Error('DAILY_GIVEAWAY_RESET_OWNERSHIP_LOST');
  return {day,active:true,removed:holders.length};
  }
}
