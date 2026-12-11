import assert from 'node:assert/strict';
import { ChannelType, MessageType, PermissionsBitField, PermissionFlagsBits, OverwriteType } from 'discord.js';
import { ACTIVITY_WINDOW as window, readActivityChannel, runActivityReport, startTimedActivityReport } from './discord-timed-activity.mjs';
import { closeGiveawayPosting, GIVEAWAY_CHANNEL_ID } from './discord-giveaway-close.mjs';

const user = '123456789012345678';
const id = (time, sequence = 0) => (((BigInt(time) - 1420070400000n) << 22n) + BigInt(sequence)).toString();
const message = (time, sequence = 0, extra = {}) => ({ id: id(time, sequence), createdTimestamp: time, type: MessageType.Default, author: { id: user, bot: false }, ...extra });
const calls = [];
const humans = Array.from({ length: 120 }, (_, i) => message(window.start + i, 0, { author: { id: String(BigInt(user) + BigInt(i % 3)), bot: false }, content: i % 2 ? '' : 'ordinary message' }));
const source = [...humans,
  message(window.start - 1), message(window.end), message(window.end + 1),
  message(window.start + 200, 1, { author: { id: user, bot: true } }),
  message(window.start + 200, 2, { webhookId: 'webhook' }),
  message(window.start + 200, 3, { system: true }),
  message(window.start + 200, 4, { type: MessageType.ChannelPinnedMessage }),
  message(window.end - 1, 1, { type: MessageType.Reply }),
];
function channel(channelId = window.channels[0].id, data = source) {
  return { id: channelId, guildId: window.guildId, type: ChannelType.GuildText,
    permissionsFor: () => new PermissionsBitField(['ViewChannel', 'ReadMessageHistory', 'ManageRoles']),
    messages: { fetch: async options => {
      calls.push({ channelId, ...options });
      const rows = data.filter(m => BigInt(m.id) < BigInt(options.before || id(window.end + 10000))).sort((a, b) => BigInt(a.id) > BigInt(b.id) ? -1 : 1).slice(0, options.limit);
      return new Map(rows.map(m => [m.id, m]));
    } },
  };
}
const first = channel();
const result = await readActivityChannel(first, {});
assert.equal(result.messageCount, 121);
assert.equal(result.speakerCount, 3);
assert.equal(result.pages, 2);
assert.ok(result.entries.some(e => e.messageId === id(window.start)));
assert.ok(result.entries.every(e => e.messageId !== id(window.end)));
assert.ok(calls.every(call => BigInt(call.before) <= BigInt(id(window.end))));
await assert.rejects(() => readActivityChannel(first, {}, { maxPages: 1 }), /SCAN_INCOMPLETE/);
await assert.rejects(() => readActivityChannel({ ...first, id: 'another-channel' }, {}), /CHANNEL_INVALID/);
await assert.rejects(() => readActivityChannel({ ...first, permissionsFor: () => new PermissionsBitField() }, {}), /PERMISSION_MISSING/);
await assert.rejects(() => readActivityChannel(first, {}, { canAct: async () => false }), /OWNER_LOST/);

function database() {
  const reports = new Map();
  return { reports, query: async (sql, values = []) => {
    if (sql.startsWith('CREATE TABLE')) return { rows: [] };
    if (sql.startsWith('SELECT payload')) return { rows: reports.has(values[0]) ? [{ payload: structuredClone(reports.get(values[0])) }] : [] };
    if (sql.startsWith('INSERT INTO public.discord_timed_activity_archives')) { if (!reports.has(values[0])) reports.set(values[0], JSON.parse(values[4])); return { rows: [] }; }
    if (sql.startsWith('UPDATE public.discord_timed_activity_archives')) { reports.get(values[0]).closure = JSON.parse(values[1]); return { rows: [] }; }
    throw Error('unexpected SQL; must never touch eligibility tables');
  } };
}
const guild = { id: window.guildId, members: { me: {} }, channels: { fetch: async target => channel(target) } };
const client = { guilds: { fetch: async target => { assert.equal(target, window.guildId); return guild; } } };
const logs = [];
const logger = { log: (...values) => logs.push(values), error: (...values) => logs.push(values) };
let clock = window.end - 1000;
let closures = 0;
const closePosting = async () => { assert.ok(clock >= window.end); closures++; return { status: 'complete', channelId: GIVEAWAY_CHANNEL_ID }; };
const db = database();
const timers = [];
const controller = startTimedActivityReport({ client, db, now: () => clock, logger, closePosting,
  schedule: (callback, delay) => { timers.push({ callback, delay }); return 1; }, cancel: () => {} });
await controller.ready;
assert.equal(timers.length, 1);
assert.equal(timers[0].delay, 1000);
assert.equal(closures, 0);
assert.equal(db.reports.size, 0);
await assert.rejects(() => runActivityReport({ client, db, now: () => clock }), /NOT_ENDED/);
clock = window.end;
await timers[0].callback();
const report = db.reports.get(window.id);
assert.equal(report.status, 'complete');
assert.equal(report.channels.length, 3);
assert.ok(report.channels.every(row => row.speakerCount === 3 && row.messageCount === 121));
assert.equal(closures, 1);
assert.equal(timers.length, 1, 'no repeating collection after the deadline');
const callsBeforeRestart = calls.length;
const resumed = startTimedActivityReport({ client, db, now: () => clock + 60000, logger, closePosting,
  schedule: () => { throw Error('archived report must not rearm'); } });
await resumed.ready;
assert.equal(calls.length, callsBeforeRestart, 'restart must read the archive without fetching Discord messages again');
await resumed.close();
await controller.close();
assert.ok(logs.some(row => row[0] === 'TIMED_ACTIVITY_ARCHIVED'));

const partialDb = database();
const partial = await runActivityReport({ client: { guilds: { fetch: async () => ({ ...guild, channels: { fetch: async target => {
  if (target === window.channels[1].id) throw Error('missing channel permission');
  return channel(target, []);
} } }) } }, db: partialDb, now: () => window.end, closePosting, logger });
assert.equal(partial.status, 'partial');
assert.equal(partial.channels[1].messageCount, null);
assert.equal(partial.channels[0].messageCount, 0);
const brokenDb = { ...database(), query: async sql => { if (sql.startsWith('INSERT')) throw Error('archive write failed'); return { rows: [] }; } };
await assert.rejects(() => runActivityReport({ client, db: brokenDb, now: () => window.end, closePosting, logger }), /archive write failed/);

// Exercise the real Discord permission computation order with offline subjects.
const permissions = names => new PermissionsBitField(names);
const roles = new Map([
  [window.guildId, { id: window.guildId, permissions: permissions(['ViewChannel', 'ReadMessageHistory', 'SendMessages', 'SendMessagesInThreads', 'CreatePublicThreads']) }],
  ['vip', { id: 'vip', permissions: permissions([]) }],
  ['moderator', { id: 'moderator', permissions: permissions(['ManageMessages']) }],
  ['admin', { id: 'admin', permissions: permissions(['Administrator']) }],
]);
const me = { id: 'bot', permissions: permissions(['Administrator']), roles: { cache: new Map([['admin', roles.get('admin')]]) } };
const guest = { id: 'guest', permissions: permissions([]), roles: { cache: new Map([['vip', roles.get('vip')]]) } };
const overwrites = new Map([
  ['vip', { id: 'vip', type: OverwriteType.Role, allow: permissions(['SendMessages', 'EmbedLinks']), deny: permissions([]) }],
  ['guest', { id: 'guest', type: OverwriteType.Member, allow: permissions(['SendMessages']), deny: permissions([]) }],
]);
const edits = [];
const sealed = { id: GIVEAWAY_CHANNEL_ID, guildId: window.guildId, type: ChannelType.GuildText,
  permissionsFor(subject) {
    let bits = roles.get(window.guildId).permissions.bitfield | subject.permissions.bitfield;
    const attached = subject.roles ? [...subject.roles.cache.values()] : [subject];
    for (const role of attached) bits |= role.permissions.bitfield;
    if ((bits & PermissionFlagsBits.Administrator) !== 0n) return new PermissionsBitField(PermissionsBitField.All);
    const everyone = overwrites.get(window.guildId);
    if (everyone) bits = (bits & ~everyone.deny.bitfield) | everyone.allow.bitfield;
    let allow = 0n, deny = 0n;
    for (const role of attached) { const item = overwrites.get(role.id); if (item?.type === OverwriteType.Role) { allow |= item.allow.bitfield; deny |= item.deny.bitfield; } }
    bits = (bits & ~deny) | allow;
    const personal = overwrites.get(subject.id);
    if (personal?.type === OverwriteType.Member) bits = (bits & ~personal.deny.bitfield) | personal.allow.bitfield;
    return new PermissionsBitField(bits);
  },
  permissionOverwrites: { cache: overwrites, edit: async (target, options, metadata) => {
    edits.push({ target, options });
    const entry = overwrites.get(target) || { id: target, type: metadata.type, allow: permissions([]), deny: permissions([]) };
    for (const [key, value] of Object.entries(options)) { if (value) { entry.allow.add(key); entry.deny.remove(key); } else { entry.deny.add(key); entry.allow.remove(key); } }
    overwrites.set(target, entry);
  } },
};
const permissionGuild = { id: window.guildId, members: { me, fetch: async target => { assert.equal(target, 'guest'); return guest; } }, roles: { fetch: async () => roles },
  channels: { fetch: async target => { assert.equal(target, GIVEAWAY_CHANNEL_ID); return sealed; } } };
await assert.rejects(() => closeGiveawayPosting(permissionGuild, { end: window.end, now: () => window.end - 1 }), /TOO_EARLY/);
assert.equal(edits.length, 0);
const closure = await closeGiveawayPosting(permissionGuild, { end: window.end, now: () => window.end });
assert.equal(closure.status, 'complete');
assert.equal(sealed.permissionsFor(roles.get('vip')).has('SendMessages'), false);
assert.equal(sealed.permissionsFor(guest).has('SendMessagesInThreads'), false);
assert.equal(sealed.permissionsFor(roles.get('moderator')).has('SendMessages'), true);
assert.equal(sealed.permissionsFor(roles.get(window.guildId)).has('ReadMessageHistory'), true);
assert.equal(overwrites.get('vip').allow.has('EmbedLinks'), true, 'unrelated permissions survive');
const editsBeforeRepeat = edits.length;
await closeGiveawayPosting(permissionGuild, { end: window.end, now: () => window.end + 1 });
assert.equal(edits.length, editsBeforeRepeat, 'closure is idempotent');
console.log('48-hour boundaries, pagination, durable archive contract, restart/stop and read-only permission tests passed (offline).');
