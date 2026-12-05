import {mkdtempSync,existsSync,readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {expect,test} from 'vitest';
import {packageDirectCsvPreview} from '../../../scripts/package-direct-csv-preview.mjs';

const privateBuild = {
  NETLIFY:'true', SITE_NAME:'ecofocus-explore', CONTEXT:'deploy-preview',
  PULL_REQUEST:'true', REVIEW_ID:'25', HEAD:'codex/explore-study-library-integration',
  VITE_EXPLORE_DIRECT_CSV_PREVIEW:'1',
};

test('no direct CSV function on production, another preview, the wrong branch, or flag off', () => {
  const dir=mkdtempSync(join(tmpdir(),'explore-preview-package-'));
  const target=join(dir,'direct-csv.ts');
  try {
    expect(packageDirectCsvPreview({},target)).toBe(false);
    for(const [name,value] of Object.entries(privateBuild)){
      expect(packageDirectCsvPreview({...privateBuild,[name]:'not-the-approved-value'},target)).toBe(false);
      expect(existsSync(target)).toBe(false);
    }
    expect(packageDirectCsvPreview(privateBuild,target)).toBe(true);
    expect(readFileSync(target,'utf8')).toContain('netlify-preview-entry');
    expect(()=>packageDirectCsvPreview(privateBuild,target)).toThrow(/EEXIST/);
  } finally {rmSync(dir,{recursive:true,force:true});}
});
