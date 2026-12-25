// Sweat on clothes. Each zone of the body wets the cloth over it from the place
// where sweat comes through first, and the patch spreads from there: out of the
// armpit down the side, from the breastbone in a V, down the spine in a long oval.
//
// `arrival` says for every point of a garment how early each zone reaches it. It
// follows from the joints of the resting figure alone, so that a patch runs on over
// a seam and looks the same at every level of detail. All of it is made when a
// garment first gets wet.
import { BufferAttribute, Color, Uint32BufferAttribute, Vector3, Vector4 } from 'three';
import { contract } from '../contract.mjs';
import { fittedPositions, triangleGrid } from '../garment.mjs';
import { hash } from '../skin/noise.mjs';
import { smooth } from '../skin/chart.mjs';
import { ZONES } from '../skin/zones.mjs';
import { wetShader } from './cloth-shader.mjs';

const { abs, hypot, max, min, round } = Math, PULL = ZONES.length, NEAR = PULL + 1;

// What water does to a cloth: how readily it takes it up, how much further than by
// the film alone it darkens, how much shows through, how rough it is when wet, and
// how ragged the front runs. Cloth that takes up nothing stays as it is.
const cottons = [1, .28, .2, .56, 1.15];
const cloths = {
  cotton: cottons, knit: [1, .35, .16, .58, 1.2], rib: [1, .35, .12, .6, 1.15], pique: [1, .35, .14, .58, 1.1], fleece: [.85, .4, 0, .68, 1.2],
  poplin: [1, .38, .3, .5, .8], oxford: [1, .4, .26, .54, .8], linen: [1, .42, .28, .54, .9], crepe: [.8, .3, .2, .56, .8], satin: [.8, .45, .1, .42, .75],
  twill: [.85, .35, 0, .62, .85], canvas: [.75, .35, 0, .66, .85], denim: [.75, .35, 0, .66, .85],
  wool: [.62, .3, 0, .7, .9], hopsack: [.62, .3, 0, .68, .9], cashmere: [.65, .32, 0, .7, 1.1], tweed: [.5, .28, 0, .74, .9], melton: [.42, .28, 0, .78, .9],
};
const plain = { bottom: 'twill', outerwear: 'twill' };

// The front starts below zero. Near a spread of one it runs past the patches, and
// only what lies far from all of them stays dry.
const level = spread => spread > 0 ? spread - 1 - .14 * smooth(.16, 0, spread) + .24 * smooth(.6, 1, spread) : -9;

/**
 * How early each zone wets a point of the resting figure: 1 where the sweat comes
 * through first, 0 at the far edge of a patch by itself, and down to -.5.
 * `at` gives the resting place of a joint. No two patches are alike on both sides.
 */
export function arrivals(at, seed = 0) {
  const pelvis = at('pelvis'), neck = at('neck_01'), unit = (neck.y - pelvis.y) / .5, skew = (zone, k) => hash(zone, k, seed + 71);
  const place = name => at(name).sub(pelvis).divideScalar(unit), throat = place('neck_01');
  const sides = [1, -1].map((s, k) => {
    const name = s > 0 ? '_l' : '_r', shoulder = place('upperarm' + name), elbow = place('lowerarm' + name), way = elbow.clone().sub(shoulder), long = way.length(), fore = place('hand' + name).sub(elbow);
    way.divideScalar(long);
    return { way, long, shoulder, elbow, knee: place('calf' + name), pit: shoulder.clone().add(new Vector3(-.018 * s, -.066, -.004)), size: 1 + .14 * skew(7, k),
      // The arm bends towards this side.
      bend: fore.addScaledVector(way, -fore.dot(way)).normalize() };
  });
  const oval = (x, y, wide, up, down) => hypot(x / wide, y / (y > 0 ? up : down)), p = new Vector3(), q = new Vector3();
  const lean = [3, 4, 5, 6].map(zone => .014 * skew(zone, 2));
  return (point, out) => {
    p.copy(point).sub(pelvis).divideScalar(unit);
    const { x, y } = p, side = sides[x > 0 ? 0 : 1], ax = abs(x), front = smooth(-.025, .045, p.z - throat.z - .03), back = 1 - front;
    const down = q.copy(p).sub(side.shoulder).dot(side.way), off = q.addScaledVector(side.way, -down).length();
    const onArm = smooth(.02, .09, down) * smooth(-.01, .03, ax - side.shoulder.x + .012 + .1 * max(0, y - side.shoulder.y)) * smooth(.14, .1, off), trunk = 1.25 * onArm;
    out.fill(9);
    out[2] = max(0, hypot(x, .9 * (y - .51), p.z - throat.z - .012) - .066) / (.075 + .02 * back);
    out[3] = oval(x - lean[0], y - .41, .045 + .15 * smooth(.16, .43, y), .15, .25) + 1.4 * back + trunk;
    out[4] = min(.15 + oval(x - lean[1], y - .23, .14, .08, .17), .4 + oval(x, y - .085, .18, .06, .06)) + 1.4 * back + trunk;
    out[5] = oval(x - lean[2], y - .36, .05 + .105 * smooth(.08, .34, y), .15, .3) + 1.4 * front + trunk;
    out[6] = oval(x - lean[3], y - .1, .125, .15, .15) + 1.4 * front + trunk;
    // From the armpit down the side of the shirt, and along the inside of the sleeve.
    q.copy(p).sub(side.pit);
    const along = q.dot(side.way), flank = hypot((ax - abs(side.pit.x)) / .095, q.y / (q.y > 0 ? .07 : .25), (q.z + .004) / (.15 + .08 * max(0, -q.y)));
    const inner = q.addScaledVector(side.way, -along).length(), sleeve = hypot(along / (along > 0 ? .19 : .06), inner / .1);
    out[7] = (min(flank, sleeve) - .06 * max(0, 1 - abs(flank - sleeve) / .3) ** 2) * side.size;
    // The hollow of the elbow first, much later the rest of the sleeve.
    q.copy(p).sub(side.elbow).addScaledVector(side.bend, -.035);
    const reach = q.dot(side.way);
    out[8] = min(hypot(reach / .13, q.addScaledVector(side.way, -reach).length() / .07), .92 - .1 * smooth(.02, -.04, q.dot(side.bend)) + 1.2 * (1 - max(onArm, smooth(.75, 1, down / side.long)) * smooth(.16, .12, min(off, p.distanceTo(side.elbow) + .02))));
    // Under the waistband, inside the thighs and behind the knees.
    const thigh = hypot(ax / .085, (y + .045) / (y > -.045 ? .08 : .26), (p.z - .01) / .1), knee = q.copy(p).sub(side.knee);
    out[9] = min(.25 + abs(y - .075) / .06 + trunk, .1 + thigh, .15 + hypot(knee.x / .065, knee.y / .11, (knee.z + .045) / .045));
    for (let zone = 0; zone < ZONES.length; zone++) out[zone] = max(-.5, min(1, 1 - out[zone]));
    return out;
  };
}

// Where a garment vertex goes when the cloth clings: the way out from the nearest
// skin and how far along it the skin lies. Returns how far off it is, or nothing.
function skinBelow(body) {
  const { geometry } = body, index = (geometry.userData.fullIndex ?? geometry.index).array, nearest = triangleGrid(body, fittedPositions(body), index, .025), n = new Vector3();
  return (p, out, o) => {
    const hit = nearest(p, .15), gap = hit ? hit.point.distanceTo(p) : 0;
    if (gap < .0005 || n.subVectors(p, hit.point).dot(hit.triangle.getNormal(new Vector3())) < 0) return 0;
    n.divideScalar(gap).toArray(out, o);
    out[o + 3] = n.dot(hit.point);
    return gap;
  };
}

/**
 * Wet patches on the clothes of a figure. `update(spread)` takes how far the patch
 * of each zone has spread, 0 to 1, in the order of `ZONES`. Dry clothes stay as
 * they are, and nothing is made for them.
 */
export function* wetCloth(figure) {
  const meshes = [], undo = [], wet = new Map();
  let made = false;

  function coat(material, slot) {
    const weave = material.userData.textile ?? material.userData.weave ?? plain[slot] ?? 'cotton', cloth = cloths[weave];
    if (!cloth) return null;
    const [take, ...look] = cloth, levels = new Float32Array(ZONES.length).fill(-9);
    const uniforms = { wetLevel: { value: levels }, wetCloth: { value: new Vector4(...look) }, wetBeneath: { value: new Color(figure.skinHex) } };
    const { onBeforeCompile, customProgramCacheKey } = material, own = ['onBeforeCompile', 'customProgramCacheKey'].map(name => [name, Object.getOwnPropertyDescriptor(material, name)]), text = material.customProgramCacheKey();
    const key = own[1][1] ? customProgramCacheKey : () => text;
    material.onBeforeCompile = (shader, renderer) => {
      onBeforeCompile.call(material, shader, renderer);
      wetShader(shader, uniforms);
    };
    material.customProgramCacheKey = () => key.call(material) + ' wet';
    material.needsUpdate = true;
    undo.push(() => {
      for (const [name, before] of own) if (before) Object.defineProperty(material, name, before); else delete material[name];
      material.needsUpdate = true;
    });
    // A coat gets wet late, through what is worn beneath it.
    return spread => { for (let zone = 0; zone < levels.length; zone++) levels[zone] = level(take * (slot === 'outerwear' ? max(0, 1.6 * spread[zone] - .75) : spread[zone])); };
  }

  function soak(mesh, below, arrival, at, shift) {
    const { attributes } = mesh.geometry, { position, metalness } = attributes, count = position.count, slot = mesh.material.name.slice(8);
    const packed = new Uint32Array(4 * count), place = new Float32Array(3 * count), skin = new Float32Array(4 * count), out = new Float64Array(ZONES.length), p = new Vector3(), belt = at('pelvis').lerp(at('neck_01'), .17).y, chestAt = at('neck_01');
    let any = false;
    for (let i = 0; i < count; i++) {
      p.fromBufferAttribute(position, i);
      place.set([p.x + shift.x, p.y + shift.y, p.z + shift.z], 3 * i);
      const gap = below(p, skin, 4 * i);
      // Metal stays dry.
      if (metalness?.getX(i) > 0) continue;
      arrival(p, out);
      for (let zone = 0; zone < ZONES.length; zone++) {
        const value = round(170 * (out[zone] + .5));
        any ||= value > 85;
        packed[4 * i + (zone >> 2)] |= value << 8 * (zone & 3);
      }
      // Two garments overlap at the belt. There neither may move through the other.
      const clear = slot === 'outerwear' ? 0 : smooth(.02, .06, slot === 'bottom' ? belt - p.y - .03 : p.y - belt);
      // Over the chest the cloth hangs evenly and shows nothing of what is beneath.
      const chest = smooth(chestAt.z, chestAt.z + .05, p.z) * smooth(belt, belt + .08, p.y);
      packed[4 * i + (PULL >> 2)] |= round(255 * (gap ? 1 - .6 * chest : 0) * clear) << 8 * (PULL & 3);
      packed[4 * i + (NEAR >> 2)] |= round(255 * (chest * .55 + (1 - chest) * (gap ? 1 - .7 * smooth(.006, .035, gap) : .3))) << 8 * (NEAR & 3);
    }
    return any && { wetArrival: new Uint32BufferAttribute(packed, 4), wetPlace: new BufferAttribute(place, 3), wetSkin: new BufferAttribute(skin, 4) };
  }

  function make() {
    made = true;
    const { skeleton, lod, root } = figure, bodies = lod.map(list => list.find(mesh => mesh.material.name === contract.asset.materials.skin)), toMesh = bodies[0].bindMatrix.clone().invert(), seed = figure.skin?.traits.seed ?? 0, groups = new Map(), skins = new Map();
    const at = name => new Vector3().setFromMatrixPosition(skeleton.boneInverses[skeleton.bones.findIndex(bone => bone.name === name)].clone().invert().premultiply(toMesh));
    const arrival = arrivals(at, seed), shift = new Vector3(...[1, 2, 3].map(k => 3 + 2 * hash(k, 5, seed)));
    root.traverse(mesh => {
      if (!mesh.isMesh || !/^Garment_(?!feet)/.test(mesh.material.name)) return;
      if (!groups.has(mesh.material)) groups.set(mesh.material, []);
      groups.get(mesh.material).push(mesh);
    });
    for (const [material, worn] of groups) {
      // Meshes of one material share its shader, so each needs what that reads.
      const soaked = worn.map(mesh => {
        const body = bodies[lod[0].includes(mesh) ? 0 : 1];
        if (!skins.has(body)) skins.set(body, skinBelow(body));
        return [mesh.geometry, soak(mesh, skins.get(body), arrival, at, shift), mesh];
      });
      if (!soaked.some(([, attributes]) => attributes)) continue;
      const set = coat(material, material.name.slice(8));
      if (!set) continue;
      wet.set(material, set);
      for (const [geometry, attributes, mesh] of soaked) {
        meshes.push(mesh);
        for (const [name, attribute] of Object.entries(attributes || dry(geometry))) geometry.setAttribute(name, attribute);
        undo.push(() => { for (const name of ['wetArrival', 'wetPlace', 'wetSkin']) geometry.deleteAttribute(name); });
      }
    }
  }

  return {
    meshes,
    update(spread) {
      if (!made && !spread.some(value => value > 0)) return;
      if (!made) make();
      for (const set of wet.values()) set(spread);
    },
    dispose() {
      for (const release of undo.splice(0).reverse()) release();
      wet.clear();
      meshes.length = 0;
      made = false;
    },
  };
}

const dry = ({ attributes: { position: { count } } }) => ({ wetArrival: new Uint32BufferAttribute(new Uint32Array(4 * count), 4), wetPlace: new BufferAttribute(new Float32Array(3 * count), 3), wetSkin: new BufferAttribute(new Float32Array(4 * count), 4) });
