import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import webpack from 'webpack';

test('a tree-shaken web bundle can dress a figure using the default library', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'parametric-human-webpack-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const filename = 'page.cjs';
  await new Promise((resolve, reject) => {
    webpack({
      context: fileURLToPath(new URL('../', import.meta.url)),
      entry: fileURLToPath(new URL('./bundles/dressed-page.mjs', import.meta.url)),
      mode: 'production',
      target: 'web',
      optimization: { minimize: false },
      output: { path: folder, filename, publicPath: '', globalObject: 'globalThis' },
    }, (error, stats) => {
      if (error) reject(error);
      else if (stats.hasErrors()) reject(new Error(stats.toString({ all: false, errors: true, errorDetails: true })));
      else resolve();
    });
  });
  // A bundle for the web asks its page for the address that other files of the bundle are next to.
  const page = 'data:text/javascript,globalThis.self = globalThis; globalThis.location = { href: "http://localhost/" };';
  const { stdout } = await promisify(execFile)(process.execPath, ['--import', page, join(folder, filename)]);
  const materials = JSON.parse(stdout);
  assert.ok(materials.includes('Garment_top'));
  assert.ok(materials.some(name => name.startsWith('Hair_')));
  assert.ok(materials.some(name => name.startsWith('Accessory_')));
});
