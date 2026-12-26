import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startFixture } from './fixture.mjs';

test('loopback fixtures and independent mutation oracle', async (t)=>{
  const f=await startFixture();
  t.after(()=>f.close());
  const get=path=>fetch(f.baseUrl+path);
  const post=(path,name)=>fetch(f.baseUrl+path,{method:'POST',body:new URLSearchParams({name})});
  assert.match(f.baseUrl,/^http:\/\/127\.0\.0\.1:/);
  assert.match(await (await get('/static')).text(),/Blue notebook costs 12 credits/);
  assert.match(await (await get('/dynamic')).text(),/Ready: 42/);
  assert.equal((await (await get('/duplicates')).text()).match(/>Choose</g).length,2);
  assert.match(await (await get('/redirect')).text(),/Fixture catalog/);
  assert.equal((await get('/oracle?run=a')).status,403);
  assert.equal((await get('/form?run=bad%20id')).status,400);
  assert.match(await (await get('/form?run=a')).text(),/label for="name"/);
  assert.deepEqual(await f.oracle('a'),{submissions:0,value:null});
  assert.match(await (await post('/no-op?run=a','Synthetic')).text(),/Accepted/);
  assert.deepEqual(await f.oracle('a'),{submissions:0,value:null});
  assert.equal((await post('/submit?run=a','Synthetic')).status,200);
  assert.deepEqual(await f.oracle('a'),{submissions:1,value:'Synthetic'});
  assert.deepEqual(await f.oracle('b'),{submissions:0,value:null});
  assert.equal((await post('/submit?run=a','Synthetic')).status,200);
  assert.equal((await f.oracle('a')).submissions,2,'duplicate effects must be observable');
});
