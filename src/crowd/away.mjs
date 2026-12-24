// Which clothes come away from what they lie on. A cardigan rests on the
// trousers of somebody who stands and hangs a hand's breadth behind them in a
// stride. Drawn as one surface, both would stay sewn together at the hem.
import { Matrix4, Vector3 } from 'three';
import { contract } from '../contract.mjs';
import { placeOf } from './soup.mjs';

// Two layers belong apart when they lie within `near` metres and at some moment
// this much farther from each other on `enough` square metres or more.
const near = .025, apart = .025, enough = .003, { skin } = contract.asset.materials;

// Pairs of points, one on a surface and one right under it that belongs to
// something else, with the area they stand for.
function pairsOf({ position: P, normal: N, index: I, part, parts }, rays, groupOf, every = 4) {
  const pairs = [], point = new Vector3(), way = new Vector3(), u = new Vector3(), v = new Vector3(), a = new Vector3();
  for (let t = 0; t < part.length; t += every) {
    const own = groupOf[part[t]];
    if (own < 0 || parts[part[t]].name === skin) continue;
    const [i, j, k] = [3 * I[3 * t], 3 * I[3 * t + 1], 3 * I[3 * t + 2]];
    a.fromArray(P, i);
    const area = u.fromArray(P, j).sub(a).cross(v.fromArray(P, k).sub(a)).length() / 2;
    point.set(P[i] + P[j] + P[k], P[i + 1] + P[j + 1] + P[k + 1], P[i + 2] + P[j + 2] + P[k + 2]).divideScalar(3);
    way.set(N[i] + N[j] + N[k], N[i + 1] + N[j + 1] + N[k + 1], N[i + 2] + N[j + 2] + N[k + 2]).normalize();
    const hit = rays.cast(...point, -way.x, -way.y, -way.z, near, q => groupOf[part[q]] >= 0 && groupOf[part[q]] !== own);
    if (hit) pairs.push({ over: own, on: groupOf[part[hit.triangle]], area: every * area, gap: hit.t, points: [[t, 1 / 3, 1 / 3], [hit.triangle, hit.u, hit.v]] });
  }
  return pairs;
}

// Give each of them a layer of its own, from 2 on and the outermost first. What
// lies on it comes along: a brooch, the strap of a bag and the buckle on that.
// Pieces of one material are one garment, and the body stays where it is.
// `moments` are functions that put the figure into the poses it is baked in.
export function partClothes(soup, rays, moments) {
  const { index, parts } = soup, names = parts.map(({ name, mesh }) => name || mesh.uuid), known = [...new Set(names)], groupOf = parts.map(({ soft, layer }, i) => (soft || layer ? -1 : known.indexOf(names[i])));
  const pairs = moments.length ? pairsOf(soup, rays, groupOf) : [], places = parts.map(() => new Matrix4()), corner = new Vector3(), ends = [new Vector3(), new Vector3()];
  for (const pose of moments) {
    pose();
    parts.forEach((part, i) => { part.mesh.updateWorldMatrix(true, false); placeOf(part, places[i]); });
    for (const pair of pairs) if (!pair.off) {
      pair.points.forEach(([t, u, v], e) => {
        const own = soup.part[t], { mesh, start } = parts[own];
        ends[e].set(0, 0, 0);
        [1 - u - v, u, v].forEach((share, c) => ends[e].addScaledVector(mesh.getVertexPosition(index[3 * t + c] - start, corner).applyMatrix4(places[own]), share));
      });
      pair.off = ends[0].distanceTo(ends[1]) > pair.gap + apart;
    }
  }
  const area = pick => pairs.reduce((sum, pair) => sum + (pick(pair) ? pair.area : 0), 0), all = known.map((_, g) => g), lies = all.map(a => all.map(b => area(({ over, on }) => over === a && on === b) - area(({ over, on }) => over === b && on === a)));
  const loose = all.filter(g => area(({ over, off }) => over === g && off) > enough).sort((a, b) => lies[b][a]), layer = new Map(loose.map((g, i) => [g, i + 2]));
  for (let size = -1; layer.size > size;) {
    size = layer.size;
    for (const g of all) {
      const on = lies[g].indexOf(Math.max(...lies[g]));
      if (!layer.has(g) && lies[g][on] > 0 && layer.has(on)) layer.set(g, layer.get(on));
    }
  }
  parts.forEach((part, i) => { part.layer ||= layer.get(groupOf[i]) ?? 0; });
}
