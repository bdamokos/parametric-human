// Where the seat, the crotch and the waist of a figure lie, read from its finest skin.
const { abs, hypot, max, min } = Math;
const arm = /^(upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_/;

// The skin of the base, also when it is partly cut away under clothes.
const wholeSkin = ({ userData, index }) => userData.fullIndex ?? index;

/**
 * The frame of a body in its bind pose: the middle between its hip joints, its
 * `size` against the base, and in metres of a body with size one the heights of
 * the crotch and the waist and the point of the seat that stands out furthest.
 */
export function landmarksOf({ geometry, skeleton }, points, place, family) {
  const hip = place('thigh_l'), neck = place('neck_01'), male = family === 'male', size = (neck[1] - hip[1]) / (male ? .570 : .583);
  const { skinIndex, skinWeight } = geometry.attributes, armed = skeleton.bones.map(bone => arm.test(bone.name));
  const ROWS = 60, LOW = -.16, HIGH = .4, wide = new Float64Array(ROWS), deep = new Float64Array(ROWS);
  let crotch = Infinity;
  for (let i = 0; i < points.length / 3; i++) {
    const u = abs(points[3 * i]) / size, v = (points[3 * i + 1] - hip[1]) / size, w = (points[3 * i + 2] - hip[2]) / size;
    if (v < LOW || v >= HIGH || u > .3 || armed[skinIndex.getX(i)] && skinWeight.getX(i) > .3) continue;
    if (u < .006) crotch = min(crotch, v);
    const row = Math.floor((v - LOW) / (HIGH - LOW) * ROWS);
    for (let k = max(0, row - 1); k <= min(ROWS - 1, row + 1); k++) {
      wide[k] = max(wide[k], u);
      if (u < .13) deep[k] = min(deep[k], w);
    }
  }
  const level = k => LOW + (k + .5) * (HIGH - LOW) / ROWS;
  // The seat is a broad hump: its middle is steadier than its furthest vertex.
  const most = min(...deep.filter((_, k) => abs(level(k)) < .08));
  let sum = 0, apex = 0, waist = male ? .16 : .23, least = Infinity;
  for (let k = 0; k < ROWS; k++) {
    const v = level(k), near = abs(v) < .1 ? max(0, deep[k] / most - .85) ** 2 : 0;
    sum += near;
    apex += near * v;
    if (v > .12 && v < .28 && wide[k] < least) [least, waist] = [wide[k], v];
  }
  return { hip, size, male, crotch, waist, apex: { v: apex / sum, w: most } };
}

/** The volume inside the skin in cubic metres, with each point moved by what `by` returns for it. */
export function solidOf({ geometry }, points) {
  const index = wholeSkin(geometry).array, now = new Float64Array(points.length);
  return by => {
    now.set(points);
    if (by) for (let i = 0; i < now.length; i += 3) {
      const d = by(points[i], points[i + 1], points[i + 2]);
      for (let k = 0; k < 3; k++) now[i + k] += d[k];
    }
    let sum = 0;
    for (let f = 0; f < index.length; f += 3) {
      const a = 3 * index[f], b = 3 * index[f + 1], c = 3 * index[f + 2];
      sum += now[a] * (now[b + 1] * now[c + 2] - now[b + 2] * now[c + 1]) - now[a + 1] * (now[b] * now[c + 2] - now[b + 2] * now[c]) + now[a + 2] * (now[b] * now[c + 1] - now[b + 1] * now[c]);
    }
    return sum / 6;
  };
}
