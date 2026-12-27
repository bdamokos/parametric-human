// The binary half of a GLB: accessors, sparse targets and meshopt compression.
import { join } from './png.mjs';

export const kinds = new Map([[Float32Array, 5126], [Uint32Array, 5125], [Uint16Array, 5123], [Int16Array, 5122], [Uint8Array, 5121], [Int8Array, 5120]]);
export const types = { 1: 'SCALAR', 2: 'VEC2', 3: 'VEC3', 4: 'VEC4', 16: 'MAT4' };
const raw = array => new Uint8Array(array.buffer, array.byteOffset, array.byteLength);

function limits(array, size) {
  const min = Array(size).fill(Infinity), max = Array(size).fill(-Infinity);
  for (let i = 0; i < array.length; i++) {
    const v = array[i], k = i % size;
    if (v < min[k]) min[k] = v;
    if (v > max[k]) max[k] = v;
  }
  return { min, max };
}

// Filters of EXT_meshopt_compression, by what the numbers are.
function squeeze(encoder, array, size, use) {
  const count = array.length / size;
  if (use === 'position' || use === 'uv' || use === 'delta' || use === 'time') {
    return { filter: 'EXPONENTIAL', stride: 4 * size, data: encoder.encodeFilterExp(array, count, 4 * size, use === 'delta' ? 12 : 15), array };
  }
  if (use === 'normal' || use === 'rotation') {
    const four = new Float32Array(4 * count);
    for (let i = 0; i < count; i++) for (let k = 0; k < 4; k++) four[4 * i + k] = size === 4 ? array[4 * i + k] : k < 3 ? array[3 * i + k] : 0;
    const data = use === 'normal' ? encoder.encodeFilterOct(four, count, 8, 12) : encoder.encodeFilterQuat(four, count, 8, 14);
    return { filter: use === 'normal' ? 'OCTAHEDRAL' : 'QUATERNION', stride: 8, data, array: new Int16Array(4 * count), normalized: true };
  }
  return { filter: 'NONE', stride: array.BYTES_PER_ELEMENT * size, data: raw(array), array };
}

// Collects the binary half of the file and the accessors that point into it.
// With `exact`, compression gives back the same numbers and the same order of indices.
export function store(encoder, { exact = false } = {}) {
  const json = { accessors: [], bufferViews: [] }, chunks = [];
  let end = 0, fallback = 0, quantized = false;
  function append(bytes) {
    const at = end, pad = -bytes.length & 3;
    chunks.push(bytes, new Uint8Array(pad));
    end += bytes.length + pad;
    return at;
  }
  function view(array, size, { use, target } = {}) {
    if (!encoder || !use) return [json.bufferViews.push({ buffer: 0, byteOffset: append(raw(array)), byteLength: array.byteLength, ...(target && { target }) }) - 1, array];
    const index = use === 'index', { filter, stride, data, array: seen, normalized } = index ? { filter: 'NONE', stride: array.BYTES_PER_ELEMENT, data: raw(array), array } : squeeze(encoder, array, size, exact ? 'raw' : use);
    const count = array.length / size, mode = !index ? 'ATTRIBUTES' : exact ? 'INDICES' : 'TRIANGLES', packed = encoder.encodeGltfBuffer(data, count, stride, mode);
    const entry = { buffer: 1, byteOffset: fallback, byteLength: count * stride, ...(target && { target }), ...(target === 34962 && { byteStride: stride }),
      extensions: { EXT_meshopt_compression: { buffer: 0, byteOffset: append(packed), byteLength: packed.length, byteStride: stride, count, mode, ...(filter !== 'NONE' && { filter }) } } };
    fallback += count * stride + 3 & ~3;
    if (normalized && use === 'normal') quantized = true;
    return [json.bufferViews.push(entry) - 1, seen, normalized];
  }
  function accessor(array, size, { bounds, normalized, ...options } = {}) {
    const [bufferView, seen, turned] = view(array, size, options), scale = bounds && limits(array, size);
    return json.accessors.push({ bufferView, componentType: kinds.get(seen.constructor), count: array.length / size, type: types[size],
      ...((normalized || turned) && { normalized: true }), ...scale }) - 1;
  }
  // Only the vertices that move, which for a blink are few.
  function sparse(array, size, { bounds, use } = {}) {
    const ids = [], count = array.length / size;
    for (let i = 0; i < count; i++) for (let k = 0; k < size; k++) if (Math.abs(array[i * size + k]) > 2e-6) { ids.push(i); break; }
    if (ids.length > .7 * count) return accessor(array, size, { bounds, use: use && 'delta', target: 34962 });
    const base = { componentType: 5126, count, type: types[size], ...(bounds && limits(array, size)) };
    if (ids.length) {
      const values = new Float32Array(ids.length * size);
      ids.forEach((i, at) => values.set(array.subarray(i * size, (i + 1) * size), at * size));
      const indices = count > 65535 ? Uint32Array.from(ids) : Uint16Array.from(ids);
      base.sparse = { count: ids.length, indices: { bufferView: view(indices, 1, { use: exact && use && 'index' })[0], componentType: kinds.get(indices.constructor) }, values: { bufferView: view(values, size, { use: use && 'delta' })[0] } };
    }
    return json.accessors.push(base) - 1;
  }
  return { json, append, accessor, sparse, view, size: () => end, finish: () => ({ bytes: join(chunks), fallback, quantized }) };
}

// The extension of a texture for each kind of image.
export const encodings = { 'image/png': null, 'image/jpeg': null, 'image/webp': 'EXT_texture_webp', 'image/ktx2': 'KHR_texture_basisu' };

// Put the JSON and the binary half into one file.
export function container(gltf, bytes) {
  const text = new TextEncoder().encode(JSON.stringify(gltf)), space = new Uint8Array(-text.length & 3).fill(32), head = new Uint32Array(5), size = text.length + space.length;
  head.set([0x46546c67, 2, 28 + size + bytes.length, size, 0x4e4f534a]);
  return join([raw(head), text, space, raw(Uint32Array.of(bytes.length, 0x004e4942)), bytes]);
}
