import {calculateGiveawayDraw,drawCommitment,newDrawSeed} from './giveaway-draw.mjs';
import {dateKey,eventTimes,isActivityDay,midnight} from './time.mjs';

// Separate tables preserve all prior Boat and quiz data. A row lock serializes
// entry/cancellation against freeze, including across bot instances.
export async function initializeGiveawayStore(sql) {
  await sql`CREATE TABLE IF NOT EXISTS daily_owned_giveaways (day text PRIMARY KEY, seed text NOT NULL, commitment text NOT NULL, message_id text, state text NOT NULL DEFAULT 'open', result jsonb, result_message_id text, button_disabled boolean NOT NULL DEFAULT false, mod_message_id text, created_at timestamptz NOT NULL DEFAULT now())`;
  await sql`ALTER TABLE daily_owned_giveaways ADD COLUMN IF NOT EXISTS announcement_id text`;
  await sql`CREATE TABLE IF NOT EXISTS daily_owned_giveaway_entries (day text NOT NULL REFERENCES daily_owned_giveaways(day), user_id text NOT NULL, entered_at timestamptz, cancelled_by text, cancelled_at timestamptz, PRIMARY KEY(day,user_id))`;
  await sql`ALTER TABLE daily_owned_giveaway_entries
    ADD COLUMN IF NOT EXISTS warned_at timestamptz,
    ADD COLUMN IF NOT EXISTS warned_by text,
    ADD COLUMN IF NOT EXISTS warning_id text`;
}
// Only remove fully reported, completed draws older than 31 Taiwan calendar
// days. The related entries and report pages are removed in one transaction;
// unfinished events and their evidence are retained for recovery.
export async function pruneOwnedGiveaways(sql,now) {
  if (!Number.isFinite(now) || typeof sql.transaction!=='function') throw Error('GIVEAWAY_RETENTION_INVALID');
  const cutoff=dateKey(midnight(dateKey(now))-31*86400000);
  await sql.transaction([
    sql`DELETE FROM daily_owned_giveaway_report_pages WHERE day IN (SELECT day FROM daily_owned_giveaways WHERE day < ${cutoff} AND state='drawn' AND result IS NOT NULL AND result_message_id IS NOT NULL AND mod_message_id IS NOT NULL)`,
    sql`DELETE FROM daily_owned_giveaway_entries WHERE day IN (SELECT day FROM daily_owned_giveaways WHERE day < ${cutoff} AND state='drawn' AND result IS NOT NULL AND result_message_id IS NOT NULL AND mod_message_id IS NOT NULL)`,
    sql`DELETE FROM daily_owned_giveaways WHERE day < ${cutoff} AND state='drawn' AND result IS NOT NULL AND result_message_id IS NOT NULL AND mod_message_id IS NOT NULL`,
  ]);
  return cutoff;
}
export async function prepareGiveaway(sql,day) {
  if(!isActivityDay(day)) throw Error('GIVEAWAY_DAY_INVALID');
  const seed=newDrawSeed(),commitment=drawCommitment(day,seed);
  await sql`INSERT INTO daily_owned_giveaways(day,seed,commitment) VALUES (${day},${seed},${commitment}) ON CONFLICT(day) DO NOTHING`;
  const [event]=await sql`SELECT * FROM daily_owned_giveaways WHERE day=${day}`;
  if(!event || drawCommitment(day,event.seed)!==event.commitment) throw Error('GIVEAWAY_COMMITMENT_INVALID');
  return event;
}
export async function enterGiveaway(sql,{day,userId,messageId,warningId=null}) {
  const {end}=eventTimes(day,'giveaway');
  const [row]=await sql`WITH locked AS (SELECT day,message_id,state FROM daily_owned_giveaways WHERE day=${day} FOR UPDATE), added AS (
    INSERT INTO daily_owned_giveaway_entries(day,user_id,entered_at)
    SELECT day,${userId},clock_timestamp() FROM locked WHERE state='open' AND message_id=${messageId}
      AND clock_timestamp() < ${new Date(end).toISOString()}::timestamptz
    ON CONFLICT(day,user_id) DO UPDATE SET entered_at=excluded.entered_at
    WHERE daily_owned_giveaway_entries.entered_at IS NULL
      AND daily_owned_giveaway_entries.cancelled_by IS NULL
      AND daily_owned_giveaway_entries.warning_id=${warningId}
    RETURNING user_id
  ) SELECT EXISTS(SELECT 1 FROM added) AS entered, EXISTS(SELECT 1 FROM locked WHERE state='open' AND message_id=${messageId}) AS open`;
  return row;
}
export async function cancelOwnedGiveaway(sql,{day,userId,moderatorId}) {
  const {end}=eventTimes(day,'giveaway');
  const [row]=await sql`WITH locked AS (SELECT day,state FROM daily_owned_giveaways WHERE day=${day} FOR UPDATE), recorded AS (
    INSERT INTO daily_owned_giveaway_entries(day,user_id,cancelled_by,cancelled_at)
    SELECT day,${userId},${moderatorId},clock_timestamp() FROM locked WHERE state='open' AND clock_timestamp() < ${new Date(end).toISOString()}::timestamptz
    ON CONFLICT(day,user_id) DO UPDATE SET cancelled_by=excluded.cancelled_by,cancelled_at=excluded.cancelled_at RETURNING user_id
  ) SELECT EXISTS(SELECT 1 FROM locked WHERE state='open' AND clock_timestamp() < ${new Date(end).toISOString()}::timestamptz) AS active`;
  return row;
}
export async function warnOwnedGiveaway(sql,{day,userId,moderatorId,warningId}) {
  const deadline = new Date(eventTimes(day,'giveaway').end).toISOString();
  const [row] = await sql`WITH locked AS (
    SELECT day FROM daily_owned_giveaways WHERE day=${day} AND state='open' AND message_id IS NOT NULL FOR UPDATE
  ), open_round AS (
    SELECT day FROM locked WHERE clock_timestamp() < ${deadline}::timestamptz
  ), warned AS (
    INSERT INTO daily_owned_giveaway_entries(day,user_id,warned_by,warned_at,warning_id)
    SELECT day,${userId},${moderatorId},clock_timestamp(),${warningId} FROM open_round
    ON CONFLICT(day,user_id) DO UPDATE SET entered_at=NULL,warned_by=excluded.warned_by,
      warned_at=excluded.warned_at,warning_id=excluded.warning_id
    WHERE daily_owned_giveaway_entries.cancelled_by IS NULL
      AND (daily_owned_giveaway_entries.warning_id IS NULL
        OR daily_owned_giveaway_entries.warning_id::numeric < excluded.warning_id::numeric)
    RETURNING user_id
  ) SELECT EXISTS(SELECT 1 FROM open_round) AS active, EXISTS(SELECT 1 FROM warned) AS warned`;
  return row;
}
export async function freezeAndDrawGiveaway(sql,day) {
  const {end}=eventTimes(day,'giveaway');
  // Updating the event obtains the same row lock used by entry/cancellation.
  // Once frozen, no eligible entry or cancellation can be inserted.
  await sql`UPDATE daily_owned_giveaways SET state='frozen' WHERE day=${day} AND state='open' AND message_id IS NOT NULL AND clock_timestamp() >= ${new Date(end).toISOString()}::timestamptz`;
  let [event]=await sql`SELECT * FROM daily_owned_giveaways WHERE day=${day}`;
  if(!event || event.state==='open') throw Error('GIVEAWAY_NOT_READY_TO_DRAW');
  if(!event.result) {
    const entries=await sql`SELECT e.user_id FROM daily_owned_giveaway_entries e WHERE e.day=${day} AND e.entered_at IS NOT NULL AND e.cancelled_by IS NULL ORDER BY e.user_id`;
    const result=calculateGiveawayDraw({day,seed:event.seed,userIds:entries.map(e=>e.user_id)});
    if(result.commitment!==event.commitment) throw Error('GIVEAWAY_COMMITMENT_INVALID');
    const [saved]=await sql`UPDATE daily_owned_giveaways SET state='drawn',result=${JSON.stringify(result)}::jsonb WHERE day=${day} AND state='frozen' AND result IS NULL RETURNING *`;
    event=saved || (await sql`SELECT * FROM daily_owned_giveaways WHERE day=${day}`)[0];
  }
  return event;
}
