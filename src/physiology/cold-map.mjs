// Where cold shows on a body: goose bumps where hairs have a muscle of their own,
// pallor and blue at the ends of the body. The shares hang on the joints and, on the
// head, on the map of the face, so they lie right on every build.
//
// They travel in the two bytes that the zones of the body leave free (../skin/zones.mjs),
// since a browser may take no more than sixteen attributes: 7 bits for the ends, 5 for the
// goose bumps and 4 for how bare the skin is.
import { Vector3 } from 'three';
import { fittedPositions } from '../garment.mjs';
import { bell, chartAt, onHead, smooth } from '../skin/chart.mjs';
import { ATTRIBUTES } from '../skin/fields.mjs';

const { abs, hypot, max, min, round } = Math;
// Where each share begins in the upper half of the last word, and its highest value.
const PLACES = { ends: [16, 127], bumps: [23, 31], bare: [28, 15] };

// How strongly each part of the body raises its hairs. Palms, soles and the last
// links of the digits have none, the face hardly any that show.
const RAISED = [[/^lowerarm/, 1], [/^upperarm|^clavicle|^scapula/, .95], [/^thigh/, 1], [/^calf/, .75], [/^hand|metacarpal/, .3], [/^spine_03|^breast/, .5], [/^spine|^pelvis/, .4], [/^neck/, .35]];
// How far each part cools towards the room when its vessels close.
const COOLED = [[/_03_|_tip/, 1], [/^(thumb|index|middle|ring|pinky)_02/, .72], [/^(thumb|index|middle|ring|pinky)_01/, .46], [/^hand|metacarpal/, .22], [/^ball/, .8], [/^foot/, .3], [/^lowerarm|^calf/, .06]];
const amount = (table, name) => table.find(([pattern]) => pattern.test(name))?.[1] ?? 0;

/** Add the shares to `packed`, the zones of a body: goose bumps, ends of the body, and `bare`, how far the skin is that of a palm, a sole or the lips. */
export function coldShares(mesh, skeleton, packed) {
  const { uv, normal, skinIndex, skinWeight } = mesh.geometry.attributes, points = fittedPositions(mesh), count = points.length / 3;
  const names = skeleton.bones.map(bone => bone.name), raised = names.map(name => amount(RAISED, name)), cooled = names.map(name => amount(COOLED, name)), toMesh = mesh.bindMatrix.clone().invert();
  const at = new Map(names.map((name, i) => [name, new Vector3().setFromMatrixPosition(skeleton.boneInverses[i].clone().invert().premultiply(toMesh))]));
  const hand = names.map(name => /^(hand|thumb|index|middle|ring|pinky)_/.test(name)), foot = names.map(name => /^(foot|ball)/.test(name)), arm = names.map(name => /^lowerarm|^upperarm/.test(name)), above = names.map(name => /^(head|neck|jaw|eye)/.test(name));
  // The way each palm faces.
  const sides = Object.fromEntries(['l', 'r'].map(side => {
    const get = name => at.get(name + '_' + side), palm = get('index_01').clone().sub(get('pinky_01')).cross(get('middle_01').clone().sub(get('hand'))).normalize();
    return [side, side === 'l' ? palm.negate() : palm];
  }));
  const n = new Vector3();
  for (let i = 0; i < count; i++) {
    let bumps = 0, ends = 0, hands = 0, feet = 0, arms = 0, head = 0;
    for (let k = 0; k < skinWeight.itemSize; k++) {
      const w = skinWeight.getComponent(i, k), j = skinIndex.getComponent(i, k);
      bumps += w * raised[j];
      ends += w * cooled[j];
      hands += w * hand[j];
      feet += w * foot[j];
      arms += w * arm[j];
      head += w * above[j];
    }
    n.fromBufferAttribute(normal, i).normalize();
    const u = uv ? uv.getX(i) : 0, v = uv ? uv.getY(i) : 0, side = sides[points[3 * i] > 0 ? 'l' : 'r'], inside = n.dot(side);
    let bare = max(hands * smooth(-.1, .4, inside), feet * smooth(.3, .8, -n.y));
    // The inner side of an arm has thinner hairs than the outer.
    bumps *= (1 - bare) * (1 - .4 * arms * smooth(.1, .8, inside));
    // Arms lie beside the head on the UV map.
    if (uv && head > .5 && onHead(u, v) && !(u > .75 && v > .86)) {
      const [s, y] = chartAt(u, v), d = abs(s), ear = smooth(1.25, .7, hypot((d - .478) / .05, (y - .375) / .085)), below = smooth(.72, .84, y), lips = smooth(1.25, .8, hypot(d / .076, (y - .58) / .038));
      ends = max(.95 * ear, .6 * smooth(1.35, .3, hypot(d / .06, (y - .45) / .05)), .22 * bell(d, .13, .07) * bell(y, .45, .07), .25 * bell(d, 0, .06) * bell(y, .69, .04), .9 * lips);
      bumps = .35 * below;
      bare = lips;
    }
    let word = packed[4 * i + 3] & 0xffff;
    for (const [value, [at, most]] of [[ends, PLACES.ends], [bumps, PLACES.bumps], [bare, PLACES.bare]]) word |= round(most * max(0, min(1, value))) << at;
    packed[4 * i + 3] = word;
  }
}

/** One share of a vertex, from 0 to 1. */
export const coldShare = (packed, i, name) => (packed[4 * i + 3] >>> PLACES[name][0] & PLACES[name][1]) / PLACES[name][1];
/** The same in a shader, after `zoneReader`. */
export const coldReader = name => `float(${ATTRIBUTES.zones}.w >> ${PLACES[name][0]}u & ${PLACES[name][1]}u) / ${PLACES[name][1]}.0`;
