#!/usr/bin/env node
// The command line of the package. Everything it does is in src/pack.
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const usage = `parametric-human pack [--config file] [--target name]… [--out folder] [--dry-run] [--json]
parametric-human pack --init     write a config for the bases found
parametric-human pack --check    compare the output with its manifest

  --config   the config, parametric-human.config.json by default
  --target   only this target of the config, and more with one --target each
  --out      write here instead of into the "output" of the config
  --dry-run  print what would be written, with estimated sizes
  --json     print the report as JSON

Exit codes: 0 done, 1 a base or a check failed, 2 the config is wrong, 3 over budget.
Guide: docs/pack.md in this package.`;
const fail = (message, code) => {
  console.error(message);
  process.exitCode = code;
};

async function main() {
  let flags, words;
  try {
    ({ values: flags, positionals: words } = parseArgs({ allowPositionals: true, options: {
      config: { type: 'string', default: 'parametric-human.config.json' }, target: { type: 'string', multiple: true, default: [] }, out: { type: 'string' },
      init: { type: 'boolean' }, check: { type: 'boolean' }, 'dry-run': { type: 'boolean' }, json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } } }));
  } catch ({ message }) { return fail(message + '\n\n' + usage, 2); }
  if (flags.help) return console.log(usage);
  if (words.length !== 1 || words[0] !== 'pack') return fail(usage, 2);
  const path = resolve(flags.config), folder = dirname(path), { run, check, starter, print } = await import('../src/pack/index.mjs');
  if (flags.init) {
    const { config, others } = await starter(resolve(folder, 'build'));
    try { await writeFile(path, JSON.stringify(config, null, 2) + '\n', { flag: 'wx' }); } catch (error) {
      return fail(error.code === 'EEXIST' ? path + ' exists already' : error.message, 2);
    }
    return console.log('Wrote ' + path + (others.length ? '\nAlso in the input, and packed only when "bases" names them: ' + others.join(', ') : ''));
  }
  let config;
  try { config = JSON.parse(await readFile(path, 'utf8')); } catch (error) {
    return fail(error.code === 'ENOENT' ? 'No config at ' + path + '. Make one with: npx parametric-human pack --init' : path + ': ' + error.message, 2);
  }
  if (flags.check) {
    const output = resolve(flags.out ?? resolve(folder, config.output ?? 'dist/people')), count = await check(output);
    return console.log(flags.json ? JSON.stringify({ output, files: count, ok: true }) : count + ' files in ' + output + ' are as the manifest says');
  }
  try {
    const report = await run(config, { folder, only: flags.target, output: flags.out, dry: flags['dry-run'], say: flags.json ? undefined : line => console.error(line) });
    console.log(flags.json ? JSON.stringify(report, null, 2) : print(report));
  } catch (error) {
    if (error.report) console.log(flags.json ? JSON.stringify(error.report, null, 2) : print(error.report));
    throw error;
  }
}

await main().catch(error => fail(error.name === 'PackError' ? error.message : error.stack, error.code === 2 || error.code === 3 ? error.code : 1));
