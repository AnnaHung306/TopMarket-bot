import { PermissionFlagsBits } from 'discord.js';

const GUILD = '1541304826674155550';
export const MOD_CHANNEL = '1572821315507855430';
const COMMUNITY_CHANNELS = new Set(['1541307245311164496', '1548950663008878683']);
export const SCAM_CHANNELS = new Set([...COMMUNITY_CHANNELS, '1579429758008033321']);
const COMMUNITY_START = Date.parse('2026-11-23T09:00:00+08:00');

// Public monitoring requires both explicit configuration and the agreed time.
function scopedChannels(channels, { communityEnabled = false, now = Date.now } = {}) {
  return message => message.guildId === GUILD && (
    message.channelId === MOD_CHANNEL ||
    (communityEnabled && now() >= COMMUNITY_START && channels.has(message.channelId))
  );
}

export function createChannelScope(options) {
  return scopedChannels(COMMUNITY_CHANNELS, options);
}

// Giveaway monitoring only enables scam checks; other chat automation keeps its own scope.
export function createScamChannelScope({ communityEnabled = false, now = Date.now } = {}) {
  return message => {
    if (message.guildId !== GUILD) return false;
    if (message.channelId === MOD_CHANNEL) return true;
    if (!communityEnabled || now() < COMMUNITY_START) return false;
    if (SCAM_CHANNELS.has(message.channelId)) return true;
    const channel = message.channel;
    const role = message.guild?.roles?.cache?.get('1547133122343084043');
    if (!channel?.isTextBased?.() || !role || !channel.permissionsFor) return false;
    try {
      const permissions = channel.permissionsFor(role);
      const send = channel.isThread?.() ? PermissionFlagsBits.SendMessagesInThreads : PermissionFlagsBits.SendMessages;
      return !!permissions?.has([PermissionFlagsBits.ViewChannel, send]);
    } catch (error) {
      console.error('Scam channel permission check failed:', error.code ?? error.message);
      return false;
    }
  };
}

export async function moderatorChannel(message) {
  if (message.channelId === MOD_CHANNEL) return message.channel;
  const channel = await message.guild?.channels.fetch(MOD_CHANNEL);
  if (!channel?.send || channel.id !== MOD_CHANNEL || channel.guildId !== GUILD) throw Error('MOD_CHANNEL_UNAVAILABLE');
  const permissions = channel.permissionsFor(message.guild.members.me);
  if (!permissions?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages])) throw Error('MOD_CHANNEL_PERMISSION_MISSING');
  return channel;
}
