import {createServer} from 'node:http';
import {createReadStream} from 'node:fs';
import {appendFile, mkdtemp, readFile, rm, truncate} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {pathToFileURL} from 'node:url';
import {directCsvPreviewApi} from '../../../netlify/functions/direct-csv-preview-api';
import {once} from 'node:events';
import {test,expect} from 'vitest';
import {beginDirectCsv,continueDirectCsv,directCsvBucket,directCsvLimit,directCsvObject,tusChunkBytes} from '../../../shared/durableCsv/directStorageTus';
import {finalizeDirectCsv} from '../../../shared/durableCsv/finalizeDirectCsv';

test('direct 10 MiB resumed from server offset, streamed, committed, and reopened from a fresh database client',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'explore-test-'));
  const file=join(dir,'stored-object.csv'), dbPath=join(dir,'study.sqlite');
  const scope={subject:'efabfb99-a2bc-4657-a269-73a0b56172ac',importId:'dd7d8e7f-4dbb-4849-8da3-b513137cac09'};
  const storage='https://abcdefghijklmnopqrst.storage.supabase.co', origin='https://abcdefghijklmnopqrst.supabase.co';
  const token='only-a-local-test-token';
  const creation='/storage/v1/upload/resumable', upload=creation+'/fixture0123456789';
  const getObject='/storage/v1/object/authenticated/'+directCsvBucket+'/'+directCsvObject(scope);
  const sizes:number[]=[], offsets:number[]=[], heads:number[]=[];
  let received=0, loseAck=true,getCount=0,started=false;
  const server=createServer(async(req,res)=>{
    try {
      if(req.headers.authorization!=='Bearer '+token){res.writeHead(401).end();return;}
      const h={'Tus-Resumable':'1.0.0'};
      if(req.method==='POST'&&req.url===creation) {
        expect(started).toBe(false);
        expect(req.headers['upload-length']).toBe(String(directCsvLimit));
        const metadata=Object.fromEntries(String(req.headers['upload-metadata']).split(',').map(pair=>{const [k,v]=pair.split(' ');return [k,Buffer.from(v,'base64').toString()];}));
        expect(metadata).toEqual({bucketName:directCsvBucket,objectName:directCsvObject(scope),contentType:'text/csv'});
        await appendFile(file,Buffer.alloc(0));started=true;
        res.writeHead(201,{...h,Location:storage+upload}).end();return;
      }
      if(req.url===upload&&req.method==='HEAD') {
        heads.push(received);res.writeHead(200,{...h,'Upload-Offset':received,'Upload-Length':directCsvLimit}).end();return;
      }
      if(req.url===upload&&req.method==='PATCH') {
        expect(req.headers['upload-offset']).toBe(String(received));
        expect(req.headers['content-type']).toBe('application/offset+octet-stream');
        offsets.push(received);
        let n=0;
        try{for await(const chunk of req){n+=chunk.length;if(n>tusChunkBytes||received+n>directCsvLimit)throw new Error('oversize test packet');await appendFile(file,chunk);}}
        catch(e){await truncate(file,received);throw e;}
        received+=n;sizes.push(n);
        if(loseAck){loseAck=false;res.destroy();return;}
        res.writeHead(204,{...h,'Upload-Offset':received}).end();return;
      }
      if(req.method==='GET'&&req.url===getObject&&received===directCsvLimit) {
        getCount++;res.writeHead(200,{'Content-Length':received,'Content-Type':'text/csv'});
        createReadStream(file,{highWaterMark:8192}).pipe(res);return;
      }
      res.writeHead(404).end();
    } catch(error){res.writeHead(500).end(String(error));}
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const address=server.address();if(typeof address!=='object'||!address)throw Error('test server not bound');
  const transport:typeof fetch=(input,init)=>{
    const src=new URL(String(input));
    expect([storage,origin]).toContain(src.origin);
    expect(init?.redirect).toBe('error');
    return fetch('http://127.0.0.1:'+address.port+src.pathname,init);
  };
  const db=new DatabaseSync(dbPath);let reopened:DatabaseSync|undefined;
  db.exec('create table batches(id text, page int, rows text, primary key(id,page));create table studies(id text primary key,owner text,header text,width int,total int,file_bytes int);');
  try {
    const prefix=Buffer.from('brand,note\n');
    const line=Buffer.from('"Café, Alpha",'+('x'.repeat(1010))+'\n');
    const n=Math.floor((directCsvLimit-prefix.length-10)/line.length);
    const trailer='last,'+'z'.repeat(directCsvLimit-prefix.length-line.length*n-6)+'\n';
    const blob=new Blob([prefix,...Array.from({length:n},()=>line),trailer]);
    expect(blob.size).toBe(directCsvLimit);
    const config={storageOrigin:storage,scope,session:async()=>({subject:scope.subject,accessToken:token}),transport};
    const receipt=await beginDirectCsv(config,blob);
    await expect(continueDirectCsv(config,receipt,blob)).rejects.toThrow();
    expect(received).toBe(tusChunkBytes);
    // An independently constructed caller asks Storage for its authoritative offset.
    expect(await continueDirectCsv({...config},receipt,blob)).toBe(directCsvLimit);
    expect(heads).toEqual([0,tusChunkBytes]);
    expect(offsets).toEqual([0,tusChunkBytes]);
    expect(sizes).toEqual([tusChunkBytes,directCsvLimit-tusChunkBytes]);
    const saved=await finalizeDirectCsv(origin,scope,blob.size,token,async known=>{
      expect(known).toEqual(scope);
      db.exec('begin immediate');
      return {
        append:async(page,rows)=>{expect(rows.length).toBeLessThanOrEqual(100);expect(Buffer.byteLength(JSON.stringify(rows))).toBeLessThanOrEqual(256*1024);db.prepare('insert into batches values (?,?,?)').run(known.importId,page,JSON.stringify(rows));},
        commit:async info=>{db.prepare('insert into studies values (?,?,?,?,?,?)').run(known.importId,known.subject,JSON.stringify(info.header),info.width,info.rowCount,info.fileSize);db.exec('commit');return known.importId;},
        rollback:async()=>{db.exec('rollback');},
      };
    },transport);
    expect(getCount).toBe(1);
    db.close();
    reopened=new DatabaseSync(dbPath,{readOnly:true});
    const study=reopened.prepare('select * from studies where id=? and owner=?').get(saved,scope.subject)!;
    expect(study.total).toBe(n+1);
    expect(study.file_bytes).toBe(directCsvLimit);
    expect(reopened.prepare('select * from studies where id=? and owner=?').get(saved,'other-test-owner')).toBeUndefined();
    const first=reopened.prepare('select b.rows from batches b join studies s on s.id=b.id where b.id=? and s.owner=? order by page limit 1').get(saved,scope.subject)!;
    const last=reopened.prepare('select b.rows from batches b join studies s on s.id=b.id where b.id=? and s.owner=? order by page desc limit 1').get(saved,scope.subject)!;
    expect(JSON.parse(String(first.rows))[0][0]).toBe('Café, Alpha');
    expect(JSON.parse(String(last.rows)).at(-1)[0]).toBe('last');
    const pgModule=process.env.EXPLORE_PGLITE_ENTRY;
    let pgRoundTrip=false;
    if(pgModule) {
      if(!pgModule.startsWith('/tmp/'))throw Error('Expected disposable local Postgres dependency.');
      const {PGlite}=await import(/* @vite-ignore */pathToFileURL(pgModule).href);
      const pgDir=join(dir,'pg-file');
      const schema=await readFile(new URL('./schema.sql',import.meta.url),'utf8');
      const owner={issuer:origin+'/auth/v1',subject:scope.subject};
      const createPgPool=(service:any)=>({connect:async()=>({query:async(sql:string,values?:unknown[])=>{
        const result=await service.query(sql,values);return {rowCount:result.affectedRows??result.rows.length,rows:result.rows};},
        release(){},
      })});
      const secondSubject='802db84c-59ea-40c0-95b5-64a0d82ec88d';
      const context={site:{name:'local-fixture'},deploy:{context:'deploy-preview',published:false},user:{id:'local-netlify-fixture'}};
      const testApi=(service:any)=>directCsvPreviewApi({enabled:true,siteName:'local-fixture',projectOrigin:origin,subjects:[scope.subject,secondSubject],pool:createPgPool(service),fetchStorage:transport,
        getIdentity:async input=>input===token?owner:input==='second-local-test-token'?{...owner,subject:secondSubject}:null,
      });
      const basePath='https://local.example.invalid/.netlify/functions/direct-csv';
      const pg=new PGlite(pgDir);
      try {
        await pg.exec(schema);
        await pg.exec('create role direct_csv_fixture nosuperuser nobypassrls; grant usage on schema explore_study_private to direct_csv_fixture;');
        for(const name of ['direct_csv_studies','direct_csv_batches']){
          const table='explore_study_private.'+name;
          const where="owner_issuer=current_setting('explore.owner_issuer',true) and owner_subject=current_setting('explore.owner_subject',true)";
          await pg.exec(`grant select,insert,update on ${table} to direct_csv_fixture; create policy fixture_owner on ${table} to direct_csv_fixture using (${where}) with check (${where});`);
        }
        await pg.exec('set role direct_csv_fixture');
        const saveRequest=()=>new Request(basePath,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({importId:scope.importId,title:'10 MiB synthetic',fileSize:blob.size})});
        const api=testApi(pg);
        expect((await api(saveRequest(),{...context,deploy:{context:'production',published:true}})).status).toBe(404);
        expect((await api(saveRequest(),{...context,user:undefined})).status).toBe(404);
        const write=await api(saveRequest(),context);
        expect(write.status).toBe(200);
        expect(await write.json()).toEqual({id:saved});
      }finally{await pg.close();}
      const newPg=new PGlite(pgDir);
      try {
        await newPg.exec('set role direct_csv_fixture');
        const api=testApi(newPg);
        const reopen=(page:number,auth:string)=>api(new Request(basePath+'?id='+saved+'&page='+page,{headers:{Authorization:'Bearer '+auth}}),context);
        const page0=await reopen(0,token);expect(page0.status).toBe(200);
        const top=await page0.json();
        expect(top).toMatchObject({row_count:n+1,width:2,title:'10 MiB synthetic'});
        expect((top?.rows as string[][])[0][0]).toBe('Café, Alpha');
        const end=await (await reopen(Number(top?.page_count)-1,token)).json();
        expect((end?.rows as string[][]).at(-1)?.[0]).toBe('last');
        expect((await reopen(0,'second-local-test-token')).status).toBe(404);
        pgRoundTrip=true;
      }finally{await newPg.close();}
    }
    console.log({fileBytes:blob.size,serverHeadOffsets:heads,patchOffsets:offsets,patchBytes:sizes,persistedRows:study.total,postgresReopened:pgRoundTrip});
  } finally {if(!reopened){try{db.close();}catch{/* closed */}}reopened?.close();server.closeAllConnections();await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));await rm(dir,{recursive:true,force:true});}
},35000);

test('same-size replacement is refused before contacting Storage',async()=>{
  const scope={subject:'efabfb99-a2bc-4657-a269-73a0b56172ac',importId:'dd7d8e7f-4dbb-4849-8da3-b513137cac09'};
  const storageOrigin='https://abcdefghijklmnopqrst.storage.supabase.co';
  let calls=0;
  const transport:typeof fetch=async()=>{calls++;return new Response(null,{status:201,headers:{Location:storageOrigin+'/storage/v1/upload/resumable/fixture0123'}});};
  const o={scope,storageOrigin,session:async()=>({subject:scope.subject,accessToken:'fixture'}),transport};
  const receipt=await beginDirectCsv(o,new Blob(['x,y\n1,2\n']));
  await expect(continueDirectCsv(o,receipt,new Blob(['x,y\n3,4\n']))).rejects.toThrow('original CSV');
  expect(calls).toBe(1);
});
test('an abort or late malformed record never publishes a partial study',async()=>{
  const scope={subject:'efabfb99-a2bc-4657-a269-73a0b56172ac',importId:'dd7d8e7f-4dbb-4849-8da3-b513137cac09'};
  const bytes=new TextEncoder().encode('a,b\n'+('x,y\n'.repeat(205))+'"unfinished,z');
  let appended=0,committed=0,rolledBack=0;
  const open=async()=>({append:async()=>{appended++;},commit:async()=>{committed++;return 'test';},rollback:async()=>{rolledBack++;}});
  const transport:typeof fetch=async()=>new Response(bytes,{status:200});
  await expect(finalizeDirectCsv('https://abcdefghijklmnopqrst.supabase.co',scope,bytes.length,'test',open,transport)).rejects.toThrow();
  expect(appended).toBeGreaterThan(0);
  expect(committed).toBe(0);
  expect(rolledBack).toBe(1);
  const signal=new AbortController();
  const valid=new TextEncoder().encode('a,b\nx,y\n');
  await expect(finalizeDirectCsv('https://abcdefghijklmnopqrst.supabase.co',scope,valid.length,'test',async()=>({
    append:async()=>{signal.abort();},commit:async()=>{committed++;return 'test';},rollback:async()=>{rolledBack++;},
  }),async()=>new Response(valid,{status:200}),signal.signal)).rejects.toThrow();
  expect(committed).toBe(0);
  expect(rolledBack).toBe(2);
});
