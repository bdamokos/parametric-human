// OpenUSD: a SkelRoot with a skeleton, blend shapes, clips as SkelAnimations
// and preview materials, in one .usdz package.
// https://openusd.org/release/api/_usd_skel__schemas.html
import { Matrix4, Quaternion, Vector3 } from 'three';
import { checkClips } from './clips.mjs';
import { writeCrate } from './crate.mjs';
import { crc32, encodePNG, join } from './png.mjs';
import { standardSurfaces } from './surfaces.mjs';
import { worldPose } from './walk.mjs';

const text = new TextEncoder();
const valid = name => name.replace(/[^A-Za-z0-9_]/g, '_').replace(/^(?=\d)/, '_') || '_';
const one = 0x3c00;

function naming() {
  const used = new Set();
  return name => {
    const base = valid(name);
    let own = base;
    for (let n = 2; used.has(own.toLowerCase()); n++) own = base + '_' + n;
    used.add(own.toLowerCase());
    return own;
  };
}

// Files side by side without compression, each starting at a multiple of 64.
export function packUSDZ(files) {
  const chunks = [], directory = [];
  let end = 0;
  const push = bytes => { chunks.push(bytes); end += bytes.length; };
  for (const [name, data] of files) {
    const label = text.encode(name), crc = crc32(data), offset = end, pad = -(end + 34 + label.length) & 63, extra = new Uint8Array(4 + pad), head = new Uint8Array(30), view = new DataView(head.buffer);
    new DataView(extra.buffer).setUint32(0, pad << 16 | 0x1986, true);
    // Stored, 1 January 1980, no flags.
    const common = at => { view.setUint16(at, 10, true); view.setUint16(at + 8, 33, true); view.setUint32(at + 10, crc, true); view.setUint32(at + 14, data.length, true); view.setUint32(at + 18, data.length, true); view.setUint16(at + 22, label.length, true); };
    view.setUint32(0, 0x04034b50, true);
    common(4);
    view.setUint16(28, extra.length, true);
    push(join([head, label, extra]));
    push(data);
    const entry = new Uint8Array(46), list = new DataView(entry.buffer);
    list.setUint32(0, 0x02014b50, true);
    list.setUint16(4, 10, true);
    entry.set(head.subarray(4, 28), 6);
    list.setUint32(42, offset, true);
    directory.push(join([entry, label]));
  }
  const start = end, tail = new Uint8Array(22), view = new DataView(tail.buffer);
  directory.forEach(push);
  view.setUint32(0, 0x06054b50, true);
  view.setUint16(8, files.length, true);
  view.setUint16(10, files.length, true);
  view.setUint32(12, end - start, true);
  view.setUint32(16, start, true);
  push(tail);
  return join(chunks);
}

// The preview surface can't multiply a texture by vertex colours. Sort the
// triangles into a few shades, each with a factor of its own.
function shadesOf(part, index, limit) {
  const { size, data } = part.color, count = index.length / 3, tone = new Float32Array(3 * count);
  for (let t = 0; t < count; t++) for (let k = 0; k < 3; k++) {
    for (let c = 0; c < 3; c++) tone[3 * t + c] += Math.sqrt(data[index[3 * t + k] * size + c]) / 3;
  }
  // Halve the widest group until there are enough.
  const groups = [Uint32Array.from({ length: count }, (_, t) => t)], range = group => {
    const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
    for (const t of group) for (let c = 0; c < 3; c++) { low[c] = Math.min(low[c], tone[3 * t + c]); high[c] = Math.max(high[c], tone[3 * t + c]); }
    const spans = high.map((v, c) => v - low[c]), axis = spans.indexOf(Math.max(...spans));
    return { span: spans[axis], axis, middle: (high[axis] + low[axis]) / 2 };
  };
  const ranges = [range(groups[0])];
  while (groups.length < limit) {
    const widest = ranges.reduce((best, r, i) => (r.span > ranges[best].span ? i : best), 0), { span, axis, middle } = ranges[widest];
    if (span < .03) break;
    const halves = [groups[widest].filter(t => tone[3 * t + axis] <= middle), groups[widest].filter(t => tone[3 * t + axis] > middle)];
    groups.splice(widest, 1, ...halves);
    ranges.splice(widest, 1, ...halves.map(range));
  }
  return groups.map(group => {
    const mean = [0, 0, 0];
    for (const t of group) for (let c = 0; c < 3; c++) mean[c] += tone[3 * t + c] ** 2 / group.length;
    return { faces: [...group], tint: mean.map(v => Math.round(1e3 * v) / 1e3) };
  });
}

function previewMaterial(name, m, tint, file, root) {
  const at = root + '/' + name, prims = [], readers = new Map();
  const reader = ({ uv, transform }) => {
    const key = JSON.stringify([uv, transform]);
    if (!readers.has(key)) {
      const st = 'uv' + (readers.size || '');
      prims.push({ name: st, type: 'Shader', props: [{ name: 'info:id', type: 'token', uniform: true, value: 'UsdPrimvarReader_float2' }, { name: 'inputs:varname', type: 'string', value: uv ? 'st' + uv : 'st' }, { name: 'outputs:result', type: 'float2' }] });
      let from = at + '/' + st + '.outputs:result';
      if (transform) {
        // The image is the other way up here, so the turn and the shift are too.
        const [a, b, x, c, d, y] = transform, scale = [Math.hypot(a, c), Math.hypot(b, d)], turn = -Math.atan2(b / (scale[1] || 1), a / (scale[0] || 1)), up = [x + b, 1 - y - d];
        prims.push({ name: st + '_place', type: 'Shader', props: [{ name: 'info:id', type: 'token', uniform: true, value: 'UsdTransform2d' }, { name: 'inputs:in', type: 'float2', connect: from },
          { name: 'inputs:rotation', type: 'float', value: -turn * 180 / Math.PI }, { name: 'inputs:scale', type: 'float2', value: scale }, { name: 'inputs:translation', type: 'float2', value: up }, { name: 'outputs:result', type: 'float2' }] });
        from = at + '/' + st + '_place.outputs:result';
      }
      readers.set(key, from);
    }
    return readers.get(key);
  };
  const image = (id, input, { srgb, scale, bias, outputs }) => {
    prims.push({ name: id, type: 'Shader', props: [{ name: 'info:id', type: 'token', uniform: true, value: 'UsdUVTexture' }, { name: 'inputs:file', type: 'asset', value: file(input.image) }, { name: 'inputs:st', type: 'float2', connect: reader(input) },
      ...['wrapS', 'wrapT'].map((n, i) => ({ name: 'inputs:' + n, type: 'token', value: input.wrap[i] })), { name: 'inputs:sourceColorSpace', type: 'token', value: srgb ? 'sRGB' : 'raw' },
      ...(scale ? [{ name: 'inputs:scale', type: 'float4', value: scale }] : []), ...(bias ? [{ name: 'inputs:bias', type: 'float4', value: bias }] : []),
      ...outputs.map(o => ({ name: 'outputs:' + o, type: o === 'rgb' ? 'float3' : 'float' }))] });
    return o => at + '/' + id + '.outputs:' + o;
  };
  const color = m.color.map((v, i) => v * tint[i]), glass = m.transmission, inputs = [];
  const plain = (n, type, v) => inputs.push({ name: 'inputs:' + n, type, value: v }), linked = (n, type, connect, v) => inputs.push({ name: 'inputs:' + n, type, connect, ...(v !== undefined && { value: v }) });
  // Clear parts keep their reflections and let the rest through.
  const see = m.alpha.mode !== 'opaque', clear = glass ? Math.max(.02, 1 - glass) : 1;
  if (m.colorImage) {
    const out = image('color', m.colorImage, { srgb: true, scale: [...color, m.opacity * clear], outputs: see ? ['rgb', 'a'] : ['rgb'] });
    linked('diffuseColor', 'color3f', out('rgb'));
    if (see) linked('opacity', 'float', out('a'));
  } else {
    plain('diffuseColor', 'color3f', color);
  }
  if ((see || glass) && !(see && m.colorImage)) plain('opacity', 'float', m.opacity * clear);
  if (m.alpha.mode === 'mask') plain('opacityThreshold', 'float', m.alpha.cutoff);
  if (m.surfaceImage) {
    const out = image('surface_map', m.surfaceImage, { scale: [m.coatImage ? m.clearcoat : 1, m.roughness, m.metalness, 1], outputs: m.coatImage ? ['r', 'g', 'b'] : ['g', 'b'] });
    if (m.coatImage) linked('clearcoat', 'float', out('r'));
    linked('roughness', 'float', out('g'));
    if (m.metalness) linked('metallic', 'float', out('b'));
    else plain('metallic', 'float', 0);
  } else {
    plain('roughness', 'float', m.roughness);
    plain('metallic', 'float', m.metalness);
  }
  if (m.normalImage) {
    const k = 2 * m.normalScale;
    linked('normal', 'normal3f', image('relief', m.normalImage, { scale: [k, k, 2, 1], bias: [-m.normalScale, -m.normalScale, -1, 0], outputs: ['rgb'] })('rgb'));
  }
  if (Math.max(...m.emission)) {
    const light = m.emission.map(v => v * m.emissionStrength);
    if (m.emissionImage) linked('emissiveColor', 'color3f', image('light', m.emissionImage, { srgb: true, scale: [...light, 1], outputs: ['rgb'] })('rgb'));
    else plain('emissiveColor', 'color3f', light);
  }
  plain('ior', 'float', m.ior);
  if (m.clearcoat) {
    if (!m.coatImage) plain('clearcoat', 'float', m.clearcoat);
    plain('clearcoatRoughness', 'float', m.clearcoatRoughness);
  }
  prims.unshift({ name: 'preview', type: 'Shader', props: [{ name: 'info:id', type: 'token', uniform: true, value: 'UsdPreviewSurface' }, ...inputs, { name: 'outputs:surface', type: 'token' }] });
  return { name, type: 'Material', props: [{ name: 'outputs:surface', type: 'token', connect: at + '/preview.outputs:surface' }], prims };
}

function bounds(points) {
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < points.length; i++) { low[i % 3] = Math.min(low[i % 3], points[i]); high[i % 3] = Math.max(high[i % 3], points[i]); }
  return Float32Array.of(...low, ...high);
}

/**
 * Write a rig from rigFigure as a .usdz package. All `clips` are stored; the
 * stage plays the one named `play`, by default the first. `shades` is how many
 * tones a part with vertex colours keeps in the preview material. The exact
 * colours are in `primvars:displayColor`. `encodeImage` can return JPEG or PNG
 * as for writeGLB.
 */
export async function writeUSDZ(rig, { clips = [], play = clips[0]?.name, shades = 6, encodeImage } = {}) {
  const { pieces, materials, images } = standardSurfaces(rig), top = valid(rig.name), root = '/' + top, files = [], fps = clips.find(c => c.name === play)?.fps ?? 30;
  checkClips(rig, clips);
  if (clips.length && !clips.some(c => c.name === play)) throw new RangeError('No clip named ' + play);
  // A stage has one clock.
  if (clips.some(c => c.fps !== fps)) throw new RangeError('Clips in one USDZ need one frame rate, not ' + [...new Set(clips.map(c => c.fps))].join(' and '));
  const encoded = await Promise.all(images.map(async image => await encodeImage?.(image) ?? { mimeType: 'image/png', bytes: await encodePNG(image) })), label = naming();
  const paths = encoded.map(({ mimeType, bytes }, i) => {
    const kind = { 'image/png': '.png', 'image/jpeg': '.jpg' }[mimeType];
    if (!kind) throw new TypeError('A USDZ package holds PNG or JPEG, not ' + mimeType);
    const path = 'textures/' + label(images[i].name) + kind;
    files.push([path, bytes]);
    return path;
  });

  // What moves on its joint, such as a phone in the hand, gets its own joint.
  const joints = rig.joints.map(j => ({ ...j })), poses = [...rig.pose], extra = new Map();
  for (const { part } of clips.flatMap(clip => clip.movers)) {
    if (extra.has(part)) continue;
    const parent = rig.parts.find(p => p.name === part).joint;
    extra.set(part, joints.push({ name: part, parent, bind: rig.joints[parent].bind }) - 1);
    poses.push({ translation: [0, 0, 0], rotation: [0, 0, 0, 1] });
  }
  const chain = [], call = naming();
  for (const { name, parent } of joints) chain.push((parent < 0 ? '' : chain[parent] + '/') + call(name));
  const local = poses.flatMap(({ translation, rotation }) => new Matrix4().compose(new Vector3().fromArray(translation), new Quaternion().fromArray(rotation), new Vector3(1, 1, 1)).elements);
  const morphs = [...new Set(rig.parts.flatMap(part => part.morphs.map(m => m.name)))], shape = valid, n = rig.joints.length, still = new Uint16Array(3 * joints.length).fill(one);

  const animation = (name, times, rotationsAt, translationsAt, weightsAt) => ({ name, type: 'SkelAnimation', props: [
    { name: 'joints', type: 'token[]', uniform: true, value: chain },
    { name: 'rotations', type: 'quatf[]', samples: times.map((t, f) => [t, rotationsAt(f)]) }, { name: 'scales', type: 'half3[]', value: still }, { name: 'translations', type: 'float3[]', samples: times.map((t, f) => [t, translationsAt(f)]) },
    ...(morphs.length ? [{ name: 'blendShapes', type: 'token[]', uniform: true, value: morphs.map(shape) }, { name: 'blendShapeWeights', type: 'float[]', samples: times.map((t, f) => [t, weightsAt(f)]) }] : [])] });
  const taken = naming(), clipNames = clips.map(clip => taken(clip.name));
  const animations = clips.map((clip, k) => {
    const extras = [...extra.keys()].map(part => clip.movers.find(m => m.part === part));
    const gather = (own, key, size, rest) => f => {
      const out = new Float32Array(joints.length * size);
      out.set(own.subarray(f * n * size, (f + 1) * n * size));
      extras.forEach((mover, i) => out.set(mover ? mover[key].subarray(f * size, (f + 1) * size) : rest, (n + i) * size));
      return out;
    };
    return animation(clipNames[k], [...clip.times].map(t => t * clip.fps), gather(clip.rotations, 'rotations', 4, [0, 0, 0, 1]), gather(clip.translations, 'translations', 3, [0, 0, 0]),
      f => Float32Array.from(morphs, name => clip.weights[name]?.[f] ?? rig.weights[name] ?? 0));
  });
  // Without a clip the figure still holds its expression.
  if (!clips.length && Object.values(rig.weights).some(Boolean)) {
    clipNames.push('pose');
    animations.push(animation('pose', [0], () => Float32Array.from(poses.flatMap(p => p.rotation)), () => Float32Array.from(poses.flatMap(p => p.translation)), () => Float32Array.from(morphs, name => rig.weights[name] ?? 0)));
  }
  const bound = clips.length ? clipNames[clips.findIndex(c => c.name === play)] : clipNames[0];

  const looks = [], look = new Map(), lookName = naming(), meshName = naming();
  const materialFor = (id, tint = [1, 1, 1]) => {
    const key = id + ' ' + tint;
    if (!look.has(key)) {
      const name = lookName(materials[id].name);
      look.set(key, root + '/Materials/' + name);
      looks.push(previewMaterial(name, materials[id], tint, i => paths[i], root + '/Materials'));
    }
    return look.get(key);
  };
  const meshes = pieces.map(({ part, primitives }) => {
    const name = meshName(part.name), path = root + '/Geometry/' + name, count = part.position.length / 3, index = Int32Array.from(primitives.flatMap(p => [...p.index])), subsets = [];
    let from = 0;
    for (const { index: own, material } of primitives) {
      for (const { faces, tint } of part.color ? shadesOf(part, own, shades) : [{ faces: Array.from({ length: own.length / 3 }, (_, t) => t) }]) subsets.push({ faces: Int32Array.from(faces, t => t + from), path: materialFor(material, tint) });
      from += own.length / 3;
    }
    const sets = [...new Set(primitives.flatMap(({ material }) => ['colorImage', 'surfaceImage', 'normalImage', 'emissionImage'].map(key => materials[material][key]?.uv).filter(set => set !== undefined)))].sort();
    const rigid = extra.get(part.name) ?? part.joint, size = part.skin?.size ?? 1, vertex = { interpolation: ['token', 'vertex'] }, weighted = { ...vertex, elementSize: ['int', size] };
    const ordered = part.morphs.map(m => m.name), solid = primitives.every(({ material }) => !materials[material].double_sided);
    return { name, type: 'Mesh', fields: { apiSchemas: ['tokenListOp', ['SkelBindingAPI', 'MaterialBindingAPI']] }, props: [
      { name: 'points', type: 'point3f[]', value: part.position }, { name: 'normals', type: 'normal3f[]', value: part.normal, meta: vertex }, { name: 'extent', type: 'float3[]', value: bounds(part.position) },
      { name: 'faceVertexCounts', type: 'int[]', value: new Int32Array(index.length / 3).fill(3) }, { name: 'faceVertexIndices', type: 'int[]', value: index },
      { name: 'subdivisionScheme', type: 'token', uniform: true, value: 'none' }, { name: 'doubleSided', type: 'bool', uniform: true, value: !solid },
      ...sets.map(set => ({ name: 'primvars:' + (set ? 'st' + set : 'st'), type: 'texCoord2f[]', value: part.uv[set].map((v, i) => (i % 2 ? 1 - v : v)), meta: vertex })),
      ...(part.color ? [{ name: 'primvars:displayColor', type: 'color3f[]', value: part.color.size === 3 ? part.color.data : part.color.data.filter((_, i) => i % 4 < 3), meta: vertex }] : []),
      { name: 'primvars:skel:jointIndices', type: 'int[]', value: part.skin ? Int32Array.from(part.skin.joints) : new Int32Array(count).fill(rigid), meta: weighted },
      { name: 'primvars:skel:jointWeights', type: 'float[]', value: part.skin ? part.skin.weights : new Float32Array(count).fill(1), meta: weighted },
      { name: 'primvars:skel:geomBindTransform', type: 'matrix4d', value: new Matrix4().elements }, { name: 'skel:skeleton', targets: [root + '/Skeleton'] },
      ...(ordered.length ? [{ name: 'skel:blendShapes', type: 'token[]', uniform: true, value: ordered.map(shape) }, { name: 'skel:blendShapeTargets', targets: ordered.map(m => path + '/' + shape(m)) }] : []),
      ...(subsets.length === 1 ? [{ name: 'material:binding', targets: [subsets[0].path] }] : [{ name: 'subsetFamily:materialBind:familyType', type: 'token', uniform: true, value: 'partition' }]),
    ], prims: [
      ...(subsets.length > 1 ? subsets.map(({ faces, path: material }, i) => ({ name: 'shade_' + (i + 1), type: 'GeomSubset', fields: { apiSchemas: ['tokenListOp', ['MaterialBindingAPI']] }, props: [
        { name: 'elementType', type: 'token', uniform: true, value: 'face' }, { name: 'familyName', type: 'token', uniform: true, value: 'materialBind' }, { name: 'indices', type: 'int[]', value: faces }, { name: 'material:binding', targets: [material] }] })) : []),
      ...part.morphs.map(({ name: target, position, normal }) => {
        const ids = [];
        for (let i = 0; i < count; i++) if (Math.hypot(position[3 * i], position[3 * i + 1], position[3 * i + 2]) > 2e-6) ids.push(i);
        const pick = values => Float32Array.from(ids.flatMap(i => [values[3 * i], values[3 * i + 1], values[3 * i + 2]]));
        return { name: shape(target), type: 'BlendShape', props: [{ name: 'offsets', type: 'vector3f[]', uniform: true, value: pick(position) }, ...(normal ? [{ name: 'normalOffsets', type: 'vector3f[]', uniform: true, value: pick(normal) }] : []), { name: 'pointIndices', type: 'int[]', uniform: true, value: Int32Array.from(ids) }] };
      })] };
  });

  // Room for the whole motion, so a viewer frames and culls it right.
  const reach = [];
  for (const clip of clips.length ? clips : [null]) for (let f = 0; f < (clip?.times.length ?? 1); f += 4) {
    const pose = clip ? rig.joints.map((_, j) => ({ rotation: clip.rotations.subarray(4 * (f * n + j), 4 * (f * n + j) + 4), translation: clip.translations.subarray(3 * (f * n + j), 3 * (f * n + j) + 3) })) : rig.pose;
    for (const m of worldPose(rig.joints, pose)) reach.push(...m.elements.slice(12, 15));
  }
  const extent = bounds(reach).map((v, i) => v + (i < 3 ? -.3 : .3)), playing = clips.find(c => c.name === play);
  const layer = { fields: { defaultPrim: ['token', top], upAxis: ['token', 'Y'], metersPerUnit: ['double', 1], timeCodesPerSecond: ['double', fps], framesPerSecond: ['double', fps],
    ...(playing && { startTimeCode: ['double', 0], endTimeCode: ['double', playing.duration * fps] }) }, prims: [{ name: top, type: 'SkelRoot', fields: { kind: ['token', 'component'], apiSchemas: ['tokenListOp', ['SkelBindingAPI']] },
    props: [{ name: 'extent', type: 'float3[]', value: extent }], prims: [
      { name: 'Skeleton', type: 'Skeleton', fields: { apiSchemas: ['tokenListOp', ['SkelBindingAPI']] }, props: [{ name: 'joints', type: 'token[]', uniform: true, value: chain }, { name: 'bindTransforms', type: 'matrix4d[]', uniform: true, value: joints.flatMap(j => [...j.bind]) },
        { name: 'restTransforms', type: 'matrix4d[]', uniform: true, value: local }, ...(bound ? [{ name: 'skel:animationSource', targets: [root + '/Skeleton/' + bound] }] : [])], prims: animations },
      { name: 'Geometry', type: 'Scope', prims: meshes }, { name: 'Materials', type: 'Scope', prims: looks }] }] };
  return packUSDZ([[top + '.usdc', writeCrate(layer)], ...files]);
}
