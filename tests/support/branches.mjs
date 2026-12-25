// Where a shader compares neighbouring pixels although a neighbour may not be there.
const compares = ['dFdx', 'dFdy', 'fwidth'], calls = (text, names) => names.find(name => new RegExp(`\\b${name}\\s*\\(`).test(text));

function closing(text, at, open, close) {
  for (let i = at, deep = 0; i < text.length; i++) {
    if (text[i] === open) deep++;
    else if (text[i] === close && !--deep) return i + 1;
  }
  return text.length;
}
const block = (text, at) => {
  at += text.slice(at).search(/\S/);
  return text[at] === '{' ? [at, closing(text, at, '{', '}')] : [at, text.indexOf(';', at) + 1];
};

/** The branches of a fragment shader, as text, that take a derivative or call a function that does. */
export function comparedInBranches(source) {
  const text = source.replace(/\/\/.*|\/\*[^]*?\*\/|^\s*#.*$/gm, ''), names = [...compares], found = [];
  for (const { 0: head, 1: name, index } of text.matchAll(/\b\w+\s+(\w+)\s*\([^()]*\)\s*\{/g)) {
    const from = index + head.length - 1;
    if (name !== 'main' && calls(text.slice(from, closing(text, from, '{', '}')), names)) names.push(name);
  }
  for (const { 0: head, index } of text.matchAll(/\bif\s*\(/g)) {
    let [from, to] = block(text, closing(text, index + head.length - 1, '(', ')'));
    for (;;) {
      if (calls(text.slice(from, to), names)) found.push(text.slice(index, to));
      const other = /^\s*else\b(?!\s*if\b)/.exec(text.slice(to));
      if (!other) break;
      [from, to] = block(text, to + other[0].length);
    }
  }
  return found;
}
