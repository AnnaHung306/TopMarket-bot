import assert from 'node:assert/strict';
import {singleFlight} from './single-flight.mjs';

let calls=0,release;
const check=singleFlight(async()=>{
  calls++;
  await new Promise(resolve=>{release=resolve;});
  if(calls===2) throw Error('incomplete scan');
  return calls;
});
const first=check(),same=check();
await Promise.resolve();
assert.equal(calls,1,'concurrent callers share one complete scan');
release();
assert.deepEqual(await Promise.all([first,same]),[1,1]);
const failed=check(),alsoFailed=check();
await Promise.resolve();
assert.equal(calls,2,'completed checks are not cached');
release();
const failures=await Promise.allSettled([failed,alsoFailed]);
assert.ok(failures.every(x=>x.status==='rejected'&&x.reason.message==='incomplete scan'),'every caller receives the failure');
const retried=check();
await Promise.resolve();
assert.equal(calls,3,'failure does not prevent a later fresh scan');
release();
assert.equal(await retried,3);
console.log('concurrent safety scan coalescing and retry verified');
