import assert from 'node:assert/strict';
import {countRumbleMinutes} from './rumble-minutes.mjs';

const snowflake = (time, sequence = 0n) => String(((BigInt(Date.parse(time)) - 1420070400000n) << 22n) + sequence);
const entry = (time, sequence = 0n, user_id = 'a') => ({user_id, message_id:snowflake(time, sequence)});
const entries = [
  entry('2026-12-08T10:00:00+08:00'),
  entry('2026-12-08T10:00:59+08:00'),
  entry('2026-12-08T10:01:00+08:00'),
  entry('2026-12-08T10:02:00+08:00'),
  entry('2026-12-08T10:03:00+08:00'),
  entry('2026-12-08T10:04:00+08:00'),
  entry('2026-12-08T10:00:00+08:00', 1n, 'b'),
];
const counts = countRumbleMinutes(entries);
assert.equal(counts.get('a').size, 5);
assert.equal(counts.get('b').size, 1);
assert.throws(() => countRumbleMinutes([{user_id:'a',message_id:'bad'}]), /RUMBLE_MESSAGE_ID_INVALID/);
console.log('Rumble fixed minute bucket tests passed');
