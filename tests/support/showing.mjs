// What a viewer sees of the body through the cloth over it. Looks from the front,
// the back and both sides, or from one side, one ray for every 3 mm.
export const sides = { left: [2, 1, 0, 1], right: [2, 1, 0, -1] };
const step = .003, views = [[0, 1, 2, 1], [0, 1, 2, -1], sides.left, sides.right];

export function placed(mesh) {
  const point = mesh.position.clone(), out = new Float32Array(3 * mesh.geometry.attributes.position.count);
  mesh.updateWorldMatrix(true, false);
  for (let i = 0; i < out.length / 3; i++) mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld).toArray(out, 3 * i);
  return out;
}

// The nearest or, `beyond` a depth, the next face along each ray.
function scan(points, index, [u, v, d, sign], use, beyond, least = beyond ? 0 : .25) {
  const seen = new Map();
  for (let k = 0; k < index.length; k += 3) {
    const [a, b, c] = [3 * index[k], 3 * index[k + 1], 3 * index[k + 2]];
    if (!use(index[k])) continue;
    const ax = points[a + u] / step, ay = points[a + v] / step, bx = points[b + u] / step - ax, by = points[b + v] / step - ay, cx = points[c + u] / step - ax, cy = points[c + v] / step - ay, area = bx * cy - by * cx;
    // Faces whose edge is turned to the viewer, and those that look away, unless `least` lets them in.
    const across = [0, 1, 2].map(i => points[b + i] - points[a + i]), along = [0, 1, 2].map(i => points[c + i] - points[a + i]);
    const normal = [0, 1, 2].map(i => across[(i + 1) % 3] * along[(i + 2) % 3] - across[(i + 2) % 3] * along[(i + 1) % 3]), front = sign * normal[d] / (Math.hypot(...normal) || 1);
    if (Math.abs(area) < 1e-9 || front < least) continue;
    for (let y = Math.ceil(ay + Math.min(0, by, cy)); y <= ay + Math.max(0, by, cy); y++) for (let x = Math.ceil(ax + Math.min(0, bx, cx)); x <= ax + Math.max(0, bx, cx); x++) {
      const s = ((x - ax) * cy - (y - ay) * cx) / area, t = (bx * (y - ay) - by * (x - ax)) / area;
      if (s < 0 || t < 0 || s + t > 1) continue;
      const key = x * 65536 + y, depth = sign * (points[a + d] + s * across[d] + t * along[d]), known = seen.get(key);
      if (beyond ? depth > (beyond.get(key)?.depth ?? Infinity) && !(depth >= known?.depth) : !(depth <= known?.depth)) seen.set(key, { depth, front, id: index[k] });
    }
  }
  return seen;
}

// The area in square centimetres where `body` stands out of `cloth` by .7 to 30 mm.
// `parts` gives a vertex the part of the body it belongs to, from 1: an arm in
// front of the cloth hides it without coming through, and so does a hand, 0. With `all`
// that is drawn, only what nothing else hides counts, be it an arm or a fold seen from inside.
export function showing(cloth, body, parts, from = views, all = []) {
  let count = 0;
  const top = placed(cloth), under = body.map(placed);
  for (const view of from) {
    const over = scan(top, cloth.geometry.index.array, view, () => true), first = all.map(mesh => scan(placed(mesh), mesh.geometry.index.array, view, () => true, null, -1));
    for (const [i, mesh] of body.entries()) for (const [key, { depth, id }] of scan(under[i], mesh.geometry.index.array, view, j => parts(mesh, j), over)) {
      const sheet = over.get(key), out = (depth - sheet.depth) * sheet.front;
      if (out > .0007 && out < .03 && parts(mesh, id) && parts(mesh, id) === parts(cloth, sheet.id) && first.every(seen => !(seen.get(key)?.depth > depth + 1e-6))) count++;
    }
  }
  return count * step * step * 1e4;
}

// The area in square centimetres of the parts of `body` that no cloth covers.
export function bare(clothes, body, parts, from = views) {
  let count = 0;
  for (const view of from) {
    const over = clothes.map(mesh => scan(placed(mesh), mesh.geometry.index.array, view, () => true, null, -1));
    for (const mesh of body) for (const [key, { depth }] of scan(placed(mesh), mesh.geometry.index.array, view, i => parts(mesh, i), null, 0)) {
      if (over.every(seen => !(seen.get(key)?.depth > depth - .0007))) count++;
    }
  }
  return count * step * step * 1e4;
}

// The area in square centimetres of `cloth` that shows its inside to somebody in front who
// looks down by an angle in degrees, where nothing else of `all` hides it.
export function insideOut(cloth, all, down, use = () => true) {
  const angle = down * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle);
  const tipped = mesh => { const out = placed(mesh); for (let i = 0; i < out.length; i += 3) [out[i + 1], out[i + 2]] = [cos * out[i + 1] - sin * out[i + 2], sin * out[i + 1] + cos * out[i + 2]]; return out; };
  const [own, ...others] = [cloth, ...all.filter(mesh => mesh !== cloth)].map(mesh => scan(tipped(mesh), mesh.geometry.index.array, views[0], () => true, null, -1));
  return [...own].filter(([key, { depth, front, id }]) => front < 0 && use(id) && others.every(seen => !(seen.get(key)?.depth > depth))).length * step * step * 1e4;
}
