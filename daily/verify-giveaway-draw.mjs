import {readFile} from 'node:fs/promises';
import {calculateGiveawayDraw} from './giveaway-draw.mjs';

// Read a JSON file containing the committed day, seed, candidates, commitment,
// candidateHash and winners; never connects to Discord or the database.
const path=process.argv[2];
if(!path) throw Error('Usage: node daily/verify-giveaway-draw.mjs <result.json>');
const original=JSON.parse(await readFile(path,'utf8'));
const actual=calculateGiveawayDraw({day:original.day,seed:original.seed,userIds:original.candidates});
const valid=actual.version===original.version && actual.commitment===original.commitment && actual.candidateHash===original.candidateHash && JSON.stringify(actual.candidates)===JSON.stringify(original.candidates) && JSON.stringify(actual.winners)===JSON.stringify(original.winners);
console.log(valid?'抽獎結果可重現，承諾值和名單摘要一致。':'驗證失敗：輸入、名單或結果不一致。');
if(!valid) process.exitCode=1;
