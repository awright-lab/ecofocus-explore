import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
// Run only inside the caller's fresh disposable loopback rehearsal database.
export async function runCheckpointKSmoke({page,signIn,library,dbUrl,tokens}) {
 const target=new URL(dbUrl);
 assert.equal(target.hostname,'127.0.0.1');assert.equal(target.pathname,'/synthetic');assert.equal(target.username,'synthetic');
 const identity=JSON.parse(Buffer.from(tokens.a.split('.')[1],'base64url').toString());
 const pg=require('pg'), pool=new pg.Pool({connectionString:dbUrl});
 try {
  for(let i=0;i<130;i++) {
   const id=`${(0xa0000000+i).toString(16)}-0000-4000-8000-000000000000`;
   const title=i===0?'K Literal %_ buried needle':i===1?'K Literal XY buried needle':`K Synthetic ${String(i).padStart(3,'0')}`;
   if(i%2) await pool.query(`insert into explore_study_private.owned_studies(id,owner_issuer,owner_subject,title,study,file_name,file_bytes,updated_at) values($1,$2,$3,$4,'{}'::jsonb,'synthetic.csv',$5,'2099-01-01T00:00:00.123456Z')`,[id,identity.iss,identity.sub,title,Buffer.from('x')]);
   else await pool.query(`insert into explore_study_private.resumable_studies(id,owner_issuer,owner_subject,title,study,file_name,updated_at) values($1,$2,$3,$4,'{}'::jsonb,'synthetic.csv','2099-01-01T00:00:00.123456Z')`,[id,identity.iss,identity.sub,title]);
  }
 } finally {await pool.end();}
 await page.reload({waitUntil:'domcontentloaded'});await signIn(page,'a');await library(page);
 const region=page.getByRole('region',{name:'Find saved studies'});
 await region.getByRole('button',{name:'Open K Synthetic 129',exact:true}).waitFor();
 assert.equal(await region.getByRole('button',{name:'Open K Literal %_ buried needle',exact:true}).count(),0);
 let titles=await region.locator('article h3').allTextContents();
 assert.deepEqual(titles,Array.from({length:50},(_,i)=>`K Synthetic ${String(129-i).padStart(3,'0')}`));
 await page.setViewportSize({width:320,height:800});
 const more=region.getByRole('button',{name:'Load more',exact:true});await more.focus();assert.equal(await more.evaluate(el=>document.activeElement===el),true);await page.keyboard.press('Enter');
 await region.getByRole('button',{name:'Open K Synthetic 079',exact:true}).waitFor();
 titles=await region.locator('article h3').allTextContents();
 assert.deepEqual(titles.slice(0,100),Array.from({length:100},(_,i)=>`K Synthetic ${String(129-i).padStart(3,'0')}`));
 assert.equal(await region.getByRole('button',{name:'Open K Literal %_ buried needle',exact:true}).count(),0);
 const search=region.getByLabel('Search saved studies');await search.focus();await page.keyboard.type('%_ buried needle');
 const submit=region.getByRole('button',{name:'Search',exact:true});await submit.focus();await page.keyboard.press('Enter');
 await region.getByRole('button',{name:'Open K Literal %_ buried needle',exact:true}).waitFor();
 assert.equal(await region.locator('article').count(),1);
 assert.ok(await region.evaluate(el=>el.getBoundingClientRect().width<=innerWidth));
 const clear=region.getByRole('button',{name:'Clear search',exact:true});await clear.focus();assert.equal(await clear.evaluate(el=>document.activeElement===el),true);await page.keyboard.press('Enter');
 await region.getByRole('button',{name:'Open K Synthetic 129',exact:true}).waitFor();assert.equal(await search.inputValue(),'');
 await signIn(page,'b',false);await library(page);
 const b=page.getByRole('region',{name:'Find saved studies'});
 assert.equal(await b.getByLabel('Search saved studies').inputValue(),'');
 assert.equal(await b.getByRole('button',{name:'Open K Literal %_ buried needle',exact:true}).count(),0);
 await b.getByLabel('Search saved studies').fill('K Synthetic');await b.getByRole('button',{name:'Search',exact:true}).click();
 await b.getByText('No saved studies match this search.',{exact:true}).waitFor();
 await signIn(page,'a',false);await library(page);
 assert.equal(await page.getByRole('region',{name:'Find saved studies'}).getByLabel('Search saved studies').inputValue(),'');
 await page.setViewportSize({width:1280,height:900});
 console.log(JSON.stringify({checkpointK:'compiled synthetic browser',seeded:130,tieOrderAcrossPage:true,literalSearchBeyondFirstPage:true,keyboard320:true,accountSwitch:true}));
}
