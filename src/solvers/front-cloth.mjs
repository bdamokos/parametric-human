// The parted fronts of a jacket as they close from the hem up. The nets of cloth of
// worn-open.mjs are solved for a row of heights, and the jacket goes evenly from one
// to the next. Metres and seconds, in the space of the pattern.
import { motionStates } from '../shared/cloth.mjs';
import { finish } from '../shared/pose-grid.mjs';
import { fronts } from '../shared/worn-handles.mjs';
import { clamp, vec } from './habit-body.mjs';

const made = new WeakMap(), STAGES = 9;
// Small pieces that are sewn on, by the triangles that hang together: buttons, the slider.
function loosePieces({ index: { array }, attributes: { position } }, closed) {
  const up = Int32Array.from({ length: position.count }, (_, i) => i), root = i => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
  // Neighbours share places, not always vertices.
  const same = new Map();
  const used = new Set(array);
  for (const i of used) { const key = [0, 1, 2].map(c => Math.round(closed[3 * i + c] * 2e4)).join(); if (same.has(key)) up[root(i)] = root(same.get(key)); else same.set(key, i); }
  for (let k = 0; k < array.length; k += 3) { up[root(array[k])] = root(array[k + 1]); up[root(array[k + 1])] = root(array[k + 2]); }
  const all = new Map();
  for (const i of used) { const r = root(i); if (!all.has(r)) all.set(r, { ids: [], low: vec(9, 9, 9), high: vec(-9, -9, -9) }); const one = all.get(r), p = vec().fromArray(closed, 3 * i); one.ids.push(i); one.low.min(p); one.high.max(p); }
  return [...all.values()].map(one => ({ ...one, middle: one.low.clone().lerp(one.high, .5), size: one.high.clone().sub(one.low) }));
}

// `share` tells how far the jacket is closed, from the next pose on: 0 hangs open, 1 has the
// two hems together, and from there to 2 the fastening goes up to the throat.
export const closingFront = human => finish(findingFront(human));
// The same in short steps.
export function* findingFront(human) {
  const front = fronts.get(human);
  if (!front) throw new RangeError('The figure wears no jacket with both fronts open. Set `open` on one');
  if (made.has(front)) return made.get(front);
  const { pieces, open: hung, fall, lay, seam, edge: rim, top, hem } = front, foot = share => hem + (top - hem) * clamp(share - 1), feet = Array.from({ length: STAGES }, (_, k) => hem + (top - hem) * k / (STAGES - 1));
  const stand = ({ array, count }) => ({ count, array: new Float32Array(array.length), getX(i) { return this.array[3 * i]; }, getY(i) { return this.array[3 * i + 1]; }, getZ(i) { return this.array[3 * i + 2]; }, setXYZ(i, x, y, z) { this.array[3 * i] = x; this.array[3 * i + 1] = y; this.array[3 * i + 2] = z; } });
  const placed = function* (net) { const out = []; for (const piece of pieces) { yield; const { position, normal } = piece.geometry.attributes, p = stand(position), n = stand(normal); lay(piece, net, p, n); out.push([p.array, n.array]); } return out; };
  // From the throat down, each net sets out from the one above it.
  const falls = [], moves = [];
  for (const y of feet.toReversed()) {
    yield;
    falls.unshift(fall(y, falls[0]));
  }
  const nets = [hung, ...falls], open = yield* placed(hung);
  for (const net of falls) {
    const move = yield* placed(net);
    move.forEach((pair, k) => pair.forEach((list, c) => { for (let i = 0; i < list.length; i++) list[i] -= open[k][c][i]; }));
    moves.push(move);
  }
  // What is sewn on, and the slider that sits at the foot of a zip.
  const sewn = pieces.map(({ geometry, closed }) => loosePieces(geometry, closed[0]).filter(({ middle, size }) => size.length() < .045 && Math.abs(middle.x - seam(middle.y).x) < .03));
  const slider = sewn.map(list => list.filter(({ middle, size }) => middle.y < hem + .05 && size.x < .02 && size.y < .03 && Math.abs(middle.x - seam(middle.y).x) < .008));
  const stage = share => { const x = clamp(share - 1) * (STAGES - 1), a = Math.min(STAGES - 2, Math.floor(x)); return [a, x - a, clamp(share)]; };
  // Where the edge of a front is at a height, in the pattern and in the pose. The latter goes by the
  // stitch of the outer cloth that is nearest to it.
  const edge = (share, side, y) => { const [a, u, first] = stage(share); return rim(nets[0], side, y).lerp(rim(nets[a + 1], side, y).lerp(rim(nets[a + 2], side, y), u), first); };
  const near = new Map(), mesh = human.lod[0].find(one => one.geometry === pieces[0].geometry);
  function worn(point, side, y) {
    const key = `${side} ${Math.round(y * 100)}`;
    if (!near.has(key)) { const { side: own, closed: [list] } = pieces[0], to = seam(y); let best = Infinity, spot = 0; for (let i = 0; i < own.length; i++) { const d = (list[3 * i] - to.x) ** 2 + (list[3 * i + 1] - y) ** 2 + (list[3 * i + 2] - to.z) ** 2; if (own[i] === side && d < best) { best = d; spot = i; } } near.set(key, spot); }
    return mesh.localToWorld(mesh.applyBoneTransform(near.get(key), point));
  }
  // Clothes are laid with the fronts as they hang open. This comes on top, in every pose.
  const { quietly } = motionStates.get(human), levels = human.lod.map(meshes => pieces.filter(({ geometry }) => meshes.some(one => one.geometry === geometry))), bases = new Map();
  let shut = 0;
  const lift = list => quietly(() => { for (const piece of list) if (bases.has(piece)) {
    const { position, normal } = piece.geometry.attributes;
    [position, normal].forEach((attribute, c) => { attribute.array.set(bases.get(piece)[c]); attribute.needsUpdate = true; });
    bases.delete(piece);
  } });
  const put = list => quietly(() => { for (const piece of shut > 0 ? list : []) {
    const k = pieces.indexOf(piece), { position, normal } = piece.geometry.attributes, [a, u, first] = stage(shut), ride = seam(foot(shut)).sub(seam(hem));
    bases.set(piece, [position.array.slice(), normal.array.slice()]);
    [position, normal].forEach((attribute, c) => {
      const { array } = attribute, [from, to] = [moves[a][k][c], moves[a + 1][k][c]];
      for (let i = 0; i < array.length; i++) array[i] += first * (from[i] + u * (to[i] - from[i]));
      attribute.needsUpdate = true;
    });
    for (const { ids } of slider[k]) for (const i of ids) { position.array[3 * i] += ride.x; position.array[3 * i + 1] += ride.y; position.array[3 * i + 2] += ride.z; }
  } });
  human.plugins.get(mesh.userData.garment).closing = { hang: level => put(levels[level]), release: level => lift(levels[level]) };
  const out = { get share() { return shut; }, set share(to) { shut = to; }, edge, worn, pieces, seam, top, hem, foot, sewn, slider };
  made.set(front, out);
  return out;
}
