import assert from 'node:assert/strict';
import net from 'node:net';
import {once} from 'node:events';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {chromium} from 'playwright';
import {FIELDS} from '../server/src/protocol.mjs';
import {createApp} from '../server/src/app.mjs';
import {createHTTPServer} from '../server/src/server.mjs';

const reserve=net.createServer().listen(0,'127.0.0.1');
await once(reserve,'listening');
const {port}=reserve.address();
await new Promise(resolve=>reserve.close(resolve));
const origin='http://127.0.0.1:'+port;
const dir=await mkdtemp(path.join(tmpdir(),'gutters-owner-browser-'));
const token=()=>randomBytes(32).toString('base64url');
const ownerToken=token();
const app=createApp({dbPath:path.join(dir,'requests.sqlite3'),ownerToken,publicOrigin:origin});
const server=createHTTPServer(app,{publicOrigin:origin});
let browser;
try{
  server.listen(port,'127.0.0.1');await once(server,'listening');
  async function seed(intake){
    const conversationId=randomUUID(),accessToken=token(),operationId=randomUUID();
    const body={schemaVersion:2,conversationId,accessToken,operationId,intake,answers:FIELDS.filter(field=>Object.hasOwn(intake,field)).map(field=>({field,state:'provided',answer:intake[field]}))};
    const submit=()=>fetch(origin+'/conversations',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});
    const first=await submit();assert.equal(first.status,201,await first.text());
    const retry=await submit();assert.equal(retry.status,201); const same=await retry.json(); assert.equal(same.conversation.id,conversationId); assert.equal(same.duplicate,true);
    return {conversationId,accessToken};
  }
  const fixtureNotes='Job type: Gutters\n\nStraight sections: 24 ft and 18 ft\nTurns: 3\nDownspouts: Not sure\nPreference: Standard seamless\n<img src=x>';
  const gutter=await seed({name:'Synthetic gutter project',phone:'239-555-0101',address:'Synthetic test address',stories:'1',gutterLength:'42 feet',details:fixtureNotes});
  await seed({name:'Synthetic legacy project',phone:'239-555-0102'});
  assert.equal((await fetch(origin+'/owner/api/conversations')).status,401);
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_EXECUTABLE||undefined});
  for(const width of [320,1280]){
    const page=await browser.newPage({viewport:{width,height:840}}),pageErrors=[],external=[];
    page.setDefaultTimeout(10000);
    page.on('pageerror',error=>pageErrors.push(error.message));
    page.on('request',request=>{if(new URL(request.url()).origin!==origin)external.push(new URL(request.url()).origin);});
    await page.goto(origin+'/owner');
    await page.getByLabel('Owner access key').fill('X'.repeat(43));await page.getByRole('button',{name:'Open inbox'}).click();
    await page.getByText(/owner access key was not accepted/i).waitFor();
    assert.equal(await page.getByText('Synthetic gutter project').isVisible(),false);
    await page.getByLabel('Owner access key').fill(ownerToken);await page.getByRole('button',{name:'Open inbox'}).click();
    const list=page.locator('#list');
    await list.getByText('Synthetic legacy project',{exact:true}).waitFor();
    await page.getByRole('button',{name:'Gutters',exact:true}).click();
    assert.equal(await page.getByRole('button',{name:'Gutters',exact:true}).getAttribute('aria-pressed'),'true');
    assert.equal(await list.getByText('Synthetic legacy project',{exact:true}).count(),0);
    assert.equal(await list.getByRole('button').count(),1);
    await list.getByRole('button').click();
    await page.getByRole('heading',{name:'Customer’s project details'}).waitFor();
    assert.equal(await page.locator('#request-address').textContent(),'Synthetic test address');
    assert.equal(await page.locator('#request-length').textContent(),'42 feet');
    assert.equal(await page.locator('#request-notes').textContent(),fixtureNotes);
    assert.equal(await page.locator('#request-notes img').count(),0);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.getByRole('button',{name:'Go to estimate'}).click();
    assert.equal(await page.evaluate(()=>document.activeElement.id),'estimate-heading');
    if(width===320){
      await page.getByLabel('Work included').fill('Synthetic manual gutter estimate');
      await page.getByLabel('Estimate amount').fill('200.00');
      await page.getByRole('button',{name:'Save private draft'}).click();
      await page.getByText(/private estimate draft saved/i).waitFor();
      const customer=()=>fetch(origin+'/conversations/'+gutter.conversationId,{headers:{Authorization:'Bearer '+gutter.accessToken}}).then(r=>r.json());
      assert.equal((await customer()).estimate,null);
      assert.equal(await page.getByRole('button',{name:'Send estimate to customer'}).isEnabled(),false);
      await page.getByRole('button',{name:'Preview estimate'}).click();
      await page.getByRole('button',{name:'Send estimate to customer'}).click();
      await page.getByText(/Estimate sent to the customer/i).first().waitFor();
      assert.equal((await customer()).estimate.amount,'200.00');
    }
    await page.getByRole('button',{name:'All',exact:true}).click();
    await list.getByRole('button',{name:/Synthetic legacy project/}).click();
    await page.getByRole('heading',{name:'Synthetic legacy project',exact:true}).waitFor();
    assert.equal(await page.locator('#request-address').textContent(),'Not provided');
    assert.equal(await page.locator('#request-notes').textContent(),'No project notes provided.');
    await page.getByRole('button',{name:'Lock inbox'}).click();
    assert.equal(await page.locator('#request-notes').textContent(),'');
    assert.equal(await list.getByText('Synthetic legacy project',{exact:true}).count(),0);
    assert.deepEqual(pageErrors,[]);assert.deepEqual(external,[]);
    console.log(width+' px: gated queue, filter, escaped details, estimate jump, legacy, lock passed');
    await page.close();
  }
}finally{
  await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));app.close();
  await rm(dir,{recursive:true,force:true});
}
