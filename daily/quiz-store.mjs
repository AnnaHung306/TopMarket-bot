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
