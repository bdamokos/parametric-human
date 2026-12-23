// Writer for OpenUSD's binary crate format (.usdc, version 0.7), enough for
// meshes, skeletons, animation and materials.
// https://github.com/PixarAnimationStudios/OpenUSD/blob/release/pxr/usd/sdf/crateFile.h
import { join } from './png.mjs';

const kinds = { bool: 1, int: 3, float: 8, double: 9, string: 10, token: 11, asset: 12, matrix4d: 15, quatf: 17, float2: 20, float3: 24, half3: 25, float4: 28,
  color3f: 24, normal3f: 24, point3f: 24, vector3f: 24, texCoord2f: 20, tokenListOp: 32, pathListOp: 34, tokenVector: 41, specifier: 42, variability: 44, timeSamples: 46, doubleVector: 48 };
const width = { int: 1, float: 1, float2: 2, float3: 3, half3: 3, float4: 4, quatf: 4, matrix4d: 16 };
const spec = { attribute: 1, prim: 6, root: 7, relationship: 8 };
const text = new TextEncoder();
const raw = array => new Uint8Array(array.buffer, array.byteOffset, array.byteLength);

// LZ4 block format, greedy with a hash of four bytes.
export function lz4(source) {
  const n = source.length, out = new Uint8Array(n + Math.ceil(n / 255) + 16), seen = new Int32Array(1 << 14).fill(-1);
  let at = 0, end = 0, i = 0;
  const lengths = v => { for (; v >= 255; v -= 255) out[end++] = 255; out[end++] = v; };
  const emit = (literals, match, distance) => {
    out[end++] = Math.min(15, literals) << 4 | (match ? Math.min(15, match - 4) : 0);
    if (literals >= 15) lengths(literals - 15);
    out.set(source.subarray(at, at + literals), end);
    end += literals;
    if (!match) return;
    out[end++] = distance & 255;
    out[end++] = distance >> 8;
    if (match - 4 >= 15) lengths(match - 19);
    at += literals + match;
  };
  // The format reserves the last twelve bytes for literals.
  while (i < n - 12) {
    const word = source[i] | source[i + 1] << 8 | source[i + 2] << 16 | source[i + 3] << 24, slot = Math.imul(word, 2654435761) >>> 18, from = seen[slot];
    seen[slot] = i;
    if (from < 0 || i - from > 65535 || (source[from] | source[from + 1] << 8 | source[from + 2] << 16 | source[from + 3] << 24) !== word) { i++; continue; }
    let match = 4;
    while (i + match < n - 5 && source[from + match] === source[i + match]) match++;
    emit(i - at, match, i - from);
    i = at;
  }
  emit(n - at, 0);
  return out.slice(0, end);
}

// A leading zero says that the data is one block.
const squeeze = bytes => join([Uint8Array.of(0), lz4(bytes)]);

// Differences between neighbours in 0, 1, 2 or 4 bytes each.
function packIntegers(values) {
  const n = values.length, deltas = new Int32Array(n), tally = new Map();
  let last = 0, common = 0, most = 0;
  for (let i = 0; i < n; i++) {
    const d = deltas[i] = values[i] - last | 0, count = (tally.get(d) ?? 0) + 1;
    last = values[i];
    tally.set(d, count);
    if (count > most || count === most && d > common) [most, common] = [count, d];
  }
  const out = new Uint8Array(4 + Math.ceil(n / 4) + 4 * n), view = new DataView(out.buffer);
  view.setInt32(0, common, true);
  let end = 4 + Math.ceil(n / 4);
  for (let i = 0; i < n; i++) {
    const d = deltas[i], code = d === common ? 0 : d === d << 24 >> 24 ? 1 : d === d << 16 >> 16 ? 2 : 3;
    out[4 + (i >> 2)] |= code << 2 * (i & 3);
    if (code === 1) view.setInt8(end, d);
    else if (code === 2) view.setInt16(end, d, true);
    else if (code === 3) view.setInt32(end, d, true);
    end += [0, 1, 2, 4][code];
  }
  return squeeze(out.subarray(0, end));
}

/**
 * Write a layer. `layer.fields` are the stage settings and `layer.prims` a list
 * of { name, type, specifier, fields, props, prims }. A property is
 * { name, type, value | samples, uniform, meta, connect } or, for a
 * relationship, { name, targets }. A field or value is [type, value]; array
 * types end in []. Samples are [[time, value], …].
 */
export function writeCrate(layer) {
  const chunks = [], tokens = new Map(), strings = new Map(), stored = new Map(), fields = new Map(), fieldList = [], sets = new Map(), setList = [], paths = new Map(), specs = [];
  let end = 0;
  const push = bytes => { chunks.push(bytes); end += bytes.length; };
  const align = n => { if (end % n) push(new Uint8Array(n - end % n)); };
  const token = name => {
    if (!tokens.has(name)) tokens.set(name, tokens.size);
    return tokens.get(name);
  };
  const string = name => {
    const t = token(name);
    if (!strings.has(t)) strings.set(t, strings.size);
    return strings.get(t);
  };
  const u64 = (...values) => raw(BigUint64Array.from(values, BigInt));
  const rep = (type, payload, { array, inlined, compressed } = {}) => BigInt(payload) | BigInt(kinds[type]) << 48n | (array ? 1n << 63n : 0n) | (inlined ? 1n << 62n : 0n) | (compressed ? 1n << 61n : 0n);
  const float = new DataView(new ArrayBuffer(4));
  token(';-)');

  // Everything a path refers to gets its number before values are written.
  const pathOf = path => {
    if (!paths.has(path)) paths.set(path, paths.size);
    return paths.get(path);
  };

  function scalar(type, value) {
    if (type === 'bool') return rep(type, value ? 1 : 0, { inlined: true });
    if (type === 'int') return rep(type, value >>> 0, { inlined: true });
    if (type === 'token' || type === 'asset') return rep(type, token(value), { inlined: true });
    if (type === 'string') return rep(type, string(value), { inlined: true });
    if (type === 'specifier' || type === 'variability') return rep(type, value, { inlined: true });
    if (type === 'float' || type === 'double' && Math.fround(value) === value) {
      float.setFloat32(0, value);
      return rep(type, float.getUint32(0), { inlined: true });
    }
    align(8);
    const at = end;
    if (type === 'tokenVector') push(join([u64(value.length), raw(Uint32Array.from(value, token))]));
    else if (type === 'doubleVector') push(join([u64(value.length), raw(Float64Array.from(value))]));
    // Lists of names go in front of what weaker layers say, targets replace it.
    else if (type === 'tokenListOp') push(join([Uint8Array.of(1 << 5), u64(value.length), raw(Uint32Array.from(value, token))]));
    else if (type === 'pathListOp') push(join([Uint8Array.of(3), u64(value.length), raw(Uint32Array.from(value, pathOf))]));
    else if (type === 'double' || type === 'matrix4d') push(raw(Float64Array.from([value].flat())));
    else if (width[type] > 1 || type in kinds) push(raw(Float32Array.from(value)));
    else throw new TypeError('Cannot store a ' + type);
    return rep(type, at);
  }
  function value([type, content]) {
    if (!type.endsWith('[]')) return scalar(type, content);
    const kind = type.slice(0, -2);
    if (!kinds[kind]) throw new TypeError('Cannot store a ' + type);
    if (!content.length) return rep(kind, 0, { array: true });
    if (stored.has(content)) return stored.get(content);
    const size = { color3f: 3, normal3f: 3, point3f: 3, vector3f: 3, texCoord2f: 2 }[kind] ?? width[kind] ?? 1, count = content.length / size;
    align(8);
    const at = end, compressed = kind === 'int' && count >= 16;
    if (compressed) {
      const packed = packIntegers(content);
      push(join([u64(count, packed.length), packed]));
    } else {
      push(u64(count));
      push(raw(kind === 'token' ? Uint32Array.from(content, token) : kind === 'matrix4d' ? Float64Array.from(content) : kind === 'int' ? Int32Array.from(content)
        : kind === 'half3' ? content : content instanceof Float32Array ? content : Float32Array.from(content)));
    }
    const result = rep(kind, at, { array: true, compressed });
    if (typeof content === 'object') stored.set(content, result);
    return result;
  }
  // Both halves start with the distance to their own list.
  function timeSamples(type, samples) {
    const times = value(['doubleVector', samples.map(([t]) => t)]), values = samples.map(([, v]) => value([type, v]));
    align(8);
    const at = end;
    push(u64(8));
    push(raw(BigUint64Array.of(times)));
    push(u64(8, values.length));
    push(raw(BigUint64Array.from(values)));
    return rep('timeSamples', at);
  }

  const field = (name, type, encoded) => {
    const id = name + ' ' + encoded;
    if (!fields.has(id)) fields.set(id, fieldList.push([token(name), encoded]) - 1);
    return fields.get(id);
  };
  const specOf = (path, type, entries) => {
    const ids = entries.map(([name, v]) => field(name, v[0], v[0] === 'timeSamples' ? timeSamples(v[1], v[2]) : value(v))), key = ids.join();
    if (!sets.has(key)) {
      sets.set(key, setList.length);
      setList.push(...ids, -1);
    }
    specs.push([pathOf(path), sets.get(key), type]);
  };

  // USD orders the root first, then any order.
  pathOf('/');
  const declare = path => {
    if (paths.has(path)) throw new RangeError('Written twice: ' + path);
    pathOf(path);
  };
  const number = (prims, above) => {
    for (const prim of prims) {
      const path = above + '/' + prim.name;
      declare(path);
      for (const { name } of prim.props ?? []) declare(path + '.' + name);
      number(prim.prims ?? [], path);
    }
  };
  number(layer.prims, '');
  const known = paths.size;
  push(new Uint8Array(88));
  specOf('/', spec.root, [...Object.entries(layer.fields), ['primChildren', ['tokenVector', layer.prims.map(p => p.name)]]]);
  const visit = (prims, above) => {
    for (const { name, type, specifier = 0, fields: own = {}, props = [], prims: inner = [] } of prims) {
      const path = above + '/' + name;
      specOf(path, spec.prim, [['specifier', ['specifier', specifier]], ...(type ? [['typeName', ['token', type]]] : []), ...Object.entries(own),
        ...(props.length ? [['properties', ['tokenVector', props.map(p => p.name)]]] : []), ...(inner.length ? [['primChildren', ['tokenVector', inner.map(p => p.name)]]] : [])]);
      for (const prop of props) {
        const at = path + '.' + prop.name, common = [['custom', ['bool', Boolean(prop.custom)]]];
        if (prop.targets) {
          specOf(at, spec.relationship, [['variability', ['variability', 1]], ...common, ['targetPaths', ['pathListOp', prop.targets]]]);
          continue;
        }
        specOf(at, spec.attribute, [['typeName', ['token', prop.type]], ...common, ...(prop.uniform ? [['variability', ['variability', 1]]] : []), ...(prop.value !== undefined ? [['default', [prop.store ?? prop.type, prop.value]]] : []),
          ...(prop.samples ? [['timeSamples', ['timeSamples', prop.store ?? prop.type, prop.samples]]] : []), ...(prop.connect ? [['connectionPaths', ['pathListOp', [prop.connect]]]] : []), ...Object.entries(prop.meta ?? {})]);
      }
      visit(inner, path);
    }
  };
  visit(layer.prims, '');
  if (paths.size > known) throw new RangeError('A target points nowhere: ' + [...paths.keys()].slice(known).join(', '));

  // The tree of paths in depth-first order, with the jump to the next sibling.
  const ids = [], elements = [], jumps = [];
  const descend = (path, name, property, inner, sibling) => {
    const at = ids.length;
    ids.push(pathOf(path));
    elements.push(property ? -token(name) : name === '' ? 0 : token(name));
    jumps.push(0);
    inner.forEach((item, i) => descend(item.path, item.name, item.property, item.inner, i < inner.length - 1));
    jumps[at] = inner.length ? sibling ? ids.length - at : -1 : sibling ? 0 : -2;
  };
  const tree = ({ name, props = [], prims = [] }, above) => {
    const path = above + '/' + name;
    return { path, name, inner: [...prims.map(p => tree(p, path)), ...props.map(p => ({ path: path + '.' + p.name, name: p.name, property: true, inner: [] }))] };
  };
  descend('/', '', false, layer.prims.map(p => tree(p, '')), false);

  const sections = [], section = (name, ...parts) => {
    align(8);
    const start = end;
    parts.forEach(push);
    sections.push([name, start, end - start]);
  };
  const packed = values => { const bytes = packIntegers(values); return join([u64(bytes.length), bytes]); };
  const names = text.encode([...tokens.keys()].join('\0') + '\0'), small = squeeze(names), reps = squeeze(raw(BigUint64Array.from(fieldList, f => f[1])));
  section('TOKENS', u64(tokens.size, names.length, small.length), small);
  section('STRINGS', u64(strings.size), raw(Uint32Array.from(strings.keys())));
  section('FIELDS', u64(fieldList.length), packed(fieldList.map(f => f[0])), u64(reps.length), reps);
  section('FIELDSETS', u64(setList.length), packed(setList));
  section('PATHS', u64(paths.size, ids.length), packed(ids), packed(elements), packed(jumps));
  section('SPECS', u64(specs.length), ...[0, 1, 2].map(k => packed(specs.map(s => s[k]))));
  align(8);
  const contents = end;
  push(u64(sections.length));
  for (const [name, start, size] of sections) {
    const label = new Uint8Array(16);
    label.set(text.encode(name));
    push(join([label, u64(start, size)]));
  }
  const out = join(chunks);
  out.set(text.encode('PXR-USDC'));
  out.set([0, 8, 0], 8);
  out.set(u64(contents), 16);
  return out;
}
