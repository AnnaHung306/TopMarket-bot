import {readFile} from 'node:fs/promises';
import {verifyQuizDrawProof} from './quiz-draw.mjs';

const path=process.argv[2];
if(!path) throw Error('Usage: node daily/verify-quiz-draw.mjs <quiz-verification.json>');
try {
  const proof=JSON.parse(await readFile(path,'utf8'));
  if(!verifyQuizDrawProof(proof)) throw Error('QUIZ_DRAW_PROOF_INVALID');
  console.log('每日答題結果可重現，承諾值、答案摘要和合格名單一致。');
} catch {
  console.error('驗證失敗：種子、答題名單、摘要或得獎結果不一致。');
  process.exitCode=1;
}
