// Where the seat, the crotch and the waist of a figure lie, read from its finest skin.
const { abs, hypot, max, min } = Math;
const arm = /^(upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_/;

// The skin of the base, also when it is partly cut away under clothes.
const wholeSkin = ({ userData, index }) => userData.fullIndex ?? index;

/**
 * The frame of a body in its bind pose: the middle between its hip joints, its
 * `size` against the base, and in metres of a body with size one the heights of
 * the crotch and the waist, the point of the seat that stands out furthest, how far
 * the lower belly does (`front`), the angle between chin and neck, and the left arm.
 */
export function landmarksOf({ geometry, skeleton }, points, place, family) {
  const hip = place('thigh_l'), neck = place('neck_01'), male = family === 'male', size = (neck[1] - hip[1]) / (male ? .570 : .583);
  const { skinIndex, skinWeight } = geometry.attributes, armed = skeleton.bones.map(bone => arm.test(bone.name));
  const ROWS = 60, LOW = -.16, HIGH = .4, wide = new Float64Array(ROWS), deep = new Float64Array(ROWS);
  let crotch = Infinity, front = 0;
  for (let i = 0; i < points.length / 3; i++) {
    const u = abs(points[3 * i]) / size, v = (points[3 * i + 1] - hip[1]) / size, w = (points[3 * i + 2] - hip[2]) / size;
    if (v < LOW || v >= HIGH || u > .3 || armed[skinIndex.getX(i)] && skinWeight.getX(i) > .3) continue;
    if (u < .006) crotch = min(crotch, v);
    if (u < .08 && v > -.05 && v < .01) front = max(front, w);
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
  const local = p => [abs(p[0]) / size, (p[1] - hip[1]) / size, (p[2] - hip[2]) / size];
  return { hip, size, male, crotch, waist, front, apex: { v: apex / sum, w: most }, throat: throatOf(points, local, place), arm: armOf(points, local, place, geometry, armed) };
}

// The front of the neck, and the height at which it turns into the underside of the chin.
function throatOf(points, local, place) {
  const neck = local(place('neck_01')), head = local(place('head')), STEP = .004, column = [];
  for (let i = 0; i < points.length; i += 3) {
    const [u, v, w] = local(points.slice(i, i + 3)), k = Math.floor((head[1] - .03 - v) / STEP);
    if (u < .008 && k >= 0 && v > neck[1] - .06) column[k] = max(column[k] ?? -Infinity, w);
  }
  const w = min(...column.filter(d => d > neck[2])), at = column.findIndex(d => d > neck[2] && d < w + .035);
  return { v: head[1] - .03 - at * STEP, w, middle: neck[2], base: neck[1] };
}

// The left upper arm: its joint, the way along it and its length, and how thick it is underneath.
function armOf(points, local, place, { attributes: { skinIndex, skinWeight } }, armed) {
  const from = local(place('upperarm_l')), to = local(place('lowerarm_l')), way = to.map((v, k) => v - from[k]), long = hypot(...way), along = way.map(v => v / long);
  // Down and somewhat back, square to the arm: where its loose skin hangs once it is held out.
  const down = [along[1], -along[0]].map(v => .88 * v / hypot(along[0], along[1])).concat(-.47), lean = down.reduce((sum, v, k) => sum + v * along[k], 0), square = down.map((v, k) => v - lean * along[k]), size = hypot(...square);
  const out = square.map(v => v / size), across = [along[1] * out[2] - along[2] * out[1], along[2] * out[0] - along[0] * out[2], along[0] * out[1] - along[1] * out[0]];
  let thick = 0;
  for (let i = 0; i < points.length / 3; i++) {
    if (!armed[skinIndex.getX(i)] || skinWeight.getX(i) < .9) continue;
    const p = local(points.slice(3 * i, 3 * i + 3)).map((v, k) => v - from[k]), t = p.reduce((sum, v, k) => sum + v * along[k], 0) / long;
    if (t > .45 && t < .7) thick = max(thick, p.reduce((sum, v, k) => sum + v * out[k], 0));
  }
  return { from, along, long, out, across, thick };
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
