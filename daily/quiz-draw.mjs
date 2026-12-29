import {createHash} from 'node:crypto';
import {calculateCommittedDraw,canonicalCandidates,committedDrawCommitment,drawVersions,newDrawSeed} from './committed-draw.mjs';

const validAnswer=answer=>['A','B','C','D'].includes(answer);
const same=(left,right)=>JSON.stringify(left)===JSON.stringify(right);
const answerHash=(day,correct,answers)=>createHash('sha256').update(JSON.stringify([drawVersions.quiz,day,correct,answers.map(row=>[row.userId,row.answer])])).digest('hex');

export function newQuizDrawConfig(day) {
  const seed=newDrawSeed();
  return {version:drawVersions.quiz,day,seed,commitment:committedDrawCommitment('quiz',day,seed)};
}

// A null configuration identifies an existing legacy round. Never generate a
// seed for a round that was opened before the committed-draw release.
export function quizEventCommitment(event) {
  const config=event.draw_config;
  if(config==null) return null;
  if(config.version!==drawVersions.quiz || config.day!==event.day ||
    config.commitment!==committedDrawCommitment('quiz',event.day,config.seed)) throw Error('QUIZ_DRAW_COMMITMENT_INVALID');
  return config.commitment;
}

export function quizJoinId(day,commitment=null) {
  return `daily:quiz:${day}:join${commitment?':'+commitment:''}`;
}

export function assertQuizMessageCommitment(message,event) {
  const commitment=quizEventCommitment(event);
  if(!commitment) return;
  const expected=quizJoinId(event.day,commitment);
  const buttons=(message?.components||[]).flatMap(row=>row.components||[]);
  if(!buttons.some(button=>(button.customId||button.custom_id)===expected)) throw Error('QUIZ_DRAW_MESSAGE_COMMITMENT_MISMATCH');
}

function normalizeAnswers(answers) {
  if(!Array.isArray(answers)||answers.some(entry=>!entry||!validAnswer(entry.answer))) throw Error('QUIZ_DRAW_ANSWERS_INVALID');
  const ids=canonicalCandidates(answers.map(entry=>entry.userId),'quiz');
  if(ids.length!==answers.length) throw Error('QUIZ_DRAW_ANSWERS_INVALID');
  const byId=new Map(answers.map(entry=>[entry.userId,entry.answer]));
  return ids.map(userId=>({userId,answer:byId.get(userId)}));
}

export function createQuizDrawResult(event,entries) {
  const commitment=quizEventCommitment(event);
  if(!commitment||!validAnswer(event.correct)) throw Error('QUIZ_DRAW_CONFIG_INVALID');
  const answers=normalizeAnswers(entries.map(row=>({userId:row.user_id,answer:row.answer})));
  const draw=calculateCommittedDraw('quiz',{day:event.day,seed:event.draw_config.seed,userIds:answers.filter(row=>row.answer===event.correct).map(row=>row.userId)});
  if(draw.commitment!==commitment) throw Error('QUIZ_DRAW_COMMITMENT_INVALID');
  return {winners:draw.winners,candidates:draw.candidates.length,draw:{...draw,correctAnswer:event.correct,answers,answerHash:answerHash(event.day,event.correct,answers)}};
}

// Rebuild the candidate list from the saved answers, then verify the result
// against the original seed and commitment. This works without Discord or DB.
export function verifyQuizDrawProof(proof) {
  if(!proof||!validAnswer(proof.correctAnswer)) throw Error('QUIZ_DRAW_PROOF_INVALID');
  const answers=normalizeAnswers(proof.answers);
  const expected=calculateCommittedDraw('quiz',{day:proof.day,seed:proof.seed,userIds:answers.filter(row=>row.answer===proof.correctAnswer).map(row=>row.userId)});
  const fields=['version','day','seed','commitment','candidateHash','candidates','winners'];
  return proof.answerHash===answerHash(proof.day,proof.correctAnswer,answers)
    &&answers.every((answer,index)=>answer.userId===proof.answers[index].userId&&answer.answer===proof.answers[index].answer)
    &&fields.every(key=>same(proof[key],expected[key]));
}

export function assertQuizStoredResult(event) {
  const commitment=quizEventCommitment(event);
  const result=event.result;
  if(!commitment) {
    if(result?.draw) throw Error('QUIZ_DRAW_RESULT_INVALID');
    return;
  }
  const proof=result?.draw;
  if(!proof||proof.commitment!==commitment||proof.correctAnswer!==event.correct||
    result.candidates!==proof.candidates?.length||!same(result.winners,proof.winners)||!verifyQuizDrawProof(proof)) throw Error('QUIZ_DRAW_RESULT_INVALID');
}
