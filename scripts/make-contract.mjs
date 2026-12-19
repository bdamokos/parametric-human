// Regenerates src/contract-data.mjs from contract.json, the single source.
// Browsers can then import the contract without JSON module support.
import { readFile, writeFile } from 'node:fs/promises';

const source = new URL('../contract.json', import.meta.url);
const target = new URL('../src/contract-data.mjs', import.meta.url);
export const render = text => '// Generated from contract.json by scripts/make-contract.mjs. Do not edit.\n'
  + 'export default ' + JSON.stringify(JSON.parse(text), null, 2) + ';\n';
if (import.meta.main) await writeFile(target, render(await readFile(source, 'utf8')));
