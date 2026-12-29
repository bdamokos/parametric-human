// Regenerates the modules that hold contract.json and aid.schema.json, so that
// browsers can import them without JSON module support. The list of exports stays in
// contract.json: no module reads it, and every page would load it.
import { readFile, writeFile } from 'node:fs/promises';

export const modules = { 'contract.json': 'src/contract-data.mjs', 'aid.schema.json': 'src/shared/aid-schema.mjs' };
const url = path => new URL('../' + path, import.meta.url);
const own = ({ exports, ...rest }) => rest;
export const render = (text, source = 'contract.json') => `// Generated from ${source} by scripts/make-contract.mjs. Do not edit.\n`
  + 'export default ' + JSON.stringify(own(JSON.parse(text)), null, 2) + ';\n';
if (import.meta.main) for (const [source, target] of Object.entries(modules)) await writeFile(url(target), render(await readFile(url(source), 'utf8'), source));
