import assert from 'node:assert/strict';

// Synthetic loopback acceptance. Called after the checkpoint I helper while A
// is signed in. The route commits once, then hides its acknowledgement.
export async function runCheckpointJSmoke({page,signIn,library}) {
 const calls=[], writes=[], allRequests=[]; let drop=true, returnPending=true;
 const onRequest=request=>{const u=new URL(request.url()); if(u.pathname.endsWith('/owned-studies')) {allRequests.push(u.search);if(u.searchParams.has('copy') || u.searchParams.has('copyRecovery')) calls.push({method:request.method(),query:u.search});}};
 page.on('request',onRequest);
 await page.route('**/.netlify/functions/owned-studies?*',async route=>{
  const req=route.request(),u=new URL(req.url());
  if(req.method()==='GET' && u.searchParams.has('copyRecovery') && returnPending) {returnPending=false;return route.fulfill({status:200,json:{id:null}});}
  if(req.method()==='POST' && u.searchParams.get('copy')==='1') {
   const data=req.postDataJSON(), response=await route.fetch(), payload=await response.json();
   writes.push({key:data.operationKey,id:payload.id,title:data.title,status:response.status()});
   if(drop && response.ok()) {drop=false;return route.fulfill({status:503,json:{error:'Synthetic lost copy acknowledgement'}});}
   return route.fulfill({response});
  }
  return route.continue();
 });
 try {
  let lib=page.getByRole('region',{name:'Saved study library'});
  await lib.getByRole('button',{name:'Open CrossTabSynthetic',exact:true}).click();
  let opened=lib.getByRole('region',{name:'Opened study'});
  await opened.getByRole('button',{name:'Restore as copy',exact:true}).click();
  let copy=opened.getByRole('region',{name:'Restore study as copy'});
  await copy.getByLabel('Name for restored copy').fill('Synthetic recovery J');
  await copy.getByRole('button',{name:'Create restored copy',exact:true}).click();
  await copy.getByRole('button',{name:'Retry same copy',exact:true}).waitFor();
  assert.equal(writes.length,1);assert.equal(writes[0].status,200);assert.ok(writes[0].id);
  const stored=await page.evaluate(()=>sessionStorage.getItem('ecofocus:pending-batched-copy'));
  assert.match(stored,/^\d{13}:[0-9a-f-]{36}:[0-9a-f]{32}:[0-9a-f]{64}$/i);
  assert.doesNotMatch(await page.evaluate(()=>JSON.stringify({...sessionStorage})),/Synthetic recovery J|CrossTabSynthetic|access_token|refresh_token/);
  const beforeReload=calls.length;
  await page.reload({waitUntil:'domcontentloaded'});await signIn(page,'a');await library(page);
  lib=page.getByRole('region',{name:'Saved study library'});
  await lib.getByRole('button',{name:'Check copy',exact:true}).waitFor();
  assert.equal(calls.length,beforeReload,'reload must not check or write automatically');
  await lib.getByRole('button',{name:'Check copy',exact:true}).click();
  await lib.getByText('The copy is not yet confirmed. It may still complete; check again before starting another copy.',{exact:true}).waitFor();
  assert.ok(await page.evaluate(()=>sessionStorage.getItem('ecofocus:pending-batched-copy')));
  await lib.getByRole('button',{name:'Open CrossTabSynthetic',exact:true}).click();
  assert.equal(await lib.getByRole('region',{name:'Opened study'}).getByRole('button',{name:'Restore as copy',exact:true}).isDisabled(),true);
  await lib.getByRole('button',{name:'Check copy',exact:true}).click();
  await lib.getByText('Your copy was confirmed. Open it from the library.',{exact:true}).waitFor();
  await page.waitForFunction(()=>sessionStorage.getItem('ecofocus:pending-batched-copy')===null);
  const recoveryCalls=calls.slice(beforeReload);
  assert.equal(recoveryCalls.length,2);assert.ok(recoveryCalls.every(call=>call.method==='GET' && /copyRecovery=/.test(call.query)));
  assert.equal(writes.length,1,'checking a copy must not issue another copy write');
  await lib.getByRole('button',{name:'Open Synthetic recovery J',exact:true}).waitFor();
  assert.equal(await lib.getByRole('button',{name:'Open Synthetic recovery J',exact:true}).count(),1);
  // A new deliberate operation receives a fresh key and creates a different copy.
  await lib.getByRole('button',{name:'Open CrossTabSynthetic',exact:true}).click();
  opened=lib.getByRole('region',{name:'Opened study'});
  await opened.getByRole('button',{name:'Restore as copy',exact:true}).click();
  copy=opened.getByRole('region',{name:'Restore study as copy'});
  await copy.getByLabel('Name for restored copy').fill('Synthetic distinct J');
  await copy.getByRole('button',{name:'Create restored copy',exact:true}).click();
  await copy.getByText('Restored copy created.',{exact:true}).waitFor();
  assert.equal(writes.length,2);assert.notEqual(writes[0].key,writes[1].key);assert.notEqual(writes[0].id,writes[1].id);
  await lib.getByRole('button',{name:'Open Synthetic distinct J',exact:true}).waitFor();
  // A second uncertain copy is cleared on a normal account switch.
  drop=true; await opened.getByRole('button',{name:'Restore as copy',exact:true}).click();
  copy=opened.getByRole('region',{name:'Restore study as copy'});
  await copy.getByLabel('Name for restored copy').fill('Synthetic switch J');
  await copy.getByRole('button',{name:'Create restored copy',exact:true}).click();
  await copy.getByRole('button',{name:'Retry same copy',exact:true}).waitFor();
  await signIn(page,'b',false);await library(page);
  await page.getByRole('button',{name:'Open BetaSynthetic',exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>sessionStorage.getItem('ecofocus:pending-batched-copy')),null);
  assert.equal(await page.getByRole('button',{name:'Check copy',exact:true}).count(),0);
  assert.equal(await page.getByRole('button',{name:'Open Synthetic recovery J',exact:true}).count(),0);
  await signIn(page,'a',false);await library(page);
  lib=page.getByRole('region',{name:'Saved study library'});
  assert.equal(await lib.getByRole('button',{name:'Check copy',exact:true}).count(),0);
  // Explicit server search and clearing use bounded pages and remain keyboard accessible.
  await page.setViewportSize({width:320,height:800});
  const discovery=lib.getByRole('region',{name:'Find saved studies'});
  const search=discovery.getByLabel('Search saved studies');await search.focus();
  await page.keyboard.type('synthetic recovery j'); await page.keyboard.press('Enter');
  await discovery.getByText('Showing 1 study.',{exact:true}).waitFor();
  assert.equal(await lib.getByRole('button',{name:'Open Synthetic recovery J',exact:true}).count(),1);
  await search.focus();await page.keyboard.press('Control+A');await page.keyboard.type('no-synthetic-match-12345');await page.keyboard.press('Enter');
  await discovery.getByText('No saved studies match this search.').waitFor();
  await discovery.getByRole('button',{name:'Clear search'}).focus();await page.keyboard.press('Enter');assert.equal(await search.inputValue(),'');
  assert.ok(await discovery.evaluate(el=>el.getBoundingClientRect().width<=innerWidth));
  console.log(JSON.stringify({checkpointJ:'compiled synthetic browser',sameTabReload:true,explicitReadOnlyCheck:true,noAutomaticCopyWrite:true,distinctIntent:true,accountSwitchClears:true,searchClearEmptyKeyboard320:true}));
 } finally {
  page.off('request',onRequest);await page.unroute('**/.netlify/functions/owned-studies?*');await page.setViewportSize({width:1280,height:900});
 }
}
