// A worker is made from the text of a function. What the function takes from its file is
// not there: the worker fails, and the page does the work itself, slower and without a word.
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { parse } from 'acorn';
import { outsideNames } from './support/outside-names.mjs';

const source = new URL('../src/', import.meta.url), read = url => readFile(url, 'utf8'), parsed = text => parse(text, { ecmaVersion: 'latest', sourceType: 'module', locations: true });
// The language itself and the clock, without what only Node or only a page has.
const language = new Set([...runInNewContext('Object.getOwnPropertyNames(globalThis)'), 'undefined', 'setTimeout', 'clearTimeout']);
// The compiled solvers, which kernels.mjs hands to workers itself: these functions, or all of a file.
const compiled = { 'shared/kernels.mjs': ['kernelWork'], 'shared/kernel-solvers.mjs': null };
const nodes = tree => [tree, ...Object.values(tree).flat().filter(child => typeof child?.type === 'string').flatMap(nodes)];

// The function that a name stands for, in this file or the one it is imported from.
async function functionOf(node, tree, url) {
  if (/Function/.test(node.type)) return { node, url };
  if (node.type !== 'Identifier') return null;
  for (const item of tree.body) {
    const own = item.declaration ?? item;
    if (own.type === 'FunctionDeclaration' && own.id.name === node.name) return { node: own, url };
    const made = own.type === 'VariableDeclaration' && own.declarations.find(({ id }) => id.name === node.name);
    if (made) return functionOf(made.init, tree, url);
    const taken = item.type === 'ImportDeclaration' && item.specifiers.find(({ local }) => local.name === node.name);
    if (taken?.imported) {
      const from = new URL(item.source.value, url), there = parsed(await read(from));
      return functionOf({ type: 'Identifier', name: taken.imported.name }, there, from);
    }
  }
  return null;
}

test('what workers are made of uses nothing from outside itself', async () => {
  const wrong = [], seen = new Set();
  const files = await Promise.all((await readdir(source, { recursive: true })).filter(path => path.endsWith('.mjs')).map(async path => [path, await read(new URL(path, source))]));
  const look = (path, name, node) => {
    const label = path + ': ' + name;
    if (seen.has(label)) return;
    seen.add(label);
    const names = outsideNames(node, language);
    if (names.length) wrong.push(`${label} uses ${names.join(', ')}`);
  };
  for (const [path, text] of files) {
    if (path in compiled) {
      const works = parsed(text).body.map(({ declaration }) => declaration).filter(own => own?.type === 'FunctionDeclaration' && (compiled[path]?.includes(own.id.name) ?? true));
      assert.ok(works.length, 'no work in ' + path);
      for (const own of works) look(path, own.id.name, own);
    }
    if (!/from '[^']*\/crew\.mjs'/.test(text)) continue;
    const url = new URL(path, source), tree = parsed(text), name = tree.body.flatMap(({ specifiers }) => specifiers ?? []).find(({ imported }) => imported?.name === 'crewOf')?.local.name ?? 'crewOf';
    for (const { callee, arguments: given } of nodes(tree).filter(({ type, callee }) => type === 'CallExpression' && (callee.property ?? callee).name === name)) for (const work of given.slice(0, 2)) {
      if (work.value === null) continue;
      const found = await functionOf(work, tree, url), at = `${path}:${callee.loc.start.line}`;
      if (!found) { wrong.push(at + ' hands over something that is not plainly a function'); continue; }
      look(found.url.href.slice(source.href.length), found.node.id?.name ?? work.name ?? 'function at line ' + found.node.loc.start.line, found.node);
    }
  }
  assert.ok(seen.size, 'no crew found');
  assert.deepEqual(wrong, []);
});

// Masked by a name of its own elsewhere, or hidden in a default, a name from outside would pass.
test('a name from outside is told from one of the same name within', () => {
  const names = text => outsideNames(parsed(`(${text})`).body[0].expression, language);
  assert.deepEqual(names(`function own({ a, b: [c] = fallback, ...rest }, d = key) {
    for (const key of a) { let inner = key; c(inner, rest, d, own, late, arguments); }
    try { a.outer; ({ outer: 1, [computed]: a }); } catch (error) { Math.max(error); }
    loop: for (;;) break loop;
    if (a) { var late = 1; const blocked = 2; }
    return () => { class Box { field = blocked; } return new Box(inner); };
  }`), ['fallback', 'key', 'computed', 'blocked', 'inner']);
  assert.deepEqual(names(`() => [import.meta.url, import('three'), document, Map]`), ['import.meta', 'import()', 'document']);
});
