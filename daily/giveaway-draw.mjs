import {createHash,createHmac,randomBytes} from 'node:crypto';

// Versioned, deterministic draw. Publish the commitment before accepting
// entries and retain the exact candidate list before the seed is disclosed.
const VERSION='topmarket-giveaway-v1';
const idPattern=/^\d{17,20}$/;
const seedPattern=/^[a-f0-9]{64}$/;
const hash = value => createHash('sha256').update(value,'utf8').digest('hex');
export function newDrawSeed() { return randomBytes(32).toString('hex'); }
export function drawCommitment(day,seed) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !seedPattern.test(seed)) throw Error('GIVEAWAY_DRAW_INPUT_INVALID');
  return hash(`${VERSION}|${day}|${seed}`);
}
export function canonicalCandidates(userIds) {
  if (!Array.isArray(userIds) || userIds.some(id=>typeof id!=='string'||!idPattern.test(id))) throw Error('GIVEAWAY_CANDIDATES_INVALID');
  return [...new Set(userIds)].sort();
}
export function calculateGiveawayDraw({day,seed,userIds,limit=2}) {
  if (!Number.isSafeInteger(limit) || limit<0 || limit>2) throw Error('GIVEAWAY_WINNER_LIMIT_INVALID');
  const commitment=drawCommitment(day,seed), candidates=canonicalCandidates(userIds);
  const candidateHash=hash(`${VERSION}|${day}|${candidates.join(',')}`);
  const remaining=[...candidates], winners=[];
  const space=1n<<256n;
  let counter=0;
  while(remaining.length && winners.length<limit) {
    const bound=BigInt(remaining.length), ceiling=space-space%bound;
    let value;
    do {
      const bytes=createHmac('sha256',Buffer.from(seed,'hex')).update(`${VERSION}|${day}|${candidateHash}|${counter++}`,'utf8').digest('hex');
      value=BigInt(`0x${bytes}`);
    } while(value>=ceiling);
    winners.push(remaining.splice(Number(value%bound),1)[0]);
  }
  return {version:VERSION,day,commitment,seed,candidateHash,candidates,winners};
}
