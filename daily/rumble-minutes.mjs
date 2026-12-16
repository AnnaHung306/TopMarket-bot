import {ChannelType, PermissionFlagsBits} from 'discord.js';
import {scanSnapshotChannel} from './message-snapshot.mjs';

// Discord snowflakes encode the message creation timestamp in milliseconds.
export function countRumbleMinutes(entries) {
  const minutesByUser = new Map();
  for (const {user_id, message_id} of entries) {
    if (!/^\d{17,20}$/.test(message_id)) throw Error('RUMBLE_MESSAGE_ID_INVALID');
    const timestamp = Number((BigInt(message_id) >> 22n) + 1420070400000n);
    const minutes = minutesByUser.get(user_id) ?? new Set();
    minutes.add(Math.floor(timestamp / 60000));
    minutesByUser.set(user_id, minutes);
  }
  return minutesByUser;
}

export async function qualifyingRumbleMembers({guild,categoryId,start,end,threshold=5}) {
  const all = await guild.channels.fetch();
  const channels = [...all.values()].filter(c => c?.parentId === categoryId && c.type === ChannelType.GuildText);
  if (!channels.length) throw Error('DAILY_GROUP_CHANNELS_MISSING');
  const entries = [];
  for (const channel of channels) {
    if (!channel.permissionsFor(guild.members.me)?.has([PermissionFlagsBits.ViewChannel,PermissionFlagsBits.ReadMessageHistory])) throw Error('DAILY_GROUP_PERMISSIONS_MISSING');
    const scan = await scanSnapshotChannel(channel,{member:guild.members.me,start,end});
    entries.push(...scan.entries);
  }
  return [...countRumbleMinutes(entries)].filter(([, minutes]) => minutes.size >= threshold).map(([userId]) => userId);
}
