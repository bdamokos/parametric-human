// Binary glTF 2.0 with skin, morph targets, clips and the Khronos material
// extensions that match what the figure uses.
// https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html
import { Matrix4 } from 'three';
import { encodePNG, join } from './png.mjs';
import { checkClips, fileTracks } from './clips.mjs';
import { standardSurfaces } from './surfaces.mjs';

const kinds = new Map([[Float32Array, 5126], [Uint32Array, 5125], [Uint16Array, 5123], [Int16Array, 5122], [Uint8Array, 5121], [Int8Array, 5120]]);
const types = { 1: 'SCALAR', 2: 'VEC2', 3: 'VEC3', 4: 'VEC4', 16: 'MAT4' };
const wraps = { clamp: 33071, mirror: 33648, repeat: 10497 };
const raw = array => new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
const near = (a, b, e = 1e-6) => a.every((v, i) => Math.abs(v - b[i]) < e);
const round = v => Number(v.toPrecision(7));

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
function store(encoder) {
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
    const index = use === 'index', { filter, stride, data, array: seen, normalized } = index ? { filter: 'NONE', stride: array.BYTES_PER_ELEMENT, data: raw(array), array } : squeeze(encoder, array, size, use);
    const count = array.length / size, mode = index ? 'TRIANGLES' : 'ATTRIBUTES', packed = encoder.encodeGltfBuffer(data, count, stride, mode);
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
      base.sparse = { count: ids.length, indices: { bufferView: view(indices, 1)[0], componentType: kinds.get(indices.constructor) }, values: { bufferView: view(values, size, { use: use && 'delta' })[0] } };
    }
    return json.accessors.push(base) - 1;
  }
  return { json, append, accessor, sparse, view, finish: () => ({ bytes: join(chunks), fallback, quantized }) };
}

function describeMaterial(m, texture, uvs) {
  const ref = (input, extra) => {
    const set = uvs(input.uv), info = { index: texture(input), ...(set && { texCoord: set }), ...extra };
    if (input.transform) {
      const [a, b, x, c, d, y] = input.transform, scale = [Math.hypot(a, c), Math.hypot(b, d)];
      info.extensions = { KHR_texture_transform: { offset: [x, y], scale, rotation: Math.atan2(b / (scale[1] || 1), a / (scale[0] || 1)) } };
    }
    return info;
  };
  const color = [...m.color.map(v => Math.min(1, v)), m.opacity], out = { name: m.name, pbrMetallicRoughness: {} }, pbr = out.pbrMetallicRoughness, ext = {};
  if (color.some(v => v !== 1)) pbr.baseColorFactor = color.map(round);
  if (m.colorImage) pbr.baseColorTexture = ref(m.colorImage);
  if (m.metalness !== 1) pbr.metallicFactor = round(m.metalness);
  if (m.roughness !== 1) pbr.roughnessFactor = round(m.roughness);
  if (m.surfaceImage) pbr.metallicRoughnessTexture = ref(m.surfaceImage);
  if (m.normalImage) out.normalTexture = ref(m.normalImage, m.normalScale !== 1 && { scale: round(m.normalScale) });
  if (m.emissionImage) out.emissiveTexture = ref(m.emissionImage);
  if (Math.max(...m.emission)) {
    const most = Math.max(1, ...m.emission), strength = m.emissionStrength * most;
    out.emissiveFactor = m.emission.map(v => round(v / most * Math.min(1, strength)));
    if (strength > 1) ext.KHR_materials_emissive_strength = { emissiveStrength: round(strength) };
  }
  if (m.alpha.mode !== 'opaque') out.alphaMode = m.alpha.mode.toUpperCase();
  if (m.alpha.mode === 'mask') out.alphaCutoff = m.alpha.cutoff;
  if (m.double_sided) out.doubleSided = true;
  if (m.ior !== 1.5) ext.KHR_materials_ior = { ior: round(m.ior) };
  if (m.specular !== 1 || m.specularColor.some(v => v !== 1)) {
    ext.KHR_materials_specular = { ...(m.specular !== 1 && { specularFactor: round(m.specular) }), ...(m.specularColor.some(v => v !== 1) && { specularColorFactor: m.specularColor.map(round) }) };
  }
  if (m.clearcoat) ext.KHR_materials_clearcoat = { clearcoatFactor: round(m.clearcoat), ...(m.coatImage && { clearcoatTexture: ref(m.coatImage) }), clearcoatRoughnessFactor: round(m.clearcoatRoughness) };
  if (m.sheen) ext.KHR_materials_sheen = { sheenColorFactor: m.sheenColor.map(v => round(v * m.sheen)), sheenRoughnessFactor: round(m.sheenRoughness) };
  if (m.transmission) {
    ext.KHR_materials_transmission = { transmissionFactor: round(m.transmission) };
    if (m.attenuationDistance) ext.KHR_materials_volume = { thicknessFactor: .002, attenuationDistance: round(m.attenuationDistance), attenuationColor: m.attenuationColor.map(round) };
  }
  if (m.anisotropy) ext.KHR_materials_anisotropy = { anisotropyStrength: round(m.anisotropy) };
  if (m.iridescence) ext.KHR_materials_iridescence = { iridescenceFactor: round(m.iridescence), iridescenceIor: round(m.iridescenceIor), iridescenceThicknessMaximum: round(m.iridescenceThickness) };
  if (Object.keys(ext).length) out.extensions = ext;
  return out;
}

const encodings = { 'image/png': null, 'image/jpeg': null, 'image/webp': 'EXT_texture_webp', 'image/ktx2': 'KHR_texture_basisu' };

/**
 * Write a rig from rigFigure as a GLB, with clips from bakeClip.
 *
 * `encodeImage({ name, width, height, channels, data, use })` can return
 * `{ mimeType, bytes }` in PNG, JPEG, WebP or KTX2. `meshopt` takes the
 * MeshoptEncoder of the `meshoptimizer` package and compresses geometry and
 * clips. `extend(gltf, where)` can add to the JSON before it is written.
 */
export async function writeGLB(rig, { clips = [], encodeImage, meshopt, extend, copyright } = {}) {
  checkClips(rig, clips);
  await meshopt?.ready;
  const { pieces, materials, images } = standardSurfaces(rig), data = store(meshopt), required = new Set();
  const gltf = { asset: { version: '2.0', generator: 'parametric-human', ...(copyright && { copyright }) }, scene: 0, scenes: [{ name: rig.name, nodes: [] }], nodes: [], meshes: [], materials: [], ...data.json };

  gltf.images = await Promise.all(images.map(async image => ({ image, ...(await encodeImage?.(image) ?? { mimeType: 'image/png', bytes: await encodePNG(image) }) })));
  gltf.samplers = [];
  gltf.textures = [];
  const encoded = gltf.images.map(({ mimeType }) => mimeType);
  gltf.images = gltf.images.map(({ image, mimeType, bytes }) => {
    if (!(mimeType in encodings)) throw new TypeError('Cannot put ' + mimeType + ' into a GLB');
    if (encodings[mimeType]) required.add(encodings[mimeType]);
    return { name: image.name, mimeType, bufferView: data.view(bytes, 1)[0] };
  });
  const listed = (list, entry) => {
    const text = JSON.stringify(entry), at = list.findIndex(e => JSON.stringify(e) === text);
    return at < 0 ? list.push(entry) - 1 : at;
  };
  const texture = ({ image, wrap }) => {
    const sampler = listed(gltf.samplers, { magFilter: 9729, minFilter: 9987, wrapS: wraps[wrap[0]], wrapT: wraps[wrap[1]] }), extension = encodings[encoded[image]];
    return listed(gltf.textures, extension ? { sampler, extensions: { [extension]: { source: image } } } : { sampler, source: image });
  };

  // Joints first, so a joint's node has the joint's index.
  const inverse = rig.joints.map(({ bind }) => new Matrix4().fromArray(bind).invert());
  for (const [i, { name, parent }] of rig.joints.entries()) {
    const { translation, rotation } = rig.pose[i];
    gltf.nodes.push({ name, translation: translation.map(round), rotation: near(rotation, [0, 0, 0, 1], 1e-9) ? undefined : rotation });
    if (parent < 0) gltf.scenes[0].nodes.push(i);
    else (gltf.nodes[parent].children ??= []).push(i);
  }
  const binds = new Float32Array(inverse.flatMap(m => m.elements));
  // The last row of an affine matrix, exactly.
  for (let i = 0; i < binds.length; i += 16) [binds[i + 3], binds[i + 7], binds[i + 11], binds[i + 15]] = [0, 0, 0, 1];
  gltf.skins = [{ name: rig.name, inverseBindMatrices: data.accessor(binds, 16), joints: rig.joints.map((_, i) => i), skeleton: rig.joints.findIndex(j => j.parent < 0) }];

  const morphNodes = [], partNodes = new Map(), uvOrder = new Map(), attribute = 34962, elements = 34963;
  for (const { part, primitives } of pieces) {
    const count = part.position.length / 3, own = part.joint === undefined ? null : inverse[part.joint], use = kind => meshopt && kind;
    const moved = (values, direction) => {
      if (!own) return values;
      const e = own.elements, out = new Float32Array(values.length);
      for (let i = 0; i < values.length; i += 3) for (let k = 0; k < 3; k++) out[i + k] = e[k] * values[i] + e[k + 4] * values[i + 1] + e[k + 8] * values[i + 2] + (direction ? 0 : e[k + 12]);
      return out;
    };
    const attributes = { POSITION: data.accessor(moved(part.position), 3, { bounds: true, target: attribute, use: use('position') }), NORMAL: data.accessor(moved(part.normal, true), 3, { target: attribute, use: use('normal') }) };
    const needed = [...new Set(primitives.flatMap(({ material }) => ['colorImage', 'surfaceImage', 'normalImage', 'emissionImage'].map(key => materials[material][key]?.uv).filter(set => set !== undefined)))].sort();
    needed.forEach((set, i) => { attributes['TEXCOORD_' + i] = data.accessor(part.uv[set], 2, { target: attribute, use: use('uv') }); });
    if (part.color) {
      const { size, data: values } = part.color, colors = new Uint16Array(4 * count).fill(65535);
      for (let i = 0; i < count; i++) for (let k = 0; k < size; k++) colors[4 * i + k] = Math.round(65535 * Math.max(0, Math.min(1, values[i * size + k])));
      attributes.COLOR_0 = data.accessor(colors, 4, { normalized: true, target: attribute, use: use('raw') });
    }
    if (part.skin) {
      const { joints, weights, size } = part.skin;
      for (let set = 0; 4 * set < size; set++) {
        const ids = new (rig.joints.length > 256 ? Uint16Array : Uint8Array)(4 * count), shares = new Uint16Array(4 * count);
        for (let i = 0; i < count; i++) for (let k = 0; k < 4 && 4 * set + k < size; k++) {
          shares[4 * i + k] = Math.round(65535 * weights[i * size + 4 * set + k]);
          if (shares[4 * i + k]) ids[4 * i + k] = joints[i * size + 4 * set + k];
        }
        // Rounded shares still have to add up to one.
        if (size <= 4) for (let i = 0; i < count; i++) {
          const four = shares.subarray(4 * i, 4 * i + 4);
          four[four.indexOf(Math.max(...four))] += 65535 - four[0] - four[1] - four[2] - four[3];
        }
        attributes['JOINTS_' + set] = data.accessor(ids, 4, { target: attribute, use: use('raw') });
        attributes['WEIGHTS_' + set] = data.accessor(shares, 4, { normalized: true, target: attribute, use: use('raw') });
      }
    }
    const targets = part.morphs.map(({ position, normal }) => ({ POSITION: data.sparse(moved(position, true), 3, { bounds: true, use: use('delta') }), ...(normal && { NORMAL: data.sparse(moved(normal, true), 3, { use: use('delta') }) }) }));
    // glTF wants the same attributes in every target of a mesh.
    if (targets.some(t => t.NORMAL !== undefined)) for (const t of targets) t.NORMAL ??= data.sparse(new Float32Array(3 * count), 3);
    const mesh = { name: part.name, primitives: primitives.map(({ index, material }) => {
      const key = material + '|' + needed.join();
      if (!uvOrder.has(key)) uvOrder.set(key, gltf.materials.push(describeMaterial(materials[material], texture, set => needed.indexOf(set))) - 1);
      const ids = count > 65535 ? Uint32Array.from(index) : Uint16Array.from(index);
      return { attributes, indices: data.accessor(ids, 1, { target: elements, use: use('index') }), material: uvOrder.get(key), ...(targets.length && { targets }) };
    }) };
    if (targets.length) Object.assign(mesh, { weights: part.morphs.map(({ name }) => rig.weights[name] ?? 0), extras: { targetNames: part.morphs.map(({ name }) => name) } });
    const node = gltf.nodes.push({ name: part.name, mesh: gltf.meshes.push(mesh) - 1, ...(!own && { skin: 0 }) }) - 1;
    partNodes.set(part.name, node);
    if (own) (gltf.nodes[part.joint].children ??= []).push(node);
    else gltf.scenes[0].nodes.push(node);
    if (targets.length) morphNodes.push({ node, names: part.morphs.map(({ name }) => name) });
  }

  const keyed = fileTracks(rig, clips);
  if (clips.length) gltf.animations = clips.map((clip, i) => {
    const samplers = [], channels = [], clocks = new Map();
    const add = (node, path, { times, values }, size, use) => {
      const key = times.join();
      if (!clocks.has(key)) clocks.set(key, data.accessor(Float32Array.from(times), 1, { bounds: true, use: meshopt && 'time' }));
      channels.push({ target: { node, path }, sampler: samplers.push({ input: clocks.get(key), output: data.accessor(Float32Array.from(values), size, { use: meshopt && use }), interpolation: 'LINEAR' }) - 1 });
    };
    const { tracks, weights: faces } = keyed[i];
    for (const { joint, part, path, ...track } of tracks) add(part ? partNodes.get(part) : joint, path, track, path === 'rotation' ? 4 : 3, path === 'rotation' ? 'rotation' : 'position');
    const weights = new Map(faces.map(track => [track.name, track]));
    for (const { node, names } of morphNodes) {
      const active = names.map(name => weights.get(name));
      if (!active.some(Boolean)) continue;
      const times = [...new Set(active.flatMap(track => track?.times ?? []))].sort((a, b) => a - b);
      add(node, 'weights', { times, values: times.flatMap(t => active.map((track, k) => (track ? sampleTrack(track, t) : rig.weights[names[k]] ?? 0))) }, 1, 'raw');
    }
    return { name: clip.name, channels, samplers, extras: { loop: Boolean(clip.loop), ...clip.extras } };
  });

  // Adds a track of plain values to clip `k`.
  function animate(k, node, path, times, values, size) {
    const { channels, samplers } = gltf.animations[k];
    channels.push({ target: { node, path }, sampler: samplers.push({ input: data.accessor(Float32Array.from(times), 1, { bounds: true }), output: data.accessor(values, size), interpolation: 'LINEAR' }) - 1 });
  }
  extend?.(gltf, { morphNodes, animate });
  const { bytes, fallback, quantized } = data.finish();
  gltf.buffers = [{ byteLength: bytes.length }];
  if (meshopt) {
    gltf.buffers.push({ byteLength: fallback, extensions: { EXT_meshopt_compression: { fallback: true } } });
    required.add('EXT_meshopt_compression');
    if (quantized) required.add('KHR_mesh_quantization');
  }
  const found = new Set(required), look = value => {
    if (Array.isArray(value)) value.forEach(look);
    else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) {
      if (k === 'extensions') Object.keys(v).forEach(name => found.add(name));
      if (k !== 'extras') look(v);
    }
  };
  look(gltf);
  if (found.size) gltf.extensionsUsed = [...found].sort();
  if (required.size) gltf.extensionsRequired = [...required].sort();
  for (const key of ['images', 'samplers', 'textures', 'materials', 'meshes']) if (!gltf[key].length) delete gltf[key];

  const text = new TextEncoder().encode(JSON.stringify(gltf)), space = new Uint8Array(-text.length & 3).fill(32), head = new Uint32Array(5), size = text.length + space.length;
  head.set([0x46546c67, 2, 28 + size + bytes.length, size, 0x4e4f534a]);
  return join([raw(head), text, space, raw(Uint32Array.of(bytes.length, 0x004e4942)), bytes]);
}

function sampleTrack({ times, values }, t) {
  let k = 0;
  while (k < times.length - 1 && times[k + 1] < t) k++;
  if (t <= times[0] || times.length < 2) return values[0];
  const next = Math.min(times.length - 1, k + 1), u = Math.min(1, (t - times[k]) / (times[next] - times[k] || 1));
  return values[k] + u * (values[next] - values[k]);
}
