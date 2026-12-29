import {drawWinners} from './draw.mjs';
import {assertQuizStoredResult,createQuizDrawResult,newQuizDrawConfig,quizEventCommitment} from './quiz-draw.mjs';
import {eventTimes} from './time.mjs';

export async function initializeQuizDrawStore(sql) {
  // Nullable on purpose: do not retrofit a commitment after a quiz has opened.
  await sql`ALTER TABLE daily_events ADD COLUMN IF NOT EXISTS draw_config jsonb`;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS daily_quiz_draw_seed_unique ON daily_events ((draw_config->>'seed')) WHERE kind='quiz' AND draw_config IS NOT NULL`;
}

export async function prepareQuizEvent(sql,{day,question,options,correct}) {
  const config=newQuizDrawConfig(day);
  await sql`INSERT INTO daily_events(day,kind,question,options,correct,draw_config)
    VALUES (${day},'quiz',${question},${JSON.stringify(options)}::jsonb,${correct},${JSON.stringify(config)}::jsonb)
    ON CONFLICT(day,kind) DO NOTHING`;
  const [event]=await sql`SELECT * FROM daily_events WHERE day=${day} AND kind='quiz'`;
  if(!event) throw Error('QUIZ_EVENT_MISSING');
  quizEventCommitment(event);
  return event;
}

export async function freezeAndDrawQuiz(sql,event) {
  if(event.result) {
    assertQuizStoredResult(event);
    return event;
  }
  if(quizEventCommitment(event)&&!event.message_id) throw Error('QUIZ_DRAW_NOT_PUBLISHED');
  const end=eventTimes(event.day,'quiz').end;
  // Submission and MOD cancellation lock this same row and reject settling
  // events. The resulting answer set is immutable even after a restart.
  const [frozen]=await sql`UPDATE daily_events SET settling=true WHERE day=${event.day} AND kind='quiz' AND result IS NULL
    AND (draw_config IS NULL OR message_id IS NOT NULL)
    AND clock_timestamp()>=${new Date(end).toISOString()}::timestamptz RETURNING *`;
  if(!frozen) {
    const [saved]=await sql`SELECT * FROM daily_events WHERE day=${event.day} AND kind='quiz'`;
    if(!saved?.result) throw Error('DAILY_QUIZ_NOT_READY_TO_SETTLE');
    assertQuizStoredResult(saved);
    return saved;
  }
  let result;
  if(quizEventCommitment(frozen)) {
    const entries=await sql`SELECT user_id,answer FROM daily_entries WHERE day=${frozen.day} AND kind='quiz' ORDER BY user_id`;
    result=createQuizDrawResult(frozen,entries);
  } else {
    // The already-open round retains its original selection method and result shape.
    const entries=await sql`SELECT user_id FROM daily_entries WHERE day=${frozen.day} AND kind='quiz' AND answer=${frozen.correct} ORDER BY user_id`;
    result={winners:drawWinners(entries.map(row=>row.user_id)),candidates:entries.length};
  }
  const [stored]=await sql`UPDATE daily_events SET result=${JSON.stringify(result)}::jsonb WHERE day=${frozen.day} AND kind='quiz' AND settling=true AND result IS NULL RETURNING *`;
  const saved=stored||(await sql`SELECT * FROM daily_events WHERE day=${frozen.day} AND kind='quiz'`)[0];
  if(!saved?.result) throw Error('QUIZ_DRAW_RESULT_NOT_SAVED');
  assertQuizStoredResult(saved);
  return saved;
}

// Acquire the event row before taking a fresh statement snapshot. A single
// CTE statement can otherwise retain a pre-lock view of cancellations.
export async function submitQuizAnswer(sql,{day,kind,userId,answer,end}) {
  const [,rows]=await sql.transaction([
    sql`SELECT day FROM daily_events WHERE day=${day} AND kind=${kind} FOR UPDATE`,
    sql`INSERT INTO daily_entries(day,kind,user_id,answer) SELECT ${day},${kind},${userId},${answer}
      WHERE clock_timestamp()<${new Date(end).toISOString()}::timestamptz AND EXISTS (SELECT 1 FROM daily_events WHERE day=${day} AND kind=${kind} AND result IS NULL AND settling=false)
      AND NOT EXISTS (SELECT 1 FROM daily_disqualifications WHERE day=${day} AND kind=${kind} AND user_id=${userId}) ON CONFLICT DO NOTHING RETURNING user_id`,
  ]);
  return Boolean(rows[0]);
}
