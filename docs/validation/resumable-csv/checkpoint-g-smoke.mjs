import assert from 'node:assert/strict';

// Called on the compiled loopback app with the synthetic CrossTabSynthetic
// study open after cross-tab-smoke.mjs. No hosted services or data are used.
export async function runCheckpointGSmoke({page}) {
  const lib=page.getByRole('region',{name:'Saved study library'});
  const opened=lib.getByRole('region',{name:'Opened study'});
  const tab=page.getByRole('region',{name:'Full-study cross-tab',exact:true});
  const summary=opened.getByRole('region',{name:'Column summary'});
  const requests=[];
  const onRequest=request=>{const url=new URL(request.url());if(url.pathname.endsWith('/owned-studies')&&(url.searchParams.has('crosstab')||url.searchParams.has('summary')))requests.push(url.search);};
  page.on('request',onRequest);
  try {
    await summary.getByLabel('Choose a column').selectOption('0');
    await summary.getByText('Total: 240 · Populated: 220 · Blank: 20',{exact:true}).waitFor();
    const freq=summary.getByRole('table',{name:'Full-study frequencies'});
    const originalFreq=await freq.locator('tbody tr').allTextContents();
    await tab.getByLabel('Row column').selectOption('1');
    await tab.getByLabel('Column column').selectOption('2');
    await tab.getByRole('button',{name:'Calculate cross-tab'}).click();
    await tab.getByText('Valid-pair denominator: 200 · Missing pairs: 40 · Total rows: 240',{exact:true}).waitFor();
    const table=tab.getByRole('table',{name:'Full-study cross-tab counts'});
    const original=await table.locator('tbody tr').allTextContents();
    assert.equal(requests.filter(x=>x.includes('crosstab=1')).length,1);
    assert.equal(requests.filter(x=>x.includes('summary=1')).length,1);
    await page.setViewportSize({width:320,height:800});
    assert.ok(await tab.evaluate(el=>el.getBoundingClientRect().width<=window.innerWidth));
    const scroll=tab.getByRole('region',{name:'Scrollable full-study cross-tab'});
    await scroll.focus(); assert.equal(await scroll.evaluate(el=>document.activeElement===el),true);
    await page.keyboard.press('ArrowRight');
    // CSS zoom exercises a 200% layout scale, not a screen reader or a full
    // browser-zoom accessibility audit.
    await page.evaluate(()=>{document.documentElement.style.zoom='200%';});
    assert.equal(await scroll.getAttribute('tabindex'),'0');
    await scroll.focus(); assert.equal(await scroll.evaluate(el=>document.activeElement===el),true);
    await page.evaluate(()=>{document.documentElement.style.zoom='';});
    await page.setViewportSize({width:1280,height:900});
    for(const [button,position] of [['Next page','Page 2 of 3'],['Previous page','Page 1 of 3']]) {
      await opened.getByRole('button',{name:button}).click();
      await opened.getByText(position,{exact:false}).waitFor();
      assert.equal(await tab.getByLabel('Row column').inputValue(),'1');
      assert.equal(await tab.getByLabel('Column column').inputValue(),'2');
      assert.deepEqual(await table.locator('tbody tr').allTextContents(),original);
      assert.deepEqual(await freq.locator('tbody tr').allTextContents(),originalFreq);
      assert.equal(requests.filter(x=>x.includes('crosstab=1')).length,1);
      assert.equal(requests.filter(x=>x.includes('summary=1')).length,1);
    }
    await tab.getByLabel('Column column').selectOption('3');
    assert.equal(await table.count(),0);
    await lib.getByRole('button',{name:'Open ResumeSynthetic',exact:true}).click();
    await opened.getByRole('heading',{name:'ResumeSynthetic',exact:true}).waitFor();
    await lib.getByRole('button',{name:'Open CrossTabSynthetic',exact:true}).click();
    await opened.getByRole('heading',{name:'CrossTabSynthetic',exact:true}).waitFor();
    assert.equal(await tab.getByLabel('Row column').inputValue(),'');
    assert.equal(await tab.getByRole('table',{name:'Full-study cross-tab counts'}).count(),0);
    console.log(JSON.stringify({checkpointG:'compiled browser',pageTransitions:2,summaryRequests:1,crossTabRequests:1,viewport:320,cssZoom:'200%',keyboardScrollable:true,studyChangeClears:true}));
  } finally {
    page.off('request',onRequest);
    await page.evaluate(()=>{document.documentElement.style.zoom='';});
    await page.setViewportSize({width:1280,height:900});
  }
}
