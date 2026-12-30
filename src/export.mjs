// A posed figure as plain data for an offline renderer: every visible mesh in
// world space, its material in OpenPBR terms and its textures as raw pixels.
// A mesh is described by what it would draw, plus what its owner attached in
// `userData.film`. No garment, hairstyle or plugin needs to be known here.
// https://academysoftwarefoundation.github.io/OpenPBR/
import { BackSide, Color, DoubleSide, Matrix3, Matrix4, Vector3 } from 'three';
import { contract } from './contract.mjs';
import { asCut } from './shared/cloth.mjs';
import { floats, readTexture } from './shared/read.mjs';
import { isSealed, looseSkin, sealedBy } from './skin/fields.mjs';

export const figureFormat = Object.freeze({ name: 'parametric-human/figure', version: 1 });

// What the names of a surface may be. A misspelt one would vanish silently.
const inputs = new Set(`base_weight base_color base_diffuse_roughness base_metalness
  specular_weight specular_color specular_roughness specular_ior specular_roughness_anisotropy
  transmission_weight transmission_color transmission_depth transmission_scatter transmission_scatter_anisotropy
  subsurface_weight subsurface_color subsurface_radius subsurface_radius_scale subsurface_scatter_anisotropy
  coat_weight coat_color coat_roughness coat_roughness_anisotropy coat_ior coat_darkening
  fuzz_weight fuzz_color fuzz_roughness emission_luminance emission_color
  thin_film_weight thin_film_thickness thin_film_ior
  geometry_opacity geometry_thin_walled geometry_normal geometry_coat_normal`.split(/\s+/));

// Living tissue, by the job a mesh does. WebGL fakes these with colour, a
// path tracer needs the depth light travels. Radii are in metres. A mesh sets
// its job with `material.userData.role`, and `film.surface` refines it.
const { skin, eyes } = contract.asset.materials;
const roles = { [skin]: 'skin', [eyes]: 'sclera', Human_sclera: 'sclera', Human_iris: 'iris', Human_cornea: 'cornea',
  Human_waterline: 'tears', Human_tear: 'tears', Human_teeth: 'teeth', Human_tongue: 'mucosa', Human_throat: 'mucosa', Human_gums: 'mucosa' };
const tissue = {
  // Red light travels about three times as far as green in skin and five
  // times as far as blue (Jensen et al. 2001). The coat is the oil on top.
  skin: () => ({ specular_ior: 1.4, specular_weight: 1, subsurface_weight: 1, subsurface_radius: .0032, subsurface_radius_scale: [1, .36, .19],
    coat_weight: .22, coat_roughness: .3, coat_ior: 1.44 }),
  // The white is half a millimetre thick over a dark layer, so light does not
  // travel far in it and the shade of the lid stays. A white without a highlight
  // of its own lies under a separate film of tears.
  sclera: m => ({ subsurface_weight: .7, subsurface_radius: .0008, subsurface_radius_scale: [1, .62, .5],
    ...(m.specularIntensity !== 0 && { coat_weight: 1, coat_roughness: .03, coat_ior: 1.336 }) }),
  iris: () => ({ base_diffuse_roughness: .4 }),
  // Clear tissue with a wet, optically smooth front. The shape of the surface
  // is fitted to an index, so that comes from the material.
  cornea: () => ({ base_color: [1, 1, 1], transmission_weight: 1, specular_roughness: .01, geometry_thin_walled: false }),
  tears: m => ({ base_color: [1, 1, 1], transmission_weight: m.transmission || .85, specular_roughness: m.transmission ? .01 : .03,
    coat_weight: 0, geometry_thin_walled: false }),
  teeth: () => ({ subsurface_weight: .7, subsurface_radius: .0016, subsurface_radius_scale: [1, .82, .62], coat_weight: .6, coat_roughness: .08 }),
  mucosa: m => ({ subsurface_weight: 1, subsurface_radius: .003, subsurface_radius_scale: [1, .3, .2],
    coat_weight: m.clearcoat || .7, coat_roughness: m.clearcoat ? m.clearcoatRoughness : .14, coat_ior: 1.336 }),
};

// The finishes that accessories name in `material.userData.finish`. A tinted
// lens is clear glass whose colour deepens with the opacity WebGL gave it, and
// more so in a solid piece than in a thin one, which doesn't write depth.
const finishes = {
  lens: ({ rgb, opacity, thin }) => ({ transmission_weight: 1, specular_ior: 1.5, specular_roughness: .01,
    base_color: rgb.map(c => c ** ((thin ? 0 : 1) + 4 * opacity)), geometry_opacity: 1, geometry_thin_walled: thin }),
  vinyl: ({ opacity }) => ({ transmission_weight: 1 - .45 * opacity, specular_ior: 1.47, specular_roughness: .12, coat_weight: .12, geometry_opacity: 1 }),
  gem: () => ({ transmission_weight: .9, specular_ior: 1.76, specular_roughness: .01 }),
  pearl: () => ({ coat_weight: 1, coat_roughness: .14, fuzz_weight: .2, subsurface_weight: .3, subsurface_radius: .0008, subsurface_radius_scale: [1, .85, .7] }),
  enamel: () => ({ coat_weight: 1, coat_roughness: .04 }),
};

// OpenPBR input, three.js factor, its texture and the channels read from it.
const factors = [
  ['base_color', m => rgb(m.color ?? m.uniforms?.diffuse?.value ?? .8), 'map', 'rgb'],
  ['base_metalness', m => m.metalness ?? 0, 'metalnessMap', 'b'],
  ['specular_roughness', m => m.roughness ?? (m.shininess ? (2 / (m.shininess + 2)) ** .25 : 1), 'roughnessMap', 'g'],
  ['specular_ior', m => m.ior ?? 1.5],
  ['specular_weight', m => m.specularIntensity ?? 1, 'specularIntensityMap', 'a'],
  ['specular_color', m => rgb(m.specularColor ?? 1), 'specularColorMap', 'rgb'],
  ['specular_roughness_anisotropy', m => m.anisotropy ?? 0, 'anisotropyMap', 'b'],
  ['transmission_weight', m => m.transmission ?? 0, 'transmissionMap', 'r'],
  ['coat_weight', m => m.clearcoat ?? 0, 'clearcoatMap', 'r'],
  ['coat_roughness', m => m.clearcoatRoughness ?? 0, 'clearcoatRoughnessMap', 'g'],
  ['fuzz_weight', m => m.sheen ?? 0],
  ['fuzz_color', m => rgb(m.sheenColor ?? 1), 'sheenColorMap', 'rgb'],
  ['fuzz_roughness', m => m.sheenRoughness ?? 1, 'sheenRoughnessMap', 'a'],
  ['thin_film_weight', m => m.iridescence ?? 0, 'iridescenceMap', 'r'],
  ['emission_color', m => rgb(m.emissive ?? 0), 'emissiveMap', 'rgb'],
];

function rgb(value) {
  if (value?.isColor) return value.toArray();
  if (Array.isArray(value)) return value.slice(0, 3);
  return typeof value === 'string' ? new Color(value).toArray() : [value, value, value];
}

const point = (e, x, y, z, k) => e[k] * x + e[k + 4] * y + e[k + 8] * z + e[k + 12];

// One matrix per joint that takes the bind pose straight to world space.
function jointMatrices(mesh) {
  const { skeleton, bindMatrix, bindMatrixInverse, matrixWorld } = mesh, bone = new Matrix4();
  const outer = new Matrix4().multiplyMatrices(matrixWorld, bindMatrixInverse);
  const turn = new Matrix3().getNormalMatrix(matrixWorld).multiply(new Matrix3().setFromMatrix4(matrixWorld).invert());
  return skeleton.bones.map((joint, i) => {
    bone.multiplyMatrices(joint.matrixWorld, skeleton.boneInverses[i]).premultiply(outer).multiply(bindMatrix);
    return { at: [...bone.elements], turn: new Matrix4().setFromMatrix3(new Matrix3().setFromMatrix4(bone).premultiply(turn)).elements };
  });
}

// Positions and normals after morph targets, joints and transforms, with the
// same arithmetic as the vertex shader.
function posed(mesh, normals, place) {
  const { geometry: g, morphTargetInfluences: weights } = mesh;
  const { position, skinIndex, skinWeight } = g.attributes, count = position.count;
  const p = Float64Array.from(floats(position)), n = Float64Array.from(normals);
  for (const [out, base, deltas] of [[p, floats(position), g.morphAttributes.position], [n, normals, g.morphAttributes.normal]]) {
    deltas?.forEach((delta, k) => {
      const w = weights?.[k];
      if (!w) return;
      const d = floats(delta), own = g.morphTargetsRelative ? 0 : 1;
      for (let i = 0; i < out.length; i++) out[i] += w * (d[i] - own * base[i]);
    });
  }
  const turn = new Matrix4().setFromMatrix3(new Matrix3().getNormalMatrix(place)).elements;
  const joints = mesh.isSkinnedMesh && jointMatrices(mesh);
  const at = new Float32Array(3 * count), facing = new Float32Array(3 * count);
  for (let i = 0; i < count; i++) {
    const x = p[3 * i], y = p[3 * i + 1], z = p[3 * i + 2], a = n[3 * i], b = n[3 * i + 1], c = n[3 * i + 2];
    const q = [0, 0, 0], m = [0, 0, 0];
    if (joints) for (let j = 0; j < skinWeight.itemSize; j++) {
      const w = skinWeight.getComponent(i, j);
      if (!w) continue;
      const joint = joints[skinIndex.getComponent(i, j)];
      for (let k = 0; k < 3; k++) {
        q[k] += w * point(joint.at, x, y, z, k);
        m[k] += w * (joint.turn[k] * a + joint.turn[k + 4] * b + joint.turn[k + 8] * c);
      }
    } else for (let k = 0; k < 3; k++) {
      q[k] = point(place.elements, x, y, z, k);
      m[k] = turn[k] * a + turn[k + 4] * b + turn[k + 8] * c;
    }
    const length = Math.hypot(...m) || 1;
    for (let k = 0; k < 3; k++) {
      at[3 * i + k] = q[k];
      facing[3 * i + k] = m[k] / length;
    }
  }
  return { position: at, normal: facing, joints };
}

// Normals of a mesh that brings none. three.js shades it flat or as `flat`.
function geometryNormals(position, index) {
  const out = new Float32Array(position.length), a = new Vector3(), b = new Vector3(), c = new Vector3();
  for (let k = 0; k < index.length; k += 3) {
    a.fromArray(position, 3 * index[k]);
    b.fromArray(position, 3 * index[k + 1]).sub(a);
    c.fromArray(position, 3 * index[k + 2]).sub(a);
    b.cross(c);
    for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) out[3 * index[k + j] + i] += b.getComponent(i);
  }
  return out;
}

// Carry strands from the unposed mesh to the posed one. Points with their own
// weights, or with those of their strand, go through the joints. Otherwise each strand rides on the triangle
// under its root, which also follows a blink or a smile. The wide side of an
// oval strand turns along, one direction for each strand or for each point.
function followMesh(mesh, set, surface, index) {
  const { points, counts, skinIndex, skinWeight, across } = set, out = new Float32Array(points.length), wide = across && new Float32Array(across.length);
  // The entry of `across` that starts with point `i`, the first of its strand or not.
  const entry = (i, strand, first) => !across ? -1 : across.length === points.length ? i : first ? strand : -1;
  if (skinIndex && skinWeight) {
    if (!surface.joints) throw new TypeError('Weighted strands need a skinned mesh, not ' + mesh.name);
    // Fewer weights than points: every strand has one set, which all its points share.
    const { joints } = surface, total = points.length / 3, shared = skinIndex.length < total, size = skinIndex.length / (shared ? counts.length : total);
    if (!Number.isInteger(size) || skinWeight.length !== skinIndex.length) throw new RangeError('Expected joints and weights for every point or every strand on ' + mesh.name);
    let i = 0;
    counts.forEach((count, strand) => {
      for (const start = i, end = i + count; i < end; i++) for (let j = 0, at = size * (shared ? strand : i), side = entry(i, strand, i === start); j < size; j++, at++) {
        const w = skinWeight[at];
        if (!w) continue;
        const e = joints[skinIndex[at]].at;
        for (let k = 0; k < 3; k++) out[3 * i + k] += w * point(e, points[3 * i], points[3 * i + 1], points[3 * i + 2], k);
        if (side >= 0) for (let k = 0; k < 3; k++) wide[3 * side + k] += w * (e[k] * across[3 * side] + e[k + 4] * across[3 * side + 1] + e[k + 8] * across[3 * side + 2]);
      }
    });
    return { points: out, across: wide };
  }
  const rest = floats(mesh.geometry.attributes.position), cell = .01, grid = new Map();
  const key = (x, y, z) => (x * 4096 + y) * 4096 + z, at = v => Math.floor(v / cell);
  const a = new Vector3(), b = new Vector3(), c = new Vector3(), p = new Vector3(), n = new Vector3();
  for (let k = 0; k < index.length; k += 3) {
    a.fromArray(rest, 3 * index[k]).add(b.fromArray(rest, 3 * index[k + 1])).add(c.fromArray(rest, 3 * index[k + 2])).divideScalar(3);
    const id = key(at(a.x), at(a.y), at(a.z));
    if (!grid.has(id)) grid.set(id, []);
    grid.get(id).push(k);
  }
  function nearest(root) {
    let best = -1, distance = Infinity;
    for (let reach = 1; reach < 8 && best < 0; reach++) {
      for (let x = -reach; x <= reach; x++) for (let y = -reach; y <= reach; y++) for (let z = -reach; z <= reach; z++) {
        for (const k of grid.get(key(at(root.x) + x, at(root.y) + y, at(root.z) + z)) ?? []) {
          a.fromArray(rest, 3 * index[k]).add(b.fromArray(rest, 3 * index[k + 1])).add(c.fromArray(rest, 3 * index[k + 2])).divideScalar(3);
          const d = a.distanceToSquared(root);
          if (d < distance) [best, distance] = [k, d];
        }
      }
    }
    if (best < 0) throw new RangeError('A strand starts more than 7 cm from ' + mesh.name);
    return best;
  }
  const frame = (values, k) => {
    a.fromArray(values, 3 * index[k]);
    b.fromArray(values, 3 * index[k + 1]).sub(a);
    c.fromArray(values, 3 * index[k + 2]).sub(a);
    n.crossVectors(b, c).normalize();
    const centre = a.clone().addScaledVector(b, 1 / 3).addScaledVector(c, 1 / 3);
    return new Matrix4().makeBasis(b.clone().normalize(), c.crossVectors(n, b).normalize().clone(), n.clone()).setPosition(centre);
  };
  const scale = new Matrix4().makeScale(...Array(3).fill(mesh.matrixWorld.getMaxScaleOnAxis()));
  let start = 0;
  for (const [strand, count] of counts.entries()) {
    const k = nearest(p.fromArray(points, 3 * start));
    const move = frame(surface.position, k).multiply(scale).multiply(frame(rest, k).invert());
    for (let i = start; i < start + count; i++) {
      p.fromArray(points, 3 * i).applyMatrix4(move).toArray(out, 3 * i);
      const side = entry(i, strand, i === start);
      if (side >= 0) p.fromArray(across, 3 * side).transformDirection(move).toArray(wide, 3 * side);
    }
    start += count;
  }
  return { points: out, across: wide };
}

function unitAll(list) {
  for (let i = 0; i < list.length; i += 3) {
    const size = Math.hypot(list[i], list[i + 1], list[i + 2]) || 1;
    for (let k = i; k < i + 3; k++) list[k] /= size;
  }
  return list;
}

// Strands keep the values their owner gave them. Only the points move, and
// only when they were given on the unposed mesh. An oval strand has an `aspect`,
// its narrow side over its wide one, and may say which way the wide one lies.
function strandSet(mesh, set, surface, index) {
  const { space = 'world', points, counts, radius, aspect, across, color, skinIndex, skinWeight, ...rest } = set;
  if (!['world', 'bind'].includes(space)) throw new RangeError('Expected strands in space world or bind on ' + mesh.name);
  const lengths = Uint32Array.from(counts), total = lengths.reduce((sum, n) => sum + n, 0);
  if (3 * total !== points.length) throw new RangeError('Strand counts do not add up to the points on ' + mesh.name);
  const typed = v => ArrayBuffer.isView(v) ? Float32Array.from(v) : v;
  const many = typeof aspect === 'object', flat = v => v > 0 && v <= 1;
  if (aspect != null && !(many ? aspect.length === lengths.length && aspect.every(flat) : flat(aspect))) throw new RangeError('Expected an aspect above 0 and up to 1, for all strands or for each, on ' + mesh.name);
  if (across != null && across.length !== points.length && across.length !== 3 * lengths.length) throw new RangeError('Expected a direction across every strand or every point on ' + mesh.name);
  const moved = space === 'world' ? { points: Float32Array.from(points), across: across && Float32Array.from(across) } : followMesh(mesh, { ...set, counts: lengths }, surface, index);
  const out = { points: moved.points, counts: lengths, radius: typed(radius ?? .000035) };
  if (aspect != null) out.aspect = many ? Float32Array.from(aspect) : aspect;
  if (across != null) out.across = unitAll(moved.across);
  if (color != null) out.color = ArrayBuffer.isView(color) ? typed(color) : rgb(color);
  for (const [name, value] of Object.entries(rest)) {
    if (ArrayBuffer.isView(value)) out[name] = typed(value);
    else if (value?.isColor) out[name] = rgb(value);
    else if (['number', 'boolean', 'string'].includes(typeof value) || Array.isArray(value)) out[name] = value;
  }
  return out;
}

/**
 * Describe an assembled, posed figure, or any other three.js object.
 * `film: false` leaves out what `userData.film` adds and gives the plain
 * WebGL figure, with `userData.plain()` in place of what a shader paints.
 * `strands: false` skips only the curves. `whole: true` puts the colour of a
 * mesh into its map where the owner offers `userData.wholeColour`, a function
 * of the width in pixels, for formats without vertex colours or shaders.
 * `include(mesh)` selects meshes and `each(part, mesh)` sees every part next
 * to its source.
 */
export function describeFigure(human, { film: detailed = true, strands = detailed, whole = false, include = () => true, each } = {}) {
  const root = human.root ?? human;
  root.updateWorldMatrix(true, false);
  root.updateMatrixWorld(true);
  const meshes = [], materials = [], textures = [], skipped = [];
  const known = new Map(), images = new Map();

  function texture(map, channels, factor) {
    if (!images.has(map)) {
      images.set(map, textures.length);
      textures.push(readTexture(map));
    }
    const input = { value: factor, texture: images.get(map), uv: map.channel, channels };
    if (map.matrixAutoUpdate) map.updateMatrix();
    const e = map.matrix.elements, transform = [e[0], e[3], e[6], e[1], e[4], e[7]];
    if (transform.some((v, i) => Math.abs(v - (i % 4 ? 0 : 1)) > 1e-9)) input.transform = transform;
    return input;
  }
  // A surface parameter from its owner: a number, a colour, a texture, or a
  // texture with the factor and channels to use.
  function given(name, value) {
    if (!inputs.has(name)) throw new RangeError('Unknown OpenPBR parameter ' + name);
    const vector = /_color$|radius_scale$/.test(name);
    if (value?.isTexture) return texture(value, vector || /normal$/.test(name) ? 'rgb' : 'r', vector ? [1, 1, 1] : 1);
    if (value?.map?.isTexture) return texture(value.map, value.channels ?? (vector ? 'rgb' : 'r'), value.value ?? (vector ? [1, 1, 1] : 1));
    return vector ? rgb(value) : value;
  }
  function relief({ map, scale = 1, mid = .5, channels = 'r' }) {
    return { ...texture(map, channels, scale), mid };
  }

  function describeMaterial(m, extra, picture) {
    const id = known.get(m)?.find(entry => entry.extra === extra && entry.picture === picture);
    if (id) return id.index;
    const surface = {}, { finish, role = roles[m.name] ?? null, ...data } = m.userData;
    for (const [name, value, map, channels] of factors) surface[name] = m[map] ? texture(m[map], channels, value(m)) : value(m);
    surface.emission_luminance = m.emissiveIntensity ?? 0;
    if (m.transmission && !m.thickness) surface.geometry_thin_walled = true;
    if (m.attenuationDistance < Infinity && m.transmission) {
      surface.transmission_color = rgb(m.attenuationColor);
      surface.transmission_depth = m.attenuationDistance;
    }
    if (m.iridescence) {
      surface.thin_film_ior = m.iridescenceIOR;
      surface.thin_film_thickness = m.iridescenceThicknessRange[1] / 1000;
    }
    if (m.isMeshBasicMaterial) Object.assign(surface, { base_weight: 0, specular_weight: 0, emission_color: surface.base_color, emission_luminance: 1 });
    // three.js draws the normal map where there are both. The height behind it
    // is worth more to a renderer that can move the surface.
    if (m.normalMap) surface.geometry_normal = texture(m.normalMap, 'rgb', m.normalScale.toArray());
    if (m.clearcoatNormalMap) surface.geometry_coat_normal = texture(m.clearcoatNormalMap, 'rgb', m.clearcoatNormalScale.toArray());
    const seeThrough = m.transparent || m.alphaTest > 0 || m.alphaHash;
    const cover = m.alphaMap ? texture(m.alphaMap, 'g', m.opacity) : m.map ? texture(m.map, 'a', m.opacity) : m.opacity;
    surface.geometry_opacity = seeThrough ? cover : 1;
    if (detailed) {
      Object.assign(surface, tissue[role]?.(m), finishes[finish]?.({ rgb: rgb(m.color ?? 1), opacity: m.transparent ? m.opacity : 1, thin: !m.depthWrite }));
      if (finish === 'screen') {
        // A lit display glows with its picture from under a glass coat.
        const lit = m.emissiveIntensity && (m.emissiveMap || m.emissive?.getHex());
        if (!lit) Object.assign(surface, { emission_color: surface.base_color, emission_luminance: 1.5 });
        Object.assign(surface, { base_color: [.004, .004, .004], coat_weight: 1, coat_roughness: .02 });
      }
      for (const [name, value] of Object.entries(extra ?? {})) surface[name] = given(name, value);
    }
    if (picture) surface.base_color = given('base_color', picture);
    const material = { name: m.name || m.type, surface, vertex_color: Boolean(m.vertexColors && !picture), double_sided: m.side === DoubleSide,
      alpha: { mode: m.transparent ? 'blend' : seeThrough ? 'mask' : 'opaque', cutoff: m.alphaTest ?? 0 } };
    if (role) material.role = role;
    if (finish) material.finish = finish;
    if (m.flatShading) material.flat = true;
    // Decals lie on the surface they decorate and win by a depth offset.
    if (m.polygonOffset && m.polygonOffsetUnits < 0) material.overlay = true;
    if (m.bumpMap) material.bump = { ...texture(m.bumpMap, 'r', m.bumpScale), mid: .5 };
    if (m.displacementMap && m.displacementScale) {
      material.displacement = relief({ map: m.displacementMap, scale: m.displacementScale, mid: -m.displacementBias / m.displacementScale });
    }
    const plain = Object.entries(data).filter(([, v]) => ['number', 'string', 'boolean'].includes(typeof v));
    if (plain.length) material.extras = Object.fromEntries(plain);
    known.set(m, [...known.get(m) ?? [], { extra, picture, index: materials.length }]);
    return materials.push(material) - 1;
  }

  // The faces of `index` whose corners are drawn.
  function shownFaces({ array }, triangles) {
    const drawn = new Set(triangles), out = [];
    for (let k = 0; k < array.length; k += 3) {
      const face = array.slice(k, k + 3);
      if (face.every(i => drawn.has(i))) out.push(...face);
    }
    return out;
  }

  // Whether no joint moves a mesh: a chair, a table, anything a figure uses.
  function standsAlone(mesh) {
    let at = mesh;
    while (at && at !== root && !at.isBone && !at.isSkinnedMesh) at = at.parent;
    return at === root;
  }

  // How far each vertex follows an arm or a leg, from 0 on the trunk to 1.
  function alongLimbs({ geometry: { attributes: { skinIndex, skinWeight } }, skeleton }) {
    const limb = skeleton.bones.map(({ name }) => /^(upperarm|lowerarm|hand|thigh|calf|foot)_/.test(name) ? 1 : 0);
    return Float32Array.from({ length: skinIndex.count }, (_, i) =>
      [0, 1, 2, 3].reduce((sum, k) => sum + limb[skinIndex.getComponent(i, k)] * skinWeight.getComponent(i, k), 0));
  }

  // The faces that clothes cover. They are not drawn, but cloth can rest on them.
  function coveredFaces({ array }, index) {
    const key = (list, k) => list[k] + ' ' + list[k + 1] + ' ' + list[k + 2], drawn = new Set(), out = [];
    for (let k = 0; k < index.length; k += 3) drawn.add(key(index, k));
    for (let k = 0; k < array.length; k += 3) if (!drawn.has(key(array, k))) out.push(array[k], array[k + 1], array[k + 2]);
    return Uint32Array.from(out);
  }

  function describePart(mesh, material, triangles, film, name, first, uv) {
    const { geometry: g, matrixWorld } = mesh, { attributes } = g;
    if (!triangles.length) return;
    const place = matrixWorld.clone(), flipped = (place.determinant() < 0) !== (material.side === BackSide);
    const normals = attributes.normal ? floats(attributes.normal) : geometryNormals(floats(attributes.position), triangles);
    const surface = posed(mesh, normals, place);
    // The corners added for WebGL lie on straight chords. Offline the skin is
    // rounded from the corners it was modelled with. What clothes hide stays out.
    const { sourceIndex, sourceVertexCount, filmIndex } = g.userData, modelled = detailed && sourceIndex && sourceVertexCount;
    const modelledFaces = Uint32Array.from(modelled ? shownFaces(sourceIndex, triangles) : triangles), index = modelled && filmIndex ? Uint32Array.from(shownFaces({ array: filmIndex }, triangles)) : modelledFaces;
    const full = modelled ? g.userData.sourceFull : g.userData.fullIndex, covered = detailed && full && coveredFaces(full, modelledFaces);
    if (flipped) for (const faces of [index, covered || []]) for (let k = 0; k < faces.length; k += 3) [faces[k + 1], faces[k + 2]] = [faces[k + 2], faces[k + 1]];
    const picture = whole && mesh.userData.wholeColour?.(detailed ? 4096 : 2048);
    const part = { name, material: describeMaterial(material, film?.surface, picture), index, position: surface.position, normal: surface.normal };
    if (material.side === BackSide) part.normal.forEach((v, i, a) => { a[i] = -v; });
    // Where a vertex sits on the unposed surface. Procedural detail that is
    // placed by it stays on the skin while the figure moves.
    part.rest = material.name?.startsWith('Garment_') && asCut(mesh)?.slice() || floats(attributes.position);
    if (covered?.length) part.covered = covered;
    if (standsAlone(mesh)) part.stands = true;
    if (mesh.userData.garment) {
      part.garment = mesh.userData.garment;
      // The rest coordinates also anchor procedural textures. Keep them
      // in bind space and size the cloth separately for the offline solver.
      if (detailed && mesh.userData.scaleCut) part.cutScale = place.getMaxScaleOnAxis();
      if (mesh.userData.structured) part.structured = true;
      if (mesh.userData.beneath) part.beneath = true;
      if (detailed && mesh.isSkinnedMesh) part.limb = alongLimbs(mesh);
    }
    part.uv = {};
    part.attributes = {};
    // Packed skin goes out as plain numbers.
    const skin = isSealed(g) ? looseSkin(g) : {};
    for (const [key, attribute] of [...Object.entries(attributes).filter(([key]) => !sealedBy(g, key)), ...Object.entries(skin)]) {
      if (['position', 'normal', 'tangent', 'skinIndex', 'skinWeight'].includes(key)) continue;
      const values = floats(attribute);
      if (/^uv\d?$/.test(key)) part.uv[key === 'uv' ? 0 : key.slice(2)] = values;
      else if (key === 'color') {
        if (material.vertexColors && !picture) part.color = { size: attribute.itemSize, data: values };
      } else part.attributes[key] = { size: attribute.itemSize, data: values };
    }
    if (uv) part.uv[0] = uv;
    // Clear parts that opt out of shadows let light through to what is behind
    // them. Anything solid shades the figure, whatever WebGL could afford.
    if (!mesh.castShadow && (material.transparent || material.transmission)) part.casts_shadow = false;
    if (detailed && film?.displacement) part.displacement = [film.displacement].flat().map(relief);
    if (strands && first && film?.strands) {
      const sets = typeof film.strands === 'function' ? film.strands(human) : film.strands;
      if (sets) part.strands = [sets].flat().map(set => strandSet(mesh, set, surface, triangles));
    }
    if (modelled) {
      // The faces round a navel also use some of the corners that were added.
      const added = [...new Set(index)].filter(i => i >= modelled).sort((a, b) => a - b), moved = new Map(added.map((i, k) => [i, modelled + k]));
      index.forEach((i, k) => { if (i >= modelled) index[k] = moved.get(i); });
      const cut = values => {
        const size = values.length / attributes.position.count, own = values.subarray(0, modelled * size);
        if (!added.length) return own;
        const out = new values.constructor(own.length + added.length * size);
        out.set(own);
        added.forEach((i, k) => out.set(values.subarray(i * size, (i + 1) * size), own.length + k * size));
        return out;
      };
      for (const key of ['position', 'normal', 'rest']) part[key] = cut(part[key]);
      for (const key in part.uv) part.uv[key] = cut(part.uv[key]);
      for (const entry of [part.color, ...Object.values(part.attributes)]) if (entry) entry.data = cut(entry.data);
    }
    if (!mesh.isInstancedMesh) {
      each?.(part, mesh);
      return meshes.push(part);
    }
    const own = new Matrix4(), turn = new Matrix3(), v = new Vector3(), tint = new Color();
    for (let k = 0; k < mesh.count; k++) {
      mesh.getMatrixAt(k, own);
      own.premultiply(matrixWorld).multiply(matrixWorld.clone().invert());
      turn.getNormalMatrix(own);
      const copy = { ...part, name: name + '#' + k, position: part.position.slice(), normal: part.normal.slice() };
      for (let i = 0; i < copy.position.length; i += 3) {
        v.fromArray(part.position, i).applyMatrix4(own).toArray(copy.position, i);
        v.fromArray(part.normal, i).applyMatrix3(turn).normalize().toArray(copy.normal, i);
      }
      if (mesh.instanceColor) {
        mesh.getColorAt(k, tint);
        copy.tint = tint.toArray();
      }
      each?.(copy, mesh);
      meshes.push(copy);
    }
  }

  function describeMesh(mesh) {
    const { geometry: g, userData: { film, plain } } = mesh;
    // What a shader paints can't be read from the material, so its owner gives
    // a picture of it, or null for what only the shader can show.
    const stand = plain ? plain() : {};
    if (!stand) return;
    const { material = mesh.material, uv } = stand, name = mesh.name || [material].flat()[0].name;
    const all = stand.index ?? g.index?.array ?? Uint32Array.from({ length: g.attributes.position.count }, (_, i) => i);
    const { start, count } = g.drawRange, end = Math.min(all.length, start + count);
    const groups = Array.isArray(material) ? g.groups.map(group => [material[group.materialIndex], Math.max(start, group.start), Math.min(end, group.start + group.count)])
      : [[material, start, end]];
    for (const [k, [own, from, to]] of groups.entries()) {
      if (!own?.visible) continue;
      try {
        describePart(mesh, own, all.subarray(from, to - (to - from) % 3), film, groups.length > 1 ? name + '/' + k : name, !k, uv);
      } catch (error) {
        error.message += `, on mesh ${name || '(no name)'} with material ${own.name || own.type}`;
        throw error;
      }
    }
  }

  const asked = new Set();
  root.traverseVisible(mesh => {
    if (mesh.isLine || mesh.isPoints || mesh.isSprite) skipped.push({ name: mesh.name, reason: mesh.type + ' has no surface' });
    // A layer that draws another mesh once more has nothing of its own.
    if (!mesh.isMesh || mesh.userData.again || !include(mesh)) return;
    const { film } = mesh.userData;
    // Layers that only a renderer draws, such as those of an eye. They are not
    // part of the scene, and several live meshes can name the same ones.
    if (detailed && film?.meshes && !asked.has(film.meshes)) {
      asked.add(film.meshes);
      for (const part of typeof film.meshes === 'function' ? film.meshes(human) : film.meshes) describeMesh(part);
    }
    if (!detailed || !film?.hidden) describeMesh(mesh);
  });

  const joints = Object.fromEntries(Object.entries(human.bones ?? {}).map(([name, bone]) => [name, new Vector3().setFromMatrixPosition(bone.matrixWorld).toArray()]));
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  // Garments hide skin by leaving it out of the triangles, so ask those.
  for (const { position, index } of meshes) for (const i of index) for (let k = 0; k < 3; k++) {
    low[k] = Math.min(low[k], position[3 * i + k]);
    high[k] = Math.max(high[k], position[3 * i + k]);
  }
  const description = { format: figureFormat.name, version: figureFormat.version, unit: 'metre', up: 'y', front: 'z', name: root.name,
    bounds: meshes.length ? [low, high] : null, joints, meshes, materials, textures, skipped };
  if (human.level?.name) description.level = human.level.name;
  return description;
}
