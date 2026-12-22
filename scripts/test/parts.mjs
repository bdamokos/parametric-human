// What a test run really used of the code, small enough to compare later.
//
// A module is cut into parts: each function without the functions inside it, and
// each statement at the top level. A run used the functions it entered and every
// declaration that the names in them lead to. While all of those stay the
// same, running it again cannot give another result. Comments and layout do not
// count. Declarations nobody asked for are ignored, as a bundler does under the
// `sideEffects: false` of package.json.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'acorn';

export const digest = data => createHash('sha1').update(data).digest('base64url').slice(0, 10);
const isFunction = node => /Function(Expression|Declaration)$/.test(node.type);
const bound = p => !p ? [] : p.type === 'Identifier' ? [p.name]
  : (p.properties ?? p.elements ?? [p.left ?? p.argument]).flatMap(item => bound(item?.type === 'Property' ? item.value : item));

// Part ids: `hairline` for a declaration, `hairline/0` for the first function
// inside it, `effects` for all statements that declare nothing.
export function cut(source) {
  const tokens = [], spans = [], parts = new Map(), bindings = new Map(), exported = new Map(), stars = [], imports = new Set();
  const { body } = parse(source, { ecmaVersion: 'latest', sourceType: 'module', allowHashBang: true, onToken: tokens });
  const part = id => parts.get(id) ?? parts.set(id, { id, inner: 0, words: [], names: new Set(), asks: [] }).get(id);

  function visit(node, owner) {
    if (Array.isArray(node)) return node.forEach(item => visit(item, owner));
    if (typeof node?.type !== 'string') return;
    if (node.type === 'ImportExpression') owner.asks.push(node.source.value ?? null);
    if (isFunction(node) && spans.at(-1)?.node !== node) {
      owner = part(owner.id + '/' + owner.inner++);
      spans.push({ node, owner });
    }
    for (const key in node) if (typeof node[key] === 'object') visit(node[key], owner);
  }

  for (const node of body) {
    const from = node.source?.value, inner = node.declaration ?? node;
    if (from) imports.add(from);
    if (node.type === 'ImportDeclaration') {
      for (const s of node.specifiers) bindings.set(s.local.name, { from, name: s.imported ? s.imported.name ?? s.imported.value : s.type === 'ImportDefaultSpecifier' ? 'default' : '*' });
    } else if (node.type === 'ExportAllDeclaration') {
      if (node.exported) exported.set(node.exported.name, { from, name: '*' }); else stars.push(from);
    } else if (node.type === 'ExportNamedDeclaration' && !node.declaration) {
      for (const s of node.specifiers) exported.set(s.exported.name, from ? { from, name: s.local.name } : { local: s.local.name });
    } else {
      const names = inner.type === 'VariableDeclaration' ? inner.declarations.flatMap(d => bound(d.id)) : inner.id ? [inner.id.name] : [];
      if (node.type === 'ExportDefaultDeclaration') exported.set('default', { local: names[0] ?? (names.push('default'), 'default') });
      else if (node !== inner) for (const name of names) exported.set(name, { local: name });
      const owner = part(names.join() || 'effects');
      owner.callable = isFunction(inner);
      for (const name of names) bindings.set(name, { part: owner.id });
      spans.push({ node: inner, owner });
      visit(inner, owner);
    }
  }

  // Every token goes to the innermost part around it; a function leaves a mark in the part around it.
  const open = [];
  let next = 0;
  for (const { start, end, type, value } of tokens) {
    while (open.length && open.at(-1).node.end <= start) open.pop();
    while (next < spans.length && spans[next].node.start <= start) {
      const span = spans[next++];
      open.at(-1)?.owner.words.push('ƒ' + (span.node.type === 'FunctionDeclaration' ? span.node.id.name : ''));
      open.push(span);
    }
    const owner = open.at(-1)?.owner;
    owner?.words.push(source.slice(start, end));
    if (type.label === 'name') owner?.names.add(value);
  }
  for (const p of parts.values()) { p.hash = digest(p.words.join('\0')); delete p.words; }

  const functions = spans.filter(span => isFunction(span.node)).map(({ node, owner }) => ({ id: owner.id, body: node.body }));
  return { parts, bindings, exported, stars, imports, functions };
}

// The same module, marking each function it enters in an array it imports from
// `entered:<functions>:<path>`. Lines keep their numbers. With `known`, a set of
// part ids, any other function throws.
export function marked(source, path, known) {
  const { functions } = cut(source);
  const edits = functions.flatMap(({ id, body: { type, start, end } }, i) => {
    const mark = `ƒ[${i}]=1` + (known && !known.has(id) ? type === 'BlockStatement' ? ';ƒ.unknown()' : ',ƒ.unknown()' : '');
    return type === 'BlockStatement' ? [[start + 1, mark + ';']] : [[start, `(${mark},`], [end, ')']];
  });
  let text = `import ƒ from 'entered:${functions.length}:${path}';`, from = 0;
  for (const [at, mark] of edits.sort((a, b) => a[0] - b[0])) { text += source.slice(from, at) + mark; from = at; }
  return text + source.slice(from);
}

// The code of one checkout, read once.
export class Code {
  modules = new Map();
  constructor(root) {
    this.root = root;
    this.manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  }

  // Repository path of an import, or `npm:three#...` for anything outside.
  resolve(from, to) {
    if (to.startsWith('.')) return join(from, '..', to);
    const { name, exports } = this.manifest;
    if (to === name || to.startsWith(name + '/')) return join(exports['.' + to.slice(name.length)] ?? 'missing:' + to);
    return 'npm:' + to;
  }

  module(path) {
    if (!this.modules.has(path)) {
      const file = join(this.root, path), there = !path.startsWith('npm:') && existsSync(file);
      const source = there ? readFileSync(file, 'utf8') : '';
      this.modules.set(path, there && path.endsWith('.mjs') ? { ...cut(source), whole: digest(source) }
        : { whole: there ? digest(source) : 'none', parts: new Map(), bindings: new Map(), exported: new Map(), stars: [], imports: new Set(), functions: [] });
    }
    return this.modules.get(path);
  }

  // Where an exported name is declared, as [path, name].
  source(path, name, seen = new Set()) {
    const m = this.module(path);
    if (seen.has(path + '#' + name) || !path.endsWith('.mjs')) return path.endsWith('.mjs') ? null : [path, name];
    seen.add(path + '#' + name);
    const { local, from, name: other } = m.exported.get(name) ?? {};
    if (from) return other === '*' ? [this.resolve(path, from), '*'] : this.source(this.resolve(path, from), other, seen);
    if (local) return m.bindings.get(local)?.from ? this.origin(path, local) : [path, local];
    if (name !== 'default') for (const star of m.stars) {
      const found = this.source(this.resolve(path, star), name, seen);
      if (found?.[0].endsWith('.mjs')) return found;
    }
    return null;
  }
  origin(path, local) {
    const { from, name } = this.module(path).bindings.get(local), target = this.resolve(path, from);
    return name === '*' ? [target, '*'] : this.source(target, name);
  }
  names(path, seen = new Set()) {
    if (seen.has(path)) return [];
    seen.add(path);
    const m = this.module(path);
    return [...new Set([...m.exported.keys(), ...m.stars.flatMap(star => this.names(this.resolve(path, star), seen))])].sort();
  }

  // Hash of one part. `>name` is an import: what it leads to, not what is there.
  hash(path, id) {
    const m = this.module(path);
    if (id === '*') return digest(this.names(path).join());
    if (id === 'file') return m.whole;
    if (id[0] !== '>') return m.parts.get(id)?.hash;
    return m.bindings.get(id.slice(1))?.from && digest(String(this.origin(path, id.slice(1))));
  }

  // Every module that loading this one loads.
  graph(path, found = new Set()) {
    if (found.has(path) || path.startsWith('npm:')) return found;
    found.add(path);
    for (const to of this.module(path).imports) this.graph(this.resolve(path, to), found);
    return found;
  }

  // From the functions a run entered, `{ path: [index] }`, to all it used: { path: { part: hash } }.
  used(entry, entered) {
    const found = {}, queue = [];
    const add = (path, id) => {
      const parts = found[path] ??= {};
      if (id in parts) return;
      parts[id] = this.hash(path, id) ?? null;
      queue.push([path, id]);
      if (path !== entry && this.module(path).parts.has('effects')) add(path, 'effects');
    };
    const follow = (path, name) => {
      if (name === '*') { add(path, '*'); for (const one of this.names(path)) { const to = this.source(path, one); if (to) follow(...to); } return; }
      if (!path.endsWith('.mjs')) { if (!path.startsWith('npm:')) add(path, 'file'); return; }
      const { part, from } = this.module(path).bindings.get(name) ?? {};
      if (from) { add(path, '>' + name); const to = this.origin(path, name); if (to) follow(...to); }
      // A function that never ran does not matter, whoever mentions it.
      else if (part && !this.module(path).parts.get(part).callable) add(path, part);
    };
    if (this.module(entry).parts.has('effects')) add(entry, 'effects');
    for (const [path, list] of Object.entries(entered)) for (const i of list) add(path, this.module(path).functions[i].id);
    while (queue.length) {
      const [path, id] = queue.pop(), part = this.module(path).parts.get(id);
      for (const name of part?.names ?? []) if (this.module(path).bindings.has(name)) follow(path, name);
      for (const to of part?.asks ?? []) if (to) follow(this.resolve(path, to), '*');
    }
    return found;
  }

  // The used parts that differ in this checkout, declarations that now stand in
  // for a global name, and new test modules that do something when loaded.
  changes(entry, used) {
    const found = [];
    for (const [path, parts] of Object.entries(used)) {
      const m = this.module(path);
      for (const id in parts) {
        if ((this.hash(path, id) ?? null) !== parts[id]) { found.push(path + ' ' + id); continue; }
        for (const name of m.parts.get(id)?.names ?? []) {
          const { part, from } = m.bindings.get(name) ?? {};
          if (from ? !('>' + name in parts) : part && !(part in parts) && (!m.parts.get(part).callable || name in globalThis)) found.push(path + ' ' + (part ?? '>' + name));
        }
      }
    }
    for (const path of this.graph(entry)) if (!(path in used) && path.startsWith('tests/') && this.module(path).parts.has('effects')) found.push(path + ' effects');
    return [...new Set(found)];
  }

  // Whether a used part imports a module whose name the source does not spell out.
  blind(used) {
    return Object.entries(used).some(([path, parts]) => Object.keys(parts).some(id => this.module(path).parts.get(id)?.asks.includes(null)));
  }
}
