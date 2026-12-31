// Which clothes come away from what they lie on. A cardigan rests on the
// trousers of somebody who stands and hangs a hand's breadth behind them in a
// stride. Drawn as one surface, both would stay sewn together at the hem.
import { Matrix4, Vector3 } from 'three';
import { contract } from '../contract.mjs';
import { kindOf } from '../shared/worn-surface.mjs';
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
    const other = q => groupOf[part[q]] >= 0 && groupOf[part[q]] !== own, hit = rays.cast(...point, -way.x, -way.y, -way.z, near, other), [from, out] = [point.toArray(), way.toArray()];
    if (hit) pairs.push({ covered: () => rays.cast(...from, ...out, near, other), over: own, on: groupOf[part[hit.triangle]], from: t, to: hit.triangle, area: every * area, gap: hit.t, points: [[t, 1 / 3, 1 / 3], [hit.triangle, hit.u, hit.v]] });
  }
  return pairs;
}

// Which of the connected pieces each triangle is part of. Corners in one place
// are one, whatever their normals or coordinates say.
function connected({ position: P, index: I, part }, wanted) {
  const root = new Map(), find = v => { for (let up; (up = root.get(v)) !== v; v = up) root.set(v, root.get(up)); return v; }, places = new Map(), out = new Int32Array(part.length).fill(-1);
  const corner = v => {
    const key = [0, 1, 2].map(k => Math.round(1e5 * P[3 * v + k])).join();
    if (!places.has(key)) { places.set(key, v); root.set(v, v); }
    return places.get(key);
  };
  part.forEach((own, t) => {
    if (!wanted(own)) return;
    out[t] = corner(I[3 * t]);
    for (const k of [1, 2]) root.set(find(corner(I[3 * t + k])), find(out[t]));
  });
  return out.map(v => (v < 0 ? v : find(v)));
}

// Give each of them a layer of its own, from 2 on and the outermost first. The
// clothes of one material are one garment. What lies on it comes along piece by
// piece: a brooch, the strap of a bag and the buckle on that, but not the clasp
// of the same metal down on the bag. The body stays where it is.
// `moments` puts the figure into the poses it is baked in, one after the other.
export function partClothes(soup, rays, moments) {
  const { index, part, parts } = soup, straps = new Set();
  const names = parts.map(({ name, mesh }) => {
    if (kindOf({ material: { name } }) !== 'strap') return name || mesh.uuid;
    // The face, padding and edges are one strap, including where it bridges
    // a lapel without moving far enough from the coat to count as loose.
    const strap = name.replace(/_(?:edge_|pad_)?strap.*$/, '_strap');
    straps.add(strap);
    return strap;
  });
  const known = [...new Set(names)], hair = new Set(part.filter((_, t) => soup.layer[t])), groupOf = parts.map(({ soft }, i) => (soft || hair.has(i) ? -1 : known.indexOf(names[i])));
  const pairs = pairsOf(soup, rays, groupOf), places = parts.map(() => new Matrix4()), corner = new Vector3(), ends = [new Vector3(), new Vector3()];
  for (const _ of moments) {
    parts.forEach((piece, i) => { piece.mesh.updateWorldMatrix(true, false); placeOf(piece, places[i]); });
    for (const pair of pairs) if (!pair.off) {
      pair.points.forEach(([t, u, v], e) => {
        const own = part[t], { mesh, start } = parts[own];
        ends[e].set(0, 0, 0);
        [1 - u - v, u, v].forEach((share, c) => ends[e].addScaledVector(mesh.getVertexPosition(index[3 * t + c] - start, corner).applyMatrix4(places[own]), share));
      });
      pair.off = ends[0].distanceTo(ends[1]) > pair.gap + apart;
    }
  }
  const area = pick => pairs.reduce((sum, pair) => sum + (pick(pair) ? pair.area : 0), 0), all = known.map((_, g) => g), lies = all.map(a => all.map(b => area(({ over, on }) => over === a && on === b) - area(({ over, on }) => over === b && on === a)));
  const loose = all.filter(g => straps.has(known[g]) && groupOf.includes(g) || area(({ over, off }) => over === g && off) > enough).sort((a, b) => lies[b][a]);
  if (!loose.length) return;
  // Garments that come away count as one, everything else by its pieces. A piece
  // goes with what it never leaves: a buckle reaches over the dress on both sides
  // of its strap, and a button of the dress pokes through it. Only what looks out
  // tells, as the back of a strap has the buckle beneath it too.
  const pieces = connected(soup, own => groupOf[own] >= 0 && names[own] !== skin && !loose.includes(groupOf[own])), itemOf = t => (pieces[t] < 0 ? `loose ${groupOf[part[t]]}` : pieces[t]), layer = new Map(loose.map((g, i) => [`loose ${g}`, i + 2])), under = new Map();
  for (const { from, to, area, covered, off } of pairs) if (!off && (pieces[from] >= 0 || pieces[to] >= 0) && !covered()) for (const [a, b, sign] of [[itemOf(from), itemOf(to), 1], [itemOf(to), itemOf(from), -1]]) {
    if (!under.has(a)) under.set(a, new Map());
    under.get(a).set(b, (under.get(a).get(b) ?? 0) + sign * area);
  }
  for (let size = -1; layer.size > size;) {
    size = layer.size;
    for (const [item, on] of under) {
      const [below, most] = [...on].reduce((best, next) => (next[1] > best[1] ? next : best));
      if (!layer.has(item) && most > 0 && layer.has(below)) layer.set(item, layer.get(below));
    }
  }
  // A garment stays whole: the lapels and the buttons of a coat, and the shirt in
  // its opening, go where the coat goes when that lies on a tunic that comes away.
  const sizes = known.map(() => new Map());
  part.forEach((own, t) => { if (pieces[t] >= 0 && /^Garment_/.test(names[own])) sizes[groupOf[own]].set(pieces[t], (sizes[groupOf[own]].get(pieces[t]) ?? 0) + 1); });
  for (const size of sizes) {
    const main = layer.get([...size].sort((a, b) => b[1] - a[1])[0]?.[0]);
    if (main) for (const piece of size.keys()) if (!layer.has(piece)) layer.set(piece, main);
  }
  part.forEach((own, t) => { if (groupOf[own] >= 0) soup.layer[t] = layer.get(itemOf(t)) ?? 0; });
}
