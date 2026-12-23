// The face as a flat map. Every base carries the same UV layout, in which the
// head is one island lying on its side. Turned upright it is a front view that
// unrolls round the sides: `s` runs from the midline to the figure's left, `y`
// from the crown to the throat. Anatomy written in these coordinates holds for
// every base, age and build, whatever their vertices.
//
// One unit is about a third of a metre. The eyes lie at y .34, the wings of the
// nose at .46, the parting of the lips at .58 and the chin at .70.
export const AXIS = .51665, TOP = .735, SPAN = .3;
export const UNIT = 333; // millimetres to one unit, on average over the face

export const chartAt = (u, v) => [(AXIS - v) / SPAN, (u - TOP) / SPAN];
export const uvAt = (s, y) => [TOP + SPAN * y, AXIS - SPAN * s];

// The square of the UV map that holds the drawn lines of the face.
export const WINDOW = { u: .745, v: AXIS - .125, size: .25 };

// The island of the head, seen from its UV coordinates.
export const onHead = (u, v) => u > .635 && v > .17 && v < .865;

export const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
export const bell = (x, centre, width) => Math.exp(-(((x - centre) / width) ** 2));

// Repeatable noise. No clock and no global random state.
export function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = a + 0x6d2b79f5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
