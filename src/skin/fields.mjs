// What the skin carries at each vertex, by name. How the numbers travel to the graphics
// card is known here, in skin.mjs, in the shader of the skin and in the core for the folds
// of divided skin (detail.mjs), and nowhere else: a browser takes sixteen attributes at
// most, so some of them hold several fields.
import { BufferAttribute } from 'three';

/** The attributes, for shader text and for `add` and `remove`. */
export const ATTRIBUTES = Object.freeze({ place: 'skinPlace', zone: 'skinZone', flow: 'skinFlow', mark: 'skinMark', back: 'skinBack', fold: 'skinFold', zones: 'skinZones', sun: 'skinSun', hand: 'handSkin' });

// Fields as [attribute, first number, numbers per vertex].
const FIELDS = Object.entries({
  // The base at rest without the build of the person, in metres.
  place: ['place', 0, 3],
  pores: ['zone', 0, 1], lines: ['zone', 1, 1], oil: ['zone', 2, 1], fuzz: ['zone', 3, 1],
  // How much light comes through.
  thin: ['flow', 2, 1],
  // How little light gets there.
  shade: ['mark', 2, 1],
  // Places on the back of the hand, the throat or the navel, and their share.
  chart: ['back', 0, 3],
  // The two lasting creases.
  creases: ['fold', 0, 2],
  // Bytes of zones.mjs, four in each number.
  zones: ['zones', 0, 4],
  // Place on the map of the hands, and the joint that moves the folds there.
  handPlace: ['hand', 0, 2], handJoint: ['hand', 2, 1],
});
// Attributes whose numbers may even out between neighbours.
const SMOOTH = new Set(['place', 'zone', 'flow', 'mark', 'back', 'zones', 'sun'].map(name => ATTRIBUTES[name]));

function field(attribute, at, size) {
  const { array, itemSize: step, count } = attribute;
  return {
    count,
    get: (i, c = 0) => array[step * i + at + c],
    set(i, x, y, z) {
      const o = step * i + at;
      array[o] = x;
      if (size > 1) array[o + 1] = y;
      if (size > 2) array[o + 2] = z;
    },
    // For passes over all vertices: the attribute of a field that has one to itself.
    attribute: size === step ? attribute : undefined,
  };
}

// The last number of a hand holds two: how palmar the skin is, below 1, and twice the
// depth of the lines in steps of 1/64.
const packedHand = ({ array }) => ({
  handPalm: { get: i => array[4 * i + 3] % 2, set(i, x) { array[4 * i + 3] = x + 2 * Math.floor(.5 * array[4 * i + 3]); } },
  handLines: { get: i => Math.floor(.5 * array[4 * i + 3]) / 64, set(i, x) { array[4 * i + 3] = array[4 * i + 3] % 2 + 2 * Math.round(64 * x); } },
});

/**
 * The fields of a skin mesh or its geometry. One that is not there is undefined, and
 * the others have `get(i, c)` and `set(i, x, y, z)`. After writing, name the fields to
 * `changed`. `add` brings an attribute, with zeros or with `values`, and returns the
 * fields again. `remove` takes it away.
 */
export function skinFields(of) {
  const geometry = of.geometry ?? of, { attributes } = geometry, homes = {}, fields = {
    changed(...names) {
      for (const attribute of new Set(names.map(name => homes[name]))) if (attribute) attribute.needsUpdate = true;
    },
    add(name, values = new Float32Array(4 * attributes.position.count)) {
      geometry.setAttribute(ATTRIBUTES[name], new BufferAttribute(values, 4));
      return skinFields(geometry);
    },
    remove: name => geometry.deleteAttribute(ATTRIBUTES[name]),
  };
  for (const [name, [own, at, size]] of FIELDS) {
    const attribute = attributes[ATTRIBUTES[own]];
    if (!attribute) continue;
    homes[name] = attribute;
    fields[name] = field(attribute, at, size);
  }
  const hand = attributes[ATTRIBUTES.hand];
  if (hand) {
    homes.handPalm = homes.handLines = hand;
    Object.assign(fields, packedHand(hand));
  }
  return fields;
}

/**
 * How to carry any attribute of a skin over to other vertices. `mix(ids, shares, c)` is
 * number c of `size` between some vertices. `smooth` says whether neighbours may even
 * out, and `pack` makes the attribute from all the numbers, which come as a Float32Array.
 */
export function blending(name, attribute) {
  const { itemSize, array } = attribute, mean = read => (ids, shares, c) => ids.reduce((sum, v, j) => sum + shares[j] * read(v, c), 0), mix = mean((v, c) => attribute.getComponent(v, c));
  const own = { size: itemSize, smooth: SMOOTH.has(name), mix, pack: values => new BufferAttribute(values, itemSize) };
  // Joints have no mean, and the strain of the face knows nothing of new skin.
  if (name === ATTRIBUTES.hand) return { ...own, mix: ([v], shares, c) => attribute.getComponent(v, c) };
  if (name === ATTRIBUTES.fold) return { ...own, mix: (ids, shares, c) => c > 1 ? -1 : mix(ids, shares, c) };
  if (name !== ATTRIBUTES.zones) return own;
  return { ...own, size: 4 * itemSize, mix: mean((v, c) => array[itemSize * v + (c >> 2)] >>> 8 * (c & 3) & 255), pack(values) {
    const packed = new Uint32Array(values.length / 4);
    values.forEach((v, k) => { packed[k >> 2] |= Math.round(Math.max(0, Math.min(255, v))) << 8 * (k & 3); });
    return new BufferAttribute(packed, itemSize);
  } };
}
