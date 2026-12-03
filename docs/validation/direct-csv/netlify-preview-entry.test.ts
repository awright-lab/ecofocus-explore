import {afterEach,expect,test,vi} from 'vitest';
import entry from './netlify-preview-entry';
const request=new Request('https://example.invalid/.netlify/functions/direct-csv');
const ctx={site:{name:'ecofocus-explore'},deploy:{context:'deploy-preview',published:false},user:{id:'fake-netlify-member'}};
afterEach(()=>vi.unstubAllEnvs());
test('no access on production, other sites, or without Netlify sign-in',async()=>{
  vi.stubEnv('DIRECT_CSV_PREVIEW_ENABLED','1');
  for(const candidate of [
    {...ctx,site:{name:'wrong-site'}},
    {...ctx,deploy:{context:'production',published:true}},
    {...ctx,user:undefined},
    {...ctx,deploy:{context:'deploy-preview',published:true}},
  ])expect((await entry(request,candidate)).status).toBe(404);
});
test('disabled or incomplete preview configuration fails closed',async()=>{
  vi.stubEnv('DIRECT_CSV_PREVIEW_ENABLED','0');
  expect((await entry(request,ctx)).status).toBe(503);
  vi.stubEnv('DIRECT_CSV_PREVIEW_ENABLED','1');
  vi.stubEnv('DIRECT_CSV_PREVIEW_PROJECT_REF','');
  expect((await entry(request,ctx)).status).toBe(503);
});
