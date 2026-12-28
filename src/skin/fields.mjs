// What the skin carries at each vertex, by name. How the numbers travel to the graphics
// card is known here, in skin.mjs, in the shader of the skin and in the core for the folds
// of divided skin (detail.mjs), and nowhere else.
//
// While a figure is put together the numbers lie loose, a few to an attribute, so that new
// vertices can take the mean of their neighbours. A browser takes sixteen attributes at
// most, so `sealSkin` then packs them into four:
//
//   bits   uvec4  bytes of pores, lines, oil, fuzz | blush, heat, thin, freckle | mole, palm,
//                 shade, spots | redness and tan of a sunburn with 12 bits each, and a byte for how burnt
//   place  vec4   the place at rest, and how far the first lasting crease stands open
//   back   vec4   the chart, and the second crease
//   site   vec4   two rows of the table of strain, or the hand as -1 less its numbers, then the
//                 distance to the lips, and that to the edge of what was worn in the sun
import { BufferAttribute } from 'three';
import { upload } from '../shared/upload.mjs';

/** The attributes, for shader text and for `add` and `remove`. */
export const ATTRIBUTES = Object.freeze({ place: 'skinPlace', zone: 'skinZone', flow: 'skinFlow', mark: 'skinMark', back: 'skinBack', fold: 'skinFold', zones: 'skinZones', sun: 'skinSun', hand: 'handSkin', lips: 'lipDistance', bits: 'skinBits', site: 'skinSite' });

// Loose fields as [attribute, first number, numbers per vertex].
const FIELDS = Object.entries({
  // The base at rest without the build of the person, in metres.
  place: ['place', 0, 3],
  pores: ['zone', 0, 1], lines: ['zone', 1, 1], oil: ['zone', 2, 1], fuzz: ['zone', 3, 1],
  // Skin that blushes and that warms, how much light comes through, and where freckles lie.
  blush: ['flow', 0, 1], heat: ['flow', 1, 1], thin: ['flow', 2, 1], freckle: ['flow', 3, 1],
  // Where moles lie, palms and soles, and how little light gets there.
  mole: ['mark', 0, 1], palm: ['mark', 1, 1], shade: ['mark', 2, 1],
  // Places on the back of the hand, the throat or the navel, and their share. Then where the sun leaves spots.
  chart: ['back', 0, 3], spots: ['back', 3, 1],
  // The two lasting creases, and two rows of the table of strain or -1.
  creases: ['fold', 0, 2], strain: ['fold', 2, 2],
  // Millimetres to the edge of the lips, and 99 far from them.
  lips: ['lips', 0, 1],
  // Redness, tan, distance to the edge of the clothes and how burnt.
  sun: ['sun', 0, 4],
  // Bytes of zones.mjs, four in each number.
  zones: ['zones', 0, 4],
  // Place on the map of the hands, and the joint that moves the folds there.
  handPlace: ['hand', 0, 2], handJoint: ['hand', 2, 1],
});
// Attributes whose numbers may even out between neighbours.
const SMOOTH = new Set(['place', 'zone', 'flow', 'mark', 'back', 'zones', 'sun'].map(name => ATTRIBUTES[name]));

// A byte of `bits` holds (x + low) * scale. What means "none" and "all" is a whole number of steps.
const BYTES = [
  [['pores', 160, .05], ['lines', 100, 0], ['oil', 100, 1.28], ['fuzz', 255, 0]],
  [['blush', 200, 0], ['heat', 255, 0], ['thin', 255, 0], ['freckle', 255, 0]],
  [['mole', 255, 0], ['palm', 255, 0], ['shade', 230, 0], ['spots', 255, 0]],
];
const SUN = 3200, BURNT = 255; // steps to one
/** For a vertex shader: the joint of a hand, and its palm and lines as one number, on skin that `sealSkin` has packed and before. */
export const handReader = sealed => sealed ? ['x', 'y'].map(c => `max(0.0, -1.0 - ${ATTRIBUTES.site}.${c})`) : ['z', 'w'].map(c => ATTRIBUTES.hand + '.' + c);
const f = x => Number(x).toFixed(8), vec4 = (word, k) => 'vec4(' + word.map(entry => f(entry[k])).join() + ')', { max, min, round, floor } = Math;
const whole = (x, most) => max(0, min(most, round(x)));

/** For a vertex shader: pores, lines, oil and fuzz, then the flow of blood and light, then the marks, each from its word of `bits`, and the sunburn. */
export const bitsReader = `
attribute uvec4 ${ATTRIBUTES.bits}; attribute vec4 ${ATTRIBUTES.place}, ${ATTRIBUTES.back}, ${ATTRIBUTES.site};
vec4 skinBytes(uint word) { return vec4((uvec4(word) >> uvec4(0u, 8u, 16u, 24u)) & 255u); }
${['Zone', 'Flow', 'Mark'].map((name, n) => `vec4 skin${name}() { return skinBytes(${ATTRIBUTES.bits}.${'xyz'[n]}) / ${vec4(BYTES[n], 1)} - ${vec4(BYTES[n], 2)}; }`).join('\n')}
vec4 skinBurn() {
  uint word = ${ATTRIBUTES.bits}.w;
  return vec4(vec2(word & 4095u, word >> 12u & 4095u) / ${f(SUN)}, ${ATTRIBUTES.site}.w, float(word >> 24u) / ${f(BURNT)});
}
`;

function field(attribute, at, size) {
  const { array, itemSize: step, count } = attribute;
  return {
    count, size,
    get: (i, c = 0) => array[step * i + at + c],
    set(i, x, y, z, w) {
      const o = step * i + at;
      array[o] = x;
      if (size > 1) array[o + 1] = y;
      if (size > 2) array[o + 2] = z;
      if (size > 3) array[o + 3] = w;
    },
    // For passes over all vertices: the attribute of a field that has one to itself.
    attribute: size === step ? attribute : undefined,
  };
}

// The last number of a hand holds two: how palmar the skin is, below 1, and twice the
// depth of the lines in steps of 1/64.
const packedHand = (get, set) => ({
  handPalm: { get: i => get(i) % 2, set(i, x) { set(i, x + 2 * floor(.5 * get(i))); } },
  handLines: { get: i => floor(.5 * get(i)) / 64, set(i, x) { set(i, get(i) % 2 + 2 * round(64 * x)); } },
});

function looseFields(attributes) {
  const fields = {}, homes = {};
  for (const [name, [own, at, size]] of FIELDS) {
    const attribute = attributes[ATTRIBUTES[own]];
    if (!attribute) continue;
    homes[name] = [attribute];
    fields[name] = field(attribute, at, size);
  }
  const hand = attributes[ATTRIBUTES.hand];
  if (hand) {
    homes.handPalm = homes.handLines = [hand];
    Object.assign(fields, packedHand(i => hand.array[4 * i + 3], (i, x) => { hand.array[4 * i + 3] = x; }));
  }
  return { fields, homes };
}

// The same fields in sealed skin. `wrote` hears of each vertex that changes.
function sealedFields(attributes, wrote) {
  const [bits, place, back, site] = ['bits', 'place', 'back', 'site'].map(name => attributes[ATTRIBUTES[name]]), { count } = bits, homes = {}, fields = {};
  const add = (name, own, size, get, set) => {
    homes[name] = own;
    fields[name] = { count, size, get, set(i, ...values) {
      set(i, ...values);
      for (const attribute of own) wrote(attribute, i);
    } };
  };
  const plain = (name, attribute, at, size) => add(name, [attribute], size, (i, c = 0) => attribute.array[4 * i + at + c], (i, ...values) => {
    for (let c = 0; c < size; c++) attribute.array[4 * i + at + c] = values[c];
  });
  plain('place', place, 0, 3);
  plain('chart', back, 0, 3);
  add('creases', [place, back], 2, (i, c = 0) => (c ? back : place).array[4 * i + 3], (i, x, y) => {
    place.array[4 * i + 3] = x;
    back.array[4 * i + 3] = y;
  });
  BYTES.forEach((word, n) => word.forEach(([name, scale, low], k) => add(name, [bits], 1, i => (bits.array[4 * i + n] >>> 8 * k & 255) / scale - low, (i, x) => {
    const o = 4 * i + n;
    bits.array[o] = bits.array[o] & ~(255 << 8 * k) | whole((x + low) * scale, 255) << 8 * k;
  })));
  add('strain', [site], 2, (i, c = 0) => max(-1, site.array[4 * i + c]), (i, x, y) => {
    site.array[4 * i] = x;
    site.array[4 * i + 1] = y;
  });
  plain('lips', site, 2, 1);
  add('sun', [bits, site], 4, (i, c = 0) => {
    const word = bits.array[4 * i + 3];
    return c === 2 ? site.array[4 * i + 3] : c === 3 ? (word >>> 24) / BURNT : (word >>> 12 * c & 4095) / SUN;
  }, (i, red, tan, edge, burnt) => {
    bits.array[4 * i + 3] = whole(red * SUN, 4095) | whole(tan * SUN, 4095) << 12 | whole(burnt * BURNT, 255) << 24;
    site.array[4 * i + 3] = edge;
  });
  // No hand has expressions. Where neither is, both numbers are -1.
  const hand = c => i => max(0, -1 - site.array[4 * i + c]), write = c => (i, x) => { if (site.array[4 * i + c] < 0) site.array[4 * i + c] = -1 - x; };
  add('handJoint', [site], 1, hand(0), write(0));
  for (const [name, { get, set }] of Object.entries(packedHand(hand(1), write(1)))) add(name, [site], 1, get, set);
  const zones = attributes[ATTRIBUTES.zones];
  if (zones) {
    homes.zones = [zones];
    fields.zones = field(zones, 0, 4);
  }
  return { fields, homes };
}

/**
 * The fields of a skin mesh or its geometry. One that is not there is undefined, and
 * the others have `count`, `size`, `get(i, c)` and `set(i, x, y, z, w)`. After writing, name
 * the fields to `changed`, which sends the vertices from the first to the last of them to
 * the graphics card. `add` brings an attribute, with zeros or with `values`, and returns the
 * fields again. `remove` takes it away.
 */
export function skinFields(of) {
  const geometry = of.geometry ?? of, { attributes } = geometry, sealed = isSealed(geometry), written = new Map();
  const { fields, homes } = sealed ? sealedFields(attributes, (attribute, i) => {
    const range = written.get(attribute);
    if (!range) written.set(attribute, [i, i]);
    else if (i < range[0]) range[0] = i;
    else if (i > range[1]) range[1] = i;
  }) : looseFields(attributes);
  return Object.assign(fields, {
    changed(...names) {
      for (const attribute of new Set(names.flatMap(name => homes[name] ?? []))) {
        const range = written.get(attribute);
        upload(attribute, range && [[4 * range[0], 4 * (range[1] - range[0] + 1)]]);
        written.delete(attribute);
      }
    },
    add(name, values = new Float32Array(4 * attributes.position.count)) {
      if (sealed && name === 'sun') {
        for (let i = 0; i < fields.sun.count; i++) fields.sun.set(i, values[4 * i], values[4 * i + 1], values[4 * i + 2], values[4 * i + 3]);
        fields.changed('sun');
        return fields;
      }
      geometry.setAttribute(ATTRIBUTES[name], new BufferAttribute(values, 4));
      return skinFields(geometry);
    },
    remove(name) {
      if (sealed && name === 'sun') fields.add(name);
      else geometry.deleteAttribute(ATTRIBUTES[name]);
    },
  });
}

/** All numbers of a field as an attribute of its own size, for passes that want them side by side. */
export function numbersOf({ attribute, count, size, get }) {
  if (attribute) return attribute;
  const out = new Float32Array(size * count);
  for (let i = 0; i < count; i++) for (let c = 0; c < size; c++) out[size * i + c] = get(i, c);
  return new BufferAttribute(out, size);
}

export const isSealed = geometry => Boolean(geometry.attributes[ATTRIBUTES.bits]);
/** Whether an attribute is one that `sealSkin` makes. */
export const sealedBy = (geometry, name) => isSealed(geometry) && ['bits', 'place', 'back', 'site'].some(own => ATTRIBUTES[own] === name);

/**
 * Pack the skin of a geometry once nothing divides or blends it any more. `from` holds the
 * loose attributes, those of the geometry unless given.
 */
export function sealSkin(geometry, from = geometry.attributes) {
  const { fields } = looseFields(from), { count } = fields.place, packed = {
    [ATTRIBUTES.bits]: new BufferAttribute(new Uint32Array(4 * count), 4),
    ...Object.fromEntries(['place', 'back', 'site'].map(name => [ATTRIBUTES[name], new BufferAttribute(new Float32Array(4 * count), 4)])),
  };
  const { fields: to } = sealedFields(packed, () => {}), none = { get: () => 0 }, far = { get: () => 99 };
  // The rows of strain come first, as a hand only writes where there are none.
  for (const [name, { size, set }] of Object.entries(to)) {
    const { get } = fields[name] ?? (name === 'lips' ? far : none);
    for (let i = 0; i < count; i++) set(i, get(i, 0), size > 1 ? get(i, 1) : 0, size > 2 ? get(i, 2) : 0, size > 3 ? get(i, 3) : 0);
  }
  for (const name of ['zone', 'flow', 'mark', 'fold', 'sun', 'hand', 'lips']) geometry.deleteAttribute(ATTRIBUTES[name]);
  for (const [name, attribute] of Object.entries(packed)) geometry.setAttribute(name, attribute);
}

/**
 * Two heights on the resting body between its hands and its lips. Hands lie below the
 * first and all that the mouth lights above the second, and no triangle reaches from one to the other.
 */
export function divideOf(geometry) {
  const { place, handJoint, strain, lips } = skinFields(geometry);
  let hands = -Infinity, head = Infinity;
  for (let i = 0; i < place.count; i++) {
    const y = place.get(i, 1);
    if (handJoint.get(i)) hands = max(hands, y);
    if (lips.get(i) < 99 || strain.get(i) >= 0) head = min(head, y);
  }
  if (hands === -Infinity) return [-1e3, -1e3];
  if (head === Infinity) return [1e3, 1e3];
  return [.3, .7].map(t => hands + t * (head - hands));
}

/** The loose attributes of sealed skin by name, but for those of the hands: at every vertex, or at `ids` alone. */
export function looseSkin(geometry, ids) {
  const { fields } = sealedFields(geometry.attributes, () => {}), count = ids?.length ?? fields.place.count, out = {};
  for (const [name, [own, at]] of FIELDS) {
    if (own === 'hand' || own === 'zones') continue;
    const step = { zone: 4, flow: 4, back: 4, fold: 4, sun: 4, lips: 1 }[own] ?? 3, { size, get } = fields[name];
    const { array } = out[ATTRIBUTES[own]] ??= new BufferAttribute(new Float32Array(step * count), step);
    for (let i = 0; i < count; i++) for (let c = 0; c < size; c++) array[step * i + at + c] = get(ids ? ids[i] : i, c);
  }
  // Without a burn there is no sun either.
  const sun = out[ATTRIBUTES.sun].array;
  if (!sun.some(Boolean)) delete out[ATTRIBUTES.sun];
  return out;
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
