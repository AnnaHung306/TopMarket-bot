import assert from 'node:assert/strict';
import pg from 'pg';
import {postgresSql} from '../worker/history/store.js';
import {initializeGiveawayStore,prepareGiveaway,enterGiveaway,cancelOwnedGiveaway,warnOwnedGiveaway,freezeAndDrawGiveaway,pruneOwnedGiveaways} from './giveaway-store.mjs';
import {resetFixedGiveawayRole} from './giveaway-fixed-reset.mjs';
import {eventTimes} from './time.mjs';
import {freezeAndDrawQuiz,initializeQuizDrawStore,prepareQuizEvent,submitQuizAnswer} from './quiz-store.mjs';
import {verifyQuizDrawProof} from './quiz-draw.mjs';
import {recordCancellation} from './moderation-cancellation.mjs';
import {withGiveawayResetLock} from './giveaway-reset-lock.mjs';

// This test performs writes and is permitted only against its disposable local
// database. It must never connect to an application database.
const connectionString=process.env.DAILY_GIVEAWAY_TEST_DATABASE_URL || '';
if(!connectionString) {
  console.log('isolated PostgreSQL giveaway test skipped: test database not configured');
  process.exit(0);
}
const target=new URL(connectionString);
if(target.protocol!=='postgresql:' || target.hostname!=='127.0.0.1' || target.port!=='25489' || target.pathname!=='/daily_owned_isolated_test') throw Error('ISOLATED_GIVEAWAY_DATABASE_REQUIRED');
const pool=new pg.Pool({connectionString,max:12});
const sql=postgresSql(pool);
try {
  await initializeGiveawayStore(sql);
  await sql`CREATE TABLE daily_owned_giveaway_report_pages(day text NOT NULL,page integer NOT NULL,message_id text NOT NULL,PRIMARY KEY(day,page))`;
  const day='2030-01-07',messageId='123456789012345678',moderatorId='223456789012345678';
  await prepareGiveaway(sql,day);
  await sql`UPDATE daily_owned_giveaways SET message_id=${messageId} WHERE day=${day}`;
  const warningDay='2030-01-18', warnedUser='423456789012345678', otherUser='423456789012345679';
  await prepareGiveaway(sql,warningDay);
  const admission={day:warningDay,userId:warnedUser,messageId};
  const warning={day:warningDay,userId:warnedUser,moderatorId,warningId:'523456789012345678'};
  assert.deepEqual(await warnOwnedGiveaway(sql,warning),{active:false,warned:false});
  await sql`UPDATE daily_owned_giveaways SET message_id=${messageId} WHERE day=${warningDay}`;
  assert.equal((await enterGiveaway(sql,admission)).entered,true);
  assert.equal((await enterGiveaway(sql,{...admission,userId:otherUser})).entered,true);
  assert.deepEqual(await warnOwnedGiveaway(sql,warning),{active:true,warned:true});
  const [cleared]=await sql`SELECT entered_at,cancelled_by,warned_at,warned_by FROM daily_owned_giveaway_entries WHERE day=${warningDay} AND user_id=${warnedUser}`;
  assert.equal(cleared.entered_at,null);
  assert.equal(cleared.cancelled_by,null);
  assert.equal(cleared.warned_by,moderatorId);
  assert.ok(cleared.warned_at);
  assert.equal((await enterGiveaway(sql,admission)).entered,false,'eligibility checked before the warning cannot be reused');
  assert.equal((await enterGiveaway(sql,{...admission,warningId:warning.warningId})).entered,true);
  assert.deepEqual(await warnOwnedGiveaway(sql,warning),{active:true,warned:false},'replayed warnings do not remove a new entry');
  const newer={...warning,warningId:'523456789012345679'};
  await Promise.all([enterGiveaway(sql,{...admission,warningId:warning.warningId}),warnOwnedGiveaway(sql,newer)]);
  assert.equal((await enterGiveaway(sql,{...admission,warningId:warning.warningId})).entered,false);
  assert.equal((await enterGiveaway(sql,{...admission,warningId:newer.warningId})).entered,true);
  await cancelOwnedGiveaway(sql,{day:warningDay,userId:warnedUser,moderatorId});
  assert.deepEqual(await warnOwnedGiveaway(sql,{...warning,warningId:'523456789012345680'}),{active:true,warned:false});
  assert.equal((await enterGiveaway(sql,{...admission,warningId:newer.warningId})).entered,false,'warning never reverses hard cancellation');
  const [unrelated]=await sql`SELECT entered_at,warning_id FROM daily_owned_giveaway_entries WHERE day=${warningDay} AND user_id=${otherUser}`;
  assert.ok(unrelated.entered_at);
  assert.equal(unrelated.warning_id,null);
  await sql`UPDATE daily_owned_giveaways SET state='frozen' WHERE day=${warningDay}`;
  assert.deepEqual(await warnOwnedGiveaway(sql,{...newer,userId:otherUser}),{active:false,warned:false});
  for(let i=0;i<24;i++) {
    const userId=String(323456789012345678n+BigInt(i));
    await Promise.all([
      enterGiveaway(sql,{day,userId,messageId}),
      cancelOwnedGiveaway(sql,{day,userId,moderatorId}),
      enterGiveaway(sql,{day,userId,messageId}),
    ]);
    const [row]=await sql`SELECT count(*)::int AS total,count(*) FILTER (WHERE cancelled_by IS NOT NULL)::int AS cancelled FROM daily_owned_giveaway_entries WHERE day=${day} AND user_id=${userId}`;
    assert.deepEqual(row,{total:1,cancelled:1},'cancellation wins against concurrent entry and duplicates');
    assert.equal((await enterGiveaway(sql,{day,userId,messageId})).entered,false,'cancelled user cannot re-enter this round');
  }
  await sql`CREATE TABLE daily_giveaway_fixed_role_resets(day text PRIMARY KEY,owner_id text NOT NULL,completed_at timestamptz,lock_version integer NOT NULL DEFAULT 0,action_pending boolean NOT NULL DEFAULT false,action_user_id text,action_started_at timestamptz)`;
  const roleId='923456789012345678';
  let roleHeld=true;
  const member={id:'10000000000000011',manageable:true,roles:{cache:{has:id=>id===roleId&&roleHeld,keys:()=>[...(roleHeld?[roleId]:[])].values()},remove:async()=>{roleHeld=false;}}};
  const guild={roles:{fetch:async()=>({position:1})},members:{me:{permissions:{has:()=>true},roles:{highest:{position:2}}},list:async({after})=>after?new Map():new Map([[member.id,member]])},fetch:async()=>({memberCount:1})};
  const before=await sql`SELECT user_id,entered_at,cancelled_by FROM daily_owned_giveaway_entries WHERE day=${day} ORDER BY user_id`;
  const ownedResetLock=options=>withGiveawayResetLock({...options,connectionString});
  await resetFixedGiveawayRole({guild,sql,roleId,enabledFrom:day,ownerId:'11111111-1111-4111-8111-111111111111',ownedFrom:day,transitionConfirmed:day,now:()=>eventTimes(day,'giveaway').start-3600000,ownedResetLock});
  const after=await sql`SELECT user_id,entered_at,cancelled_by FROM daily_owned_giveaway_entries WHERE day=${day} ORDER BY user_id`;
  assert.equal(roleHeld,false,'fixed eligibility role is removed');
  assert.deepEqual(after,before,'resetting roles never changes the saved entry list');
  const recoveryDay='2030-01-08';
  let releaseLock,lockReady;
  const ready=new Promise(resolve=>{lockReady=resolve;});
  const release=new Promise(resolve=>{releaseLock=resolve;});
  const active=ownedResetLock({day:recoveryDay,run:async assertHeld=>{lockReady();await release;await assertHeld();}});
  await ready;
  await assert.rejects(ownedResetLock({day:recoveryDay,run:async()=>{throw Error('second worker ran');}}),/RESET_LOCK_BUSY/);
  await assert.rejects(ownedResetLock({day:'2030-01-09',run:async()=>{throw Error('next-day worker ran');}}),/RESET_LOCK_BUSY/);
  releaseLock();
  await active;
  const lostDay='2030-01-09';
  await ownedResetLock({day:lostDay,run:async assertHeld=>{
    const [session]=await sql`SELECT pid FROM pg_locks WHERE locktype='advisory' AND classid=1953719401::oid AND objid=1::oid AND objsubid=2 AND granted`;
    assert.ok(session?.pid,'test finds only its dedicated advisory-lock session');
    await sql`SELECT pg_terminate_backend(${session.pid})`;
    await assert.rejects(assertHeld(),/RESET_LOCK_LOST/);
  }});
  await ownedResetLock({day:lostDay,run:async assertHeld=>assertHeld()});
  const previousOwner='22222222-2222-4222-8222-222222222222',newOwner='33333333-3333-4333-8333-333333333333';
  await assert.rejects(ownedResetLock({day:recoveryDay,run:async()=>{
    await sql`INSERT INTO daily_giveaway_fixed_role_resets(day,owner_id,lock_version) VALUES (${recoveryDay},${previousOwner},1)`;
    throw Error('simulated process interruption');
  }}),/simulated process interruption/);
  roleHeld=true;
  const recoveryArgs={guild,sql,roleId,enabledFrom:day,ownerId:newOwner,ownedFrom:day,transitionConfirmed:day,now:()=>eventTimes(recoveryDay,'giveaway').start-3600000,ownedResetLock};
  await resetFixedGiveawayRole(recoveryArgs);
  const [recovered]=await sql`SELECT owner_id,completed_at FROM daily_giveaway_fixed_role_resets WHERE day=${recoveryDay}`;
  assert.equal(recovered.owner_id,newOwner,'the next locked worker owns the interrupted reset');
  assert.ok(recovered.completed_at);
  assert.equal(roleHeld,false,'remaining old role is removed');
  roleHeld=true;
  assert.equal((await resetFixedGiveawayRole(recoveryArgs)).alreadyComplete,true);
  assert.equal(roleHeld,true,'a completed reset cannot remove a newly granted role');
  assert.deepEqual(await sql`SELECT user_id,entered_at,cancelled_by FROM daily_owned_giveaway_entries WHERE day=${day} ORDER BY user_id`,before,'recovery does not alter recorded entrants');
  const concurrentDay='2030-01-10';
  let removeStarted,releaseRemoval;
  const started=new Promise(resolve=>{removeStarted=resolve;});
  const resume=new Promise(resolve=>{releaseRemoval=resolve;});
  member.roles.remove=async()=>{removeStarted();await resume;roleHeld=false;};
  const concurrentArgs={...recoveryArgs,now:()=>eventTimes(concurrentDay,'giveaway').start-3600000};
  const firstReset=resetFixedGiveawayRole(concurrentArgs);
  await started;
  await assert.rejects(resetFixedGiveawayRole({...concurrentArgs,ownerId:previousOwner}),/RESET_LOCK_BUSY/);
  releaseRemoval();
  await firstReset;
  roleHeld=true;
  assert.equal((await resetFixedGiveawayRole({...concurrentArgs,ownerId:previousOwner})).alreadyComplete,true);
  assert.equal(roleHeld,true,'a competing worker cannot remove a role granted after reset');
  const uncertainDay='2030-01-11';
  let requestStarted,releaseRequest;
  const requestReady=new Promise(resolve=>{requestStarted=resolve;});
  const finishRequest=new Promise(resolve=>{releaseRequest=resolve;});
  member.roles.remove=async()=>{requestStarted();await finishRequest;roleHeld=false;};
  const uncertainArgs={...recoveryArgs,now:()=>eventTimes(uncertainDay,'giveaway').start-3600000};
  const interrupted=resetFixedGiveawayRole(uncertainArgs).then(()=>null,error=>error);
  await requestReady;
  const [pendingAction]=await sql`SELECT action_user_id,action_started_at FROM daily_giveaway_fixed_role_resets WHERE day=${uncertainDay}`;
  assert.equal(pendingAction.action_user_id,member.id,'the exact member is retained for investigation');
  assert.ok(pendingAction.action_started_at,'the request start time is retained for investigation');
  const [lockSession]=await sql`SELECT pid FROM pg_locks WHERE locktype='advisory' AND classid=1953719401::oid AND objid=1::oid AND objsubid=2 AND granted`;
  await sql`SELECT pg_terminate_backend(${lockSession.pid})`;
  let stillLocked=true;
  for(let i=0;i<50&&stillLocked;i++) {
    const [state]=await sql`SELECT EXISTS(SELECT 1 FROM pg_locks WHERE locktype='advisory' AND classid=1953719401::oid AND objid=1::oid AND objsubid=2 AND granted) AS locked`;
    stillLocked=state.locked;
  }
  assert.equal(stillLocked,false,'terminated test session releases the lock');
  await assert.rejects(resetFixedGiveawayRole({...uncertainArgs,ownerId:previousOwner}),error=>error.message==='DAILY_GIVEAWAY_RESET_ACTION_UNCERTAIN' && error.memberId===member.id && error.resetDay===uncertainDay);
  await assert.rejects(resetFixedGiveawayRole({...uncertainArgs,ownerId:previousOwner,now:()=>eventTimes('2030-01-14','giveaway').start-3600000}),/RESET_ACTION_UNCERTAIN/);
  assert.equal(roleHeld,true,'no new reset or qualification runs while an old request is in flight');
  releaseRequest();
  assert.match((await interrupted).message,/RESET_LOCK_LOST/);
  assert.equal(roleHeld,false,'the old request may still complete after lock loss');
  await resetFixedGiveawayRole({...uncertainArgs,ownerId:previousOwner});
  roleHeld=true;
  assert.equal((await resetFixedGiveawayRole({...uncertainArgs,ownerId:previousOwner})).alreadyComplete,true);
  assert.equal(roleHeld,true,'qualification can safely resume after Discord acknowledged the old request');
  assert.deepEqual(await sql`SELECT user_id,entered_at,cancelled_by FROM daily_owned_giveaway_entries WHERE day=${day} ORDER BY user_id`,before,'an uncertain role operation does not alter saved entries');
  const rejectedDay='2030-01-14';
  member.roles.remove=async()=>{throw Error('simulated unknown Discord response');};
  const rejectedArgs={...recoveryArgs,now:()=>eventTimes(rejectedDay,'giveaway').start-3600000};
  await assert.rejects(resetFixedGiveawayRole(rejectedArgs),/simulated unknown Discord response/);
  await assert.rejects(resetFixedGiveawayRole({...rejectedArgs,ownerId:previousOwner}),/RESET_ACTION_UNCERTAIN/);
  await sql`DELETE FROM daily_giveaway_fixed_role_resets WHERE day=${rejectedDay}`;
  await sql`CREATE TABLE daily_events(day text NOT NULL,kind text NOT NULL,question text,options jsonb,correct text,message_id text,result jsonb,settling boolean NOT NULL DEFAULT false,PRIMARY KEY(day,kind))`;
  await sql`CREATE TABLE daily_entries(day text NOT NULL,kind text NOT NULL,user_id text NOT NULL,answer text,PRIMARY KEY(day,kind,user_id))`;
  await sql`CREATE TABLE daily_disqualifications(day text NOT NULL,kind text NOT NULL,user_id text NOT NULL,moderator_id text NOT NULL,PRIMARY KEY(day,kind,user_id))`;
  await sql`INSERT INTO daily_events(day,kind) VALUES (${day},'quiz')`;
  const settings={guildId:'guild',modChannelId:'private-mod',moderatorRoleId:'mod-role'};
  const interaction={guildId:'guild',channelId:'private-mod',user:{id:moderatorId},member:{roles:{cache:{has:id=>id==='mod-role'}}}};
  const quizWindow=eventTimes(day,'quiz');
  for(let i=0;i<24;i++) {
    const userId=String(323456789012345678n+BigInt(i));
    await Promise.all([
      submitQuizAnswer(sql,{day,kind:'quiz',userId,answer:'A',end:quizWindow.end}),
      recordCancellation({interaction,settings,targetId:userId,activity:'quiz',sql,now:()=>quizWindow.start+1000}),
    ]);
    const [row]=await sql`SELECT (SELECT count(*)::int FROM daily_entries WHERE day=${day} AND kind='quiz' AND user_id=${userId}) AS entries,(SELECT count(*)::int FROM daily_disqualifications WHERE day=${day} AND kind='quiz' AND user_id=${userId}) AS cancelled`;
    assert.deepEqual(row,{entries:0,cancelled:1},'quiz cancellation wins against concurrent answer');
    assert.equal(await submitQuizAnswer(sql,{day,kind:'quiz',userId,answer:'B',end:quizWindow.end}),false,'cancelled quiz user cannot answer again that day');
  }
  assert.deepEqual(await sql`SELECT user_id,entered_at,cancelled_by FROM daily_owned_giveaway_entries WHERE day=${day} ORDER BY user_id`,before,'quiz cancellation never changes giveaway records');
  const nextDay='2030-01-08',sameUser='323456789012345678';
  await sql`INSERT INTO daily_events(day,kind) VALUES (${nextDay},'quiz')`;
  assert.equal(await submitQuizAnswer(sql,{day:nextDay,kind:'quiz',userId:sameUser,answer:'A',end:eventTimes(nextDay,'quiz').end}),true,'cancellation does not persist into the next day');
  await initializeQuizDrawStore(sql);
  const quizQuestion={question:'Isolated quiz?',options:['a','b','c','d'],correct:'A'};
  const legacy=await prepareQuizEvent(sql,{day:nextDay,...quizQuestion});
  assert.equal(legacy.draw_config,null,'existing activity must never receive a seed after entries exist');
  assert.equal((await sql`SELECT count(*)::int AS n FROM daily_entries WHERE day=${nextDay}`)[0].n,1);
  const seededDay='2030-01-09';
  const prepared=await Promise.all(Array.from({length:8},()=>prepareQuizEvent(sql,{day:seededDay,...quizQuestion})));
  assert.ok(prepared.every(row=>JSON.stringify(row.draw_config)===JSON.stringify(prepared[0].draw_config)),'concurrent opening preserves the first seed');
  const distinct=await prepareQuizEvent(sql,{day:'2030-01-10',...quizQuestion});
  assert.notEqual(distinct.draw_config.seed,prepared[0].draw_config.seed);
  await assert.rejects(async()=>sql`UPDATE daily_events SET draw_config=${JSON.stringify(prepared[0].draw_config)}::jsonb WHERE day=${distinct.day} AND kind='quiz'`,error=>error.code==='23505');
  assert.deepEqual((await prepareQuizEvent(sql,{day:distinct.day,...quizQuestion})).draw_config,distinct.draw_config);
  const quizClosedDay='2020-01-07';
  const quizClosed=await prepareQuizEvent(sql,{day:quizClosedDay,...quizQuestion});
  await assert.rejects(freezeAndDrawQuiz(sql,quizClosed),/NOT_PUBLISHED/);
  await sql`UPDATE daily_events SET message_id=${messageId} WHERE day=${quizClosedDay} AND kind='quiz'`;
  await sql`INSERT INTO daily_entries(day,kind,user_id,answer) VALUES (${quizClosedDay},'quiz','423456789012345678','A'),(${quizClosedDay},'quiz','523456789012345678','B'),(${quizClosedDay},'quiz','623456789012345678','A'),(${quizClosedDay},'quiz','723456789012345678','A')`;
  const [quizPublished]=await sql`SELECT * FROM daily_events WHERE day=${quizClosedDay} AND kind='quiz'`;
  const quizDraws=await Promise.all(Array.from({length:8},()=>freezeAndDrawQuiz(sql,quizPublished)));
  assert.ok(quizDraws.every(row=>JSON.stringify(row.result)===JSON.stringify(quizDraws[0].result)),'parallel settlement and retries preserve the same complete proof');
  assert.equal(quizDraws[0].result.draw.answers.length,4);
  assert.equal(quizDraws[0].result.draw.candidates.length,3);
  assert.equal(new Set(quizDraws[0].result.winners).size,2);
  assert.ok(verifyQuizDrawProof(quizDraws[0].result.draw));
  assert.equal(await submitQuizAnswer(sql,{day:quizClosedDay,kind:'quiz',userId:sameUser,answer:'A',end:eventTimes(quizClosedDay,'quiz').end}),false);
  await assert.rejects(recordCancellation({interaction,settings,targetId:'423456789012345678',activity:'quiz',sql,now:()=>eventTimes(quizClosedDay,'quiz').start+1000}),/NO_ACTIVE_ACTIVITY/);
  assert.deepEqual((await freezeAndDrawQuiz(sql,quizDraws[0])).result,quizDraws[0].result);
  assert.deepEqual(await sql`SELECT user_id,entered_at,cancelled_by FROM daily_owned_giveaway_entries WHERE day=${day} ORDER BY user_id`,before,'quiz proof creation must not alter giveaway records');
  const oldDay='2020-01-06';
  await prepareGiveaway(sql,oldDay);
  await sql`UPDATE daily_owned_giveaways SET message_id=${messageId} WHERE day=${oldDay}`;
  await sql`INSERT INTO daily_owned_giveaway_entries(day,user_id,entered_at) VALUES (${oldDay},'423456789012345678',now()),(${oldDay},'523456789012345678',now()),(${oldDay},'623456789012345678',now())`;
  const draws=await Promise.all(Array.from({length:8},()=>freezeAndDrawGiveaway(sql,oldDay)));
  assert.ok(draws.every(x=>JSON.stringify(x.result)===JSON.stringify(draws[0].result)),'concurrent draw attempts persist the same result');
  assert.equal(new Set(draws[0].result.winners).size,2);
  assert.equal(draws[0].result.candidates.length,3);
  await pruneOwnedGiveaways(sql,Date.parse('2020-03-01T04:00:00Z'));
  assert.equal((await sql`SELECT count(*)::int AS n FROM daily_owned_giveaways WHERE day=${oldDay}`)[0].n,1,'unreported draw survives retention cleanup');
  await sql`UPDATE daily_owned_giveaways SET result_message_id='723456789012345678',mod_message_id='823456789012345678' WHERE day=${oldDay}`;
  await pruneOwnedGiveaways(sql,Date.parse('2020-03-01T04:00:00Z'));
  assert.equal((await sql`SELECT count(*)::int AS n FROM daily_owned_giveaways WHERE day=${oldDay}`)[0].n,0,'reported draw is removed after retention');
  console.log('isolated PostgreSQL: separate activity cancellations, role reset, draw and retention verified');
} finally {
  await pool.end();
}
