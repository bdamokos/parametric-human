// A sticking plaster: a strip of cloth that copies the skin below it, with its
// joints and expressions, a little above the surface.
import { BufferAttribute, BufferGeometry, DataTexture, LinearFilter, LinearMipmapLinearFilter, MeshStandardMaterial, SkinnedMesh, SRGBColorSpace } from 'three';
import { fittedPositions } from '../garment.mjs';
import { smooth } from './chart.mjs';
import { flatten } from './marks.mjs';

const { abs, hypot, max, min, round } = Math;
const WIDE = 19 / 72, W = 256, H = 72;

let cloth;
// Rounded ends, air holes in the strip and the outline of the pad below.
function weave() {
  if (cloth) return cloth;
  const data = new Uint8Array(4 * W * H);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const x = ((i + .5) / W - .5) * 74, y = ((j + .5) / H - .5) * 21, end = max(0, abs(x) - 26.5);
    const inside = smooth(.35, -.35, hypot(end, y) - 9.5), pad = smooth(.8, -.8, max(abs(x) - 12, abs(y) - 7));
    const hole = pad ? 0 : smooth(.75, .35, hypot((x + 100) % 4 - 2, (y + 100) % 4 - 2)), edge = pad * (1 - pad) * 4;
    const light = 255 * (.94 - .4 * hole - .12 * edge + .06 * pad);
    data.set([light, light, light, 255 * inside].map(round), 4 * (j * W + i));
  }
  cloth = new DataTexture(data, W, H);
  Object.assign(cloth, { colorSpace: SRGBColorSpace, magFilter: LinearFilter, minFilter: LinearMipmapLinearFilter, generateMipmaps: true, anisotropy: 4, needsUpdate: true });
  return cloth;
}

/** The plaster as a mesh. `rest` holds the weights that `frame` was found with. */
export function plaster(body, frame, { size, color }, rest, lift) {
  const { geometry } = body, { index, attributes, morphAttributes, morphTargetsRelative } = geometry, points = fittedPositions({ geometry, morphTargetInfluences: rest });
  const long = .5 * size * 74 / 72, wide = .5 * size * WIDE * 21 / 19, use = new Map(), faces = [], flat = new Map(), at = [0, 0, 0], normal = [0, 0, 0];
  const place = i => {
    for (let k = 0; k < 3; k++) {
      at[k] = points[3 * i + k];
      normal[k] = attributes.normal.getComponent(i, k);
    }
    return flatten(frame, at, normal, 0, 2 * long);
  };
  const uvOf = i => flat.get(i) ?? flat.set(i, place(i)).get(i);
  for (let f = 0; f < index.count; f += 3) {
    const t = [index.getX(f), index.getX(f + 1), index.getX(f + 2)], q = t.map(uvOf);
    if (q.some(p => !p) || min(...q.map(p => abs(p[0]))) > long || min(...q.map(p => abs(p[1]))) > wide) continue;
    for (const i of t) {
      if (!use.has(i)) use.set(i, use.size);
      faces.push(use.get(i));
    }
  }
  if (!faces.length) return null;
  const ids = [...use.keys()], strip = new BufferGeometry(), copy = source => {
    const { itemSize, normalized } = source, array = source.array ?? source.data.array, out = new array.constructor(itemSize * ids.length);
    ids.forEach((i, k) => { for (let c = 0; c < itemSize; c++) out[itemSize * k + c] = source.getComponent(i, c); });
    return new BufferAttribute(out, itemSize, normalized);
  };
  strip.setIndex(faces);
  for (const name of ['normal', 'skinIndex', 'skinWeight']) strip.setAttribute(name, copy(attributes[name]));
  strip.setAttribute('position', new BufferAttribute(Float32Array.from(ids.flatMap(i => [0, 1, 2].map(k => attributes.position.getComponent(i, k) + lift * attributes.normal.getComponent(i, k)))), 3));
  strip.setAttribute('uv', new BufferAttribute(Float32Array.from(ids.flatMap(i => [.5 + .5 * flat.get(i)[0] / long, .5 + .5 * flat.get(i)[1] / wide])), 2));
  for (const [name, list] of Object.entries(morphAttributes)) strip.morphAttributes[name] = list.map(copy);
  strip.morphTargetsRelative = morphTargetsRelative;
  const map = weave(), mesh = new SkinnedMesh(strip, new MeshStandardMaterial({ name: 'Skin_plaster', color, map, alphaTest: .5, roughness: .8, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 }));
  mesh.name = body.name.slice(0, 4) + '_plaster';
  // It moves with the face because it shares the weights of the skin.
  mesh.morphTargetDictionary = body.morphTargetDictionary;
  mesh.morphTargetInfluences = body.morphTargetInfluences;
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  body.parent.add(mesh);
  mesh.position.copy(body.position);
  mesh.quaternion.copy(body.quaternion);
  mesh.scale.copy(body.scale);
  mesh.bind(body.skeleton, body.bindMatrix);
  return mesh;
}
