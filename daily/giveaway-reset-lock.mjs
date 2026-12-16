import pg from 'pg';

const NAMESPACE=1953719401;

// A transaction-scoped lock pins the backend even through transaction-mode
// connection pools and releases automatically on commit, rollback or crash.
// Check the lock on that backend before every external role operation.
export async function withGiveawayResetLock({day,connectionString,run,makeClient=options=>new pg.Client(options)}) {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day) || typeof run!=='function' || !connectionString?.trim()) throw Error('DAILY_GIVEAWAY_RESET_LOCK_CONFIG_INVALID');
  // Use one guild-independent reset lock for the activity database: a slow
  // previous-day worker must not overlap the next day's reset.
  const key=1;
  const db=makeClient({connectionString,connectionTimeoutMillis:5000,query_timeout:5000,keepAlive:true});
  let alive=true,held=false,pid,transactionStarted=false;
  const invalidate=()=>{alive=false;held=false;};
  db.on('error',invalidate);
  db.on('end',invalidate);
  try {
    await db.connect();
    await db.query('BEGIN');
    transactionStarted=true;
    const acquired=await db.query('SELECT pg_backend_pid() AS pid, pg_try_advisory_xact_lock($1::integer,$2::integer) AS locked',[NAMESPACE,key]);
    if(!alive || acquired.rows[0]?.locked!==true) throw Error('DAILY_GIVEAWAY_RESET_LOCK_BUSY');
    pid=acquired.rows[0].pid;
    held=true;
    async function assertHeld() {
      if(!alive || !held) throw Error('DAILY_GIVEAWAY_RESET_LOCK_LOST');
      let state;
      try {
        state=await db.query(`SELECT pg_backend_pid() AS pid, EXISTS(SELECT 1 FROM pg_locks WHERE locktype='advisory' AND pid=pg_backend_pid() AND classid=$1::oid AND objid=$2::oid AND objsubid=2 AND granted) AS locked`,[NAMESPACE,key]);
      } catch { invalidate(); throw Error('DAILY_GIVEAWAY_RESET_LOCK_LOST'); }
      if(!alive || state.rows[0]?.pid!==pid || state.rows[0]?.locked!==true) {invalidate();throw Error('DAILY_GIVEAWAY_RESET_LOCK_LOST');}
    }
    await assertHeld();
    return await run(assertHeld);
  } finally {
    if(alive && transactionStarted) {
      try {await db.query('ROLLBACK');} catch { /* Disconnect also releases the transaction lock. */ }
    }
    invalidate();
    try {await db.end();} catch { /* A lost connection already released the transaction lock. */ }
  }
}
