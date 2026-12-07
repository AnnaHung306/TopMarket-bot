import { ChannelType, OverwriteType, PermissionFlagsBits } from 'discord.js';

export const GIVEAWAY_CHANNEL_ID = '1579429758008033321';
const WRITING = ['SendMessages', 'SendMessagesInThreads', 'CreatePublicThreads', 'CreatePrivateThreads'];
const STAFF = ['Administrator', 'ManageChannels', 'ManageMessages', 'ManageRoles'];
const isStaff = permissions => STAFF.some(name => permissions?.has(PermissionFlagsBits[name]));
const denyWriting = Object.fromEntries(WRITING.map(name => [name, false]));

// Only x-giveaway changes. Preserve staff access and all unrelated permission bits.
export async function closeGiveawayPosting(guild, { end, now = Date.now, canAct = async () => true } = {}) {
  if (now() < end) throw Error('GIVEAWAY_CLOSE_TOO_EARLY');
  async function checkOwner() { if (!await canAct()) throw Error('TIMED_ACTIVITY_OWNER_LOST'); }
  await checkOwner();
  const channel = await guild.channels.fetch(GIVEAWAY_CHANNEL_ID, { force: true });
  if (channel?.guildId !== guild.id || channel.type !== ChannelType.GuildText) throw Error('GIVEAWAY_CLOSE_CHANNEL_INVALID');
  const me = guild.members.me || await guild.members.fetchMe();
  if (!channel.permissionsFor(me)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ManageRoles])) throw Error('GIVEAWAY_CLOSE_PERMISSION_MISSING');
  const roles = await guild.roles.fetch();
  const ordinaryRoles = [...roles.values()].filter(role => !isStaff(role.permissions));
  const plans = new Map();
  const ordinaryMembers = [];

  function preserveWriting(target, type) {
    const permissions = channel.permissionsFor(target);
    if (!permissions?.has(PermissionFlagsBits.ViewChannel)) return;
    const options = Object.fromEntries(WRITING.filter(name => permissions.has(PermissionFlagsBits[name])).map(name => [name, true]));
    if (Object.keys(options).length) plans.set(target.id, { type, options });
  }
  for (const role of roles.values()) {
    if (role.id !== guild.id && isStaff(role.permissions) && !role.permissions.has(PermissionFlagsBits.Administrator)) preserveWriting(role, OverwriteType.Role);
  }
  for (const overwrite of channel.permissionOverwrites.cache.values()) {
    if (overwrite.id === guild.id) continue;
    if (overwrite.type === OverwriteType.Role) {
      const role = roles.get(overwrite.id);
      if (!role) throw Error('GIVEAWAY_CLOSE_ROLE_UNAVAILABLE');
      if (!isStaff(role.permissions)) plans.set(overwrite.id, { type: OverwriteType.Role, options: { ...denyWriting, ViewChannel: true, ReadMessageHistory: true } });
    } else {
      const member = await guild.members.fetch(overwrite.id);
      if (!member) throw Error('GIVEAWAY_CLOSE_MEMBER_UNAVAILABLE');
      if (member.id === me.id || isStaff(member.permissions)) preserveWriting(member, OverwriteType.Member);
      else {
        ordinaryMembers.push(member);
        plans.set(overwrite.id, { type: OverwriteType.Member, options: { ...denyWriting, ViewChannel: true, ReadMessageHistory: true } });
      }
    }
  }
  plans.set(guild.id, { type: OverwriteType.Role, options: { ...denyWriting, ViewChannel: true, ReadMessageHistory: true } });
  let changed = 0;
  for (const [id, { type, options }] of plans) {
    await checkOwner();
    const existing = channel.permissionOverwrites.cache.get(id);
    if (Object.entries(options).every(([name, value]) => (value ? existing?.allow : existing?.deny)?.has(PermissionFlagsBits[name]))) continue;
    await channel.permissionOverwrites.edit(id, options, { type, reason: '48-hour x-giveaway activity ended; ordinary members retain read access' });
    changed++;
  }
  await checkOwner();
  const refreshed = await guild.channels.fetch(GIVEAWAY_CHANNEL_ID, { force: true });
  for (const subject of [...ordinaryRoles, ...ordinaryMembers]) {
    const permissions = refreshed.permissionsFor(subject);
    if (!permissions?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory]) || WRITING.some(name => permissions.has(PermissionFlagsBits[name]))) throw Error('GIVEAWAY_CLOSE_VERIFICATION_FAILED');
  }
  return { status: 'complete', channelId: GIVEAWAY_CHANNEL_ID, verifiedAt: new Date(now()).toISOString(), changedOverwrites: changed };
}
