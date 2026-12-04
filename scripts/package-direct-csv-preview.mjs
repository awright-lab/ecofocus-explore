import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const source = "// Generated for the private PR #25 preview only. Do not commit.\nexport { default } from '../../docs/validation/direct-csv/netlify-preview-entry';\n";

export function shouldPackageDirectCsvPreview(env) {
  return env.NETLIFY === 'true' && env.SITE_NAME === 'ecofocus-explore' &&
    env.CONTEXT === 'deploy-preview' && env.PULL_REQUEST === 'true' &&
    env.REVIEW_ID === '25' && env.HEAD === 'codex/explore-study-library-integration' &&
    env.VITE_EXPLORE_DIRECT_CSV_PREVIEW === '1';
}

export function packageDirectCsvPreview(env, target = new URL('../netlify/functions/direct-csv.ts', import.meta.url)) {
  if (!shouldPackageDirectCsvPreview(env)) return false;
  writeFileSync(target, source, { flag: 'wx' });
  return true;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href &&
    packageDirectCsvPreview(process.env)) {
  console.log('Packaged the PR #25 direct CSV preview function.');
}
