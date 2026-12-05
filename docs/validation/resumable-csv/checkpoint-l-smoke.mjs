import assert from 'node:assert/strict';

// Called in the existing synthetic compiled rehearsal after the copy and
// recovery scenarios and before the >100-study fixture is seeded.
export async function runCheckpointLSmoke({page,signIn,library}) {
 const lib=page.getByRole('region',{name:'Saved study library'});
 await lib.getByRole('button',{name:'Open CrossTabSynthetic',exact:true}).click();
 let opened=lib.getByRole('region',{name:'Opened study'});
 let history=opened.getByRole('region',{name:'Study history',exact:true});
 await page.setViewportSize({width:320,height:800});
 const trigger=history.getByRole('button',{name:'Show history',exact:true});
 await trigger.focus();assert.equal(await trigger.evaluate(el=>document.activeElement===el),true);
 const response=page.waitForResponse(r=>new URL(r.url()).searchParams.get('history')==='1');
 await page.keyboard.press('Enter');const data=await (await response).json();
 assert.deepEqual(Object.keys(data).sort(),['revisions','status','studyId']);assert.equal(data.status,'available');assert.equal(data.revisions.length,1);
 assert.deepEqual(Object.keys(data.revisions[0]).sort(),['createdAt','id','label','rowCount']);assert.equal(data.revisions[0].rowCount,240);assert.equal(data.revisions[0].label,'Initial revision');
 assert.equal(JSON.stringify(data).includes('rows'),false);
 await history.getByRole('table',{name:'Study history revisions'}).waitFor();
 assert.match(await history.innerText(),/Initial revision/);assert.match(await history.innerText(),/240/);
 assert.ok(await history.evaluate(el=>el.getBoundingClientRect().width<=innerWidth));
 // Copies from the previous local slice have no recorded history and are not
 // silently backfilled just by opening their history.
 await lib.getByRole('button',{name:'Open Synthetic copy A',exact:true}).click();
 opened=lib.getByRole('region',{name:'Opened study'});history=opened.getByRole('region',{name:'Study history',exact:true});
 const oldResponse=page.waitForResponse(r=>new URL(r.url()).searchParams.get('history')==='1');
 await history.getByRole('button',{name:'Show history',exact:true}).click();const old=await (await oldResponse).json();
 assert.equal(old.status,'not_recorded');assert.deepEqual(old.revisions,[]);
 await history.getByText('History was not recorded for this study.',{exact:true}).waitFor();
 await signIn(page,'b',false);await library(page);
 await page.getByRole('button',{name:'Open BetaSynthetic',exact:true}).waitFor();
 assert.equal(await page.getByRole('button',{name:'Open CrossTabSynthetic',exact:true}).count(),0);
 assert.equal(await page.getByRole('region',{name:'Study history',exact:true}).count(),0);
 await signIn(page,'a',false);await library(page);
 await page.setViewportSize({width:1280,height:900});
 console.log(JSON.stringify({checkpointL:'compiled synthetic browser',initialRevision:true,historyMetadataOnly:true,legacyNotRecorded:true,keyboard320:true,accountSwitch:true}));
}
