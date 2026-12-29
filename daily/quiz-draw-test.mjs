import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {calculateCommittedDraw,committedDrawCommitment} from './committed-draw.mjs';
import {calculateGiveawayDraw} from './giveaway-draw.mjs';
import {assertQuizMessageCommitment,assertQuizStoredResult,createQuizDrawResult,newQuizDrawConfig,quizEventCommitment,quizJoinId,verifyQuizDrawProof} from './quiz-draw.mjs';

const day='2026-12-30';
const users=Array.from({length:5},(_,i)=>String(10000000000000001n+BigInt(i)));
const seed='12'.repeat(32);
const config={version:'topmarket-quiz-v1',day,seed,commitment:committedDrawCommitment('quiz',day,seed)};
const event={day,correct:'B',draw_config:config};
const entries=users.map((user_id,i)=>({user_id,answer:i===3?'C':'B'}));
const result=createQuizDrawResult(event,entries);
assert.equal(result.candidates,4);
assert.equal(result.draw.answers.length,5);
assert.equal(new Set(result.winners).size,2);
assert.ok(result.winners.every(id=>result.draw.candidates.includes(id)));
assert.ok(!result.draw.candidates.includes(users[3]));
assert.deepEqual(result,createQuizDrawResult(event,[...entries].reverse()));
assert.equal(verifyQuizDrawProof(result.draw),true);
assert.doesNotThrow(()=>assertQuizStoredResult({...event,result}));
// PostgreSQL JSONB may change object key order; proof validity cannot depend on it.
const jsonbLike={...result.draw,answers:result.draw.answers.map(({userId,answer})=>({answer,userId}))};
assert.equal(verifyQuizDrawProof(jsonbLike),true);
for(const changed of [
  {...result.draw,seed:'34'.repeat(32)},
  {...result.draw,winners:[...result.winners].reverse()},
  {...result.draw,candidates:result.draw.candidates.slice(1)},
  {...result.draw,answers:result.draw.answers.map((row,i)=>i===3?{...row,answer:'D'}:row)},
]) assert.equal(verifyQuizDrawProof(changed),false);
assert.throws(()=>createQuizDrawResult(event,[entries[0],entries[0]]),/ANSWERS_INVALID/);
assert.throws(()=>assertQuizStoredResult({...event,result:{...result,candidates:7}}),/RESULT_INVALID/);
assert.throws(()=>quizEventCommitment({...event,draw_config:{...config,seed:'56'.repeat(32)}}),/COMMITMENT_INVALID/);
assert.equal(quizEventCommitment({day,draw_config:null}),null);
assert.equal(createQuizDrawResult(event,[]).winners.length,0);
assert.deepEqual(createQuizDrawResult(event,[entries[0]]).winners,[entries[0].user_id]);
const giveaway=calculateGiveawayDraw({day,seed,userIds:users});
const quiz=calculateCommittedDraw('quiz',{day,seed,userIds:users});
assert.notEqual(giveaway.commitment,quiz.commitment);
assert.notEqual(giveaway.candidateHash,quiz.candidateHash);
const seeds=Array.from({length:100},()=>newQuizDrawConfig(day).seed);
assert.equal(new Set(seeds).size,seeds.length);
const join=quizJoinId(day,config.commitment);
assert.ok(join.length<=100);
assert.ok(!join.includes(seed));
assert.doesNotThrow(()=>assertQuizMessageCommitment({components:[{components:[{customId:join}]}]},event));
assert.throws(()=>assertQuizMessageCommitment({components:[{components:[{customId:quizJoinId(day)}]}]},event),/MESSAGE_COMMITMENT_MISMATCH/);

// A reproducible distribution smoke test on independently varied seeds.
// Each user should appear in approximately 2/5 of the 5,000 draws.
for(const kind of ['giveaway','quiz']) {
  const counts=new Map(users.map(id=>[id,0]));
  for(let trial=0;trial<5000;trial++) {
    const sampleSeed=createHash('sha256').update(`draw-test-${trial}`).digest('hex');
    const {winners}=calculateCommittedDraw(kind,{day,seed:sampleSeed,userIds:users});
    assert.equal(new Set(winners).size,2);
    for(const winner of winners) counts.set(winner,counts.get(winner)+1);
  }
  assert.ok([...counts.values()].every(n=>Math.abs(n-2000)<200),`${kind} unequal selection distribution`);
  console.log(kind,'5000 draws',Object.values(Object.fromEntries(counts)));
}
console.log('quiz committed seed, answer snapshot, proof replay and draw independence tests passed');
