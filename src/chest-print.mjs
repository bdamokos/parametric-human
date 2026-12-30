// What shows of an adult's chest through one thin layer of jersey: a low, round rise of
// the cloth over each nipple. The skin itself stays plain. Only cloth that asks for it takes
// part, and nothing is made for a recipe without `chest.print`.
import { BufferAttribute, MathUtils, Ray, Vector3 } from 'three';
import { contract } from './contract.mjs';
import { fittedPositions, skinBlender } from './garment.mjs';
import { plain, turnedNormals } from './geometry.mjs';
import { finite } from './math.mjs';

const { exp, hypot, max, min } = Math, { lerp, smoothstep } = MathUtils, [least, most] = contract.chest.print;
/** The target that raises the cloth. */
export const PRINT = 'chest_print';
// The full rise in metres, and how far round the middle the cloth moves.
const RISE = { female: .0032, male: .0024 }, REACH = .026;
// Of what is left to the full rise, cold brings this share.
const CHILL = .6;

/** `chest.print` checked, or 0 without one. */
export function readPrint({ print = 0 } = {}) {
  if (finite(print, 'chest.print') < least || print > most) throw new RangeError('Expected chest.print from ' + least + ' to ' + most);
  return print;
}

// A small round top on a wider tent, which falls away more slowly below.
const form = (u, v) => {
  const r = hypot(u, v < 0 ? v / 1.3 : v);
  return (.6 * exp(-((r / .0052) ** 2)) + .4 * exp(-((r / .0115) ** 2))) * (1 - smoothstep(r, .6 * REACH, REACH));
};

// Divide the edges near a middle until the cloth can bend there. Edges on both sides of a seam are divided alike.
function finer(geometry, inset, middles) {
  const a = new Vector3(), b = new Vector3(), whole = p => middles.reduce((l, { at }) => min(l, .0022 + .7 * max(0, p.distanceTo(at) - .010)), Infinity);
  for (let pass = 0; pass < 4; pass++) {
    const { attributes, index } = geometry, { position, skinIndex, skinWeight } = attributes, count = position.count, middle = new Map(), ends = [], out = [];
    const between = (i, j) => {
      const key = min(i, j) * count + max(i, j);
      if (!middle.has(key)) {
        a.fromBufferAttribute(position, i);
        b.fromBufferAttribute(position, j);
        const long = a.distanceTo(b);
        middle.set(key, long > whole(a.add(b).multiplyScalar(.5)) ? count + ends.push([i, j]) - 1 : -1);
      }
      return middle.get(key);
    };
    const split = (i, j, k, ij, jk, ki) => {
      if (ij < 0 && jk < 0 && ki < 0) out.push(i, j, k);
      else if (ij >= 0 && jk >= 0 && ki >= 0) out.push(i, ij, ki, j, jk, ij, k, ki, jk, ij, jk, ki);
      else if (ij < 0 || ki >= 0) split(j, k, i, jk, ki, ij);
      else if (jk < 0) out.push(i, ij, k, ij, j, k);
      else out.push(ij, j, jk, i, ij, jk, i, jk, k);
    };
    for (let f = 0; f < index.count; f += 3) {
      const [i, j, k] = [0, 1, 2].map(c => index.getX(f + c));
      split(i, j, k, between(i, j), between(j, k), between(k, i));
    }
    if (!ends.length) return;
    const blend = skinBlender({ skinIndex, skinWeight });
    for (const [name, attribute] of Object.entries(attributes)) {
      const { array, itemSize: n } = attribute, longer = new array.constructor(array.length + n * ends.length);
      longer.set(array);
      if (attribute !== skinIndex && attribute !== skinWeight) ends.forEach(([i, j], e) => {
        for (let c = 0; c < n; c++) longer[n * (count + e) + c] = .5 * (array[n * i + c] + array[n * j + c]);
      });
      geometry.setAttribute(name, new BufferAttribute(longer, n, attribute.normalized));
    }
    ends.forEach(([i, j], e) => {
      inset.push(.5 * (inset[i] + inset[j]));
      blend([[i, .5], [j, .5]]).forEach(([joint, weight], c) => {
        geometry.attributes.skinIndex.array[4 * (count + e) + c] = joint;
        geometry.attributes.skinWeight.array[4 * (count + e) + c] = weight;
      });
    });
    geometry.setIndex(out);
  }
}

/**
 * The print of one figure. `share` is how much the underlayer lets through and `flat`
 * tells the sides that have no nipple.
 */
export function createPrint(figure, { print, share = 1, flat = {} }) {
  const amount = print * share, meshes = new Set(), rise = RISE[figure.meta.family] ?? RISE.female;
  let cold = 0;
  const show = by => { for (const mesh of figure.lod[0]) if (meshes.has(mesh.geometry)) mesh.morphTargetInfluences[mesh.morphTargetDictionary[PRINT]] = by; };
  // Where the cloth lies in front of a point of the skin, and the way it faces there.
  function middleOn(geometry, side) {
    const skin = figure.chest.middle(side);
    if (!skin) return null;
    const { position, normal } = geometry.attributes, corners = [0, 1, 2].map(() => new Vector3()), hit = new Vector3();
    // Straight out from the trunk, as the cloth falls over a chest that hangs.
    const way = new Vector3(), p = new Vector3(), n = new Vector3(), body = figure.lod[0].find(mesh => mesh.material.name === contract.asset.materials.skin);
    const points = fittedPositions(body), turned = body.geometry.attributes.normal;
    for (let i = 0; i < turned.count; i++) if (p.fromArray(points, 3 * i).distanceTo(skin) < .02) way.add(n.fromBufferAttribute(turned, i));
    way.setY(0).normalize();
    const ray = new Ray(skin.clone().addScaledVector(way, -.04), way);
    let far = -1, at;
    for (let f = 0; f < geometry.index.count; f += 3) {
      corners.forEach((corner, c) => corner.fromBufferAttribute(position, geometry.index.getX(f + c)));
      if (corners[0].distanceTo(skin) < .1 && ray.intersectTriangle(...corners, false, hit) && hit.distanceTo(ray.origin) > far) {
        far = hit.distanceTo(ray.origin);
        at = hit.clone();
      }
    }
    // Cloth that hangs well clear of the skin shows nothing.
    const near = at ? 1 - smoothstep(far - .04, .013, .030) : 0;
    if (!near) return null;
    const out = new Vector3();
    for (let i = 0; i < position.count; i++) {
      const d = p.fromBufferAttribute(position, i).distanceTo(at);
      if (d < .02 && n.fromBufferAttribute(normal, i).dot(way) > .2) out.addScaledVector(n, 1 - d / .02);
    }
    return out.lengthSq() ? { at, out: out.normalize(), near } : null;
  }
  return {
    /** Make room in a cut garment and add the rise to it. `thin` is how much its cloth shows, and `inset` gets the new points as well. */
    lay(geometry, inset, thin) {
      if (!amount || !thin) return;
      const middles = ['l', 'r'].filter(side => !flat[side]).map(side => middleOn(geometry, side)).filter(Boolean);
      if (!middles.length) return;
      finer(geometry, inset, middles);
      const { position, normal } = geometry.attributes, move = new Float32Array(3 * position.count), p = new Vector3(), n = new Vector3(), up = new Vector3(), across = new Vector3();
      for (const { at, out, near } of middles) {
        up.set(0, 1, 0).addScaledVector(out, -out.y).normalize();
        across.crossVectors(up, out);
        for (let i = 0; i < position.count; i++) {
          if (p.fromBufferAttribute(position, i).sub(at).lengthSq() > .04 ** 2 || n.fromBufferAttribute(normal, i).dot(out) < .2) continue;
          const by = rise * thin * near * form(p.dot(across), p.dot(up));
          if (by) out.clone().multiplyScalar(by).add(n.fromArray(move, 3 * i)).toArray(move, 3 * i);
        }
      }
      const [tilt] = turnedNormals({ geometry }, plain(position), [move], {});
      const target = array => [Object.assign(new BufferAttribute(array, 3), { name: PRINT })];
      geometry.morphAttributes = { position: target(move), normal: target(tilt) };
      geometry.morphTargetsRelative = true;
      meshes.add(geometry);
    },
    /** How cold the skin is, from 0 to 1. */
    chill(by) { cold = by; },
    // Another layer over the top hides it.
    ready() {
      if (figure.lod[0].some(mesh => mesh.material.name === 'Garment_outerwear')) meshes.clear();
    },
    // The folds of a pose are laid without it.
    update() { show(0); },
    afterPose() { show(lerp(amount, share, CHILL * cold)); },
  };
}
