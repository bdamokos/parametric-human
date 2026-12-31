// `npm pack` without the comments inside shader text, which every page would load:
//   npm install three@^0.188.0 "$(node ../parametric-human/scripts/pack.mjs)"
// writes the .tgz into the folder you are in and prints its name.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'acorn';

/** The text of a module without the comments in its template strings. Lines keep their numbers, so that errors of a shader still point at the source. */
export function lean(text) {
  const cuts = [], look = node => {
    if (node.type === 'TemplateElement') for (const { 0: found, index } of text.slice(node.start, node.end).matchAll(/[ \t]*(?<!\S)\/\/ .*(?=\n)/g)) cuts.push([node.start + index, node.start + index + found.length]);
    for (const value of Object.values(node)) if (value && typeof value === 'object') look(value);
  };
  look(parse(text, { ecmaVersion: 'latest', sourceType: 'module' }));
  let out = '', at = 0;
  for (const [from, to] of cuts.sort((a, b) => a[0] - b[0])) {
    out += text.slice(at, from);
    at = to;
  }
  return out + text.slice(at);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('../', import.meta.url)), folder = mkdtempSync(join(tmpdir(), 'parametric-human-pack-'));
  const pack = (cwd, ...words) => {
    const said = JSON.parse(execFileSync('npm', ['pack', '--json', '--ignore-scripts', ...words], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 1e8 }));
    return Object.values(said)[0];
  };
  try {
    for (const { path } of pack(root, '--dry-run').files) {
      cpSync(join(root, path), join(folder, path));
      if (/^(src|examples)\/.*\.mjs$/.test(path)) writeFileSync(join(folder, path), lean(readFileSync(join(root, path), 'utf8')));
    }
    console.log(pack(folder, '--pack-destination', process.cwd()).filename);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
