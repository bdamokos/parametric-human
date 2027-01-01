// The names that a function takes from outside itself, from its syntax tree by acorn.
const isFunction = node => /Function/.test(node.type);
const bound = p => !p ? [] : p.type === 'Identifier' ? [p.name] : p.type === 'MemberExpression' ? []
  : (p.properties ?? p.elements ?? [p.left ?? p.argument]).flatMap(item => bound(item?.type === 'Property' ? item.value : item));
const children = node => Object.values(node).flat().filter(child => typeof child?.type === 'string');

// What stands in a block, without what blocks and functions in it have for themselves.
const declared = list => list.flatMap(node => node.type === 'VariableDeclaration' ? node.declarations.flatMap(({ id }) => bound(id)) : /^(Function|Class)Declaration$/.test(node.type) ? [node.id.name] : []);
// `var` belongs to the whole function, however deep it stands.
const hoisted = node => isFunction(node) ? [] : [...node.type === 'VariableDeclaration' && node.kind === 'var' ? declared([node]) : [], ...children(node).flatMap(hoisted)];

function opened(node) {
  if (isFunction(node)) return [...node.id ? [node.id.name] : [], ...node.params.flatMap(bound), ...hoisted(node.body), ...node.type === 'ArrowFunctionExpression' ? [] : ['arguments']];
  if (node.type === 'BlockStatement' || node.type === 'StaticBlock') return declared(node.body);
  if (node.type === 'SwitchStatement') return declared(node.cases.flatMap(({ consequent }) => consequent));
  if (/^For/.test(node.type)) return declared([node.init ?? node.left].filter(Boolean));
  if (node.type === 'CatchClause') return bound(node.param);
  return node.type === 'ClassExpression' && node.id ? [node.id.name] : [];
}

/** Each name once, in the order of the text. `known` are those that are there everywhere. */
export function outsideNames(tree, known = new Set()) {
  const found = new Set();
  (function visit(node, scopes) {
    if (node.type === 'Identifier') return void (known.has(node.name) || scopes.some(scope => scope.has(node.name)) || found.add(node.name));
    // A file is where these get their meaning, and a worker made of text has none.
    if (node.type === 'MetaProperty' && node.meta.name === 'import') return void found.add('import.meta');
    if (node.type === 'MetaProperty' || /^(Break|Continue)Statement$/.test(node.type)) return;
    if (node.type === 'ImportExpression') found.add('import()');
    const own = opened(node), within = own.length ? [...scopes, new Set(own)] : scopes;
    for (const [key, value] of Object.entries(node)) {
      if (key === 'label' || (key === 'property' || key === 'key') && !node.computed) continue;
      for (const child of [value].flat()) if (typeof child?.type === 'string') visit(child, within);
    }
  })(tree, []);
  return [...found];
}
