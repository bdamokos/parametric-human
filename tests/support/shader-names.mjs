// Names that a shader declares twice in one place, which no graphics card compiles. Several
// effects add their lines to the shader of one material, and each brings names of its own.
import { ShaderChunk } from 'three';
import { compile, compiled } from './shader-budget.mjs';

const type = /^(void|bool|u?int|float|[biu]?vec[234]|mat[234](x[234])?|[iu]?sampler\w+)$/, before = /^(const|uniform|varying|attribute|in|out|inout|flat|highp|mediump|lowp)$/;

/** Doubled names in the text of a shader whose conditions are worked out. */
export function doubled(text) {
  const words = text.replace(/^\s*#.*$/gm, '').match(/[A-Za-z_]\w*|[\d.]+\w*|\S/g), types = new Set(), found = [], scopes = [new Set()];
  const declare = name => {
    const names = scopes.at(-1);
    if (names.has(name)) found.push(name);
    names.add(name);
  };
  const isType = word => type.test(word) || types.has(word);
  // From an opening bracket to the one that closes it.
  const past = i => {
    for (let deep = 0; i < words.length; i++) {
      if ('([{'.includes(words[i])) deep++;
      else if (')]}'.includes(words[i]) && !--deep) return i + 1;
    }
    return i;
  };
  let pending = null;
  for (let i = 0; i < words.length;) {
    const word = words[i];
    if (word === 'struct') {
      types.add(words[i + 1]);
      declare(words[i + 1]);
      i = past(i + 2);
    } else if (word === '{') {
      scopes.push(new Set(pending));
      pending = null;
      i++;
    } else if (word === '}') {
      scopes.pop();
      i++;
    } else if (word === 'for') {
      // What the head of a loop declares belongs to its body.
      const end = past(i + 1);
      pending = isType(words[i + 2]) ? [words[i + 3]] : null;
      i = end;
    } else if (isType(word) && /^[A-Za-z_]/.test(words[i + 1]) && !before.test(words[i + 1])) {
      if (words[i + 2] === '(') {
        const end = past(i + 2), given = [];
        let deep = 0, own = [];
        for (const part of [...words.slice(i + 3, end - 1), ',']) {
          if (part === ',' && !deep) {
            const [kind, name] = own.filter(word => !before.test(word));
            if (kind && kind !== 'void') given.push([kind, name]);
            own = [];
          } else {
            own.push(part);
            deep += '(['.includes(part) - ')]'.includes(part);
          }
        }
        // Functions may share a name if they take other things. A line that only announces one is no second one.
        if (words[end] === '{') {
          declare(words[i + 1] + '(' + given.map(([kind]) => kind) + ')');
          pending = given.map(([, name]) => name).filter(Boolean);
        }
        i = end;
      } else {
        for (i++; ; i++) {
          declare(words[i++]);
          while (![',', ';'].includes(words[i]) && i < words.length) i = '([{'.includes(words[i]) ? past(i) : i + 1;
          if (words[i] !== ',') break;
        }
      }
    } else i++;
  }
  return found;
}

/** Doubled names in both shaders of a material. */
export function doubledNames(material) {
  const { vertexShader, fragmentShader } = compile(material);
  return [vertexShader, fragmentShader].flatMap(text => doubled(compiled(text)));
}

// What GLSL has and three.js itself has no use for.
const builtIn = new Set('acos any break continue faceforward greaterThan highp inverse lessThan lowp luminance mediump textureGrad'.split(' '));
const three = new Set(Object.values(ShaderChunk).join('\n').replace(/\/\*[^]*?\*\/|\/\/.*$/gm, '').match(/[A-Za-z_]\w*/g));

/**
 * Names that nothing in the text declares, and calls that no function of that name takes, as
 * `name` and `name/count`: what a shader is left with when three.js renames a variable or
 * hands a function other values. `text` is `source` with its conditions worked out.
 */
export function unknown(text, source) {
  const macros = new Set([...source.matchAll(/#\s*define\s+(\w+)/g)].map(([, name]) => name));
  const plain = text.replace(/^\s*#.*$/gm, ''), words = plain.match(/\.\s*[A-Za-z_]\w*|[A-Za-z_]\w*|\d[\w.]*|\S/g), found = new Set();
  const known = new Set([...plain.matchAll(/\b[A-Za-z_]\w*\s+([A-Za-z_]\w*)\s*(?=[;,=()[\]:{])/g)].filter(([all]) => !/^(return|else|case)\b/.test(all)).map(([, name]) => name));
  // The second and later names of a list.
  for (const [, , list] of plain.matchAll(/\b([A-Za-z_]\w*)\s+([A-Za-z_]\w*\b[^;{}]*,[^;{}]*);/g)) {
    let deep = 0, part = '';
    for (const c of list + ',') {
      deep += '(['.includes(c) - ')]'.includes(c);
      if (c === ',' && !deep) { known.add(part.trim().split(/\W/)[0]); part = ''; } else part += c;
    }
  }
  const takes = new Map();
  const count = i => {
    let deep = 0, n = words[i + 1] === ')' ? 0 : 1;
    for (; i < words.length; i++) {
      if ('(['.includes(words[i])) deep++;
      else if (')]'.includes(words[i]) && !--deep) break;
      else if (words[i] === ',' && deep === 1) n++;
    }
    return [words[i - 1] === 'void' ? 0 : n, i + 1];
  };
  const functionAt = i => words[i + 1] === '(' && /^[A-Za-z_]/.test(words[i - 1] ?? '') && !/^(return|else|in|out)$/.test(words[i - 1]);
  words.forEach((word, i) => {
    if (!functionAt(i)) return;
    const [n, end] = count(i + 1);
    if (words[end] === '{' || words[end] === ';') takes.set(word, (takes.get(word) ?? new Set()).add(n));
  });
  words.forEach((word, i) => {
    if (!/^[A-Za-z_]/.test(word) || type.test(word) || builtIn.has(word)) return;
    if (!known.has(word) && !three.has(word) && !macros.has(word)) found.add(word);
    else if (words[i + 1] === '(' && !functionAt(i) && takes.has(word) && !takes.get(word).has(count(i + 1)[0])) found.add(word + '/' + count(i + 1)[0]);
  });
  return [...found];
}
