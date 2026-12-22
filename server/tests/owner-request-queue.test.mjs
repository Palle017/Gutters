import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomBytes,randomUUID} from 'node:crypto';
import {createApp} from '../src/app.mjs';

const origin='https://owner.example.invalid';
const websiteOrigin='https://website.example.invalid';
const token=()=>randomBytes(32).toString('base64url');

test('owner queue exposes only coarse category and keeps optional quote details private',async t=>{
  const dir=mkdtempSync(path.join(tmpdir(),'gutters-owner-queue-'));
  const ownerToken=token();
  const app=createApp({dbPath:path.join(dir,'requests.sqlite3'),ownerToken,publicOrigin:origin,allowedOrigins:[websiteOrigin]});
  t.after(()=>{app.close();rmSync(dir,{recursive:true,force:true});});
  const call=(route,options={})=>app.fetch(new Request(origin+route,options));
  const samples=[
    {details:'Job type: Gutters\n\nTurns: 3\n<Customer synthetic note>',category:'Gutters'},
    {details:'Job type: Gutter guards',category:'Gutter guards'},
    {details:'Job type: Screens\nJob type: Gutters',category:'Screens'},
    {details:'PRELIMINARY ESTIMATE — not a binding quote.\r\nService: Seamless gutter installation',category:'Gutters'},
    {details:'Additional customer notes:\nJob type: Gutters',category:null},
    {category:null},
  ];
  for(const [i,sample] of samples.entries()) {
    const intake={name:'Synthetic '+i,phone:'239-555-0100',...(sample.details?{details:sample.details}:{})};
    const response=await call('/conversations',{method:'POST',headers:{Origin:websiteOrigin,'Content-Type':'application/json'},body:JSON.stringify({schemaVersion:2,conversationId:randomUUID(),operationId:randomUUID(),accessToken:token(),intake,answers:Object.entries(intake).map(([field,answer])=>({field,state:'provided',answer}))})});
    assert.equal(response.status,201);
    const saved=await response.json();sample.id=saved.conversation.id;
  }
  const queue='/owner/api/conversations';
  assert.equal((await call(queue)).status,401);
  const headers={Authorization:'Bearer '+ownerToken};
  assert.equal((await call(queue,{headers:{...headers,Origin:websiteOrigin}})).status,403);
  const response=await call(queue,{headers});
  assert.equal(response.status,200);
  assert.match(response.headers.get('cache-control'),/no-store/);
  const body=await response.json();
  assert.equal(body.conversations.length,samples.length);
  for(const sample of samples)assert.equal(body.conversations.find(row=>row.id===sample.id)?.category,sample.category);
  assert.doesNotMatch(JSON.stringify(body),/Turns:|synthetic note|answers_json|accessToken/i);
  const authorizedDetail=await call(queue+'/'+samples[0].id,{headers});
  assert.equal((await authorizedDetail.json()).conversation.repair.details,samples[0].details);
  assert.equal((await call(queue+'/'+samples[0].id)).status,401);
});
