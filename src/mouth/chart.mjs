// The polar chart of the mouth in the second UV set of the body: see lips.mjs.
export const SPAN = 60; // Millimetres of skin from the line of the lips to the edge of the chart.
const { max, min } = Math;

// The halves of a target of the base. The driver makes them, so no base has them.
export const WHOLE = 'expr_lower_lip_depress', HALVES = [WHOLE + '_l', WHOLE + '_r'];

export const smooth = (a, b, x) => {
  const t = min(1, max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// Chart coordinates of a vertex: distance in mm, angle as cosine and sine.
export function chartAt(uv, i) {
  const u = (uv.getX(i) - .5) * 4, v = (.5 - uv.getY(i)) * 4, r = Math.hypot(u, v);
  return r > 2.5 ? null : [(r - 1) * SPAN, u / r, v / r, u, v];
}
