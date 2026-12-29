// A long skirt leaves out the legs above its hem. Over one raised knee the hem
// comes up on the other leg too, and shows more of it. Crossed legs show both.
import { BufferAttribute } from 'three';
import { upload } from '../shared/upload.mjs';

// low(i, over) tells whether a vertex may show: +1 on the left leg, -1 on the right
// one and 0 anywhere else. `over` is the leg on top of crossed ones. The result shows
// one leg, both for 2 with the left one on top and 3 with the right one, or neither for 0.
export function bareLegs(body, low, nearHem) {
  let made, shown = 0;
  function make(geometry) {
    const { index, userData: { fullIndex, fullPosition } } = geometry, { position } = geometry.attributes;
    const key = (list, k) => list[k] + ',' + list[k + 1] + ',' + list[k + 2], drawn = new Set();
    for (let k = 0; k < index.count; k += 3) drawn.add(key(index.array, k));
    function build(faces) {
      // The first row that shows was drawn inwards under the hem.
      const inset = [...new Set(faces)].filter(i => [0, 1, 2].some(a => position.array[3 * i + a] !== fullPosition.array[3 * i + a]));
      const whole = new index.array.constructor(index.count + faces.length);
      whole.set(index.array.subarray(0, index.count));
      whole.set(faces, index.count);
      return { index: new BufferAttribute(whole, 1), inset, at: inset.flatMap(i => Array.from(position.array.subarray(3 * i, 3 * i + 3))) };
    }
    const legs = [1, -1, 2, 3].map(side => {
      const faces = [];
      for (let k = 0; k < fullIndex.count; k += 3) {
        const face = Array.from(fullIndex.array.subarray(k, k + 3));
        if (face.every(i => side > 1 ? low(i, side === 2 ? 1 : -1) : low(i) === side) && !drawn.has(key(face, 0))) faces.push(...face);
      }
      return { side, ...build(faces) };
    });
    return { geometry, index, legs, build };
  }
  function move({ inset, at }, { geometry }, out) {
    if (!inset.length) return;
    const { position } = geometry.attributes, { fullPosition } = geometry.userData;
    inset.forEach((i, n) => { for (let a = 0; a < 3; a++) position.array[3 * i + a] = out ? fullPosition.array[3 * i + a] : at[3 * n + a]; });
    upload(position, inset.map(i => [3 * i, 3]));
  }
  const prepare = () => { if (made?.geometry !== body.geometry) made = make(body.geometry); };
  function legOf(side) {
    if (side !== 'both') return made.legs.find(leg => leg.side === side);
    if (!made.both) {
      const faces = [];
      for (const { side, index } of made.legs) if (side < 2) {
        for (let k = made.index.count; k < index.count; k += 3) {
          const face = index.array.subarray(k, k + 3);
          if (face.every(nearHem)) faces.push(...face);
        }
      }
      made.both = made.build(faces);
    }
    return made.both;
  }
  function show(side) {
    if (side === shown) return;
    if (shown) {
      move(legOf(shown), made, false);
      made.geometry.setIndex(made.index);
    }
    shown = side;
    if (!side) return;
    prepare();
    const leg = legOf(side);
    move(leg, made, true);
    made.geometry.setIndex(leg.index);
  }
  return Object.assign(show, {
    // When the whole hem floats up, both legs can come into view. Over crossed legs they already do.
    both() {
      const previous = shown;
      if (!(shown > 1)) show('both');
      return () => show(previous);
    },
    faces(side) {
      prepare();
      return legOf(side).index.array.subarray(made.index.count);
    },
  });
}
