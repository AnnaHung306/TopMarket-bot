import assert from 'node:assert/strict';
import { createChannelScope, createScamChannelScope, SCAM_CHANNELS } from './discord-channel-scope.mjs';
import { createScamTestHandler, createScamUpdateHandler } from './discord-scam-test.mjs';
import { createKeywordReplyHandler } from './discord-keyword-replies.mjs';
import { createRepeatWarningHandler } from './discord-repeat-warning.mjs';

const guildId = '1541304826674155550';
const giveaway = '1579429758008033321';
const now = () => Date.parse('2026-12-07T20:00:00+08:00');
const options = { communityEnabled: true, now };
const inScope = createScamChannelScope(options);
const chatScope = createChannelScope(options);
const base = { guildId, channelId: giveaway, id: 'offline-message', author: { id: 'offline-user', username: 'offline-user', bot: false }, member:{roles:{cache:new Map()},permissions:{has:()=>false}}, content: 'https://discord.gg/complaint' };

assert.equal(createScamChannelScope()({ ...base }), false);
assert.equal(createScamChannelScope({ ...options, communityEnabled: false })(base), false);
assert.equal(createScamChannelScope({ ...options, now: () => Date.parse('2026-11-23T08:59:59+08:00') })(base), false);
assert.equal(inScope({ ...base, guildId: 'another-guild' }), false);
assert.equal(inScope({ ...base, channelId: 'another-channel' }), false);
assert.equal(chatScope(base), false);
assert.equal(inScope(base), true);
assert.equal(createScamChannelScope()({ ...base, channelId: '1572821315507855430' }), true);

for (const channelId of SCAM_CHANNELS) {
  const events = [];
  const message = {
    ...base, channelId,
    delete: async () => { events.push('delete'); },
    channel: { send: async () => { throw Error('must not post in public channel'); } },
  };
  const handlerOptions = {
    inScope,
    checkLinks: async () => { throw Error('known blocked link must not need a network lookup'); },
    getModChannel: async () => ({ send: async value => { events.push(value); } }),
  };
  await createScamTestHandler(handlerOptions)(message);
  assert.equal(events[0], 'delete');
  assert.equal(events.length, 2);
  assert.match(events[1].content, /攔截指定的不安全邀請連結/);
  assert.match(events[1].content, new RegExp(channelId));
  assert.deepEqual(events[1].allowedMentions, { parse: [] });

  events.length = 0;
  await createScamUpdateHandler(handlerOptions)({ content: 'ordinary message' }, message);
  assert.equal(events[0], 'delete', 'adding a blocked link in an edit must be moderated');

  events.length = 0;
  await createScamTestHandler(handlerOptions)({ ...message, content: '早安' });
  assert.equal(events.length, 0);

  events.length = 0;
  await createScamTestHandler({ ...handlerOptions, canAct: async () => false })(message);
  assert.equal(events.length, 0, 'a superseded service instance must not act');
}

const chatMessage = {
  ...base, content: '早安',
  reply: async () => { throw Error('giveaway must not gain automatic chat replies'); },
};
await createKeywordReplyHandler({ inScope: chatScope })(chatMessage);
await createRepeatWarningHandler({
  inScope: chatScope,
  recordDetection: async () => { throw Error('giveaway must not enter repeat detection storage'); },
})(chatMessage);
console.log('Scam channel scope and handler integration passed (offline; no Discord connection).');
