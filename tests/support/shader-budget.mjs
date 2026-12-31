// What a shader of three.js asks of the graphics card, read from its text as the
// renderer would build it.
import { ShaderChunk, ShaderLib } from 'three';

// A standard material with a colour and a normal map, on a skinned mesh, under one lamp with a shadow.
const usual = { STANDARD: 1, USE_MAP: 1, USE_NORMALMAP: 1, USE_NORMALMAP_TANGENTSPACE: 1, USE_ROUGHNESSMAP: 1, USE_COLOR: 1, USE_ENVMAP: 1, ENVMAP_TYPE_PMREM: 1,
  USE_SHADOWMAP: 1, SHADOWMAP_TYPE_PCF: 1, USE_SKINNING: 1, USE_MORPHTARGETS: 1, NUM_DIR_LIGHTS: 1, NUM_DIR_LIGHT_SHADOWS: 1 };
const included = text => text.replace(/^[ \t]*#include +<([\w./]+)>/gm, (_, name) => included(ShaderChunk[name]));

/** The lines of a shader that are left once its conditions are worked out. */
export function compiled(source, defines = usual) {
  const known = new Map(Object.entries(defines).map(([name, value]) => [name, String(value)])), taking = new Map(), out = [], open = [], on = () => open.every(({ now }) => now);
  const holds = text => {
    let sum = text.replace(/defined\s*\(?\s*(\w+)\s*\)?/g, (_, name) => known.has(name) ? '1' : '0');
    for (let i = 0; i < 4; i++) sum = sum.replace(/\b[A-Za-z_]\w*/g, name => known.get(name) || '0');
    return Boolean(Function('return ' + sum)());
  };
  for (const line of included(source).replace(/\/\*[^]*?\*\/|\/\/.*$/gm, '').split('\n')) {
    const [, word, rest] = /^\s*#\s*(\w+)\s*(.*?)\s*$/.exec(line) ?? [], last = open.at(-1);
    if (!word) on() && out.push(line);
    else if (word === 'ifdef' || word === 'ifndef' || word === 'if') {
      const above = on(), now = above && (word === 'if' ? holds(rest) : known.has(rest) === (word === 'ifdef'));
      open.push({ above, now, met: now });
    } else if (word === 'elif' || word === 'else') {
      last.now = false;
      last.now = last.above && !last.met && (word === 'else' || holds(rest));
      last.met ||= last.now;
    } else if (word === 'endif') open.pop();
    else if (word === 'define' && on()) {
      const [, name, given, value] = rest.match(/^(\w+)(\([^)]*\))?\s*(.*)$/);
      (given ? taking : known).set(name, given ? 'float ' + name + given.replace(/\w+/g, 'float $&') + ' {}' : value);
    }
  }
  // A macro that takes something reads like a function, for whoever counts what it is given.
  out.unshift(...taking.values());
  // Names that stand for others, the last ones first, as they may stand for each other.
  const plain = [...known].filter(([name, value]) => name !== 'varying' && /[A-Za-z_]\w*/.test(value) && new RegExp('#\\s*define\\s+' + name + '\\s').test(source)).reverse();
  return plain.reduce((text, [name, value]) => text.replace(new RegExp('\\b' + name + '\\b', 'g'), () => value), out.join('\n'));
}

// Names after a word like `varying`, an array of them once for each entry.
const declared = (text, word, defines) => [...text.matchAll(new RegExp('(?<=^|;)\\s*' + word + '\\s+(?:(?:high|medium|low)p\\s+)?(\\w+)\\s+([^;()]+);', 'gm'))].flatMap(([, type, names]) => names.split(',').flatMap(entry => {
  const [, name, size] = /(\w+)(?:\s*\[\s*(\w+)\s*\])?/.exec(entry);
  return Array.from({ length: size === undefined ? 1 : Number(defines[size] ?? size) }, () => ({ type, name }));
}));
const read = text => ({ name }) => text.split(new RegExp('\\b' + name + '\\b')).length > 2;
const units = (text, defines) => declared(text, 'uniform', defines).filter(({ type }) => /sampler/.test(type)).filter(read(text)).map(({ name }) => name);

/** The shader of a material as three.js would hand it to the graphics card, with its uniforms. */
export function compile(material) {
  const { vertexShader, fragmentShader } = ShaderLib.physical, shader = { vertexShader, fragmentShader, uniforms: {} };
  material.onBeforeCompile(shader);
  return shader;
}

/**
 * Names of the vertex attributes, what the vertex shader hands over, packed into vectors of
 * four, and the texture units of both shaders, under `lamps` lamps with a shadow each.
 */
export function budgetOf(material, { lamps = 1 } = {}) {
  const defines = { ...usual, NUM_DIR_LIGHTS: lamps, NUM_DIR_LIGHT_SHADOWS: lamps, ...material.metalnessMap && { USE_METALNESSMAP: 1 } };
  const shader = compile(material);
  const text = compiled(shader.fragmentShader, defines), size = { vec4: 4, vec3: 3, vec2: 2, float: 1 }, passed = declared(text, 'varying', defines).filter(read(text));
  const vectors = [], vertex = compiled(shader.vertexShader, defines);
  for (const { type, name } of passed.toSorted((a, b) => size[b.type] - size[a.type])) {
    const room = vectors.find(({ free }) => free >= size[type]) ?? vectors[vectors.push({ free: 4, names: [] }) - 1];
    room.free -= size[type];
    room.names.push(name);
  }
  return { attributes: ['position', 'normal', 'uv', 'color', 'skinIndex', 'skinWeight', ...declared(vertex, 'attribute', defines).map(({ name }) => name)], vectors: vectors.map(({ names }) => names), textures: { fragment: units(text, defines), vertex: units(vertex, defines) } };
}
