// What a shader of three.js asks of the graphics card, read from its text as the
// renderer would build it.
import { ShaderChunk, ShaderLib } from 'three';

// A standard material with the maps of the skin, on a skinned mesh, under one lamp with a shadow.
const usual = { STANDARD: 1, USE_MAP: 1, USE_NORMALMAP: 1, USE_NORMALMAP_TANGENTSPACE: 1, USE_ROUGHNESSMAP: 1, USE_METALNESSMAP: 1, USE_COLOR_ALPHA: 1, USE_ENVMAP: 1, ENVMAP_TYPE_CUBE_UV: 1,
  USE_SHADOWMAP: 1, SHADOWMAP_TYPE_PCF: 1, USE_SKINNING: 1, USE_MORPHTARGETS: 1, NUM_DIR_LIGHTS: 1, NUM_DIR_LIGHT_SHADOWS: 1 };
const included = text => text.replace(/^[ \t]*#include +<([\w./]+)>/gm, (_, name) => included(ShaderChunk[name]));

/** The lines of a shader that are left once its conditions are worked out. */
export function compiled(source, defines = usual) {
  const known = new Map(Object.entries(defines).map(([name, value]) => [name, String(value)])), out = [], open = [], on = () => open.every(({ now }) => now);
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
    else if (word === 'define' && on()) known.set(...rest.match(/^(\w+)(?:\([^)]*\))?\s*(.*)$/).slice(1));
  }
  return out.join('\n');
}

const declared = (text, word) => [...text.matchAll(new RegExp('(?<=^|;)\\s*' + word + '\\s+(\\w+)\\s+([^;()]+);', 'gm'))].flatMap(([, type, names]) => names.split(',').map(name => ({ type, name: /\w+/.exec(name)[0] })));

/** Names of the vertex attributes, and what the vertex shader hands over, packed into vectors of four. */
export function budgetOf(material) {
  const { vertexShader, fragmentShader } = ShaderLib.physical, shader = { vertexShader, fragmentShader, uniforms: {} };
  material.onBeforeCompile(shader);
  const text = compiled(shader.fragmentShader), size = { vec4: 4, vec3: 3, vec2: 2, float: 1 }, passed = declared(text, 'varying').filter(({ name }) => text.split(new RegExp('\\b' + name + '\\b')).length > 2);
  const vectors = [];
  for (const { type, name } of passed.toSorted((a, b) => size[b.type] - size[a.type])) {
    const room = vectors.find(({ free }) => free >= size[type]) ?? vectors[vectors.push({ free: 4, names: [] }) - 1];
    room.free -= size[type];
    room.names.push(name);
  }
  return { attributes: ['position', 'normal', 'uv', 'color', 'skinIndex', 'skinWeight', ...declared(compiled(shader.vertexShader), 'attribute').map(({ name }) => name)], vectors: vectors.map(({ names }) => names) };
}
