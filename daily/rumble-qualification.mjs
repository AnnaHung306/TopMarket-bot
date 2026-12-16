import {PermissionFlagsBits} from 'discord.js';
import {giveawayCountWindow} from './giveaway-count-window.mjs';
import {giveawayResetDay} from './giveaway-fixed-reset.mjs';
import {qualifyingRumbleMembers} from './rumble-minutes.mjs';
import {stableMemberInventory} from './verified-audience.mjs';

// A separate ledger is essential: this module never modifies Giveaway grants.
export function createRumbleQualification({guildId,roleId,giveawayRoleId,categoryId,client,sql,now=Date.now,unverifiedRoleId=null,collect=qualifyingRumbleMembers,inventory=stableMemberInventory}) {
  const valid=id=>/^\d{17,20}$/.test(id||'');
  if(![guildId,roleId,giveawayRoleId,categoryId].every(valid) || roleId===giveawayRoleId || (unverifiedRoleId && !valid(unverifiedRoleId))) throw Error('RUMBLE_CONFIGURATION_INVALID');
  let running=false;
  async function initialize() {
    await sql`CREATE TABLE IF NOT EXISTS daily_rumble_role_grants (role_id text NOT NULL, user_id text NOT NULL, activity_day text NOT NULL, PRIMARY KEY(role_id,user_id))`;
    await sql`CREATE TABLE IF NOT EXISTS daily_rumble_role_resets (role_id text NOT NULL, reset_day text NOT NULL, completed_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(role_id,reset_day))`;
  }
  async function tick() {
    if(running) return;
    running=true;
    try {
      const timestamp=now(), resetDay=giveawayResetDay(timestamp), window=giveawayCountWindow(timestamp);
      const guild=await client.guilds.fetch(guildId);
      const role=await guild.roles.fetch(roleId);
      if(!role || !guild.members.me?.permissions.has(PermissionFlagsBits.ManageRoles) || role.position>=guild.members.me.roles.highest.position) throw Error('RUMBLE_ROLE_NOT_MANAGEABLE');
      const [reset]=await sql`SELECT completed_at FROM daily_rumble_role_resets WHERE role_id=${roleId} AND reset_day=${resetDay}`;
      if(!reset) {
        const all=await inventory(guild,member=>member.roles.cache.has(roleId));
        const members=[...all.values()];
        if(members.some(member=>!member.roles?.cache)) throw Error('RUMBLE_MEMBER_ROLES_UNAVAILABLE');
        const holders=members.filter(member=>member.roles.cache.has(roleId));
        if(holders.some(member=>!member.manageable)) throw Error('RUMBLE_MEMBER_NOT_MANAGEABLE');
        for(const member of holders) {
          if(giveawayResetDay(now())!==resetDay) throw Error('RUMBLE_RESET_DAY_CHANGED');
          await member.roles.remove(roleId,'Daily Rumble qualification reset');
        }
        await sql`INSERT INTO daily_rumble_role_resets(role_id,reset_day) VALUES (${roleId},${resetDay}) ON CONFLICT DO NOTHING`;
      }
      const stale=await sql`SELECT user_id,activity_day FROM daily_rumble_role_grants WHERE role_id=${roleId} AND activity_day < ${resetDay}`;
      for(const row of stale) {
        let member;
        try {member=await guild.members.fetch({user:row.user_id,force:true});}
        catch(error) {if(error.code!==10007) throw error;}
        if(member && !member.roles?.cache) throw Error('RUMBLE_MEMBER_ROLES_UNAVAILABLE');
        if(member?.roles.cache.has(roleId)) {
          if(!member.manageable) throw Error('RUMBLE_MEMBER_NOT_MANAGEABLE');
          await member.roles.remove(roleId,'Daily Rumble qualification reset');
        }
        await sql`DELETE FROM daily_rumble_role_grants WHERE role_id=${roleId} AND user_id=${row.user_id} AND activity_day=${row.activity_day}`;
      }
      if(!window) return;
      // If verification is withdrawn during the day, do not leave a recorded
      // Rumble grant active until the next morning.
      if(unverifiedRoleId) {
        const current=await sql`SELECT user_id,activity_day FROM daily_rumble_role_grants WHERE role_id=${roleId} AND activity_day=${window.day}`;
        for(const row of current) {
          let member;
          try {member=await guild.members.fetch({user:row.user_id,force:true});}
          catch(error) {if(error.code===10007) continue; throw error;}
          if(!member.roles?.cache) throw Error('RUMBLE_MEMBER_ROLES_UNAVAILABLE');
          if(member.roles.cache.has(roleId) && member.roles.cache.has(unverifiedRoleId)) {
            if(!member.manageable) throw Error('RUMBLE_MEMBER_NOT_MANAGEABLE');
            await member.roles.remove(roleId,'Rumble member is unverified');
          }
        }
      }
      const members=await collect({guild,categoryId,start:window.start,end:Math.min(timestamp+1,window.end),threshold:5});
      for(const userId of new Set(members)) {
        if(!valid(userId)) throw Error('RUMBLE_MEMBER_ID_INVALID');
        if(now()>=window.end) break;
        let member;
        try {member=await guild.members.fetch({user:userId,force:true});}
        catch(error) {if(error.code===10007) continue; throw error;}
        if(!member.roles?.cache) throw Error('RUMBLE_MEMBER_ROLES_UNAVAILABLE');
        if(member.user.bot || !member.manageable || (unverifiedRoleId && member.roles.cache.has(unverifiedRoleId))) continue;
        if(member.roles.cache.has(roleId)) {
          const [grant]=await sql`SELECT activity_day FROM daily_rumble_role_grants WHERE role_id=${roleId} AND user_id=${userId}`;
          if(!grant || grant.activity_day!==window.day) await sql`INSERT INTO daily_rumble_role_grants(role_id,user_id,activity_day) VALUES (${roleId},${userId},${window.day}) ON CONFLICT(role_id,user_id) DO UPDATE SET activity_day=excluded.activity_day`;
          continue;
        }
        await sql`INSERT INTO daily_rumble_role_grants(role_id,user_id,activity_day) VALUES (${roleId},${userId},${window.day}) ON CONFLICT(role_id,user_id) DO UPDATE SET activity_day=excluded.activity_day`;
        await member.roles.add(roleId,'Daily Rumble message threshold reached');
      }
    } finally {running=false;}
  }
  return {initialize,tick};
}
