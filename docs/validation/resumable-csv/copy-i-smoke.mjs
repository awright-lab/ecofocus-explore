import assert from 'node:assert/strict';

// The caller supplies only the synthetic, loopback rehearsal and its account helpers.
export async function runRestoreCopySmoke({page,signIn,library,newClient,appOrigin}) {
 const observed=[];let lost=false;
 await page.route('**/.netlify/functions/owned-studies?*',async route=>{
  const request=route.request(),url=new URL(request.url());
  if(request.method()==='POST' && url.searchParams.get('copy')==='1') {
   const body=request.postDataJSON(); const response=await route.fetch(); const payload=await response.json();
   observed.push({key:body.operationKey,source:body.sourceId,title:body.title,status:response.status(),id:payload.id});
   if(!lost&&response.ok()){lost=true;return route.fulfill({status:503,json:{error:'Synthetic lost copy acknowledgement'}});}
   return route.fulfill({response});
  }
  return route.continue();
 });
 const lib=page.getByRole('region',{name:'Saved study library'}),opened=lib.getByRole('region',{name:'Opened study'});
 await lib.getByRole('button',{name:'Open CrossTabSynthetic',exact:true}).click();
 await opened.getByRole('heading',{name:'CrossTabSynthetic',exact:true}).waitFor();
 await opened.getByRole('button',{name:'Restore as copy',exact:true}).click();
 let form=opened.getByRole('region',{name:'Restore study as copy'});
 await form.getByLabel('Name for restored copy').fill('Synthetic copy A');
 await form.getByRole('button',{name:'Create restored copy',exact:true}).click();
 await form.getByRole('button',{name:'Retry same copy',exact:true}).waitFor();
 await form.getByRole('button',{name:'Retry same copy',exact:true}).click();
 await form.getByText('Restored copy created.',{exact:true}).waitFor();
 assert.equal(observed.length,2); assert.equal(observed[0].key,observed[1].key);assert.equal(observed[0].id,observed[1].id);assert.ok(observed[0].id);
 // A new deliberate confirmation creates a distinct copy.
 await opened.getByRole('button',{name:'Restore as copy',exact:true}).click();
 form=opened.getByRole('region',{name:'Restore study as copy'});
 await form.getByLabel('Name for restored copy').fill('Synthetic copy B');
 await form.getByRole('button',{name:'Create restored copy',exact:true}).click();
 await form.getByText('Restored copy created.',{exact:true}).waitFor();
 assert.equal(observed.length,3);assert.notEqual(observed[2].key,observed[0].key);assert.notEqual(observed[2].id,observed[0].id);
 await page.unroute('**/.netlify/functions/owned-studies?*');
 const fresh=await newClient(appOrigin);
 try {
  await signIn(fresh.page,'a');await library(fresh.page);
  const freshLib=fresh.page.getByRole('region',{name:'Saved study library'});
  for(const title of ['CrossTabSynthetic','Synthetic copy A','Synthetic copy B']) {const button=freshLib.getByRole('button',{name:`Open ${title}`,exact:true});await button.waitFor();assert.equal(await button.count(),1);}
  async function allRows(title) {
   await freshLib.getByRole('button',{name:`Open ${title}`,exact:true}).click();
   const current=freshLib.getByRole('region',{name:'Opened study'});await current.getByRole('heading',{name:title,exact:true}).waitFor();
   let rows=[];
   for(let i=0;i<3;i++) {rows.push(...await current.getByRole('table',{name:'Study rows'}).locator('tbody tr').evaluateAll(rs=>rs.map(r=>Array.from(r.querySelectorAll('td'),c=>c.textContent))));if(i<2){await current.getByRole('button',{name:'Next page'}).click();await current.getByText(`Page ${i+2} of 3`,{exact:false}).waitFor();}}
   return rows;
  }
  const original=await allRows('CrossTabSynthetic');assert.equal(original.length,240);
  assert.deepEqual(await allRows('Synthetic copy A'),original);assert.deepEqual(await allRows('Synthetic copy B'),original);
  await signIn(fresh.page,'b',false);await library(fresh.page);
  await fresh.page.getByRole('button',{name:'Open BetaSynthetic',exact:true}).waitFor();
  for(const title of ['CrossTabSynthetic','Synthetic copy A','Synthetic copy B']) assert.equal(await fresh.page.getByRole('button',{name:`Open ${title}`,exact:true}).count(),0);
 } finally {await fresh.context.close();}
 console.log(JSON.stringify({copyI:'compiled synthetic browser',lostAckSameKey:true,originalAndCopiesFreshReopen:true,rowsCompared:240,secondIntent:true,ownerIsolation:true}));
}
