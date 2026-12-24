// Regenerates the modules that hold contract.json and aid.schema.json, so that
// browsers can import them without JSON module support.
import { readFile, writeFile } from 'node:fs/promises';

export const modules = { 'contract.json': 'src/contract-data.mjs', 'aid.schema.json': 'src/shared/aid-schema.mjs' };
const url = path => new URL('../' + path, import.meta.url);
export const render = (text, source = 'contract.json') => `// Generated from ${source} by scripts/make-contract.mjs. Do not edit.\n`
  + 'export default ' + JSON.stringify(JSON.parse(text), null, 2) + ';\n';
if (import.meta.main) for (const [source, target] of Object.entries(modules)) await writeFile(url(target), render(await readFile(url(source), 'utf8'), source));
