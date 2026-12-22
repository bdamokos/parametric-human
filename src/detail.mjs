import { BackSide, BufferAttribute, BufferGeometry, MeshPhysicalMaterial, Uint32BufferAttribute, Vector3 } from 'three';
import { contract } from './contract.mjs';
import { skinBlender } from './garment.mjs';
import { plan, reaches } from './ladder.mjs';
import { polishPose } from './studio.mjs';

// The steps that the older `quality` and `detail` settings stand for.
const tiers = {
  low: { body: 'coarse', skin: 'plain', eyes: 'painted', hair: 'solid', cloth: 'plain', trim: 'simple', motion: 'settled' },
  standard: { body: 'full', skin: 'mapped', eyes: 'layered', hair: 'cards', cloth: 'woven', trim: 'fitted', motion: 'settled' },
  studio: { body: 'smooth', skin: 'layered', eyes: 'fine', hair: 'dense', cloth: 'draped', trim: 'fine', motion: 'settled' },
};
function tierSettings(recipe, meta) {
  const quality = recipe.quality ?? meta.appearance?.quality ?? 'standard';
  if (!Object.hasOwn(contract.quality, quality)) throw new RangeError('Unknown quality ' + quality);
  const preset = contract.quality[quality], detail = { ...preset }, steps = { ...tiers[quality] };
  for (const [key, value] of Object.entries(recipe.detail ?? {})) {
    if (!Object.hasOwn(preset, key) || !Object.values(contract.quality).some(row => row[key] === value)) {
      throw new RangeError('Unsupported detail setting ' + key + '=' + value);
    }
    detail[key] = value;
  }
  if (detail.lod !== preset.lod || detail.subdivision !== preset.subdivision) steps.body = detail.lod ? 'coarse' : detail.subdivision ? 'smooth' : 'full';
  if (detail.textures !== preset.textures || detail.microSkin !== preset.microSkin) steps.skin = !detail.textures ? 'plain' : detail.microSkin ? 'layered' : 'mapped';
  if (!detail.textures) steps.eyes = 'painted';
  if (detail.hair !== preset.hair) steps.hair = detail.hair;
  if (detail.cloth !== preset.cloth) steps.cloth = detail.cloth === 'simple' ? 'plain' : 'woven';
  return { quality, level: plan({ ...quality === 'studio' ? { seconds: 4 } : { ms: 1e6 }, pixels: 1e5, ...steps }, { recipe }) };
}

export function detailSettings(recipe, meta) {
  const ceiling = {}, bare = !meta.appearance || meta.appearance.quality === 'low';
  if (bare) ceiling.skin = { step: 'plain', reason: 'the base has no skin maps' };
  const { quality, level } = recipe.level === undefined ? tierSettings(recipe, meta) : { quality: null, level: plan(recipe.level, { recipe, ceiling }) };
  return { quality, level, detail: Object.freeze({ ...level.parts }) };
}

// Retain the imported maps but give the close-up skin its own response at
// grazing angles. The normal and roughness maps contain the fine pore field.
// glTF skin is double-sided. Cast shadows from the far side only, otherwise
// every lit cheek shadows itself in rings at the texel size of the shadow map.
export function skinMaterial(source, detail) {
  if (!reaches(detail, 'skin', 'layered') || !source.normalMap) {
    const plain = source.clone();
    plain.shadowSide = BackSide;
    return plain;
  }
  const material = new MeshPhysicalMaterial({ shadowSide: BackSide });
  for (const name of ['name', 'map', 'roughnessMap', 'normalMap', 'roughness', 'metalness', 'side']) {
    material[name] = source[name];
  }
  material.color.copy(source.color);
  material.normalScale.copy(source.normalScale).multiplyScalar(1.2);
  material.specularIntensity = .48;
  material.sheen = .06;
  material.sheenColor.setHex(0xf0baa5);
  material.sheenRoughness = .82;
  return material;
}

// Surfaces under a film of saliva. The roughness is that of the tissue, the
// clear coat is the liquid on it.
const wet = {
  Human_teeth: { roughness: .3, ior: 1.6, clearcoat: .7, clearcoatRoughness: .08 },
  Human_gums: { roughness: .42, ior: 1.4, clearcoat: .8, clearcoatRoughness: .14 },
  Human_tongue: { roughness: .5, ior: 1.4, clearcoat: .32, clearcoatRoughness: .3 },
  Human_throat: { roughness: .45, ior: 1.4, clearcoat: .7, clearcoatRoughness: .2 },
};

export function faceMaterial(source, detail) {
  if (!reaches(detail, 'skin', 'mapped') || !Object.hasOwn(wet, source.name)) return source.clone();
  const material = new MeshPhysicalMaterial(wet[source.name]);
  for (const name of ['name', 'map', 'normalMap', 'vertexColors', 'side']) material[name] = source[name];
  material.color.copy(source.color);
  material.normalScale.copy(source.normalScale);
  return material;
}

// Edges of the head and neck that still bend by more than `least` metres. Their
// corners show in the outline of every portrait.
function bentHead({ skeleton }, eyes, least) {
  const above = skeleton.bones.map(bone => {
    for (let up = bone; up; up = up.parent) if (/^(neck|head)/.test(up.name)) return 1;
    return 0;
  });
  const p = new Vector3(), q = new Vector3(), a = new Vector3(), b = new Vector3();
  return ({ position, normal, skinIndex, skinWeight }) => (i, j) => {
    const share = v => [0, 1, 2, 3].reduce((sum, k) => sum + above[skinIndex.getComponent(v, k)] * skinWeight.getComponent(v, k), 0);
    p.fromBufferAttribute(position, i);
    q.fromBufferAttribute(position, j);
    if (eyes && a.set(...(p.x > 0 ? eyes.l : eyes.r)).distanceTo(b.lerpVectors(p, q, .5)) < .043) return false;
    const sag = q.sub(p).dot(b.fromBufferAttribute(normal, j).sub(a.fromBufferAttribute(normal, i))) / 8;
    return Math.abs(sag) > least && Math.max(share(i), share(j)) > .3;
  };
}

// Curved edge subdivision: once over the whole body or not at all, then
// wherever the head still bends within an edge. Keep the original vertices
// (including the attachment samples) and the existing pose basis. Project new
// midpoints using the two tangent planes, avoiding changes to the eyelid
// clearance.
export function refineSkin(mesh, eyes, { all = true, least = 5e-5, passes = 2 } = {}) {
  const source = mesh.geometry, n = source.attributes.position.count, edges = [], bent = bentHead(mesh, eyes, least);
  let geometry = source;
  if (all) geometry = divide(geometry, eyes, edges);
  // The head comes out the same whatever is worn.
  for (let pass = 0; pass < passes; pass++) geometry = divide(geometry, eyes, edges, bent({ ...geometry.attributes, position: geometry.userData.fullPosition ?? geometry.attributes.position }));
  geometry.userData.sourceVertexCount = n;
  geometry.userData.sourceEdges = edges;
  geometry.userData.sourceIndex = source.index;
  mesh.geometry = geometry;
  let restore;
  return {
    refine() {
      if (!restore && eyes) restore = polishPose(mesh, edges, n, eyes);
    },
    update() {
      restore?.();
      restore = undefined;
    },
    dispose() {
      mesh.geometry = source;
      geometry.dispose();
    },
  };
}

// Split all visible edges, or those of the whole body that `keep(a, b)` picks.
// Their neighbours are divided to match. Adds the new edges to `split`, one per
// new vertex. Hair and accessories fit the whole, untucked body, so that is
// divided along, and its shape decides the curve.
function divide(source, eyes, split, keep) {
  const { position, normal, skinIndex } = source.attributes, { fullIndex, fullPosition } = source.userData;
  const geometry = new BufferGeometry(), n = position.count, edges = [], midpoints = new Map();
  const ids = source.index.array, list = keep && fullIndex?.array || ids, key = (a, b) => Math.min(a, b) * n + Math.max(a, b);
  for (let k = 0; k < list.length; k++) {
    const a = list[k], b = list[k % 3 === 2 ? k - 2 : k + 1], id = key(a, b);
    if (midpoints.has(id)) continue;
    const wanted = !keep || keep(a, b);
    midpoints.set(id, wanted ? n + edges.length : undefined);
    if (wanted) edges.push([a, b]);
  }
  function cut(ids) {
    const index = [];
    for (let k = 0; k < ids.length; k += 3) {
      let [a, b, c] = [ids[k], ids[k + 1], ids[k + 2]];
      const middle = [[a, b], [b, c], [c, a]].map(([i, j]) => midpoints.get(key(i, j))), count = middle.filter(m => m !== undefined).length;
      if (!count) { index.push(a, b, c); continue; }
      // Turn the triangle so that its divided sides come first.
      while (middle[0] === undefined || count === 2 && middle[1] === undefined) {
        middle.push(middle.shift());
        [a, b, c] = [b, c, a];
      }
      const [ab, bc, ca] = middle;
      if (count === 1) index.push(a, ab, c, ab, b, c);
      else if (count === 2) index.push(a, ab, c, ab, bc, c, ab, b, bc);
      else index.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
    }
    return index;
  }
  geometry.setIndex(cut(ids));
  if (fullIndex) geometry.userData.fullIndex = new Uint32BufferAttribute(cut(fullIndex.array), 1);
  function expand(attribute, joint = false) {
    const { array, itemSize } = attribute;
    const values = new array.constructor((n + edges.length) * itemSize);
    values.set(array);
    if (!joint) for (let i = 0; i < edges.length; i++) {
      const [a, b] = edges[i];
      for (let j = 0; j < itemSize; j++) {
        values[(n + i) * itemSize + j] = .5 * (array[a * itemSize + j] + array[b * itemSize + j]);
      }
    }
    return new BufferAttribute(values, itemSize, attribute.normalized);
  }
  for (const [name, attr] of Object.entries(source.attributes)) geometry.setAttribute(name, expand(attr, /^skin(Index|Weight|Fold)$/.test(name)));
  const body = fullPosition ?? position, whole = fullPosition && fullPosition !== position ? geometry.userData.fullPosition = expand(fullPosition) : null;
  geometry.morphTargetsRelative = source.morphTargetsRelative;
  for (const [name, attrs] of Object.entries(source.morphAttributes)) geometry.morphAttributes[name] = attrs.map(a => expand(a));
  const result = geometry.attributes, blend = skinBlender(source.attributes);
  const p = new Vector3(), q = new Vector3(), aNormal = new Vector3(), bNormal = new Vector3(), centre = new Vector3();
  for (let k = 0; k < edges.length; k++) {
    const [i, j] = edges[k], id = n + k;
    const skin = blend([[i, .5], [j, .5]]);
    for (let b = 0; b < skinIndex.itemSize && b < skin.length; b++) {
      result.skinIndex.setComponent(id, b, skin[b][0]);
      result.skinWeight.setComponent(id, b, skin[b][1]);
    }
    p.fromBufferAttribute(body, i);
    q.fromBufferAttribute(body, j);
    aNormal.fromBufferAttribute(normal, i);
    bNormal.fromBufferAttribute(normal, j);
    centre.fromBufferAttribute(result.position, id);
    if (eyes && p.set(...(centre.x > 0 ? eyes.l : eyes.r)).distanceTo(centre) < .043) continue;
    p.fromBufferAttribute(body, i);
    const sag = Math.max(-.001, Math.min(.001, q.sub(p).dot(bNormal.sub(aNormal)) / 8));
    p.fromBufferAttribute(result.normal, id).normalize();
    centre.addScaledVector(p, sag);
    result.position.setXYZ(id, centre.x, centre.y, centre.z);
    if (whole) whole.setXYZ(id, whole.getX(id) + sag * p.x, whole.getY(id) + sag * p.y, whole.getZ(id) + sag * p.z);
  }
  for (const edge of edges) split.push(edge);
  return geometry;
}
