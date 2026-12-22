import { BackSide, BufferAttribute, BufferGeometry, MeshPhysicalMaterial, Vector3 } from 'three';
import { contract } from './contract.mjs';
import { skinBlender } from './garment.mjs';
import { linkFolds } from './skin.mjs';
import { polishPose } from './studio.mjs';

export function detailSettings(recipe, meta) {
  const quality = recipe.quality ?? meta.appearance?.quality ?? 'standard';
  if (!Object.hasOwn(contract.quality, quality)) throw new RangeError('Unknown quality ' + quality);
  const preset = contract.quality[quality], detail = { ...preset };
  for (const [key, value] of Object.entries(recipe.detail ?? {})) {
    if (!Object.hasOwn(preset, key) || !Object.values(contract.quality).some(row => row[key] === value)) {
      throw new RangeError('Unsupported detail setting ' + key + '=' + value);
    }
    detail[key] = value;
  }
  return { quality, detail: Object.freeze(detail) };
}

// Retain the imported maps but give the close-up skin its own response at
// grazing angles. The normal and roughness maps contain the fine pore field.
// glTF skin is double-sided. Cast shadows from the far side only, otherwise
// every lit cheek shadows itself in rings at the texel size of the shadow map.
export function skinMaterial(source, detail) {
  if (!detail.microSkin || !source.normalMap || !detail.textures) {
    const plain = source.clone();
    plain.shadowSide = BackSide;
    return plain;
  }
  const material = new MeshPhysicalMaterial({ shadowSide: BackSide });
  for (const name of ['name', 'map', 'roughnessMap', 'normalMap', 'roughness', 'metalness', 'side']) {
    material[name] = source[name];
  }
  material.color.copy(source.color);
  // Pores come from the skin shader. The map adds only the broad relief.
  material.normalScale.copy(source.normalScale).multiplyScalar(.45);
  material.specularIntensity = .62;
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
  if (!detail.textures || !Object.hasOwn(wet, source.name)) return source.clone();
  const material = new MeshPhysicalMaterial(wet[source.name]);
  for (const name of ['name', 'map', 'normalMap', 'vertexColors', 'side']) material[name] = source[name];
  material.color.copy(source.color);
  material.normalScale.copy(source.normalScale);
  return material;
}

// One pass of curved edge subdivision. Keep the original vertices (including
// the attachment samples) and the existing pose basis. Project new midpoints
// using the two tangent planes, avoiding changes to the eyelid clearance.
export function refineSkin(mesh, eyes) {
  const source = mesh.geometry, { position, normal, skinIndex } = source.attributes;
  const geometry = new BufferGeometry(), n = position.count, edges = [], midpoints = new Map(), index = [];
  function midpoint(a, b) {
    const key = Math.min(a, b) * n + Math.max(a, b);
    if (!midpoints.has(key)) {
      midpoints.set(key, n + edges.length);
      edges.push([a, b]);
    }
    return midpoints.get(key);
  }
  const ids = source.index.array;
  for (let k = 0; k < ids.length; k += 3) {
    const a = ids[k], b = ids[k + 1], c = ids[k + 2];
    const ab = midpoint(a, b), bc = midpoint(b, c), ca = midpoint(c, a);
    index.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
  }
  geometry.setIndex(index);
  geometry.userData.sourceVertexCount = n;
  geometry.userData.sourceEdges = edges;
  geometry.userData.sourceIndex = source.index;
  // Later attachments can still query the original, untucked body and
  // interpolate weights from original triangles under the garments.
  if (source.userData.fullIndex) geometry.userData.fullIndex = source.userData.fullIndex;
  const joints = ['skinIndex', 'skinWeight', 'skinFold'];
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
  for (const [name, attr] of Object.entries(source.attributes)) geometry.setAttribute(name, expand(attr, joints.includes(name)));
  if (source.userData.fullPosition) geometry.userData.fullPosition = expand(source.userData.fullPosition);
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
    p.fromBufferAttribute(position, i);
    q.fromBufferAttribute(position, j);
    aNormal.fromBufferAttribute(normal, i);
    bNormal.fromBufferAttribute(normal, j);
    centre.fromBufferAttribute(result.position, id);
    if (eyes && p.set(...(centre.x > 0 ? eyes.l : eyes.r)).distanceTo(centre) < .043) continue;
    p.fromBufferAttribute(position, i);
    const sag = Math.max(-.001, Math.min(.001, q.sub(p).dot(bNormal.sub(aNormal)) / 8));
    centre.addScaledVector(p.fromBufferAttribute(result.normal, id).normalize(), sag);
    result.position.setXYZ(id, centre.x, centre.y, centre.z);
  }
  if (result.skinFold) linkFolds(geometry, edges, n);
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
