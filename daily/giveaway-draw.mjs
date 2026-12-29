import {calculateCommittedDraw,committedDrawCommitment} from './committed-draw.mjs';
export {newDrawSeed,canonicalCandidates} from './committed-draw.mjs';

export function drawCommitment(day,seed) {
  return committedDrawCommitment('giveaway',day,seed);
}

export function calculateGiveawayDraw(options) {
  return calculateCommittedDraw('giveaway',options);
}
