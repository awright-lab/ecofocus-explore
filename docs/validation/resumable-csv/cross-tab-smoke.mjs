import assert from 'node:assert/strict';

// Compiled-browser helper: its CSV is generated here and sent only to the
// caller's disposable loopback service. First-page counts deliberately differ.
export async function runCrossTabSmoke({page, signIn, library}) {
  const lines=['color,answer,overflow,padding'];
  for(let i=0;i<240;i++) {
    const pair=i<100?['Red','Yes']:i<140?['Blue','No']:i<160?['Red','No']:i<180?['','Yes']:i<200?['Blue','']:['Blue','Yes'];
    lines.push(`${pair[0]},${pair[1]},Group${String(i%13).padStart(2,'0')},${'z'.repeat(300)}`);
  }
  const csv=Buffer.from(lines.join('\n')+'\n');
  assert.ok(csv.length>65536 && csv.length<524288);
  await page.getByRole('button',{name:'Import CSV',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Import CSV'});
  await dialog.getByLabel('CSV file').setInputFiles({name:'CrossTabSynthetic.csv',mimeType:'text/csv',buffer:csv});
  await dialog.getByRole('region',{name:'Parsed study'}).waitFor();
  await dialog.getByRole('button',{name:'Save study',exact:true}).click();
  await dialog.getByText('The study was saved to your study library.',{exact:true}).waitFor();
  await dialog.getByRole('button',{name:'Close local import'}).click();
  const lib=page.getByRole('region',{name:'Saved study library'});
  await lib.getByRole('button',{name:'Open CrossTabSynthetic',exact:true}).click();
  const opened=lib.getByRole('region',{name:'Opened study'});
  const tab=opened.getByRole('region',{name:'Full-study cross-tab',exact:true});
  const row=tab.getByLabel('Row column'), col=tab.getByLabel('Column column');
  const calculate=tab.getByRole('button',{name:'Calculate cross-tab'});
  await row.selectOption('1'); await col.selectOption('2'); await calculate.click();
  await tab.getByText('Valid-pair denominator: 200 · Missing pairs: 40 · Total rows: 240',{exact:true}).waitFor();
  const table=tab.getByRole('table',{name:'Full-study cross-tab counts'});
  const actual=await table.locator('tbody tr').evaluateAll(rows=>rows.map(r=>Array.from(r.querySelectorAll('th,td'),c=>c.textContent)));
  assert.deepEqual(actual,[['Blue','40','40'],['Red','20','100']]);
  assert.match(await table.locator('thead').innerText(),/No\s+Yes/i);
  assert.equal(await table.locator('tbody th').first().evaluate(el=>getComputedStyle(el).textTransform),'none');
  await page.setViewportSize({width:320,height:800});
  assert.ok(await tab.evaluate(el=>el.getBoundingClientRect().width<=window.innerWidth));
  const scroll=tab.getByRole('region',{name:'Scrollable full-study cross-tab'});
  assert.equal(await scroll.getAttribute('tabindex'),'0');
  await scroll.focus(); assert.equal(await scroll.evaluate(el=>document.activeElement===el),true);
  await page.setViewportSize({width:1280,height:900});
  await opened.getByRole('button',{name:'Next page'}).click();
  await opened.getByText('Page 2 of 3',{exact:false}).waitFor();
  // Paging retains the approved whole-study result and both selections.
  assert.equal(await row.inputValue(),'1'); assert.equal(await col.inputValue(),'2');
  await tab.getByText('Valid-pair denominator: 200 · Missing pairs: 40 · Total rows: 240',{exact:true}).waitFor();
  assert.deepEqual(await table.locator('tbody tr').evaluateAll(rows=>rows.map(r=>Array.from(r.querySelectorAll('th,td'),c=>c.textContent))),actual);
  let release, markEntered;
  const held=new Promise(resolve=>{release=resolve;}), entered=new Promise(resolve=>{markEntered=resolve;});
  await page.route('**/.netlify/functions/owned-studies?*',async route=>{
    const u=new URL(route.request().url());
    if(u.searchParams.get('crosstab')==='1' && u.searchParams.get('row')==='0' && u.searchParams.get('column')==='1') {
      const response=await route.fetch(); markEntered(); await held; return route.fulfill({response});
    }
    return route.continue();
  });
  await calculate.click(); await entered;
  await col.selectOption('3'); assert.equal(await table.count(),0); await calculate.click();
  await tab.getByText(/Cross-tab unavailable:.*more than 12/).waitFor();
  release(); await page.waitForTimeout(100);
  assert.equal(await table.count(),0); assert.equal(await tab.getByText(/Cross-tab unavailable:/).count(),1);
  await page.unroute('**/.netlify/functions/owned-studies?*');
  await signIn(page,'b',false); await library(page);
  const b=page.getByRole('region',{name:'Saved study library'});
  assert.equal(await b.getByRole('button',{name:'Open CrossTabSynthetic',exact:true}).count(),0);
  assert.equal(await page.getByRole('region',{name:'Full-study cross-tab',exact:true}).count(),0);
  await signIn(page,'a',false); await library(page);
  const a=page.getByRole('region',{name:'Saved study library'});
  await a.getByRole('button',{name:'Open CrossTabSynthetic',exact:true}).click();
  const fresh=a.getByRole('region',{name:'Full-study cross-tab',exact:true});
  assert.equal(await fresh.getByRole('table',{name:'Full-study cross-tab counts'}).count(),0);
  assert.equal(await fresh.getByLabel('Row column').inputValue(),'');
  console.log(JSON.stringify({crossTabFixtureBytes:csv.length,rows:240,valid:200,missing:40,expectedCounts:[[40,40],[20,100]],verified:'compiled browser: full study, page change, 320px, focus, stale response, overflow, account switch'}));
}
