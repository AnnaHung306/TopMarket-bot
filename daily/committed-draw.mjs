import {createHash,createHmac,randomBytes} from 'node:crypto';

// Keep the existing Giveaway v1 domain byte-for-byte. Quiz has its own domain
// so the two activities remain independent even on the same calendar day.
export const drawVersions=Object.freeze({giveaway:'topmarket-giveaway-v1',quiz:'topmarket-quiz-v1'});
const idPattern=/^\d{17,20}$/;
const seedPattern=/^[a-f0-9]{64}$/;
const hash=value=>createHash('sha256').update(value,'utf8').digest('hex');

export function newDrawSeed() { return randomBytes(32).toString('hex'); }

export function committedDrawCommitment(kind,day,seed) {
  const version=drawVersions[kind];
  if(!version || !/^\d{4}-\d{2}-\d{2}$/.test(day) || typeof seed!=='string' || !seedPattern.test(seed)) throw Error(`${kind.toUpperCase()}_DRAW_INPUT_INVALID`);
  return hash(`${version}|${day}|${seed}`);
}

export function canonicalCandidates(userIds,kind='giveaway') {
  if(!Array.isArray(userIds) || userIds.some(id=>typeof id!=='string'||!idPattern.test(id))) throw Error(`${kind.toUpperCase()}_CANDIDATES_INVALID`);
  return [...new Set(userIds)].sort();
}

// Sample uniformly without replacement. Rejection sampling removes modulo
// bias while allowing an exact replay of the draw from its seed and candidates.
export function calculateCommittedDraw(kind,{day,seed,userIds,limit=2}) {
  if(!Number.isSafeInteger(limit)||limit<0||limit>2) throw Error(`${kind.toUpperCase()}_WINNER_LIMIT_INVALID`);
  const version=drawVersions[kind];
  const commitment=committedDrawCommitment(kind,day,seed), candidates=canonicalCandidates(userIds,kind);
  const candidateHash=hash(`${version}|${day}|${candidates.join(',')}`);
  const remaining=[...candidates], winners=[];
  const space=1n<<256n;
  let counter=0;
  while(remaining.length && winners.length<limit) {
    const bound=BigInt(remaining.length), ceiling=space-space%bound;
    let value;
    do {
      const bytes=createHmac('sha256',Buffer.from(seed,'hex')).update(`${version}|${day}|${candidateHash}|${counter++}`,'utf8').digest('hex');
      value=BigInt(`0x${bytes}`);
    } while(value>=ceiling);
    winners.push(remaining.splice(Number(value%bound),1)[0]);
  }
  return {version,day,commitment,seed,candidateHash,candidates,winners};
}
