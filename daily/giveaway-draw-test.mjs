import assert from 'node:assert/strict';
import {newDrawSeed,drawCommitment,calculateGiveawayDraw} from './giveaway-draw.mjs';

const day='2026-12-14',seed='12'.repeat(32),users=['10000000000000003','10000000000000001','10000000000000002'];
const draw=calculateGiveawayDraw({day,seed,userIds:users});
assert.equal(draw.commitment,drawCommitment(day,seed));
assert.equal(draw.commitment,'0d5098d9bc0cca5b9551a2592a711cab12719e5b785dfedfbfaa9ea899fd0dac');
assert.equal(draw.candidateHash,'f70b283d72b27f7a0cd4687780336debe00a4cd90d114260e3f3d20ae9e57dbf');
assert.deepEqual(draw.winners,['10000000000000002','10000000000000003']);
assert.deepEqual(draw,calculateGiveawayDraw({day,seed,userIds:[...users].reverse()}));
assert.equal(new Set(draw.winners).size,2);
assert(draw.winners.every(id=>users.includes(id)));
assert.equal(calculateGiveawayDraw({day,seed,userIds:[users[0],users[0]]}).winners.length,1);
assert.deepEqual(calculateGiveawayDraw({day,seed,userIds:[]}).winners,[]);
assert.notEqual(draw.candidateHash,calculateGiveawayDraw({day,seed,userIds:users.slice(1)}).candidateHash);
assert.throws(()=>calculateGiveawayDraw({day,seed,userIds:['not-an-id']}),/CANDIDATES_INVALID/);
assert.throws(()=>drawCommitment(day,'bad'),/DRAW_INPUT_INVALID/);
assert.match(newDrawSeed(),/^[a-f0-9]{64}$/);
console.log('giveaway draw commitment and deterministic selection tests passed');
