import { ChannelType, MessageType, PermissionFlagsBits } from 'discord.js';
import { closeGiveawayPosting, GIVEAWAY_CHANNEL_ID } from './discord-giveaway-close.mjs';

export const ACTIVITY_WINDOW = Object.freeze({
  id: 'topmarket-chat-20261207-48h',
  guildId: '1541304826674155550',
  start: Date.parse('2026-12-07T20:00:00+08:00'),
  end: Date.parse('2026-12-09T20:00:00+08:00'),
  channels: Object.freeze([
    { id: '1541307245311164496', name: 'general-chat' },
    { id: '1548950663008878683', name: 'chinese' },
    { id: '1579429758008033321', name: 'x-giveaway' },
  ]),
});
const ID = /^\d{17,20}$/;
const EPOCH = 1420070400000n;
const ACTIVE_LOST = 'TIMED_ACTIVITY_OWNER_LOST';

async function requireOwner(canAct) {
  if (!await canAct()) throw Error(ACTIVE_LOST);
}

// Fetch only the fixed historical interval. The cursor is exclusive of its end,
// so even a delayed final run never reads new activity after the deadline.
export async function readActivityChannel(channel, member, { window = ACTIVITY_WINDOW, maxPages = 5000, canAct = async () => true } = {}) {
  if (!window.channels.some(c => c.id === channel?.id) || channel.guildId !== window.guildId || channel.type !== ChannelType.GuildText) throw Error('TIMED_ACTIVITY_CHANNEL_INVALID');
  if (!channel.permissionsFor(member)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory])) throw Error('TIMED_ACTIVITY_HISTORY_PERMISSION_MISSING');
  let before = ((BigInt(window.end) - EPOCH) << 22n).toString();
  const messages = new Map();
  let pages = 0;
  for (; pages < maxPages;) {
    await requireOwner(canAct);
    const page = await channel.messages.fetch({ limit: 100, before });
    pages++;
    if (!page.size) return finish();
    const ordered = [...page.values()].sort((a, b) => BigInt(a.id) > BigInt(b.id) ? -1 : BigInt(a.id) < BigInt(b.id) ? 1 : 0);
    let reachedStart = false;
    for (const message of ordered) {
      if (!ID.test(message.id) || !Number.isFinite(message.createdTimestamp)) throw Error('TIMED_ACTIVITY_MESSAGE_INVALID');
      if (message.createdTimestamp < window.start) { reachedStart = true; break; }
      if (message.createdTimestamp >= window.end) continue;
      if (![MessageType.Default, MessageType.Reply].includes(message.type) || message.system || message.author?.bot || message.webhookId) continue;
      if (!ID.test(message.author?.id || '')) throw Error('TIMED_ACTIVITY_AUTHOR_INVALID');
      messages.set(message.id, message.author.id);
    }
    if (reachedStart || page.size < 100) return finish();
    const oldest = ordered.at(-1)?.id;
    if (!oldest || BigInt(oldest) >= BigInt(before)) throw Error('TIMED_ACTIVITY_PAGINATION_STALLED');
    before = oldest;
  }
  throw Error('TIMED_ACTIVITY_SCAN_INCOMPLETE');

  function finish() {
    const entries = [...messages].map(([messageId, userId]) => ({ messageId, userId }));
    return { messageCount: entries.length, speakerCount: new Set(messages.values()).size, pages, entries };
  }
}

export async function initializeActivityArchive(db) {
  // Dedicated archive: ordinary eligibility snapshot retention never prunes it.
  await db.query(`CREATE TABLE IF NOT EXISTS public.discord_timed_activity_archives (
    report_id text PRIMARY KEY, window_start timestamptz NOT NULL,
    window_end timestamptz NOT NULL, status text NOT NULL,
    payload jsonb NOT NULL, saved_at timestamptz NOT NULL DEFAULT now()
  )`);
}

export async function loadActivityArchive(db, id = ACTIVITY_WINDOW.id) {
  const result = await db.query('SELECT payload FROM public.discord_timed_activity_archives WHERE report_id = $1', [id]);
  return result.rows[0]?.payload || null;
}

export async function saveActivityArchive(db, report) {
  await db.query(`INSERT INTO public.discord_timed_activity_archives
    (report_id, window_start, window_end, status, payload) VALUES ($1, $2, $3, $4, $5::jsonb)
    ON CONFLICT (report_id) DO NOTHING`, [report.id, report.start, report.end, report.status, JSON.stringify(report)]);
  const saved = await loadActivityArchive(db, report.id);
  if (!saved) throw Error('TIMED_ACTIVITY_ARCHIVE_NOT_SAVED');
  return saved;
}

export function activitySummary(report) {
  return { id: report.id, start: report.start, end: report.end, status: report.status, capturedAt: report.capturedAt,
    closure: report.closure,
    channels: report.channels.map(({ entries, ...channel }) => channel) };
}

export async function runActivityReport({ client, db, canAct = async () => true, now = Date.now, window = ACTIVITY_WINDOW, logger = console, closePosting = closeGiveawayPosting }) {
  if (now() < window.end) throw Error('TIMED_ACTIVITY_NOT_ENDED');
  await requireOwner(canAct);
  await initializeActivityArchive(db);
  const existing = await loadActivityArchive(db, window.id);
  const guild = await client.guilds.fetch(window.guildId);
  let closure;
  try { closure = await closePosting(guild, { end: window.end, now, canAct }); }
  catch (error) {
    if (error.message === ACTIVE_LOST) throw error;
    closure = { status: 'failed', channelId: GIVEAWAY_CHANNEL_ID, error: error.message };
    logger.error('TIMED_ACTIVITY_CLOSE_FAILED', error.message);
  }
  if (existing) {
    // Repair only the closure record on restart; never scan archived messages again.
    if (existing.closure?.status !== 'complete' && closure.status === 'complete') {
      await requireOwner(canAct);
      await db.query("UPDATE public.discord_timed_activity_archives SET payload = jsonb_set(payload, '{closure}', $2::jsonb) WHERE report_id = $1", [window.id, JSON.stringify(closure)]);
      existing.closure = closure;
    }
    logger.log('TIMED_ACTIVITY_ARCHIVED', JSON.stringify(activitySummary(existing)));
    return existing;
  }
  const channels = [];
  const member = guild.members.me || await guild.members.fetchMe();
  for (const target of window.channels) {
    await requireOwner(canAct);
    try {
      const channel = await guild.channels.fetch(target.id);
      const result = await readActivityChannel(channel, member, { window, canAct });
      channels.push({ channelId: target.id, name: target.name, status: 'complete', ...result });
    } catch (error) {
      if (error.message === ACTIVE_LOST) throw error;
      channels.push({ channelId: target.id, name: target.name, status: 'failed', speakerCount: null, messageCount: null, error: error.message });
    }
  }
  await requireOwner(canAct);
  const saved = await saveActivityArchive(db, {
    id: window.id, guildId: window.guildId,
    start: new Date(window.start).toISOString(), end: new Date(window.end).toISOString(),
    capturedAt: new Date(now()).toISOString(),
    closure,
    status: channels.every(c => c.status === 'complete') ? 'complete' : 'partial',
    basis: 'Existing human default/reply messages; bots, webhooks, system messages, reactions and threads excluded; deleted messages cannot be recovered.',
    channels,
  });
  logger.log('TIMED_ACTIVITY_ARCHIVED', JSON.stringify(activitySummary(saved)));
  return saved;
}

export function startTimedActivityReport({ client, db, canAct = async () => true, now = Date.now, window = ACTIVITY_WINDOW,
  schedule = setTimeout, cancel = clearTimeout, logger = console, closePosting = closeGiveawayPosting } = {}) {
  let timer = null;
  let pending = null;
  let closed = false;
  const active = async () => !closed && await canAct();
  async function run() {
    if (closed) return;
    if (now() < window.end) {
      timer = schedule(() => { timer = null; return run(); }, window.end - now());
      return;
    }
    pending = runActivityReport({ client, db, canAct: active, now, window, logger, closePosting });
    try { await pending; }
    catch (error) { logger.error('TIMED_ACTIVITY_FAILED', error.message); }
    // Deliberately no repeating timer or new message listener after finalization.
  }
  const ready = (async () => {
    await initializeActivityArchive(db);
    if (closed) return;
    if (now() >= window.end) return run();
    const saved = await loadActivityArchive(db, window.id);
    if (saved) { logger.log('TIMED_ACTIVITY_ARCHIVED', JSON.stringify(activitySummary(saved))); return; }
    if (closed) return;
    // Verify actual read access now, using no message content in logs.
    try {
      await requireOwner(active);
      const guild = await client.guilds.fetch(window.guildId);
      const member = guild.members.me || await guild.members.fetchMe();
      for (const target of window.channels) {
        await requireOwner(active);
        const channel = await guild.channels.fetch(target.id);
        if (channel?.guildId !== window.guildId || channel.type !== ChannelType.GuildText ||
          !channel.permissionsFor(member)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory])) throw Error(`TIMED_ACTIVITY_HISTORY_PERMISSION_MISSING:${target.id}`);
        await channel.messages.fetch({ limit: 1, before: ((BigInt(window.end) - EPOCH) << 22n).toString() });
        logger.log('TIMED_ACTIVITY_HISTORY_READY', target.id);
        if (target.id === GIVEAWAY_CHANNEL_ID) {
          const canClose = channel.permissionsFor(member).has(PermissionFlagsBits.ManageRoles);
          logger.log('TIMED_ACTIVITY_CLOSE_READY', JSON.stringify({ channelId: target.id, managePermissions: canClose }));
          if (!canClose) logger.error('TIMED_ACTIVITY_PREFLIGHT_FAILED', 'GIVEAWAY_CLOSE_PERMISSION_MISSING');
        }
      }
    } catch (error) { logger.error('TIMED_ACTIVITY_PREFLIGHT_FAILED', error.message); }
    if (closed) return;
    if (now() >= window.end) return run();
    timer = schedule(() => { timer = null; return run(); }, window.end - now());
    logger.log('TIMED_ACTIVITY_ARMED', JSON.stringify({ id: window.id, end: new Date(window.end).toISOString() }));
  })();
  ready.catch(error => logger.error('TIMED_ACTIVITY_START_FAILED', error.message));
  return { ready, async close() { closed = true; if (timer !== null) cancel(timer); await Promise.allSettled([ready, pending]); } };
}
