import assert from 'node:assert/strict';
import pg from 'pg';
import { ACTIVITY_WINDOW as window, initializeActivityArchive, loadActivityArchive, saveActivityArchive } from './discord-timed-activity.mjs';

const target = new URL(process.env.TIMED_ACTIVITY_TEST_DATABASE_URL || '');
if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.pathname !== '/timed_activity_test') throw Error('Only the isolated local timed_activity_test database is permitted');
const db = new pg.Pool({ connectionString: target.toString() });
try {
  await initializeActivityArchive(db);
  const report = { id: window.id, start: new Date(window.start).toISOString(), end: new Date(window.end).toISOString(),
    status: 'complete', capturedAt: new Date(window.end).toISOString(), closure: { status: 'complete' },
    channels: window.channels.map((c, i) => ({ channelId: c.id, name: c.name, status: 'complete', messageCount: i + 1, speakerCount: 1,
      entries: [{ messageId: '1579429758008033321', userId: '123456789012345678' }] })) };
  assert.deepEqual(await saveActivityArchive(db, report), report);
  assert.deepEqual(await loadActivityArchive(db), report);
  assert.deepEqual(await saveActivityArchive(db, { ...report, status: 'partial', channels: [] }), report, 'archive must survive accidental repeat writes');
  const tables = await db.query("SELECT tablename FROM pg_tables WHERE schemaname='public'");
  assert.deepEqual(tables.rows.map(row => row.tablename), ['discord_timed_activity_archives']);
  console.log('PostgreSQL archive persistence, readback and immutable repeat-write tests passed.');
} finally { await db.end(); }
