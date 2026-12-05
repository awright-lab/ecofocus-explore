import { expect, it } from 'vitest';
import { localResumable } from '../resumable-study-local';
const handle='c7e7e399-2788-40d7-87e6-cf0fd1682222', study='c7e7e399-2788-40d7-87e6-cf0fd1683333';
it('returns only an owner-scoped committed ID without finalizing unfinished data',async()=>{
 let saved:string|null=null;const calls:string[]=[];
 const client={query:async(sql:string,args:unknown[]=[])=>{calls.push(sql);if(sql.includes('select * from'))return {rows:args[0]===handle&&args[1]==='synthetic'&&args[2]==='a'?[{study_id:saved,file_name:'secret.csv',manifest:['secret']}]:[]};return {rows:[]};},release(){}};
 const invoke=(subject='a')=>localResumable({connect:async()=>client},{issuer:'synthetic',subject},{body:JSON.stringify({action:'recover',id:handle})});
 expect(JSON.parse((await invoke()).body)).toEqual({id:null});
 saved=study;expect(JSON.parse((await invoke()).body)).toEqual({id:study});expect((await invoke('b')).statusCode).toBe(404);
 expect(calls.every(sql=>!/^insert|^update|^delete/i.test(sql))).toBe(true);
});
