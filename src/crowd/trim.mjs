// The shell runs on a little below every hem. Cut it off where the cloth ends,
// so hems are as crisp as the mesh allows and need no transparent texels.
const around = Array.from({ length: 8 }, (_, i) => [Math.cos(i * Math.PI / 4), Math.sin(i * Math.PI / 4)]);

// Past a hem, there is cloth straight above and nothing beside or below.
export function pastHem(rays, accept) {
  return (x, y, z) => {
    if (around.some(([a, b]) => rays.cast(x, y, z, a, 0, b, .03, accept)) || rays.cast(x, y, z, 0, -1, 0, .04, accept)) return false;
    return rays.cast(x, y, z, 0, 1, 0, .024, accept) || around.some(([a, b]) => rays.cast(x + .006 * a, y, z + .006 * b, 0, 1, 0, .024, accept));
  };
}

// Label the vertices that hang together over edges for which `same` holds.
function islands(n, index, same) {
  const up = Int32Array.from({ length: n }, (_, v) => v), find = v => { while (up[v] !== v) v = up[v] = up[up[v]]; return v; };
  for (let k = 0; k < index.length; k += 3) for (let j = 0; j < 3; j++) {
    const a = index[k + j], b = index[k + (j + 1) % 3];
    if (same(a, b)) up[find(a)] = find(b);
  }
  return Int32Array.from({ length: n }, (_, v) => find(v));
}
function tally(ids, amount) {
  const sums = new Map();
  ids.forEach((id, i) => sums.set(id, (sums.get(id) ?? 0) + amount(i)));
  return sums;
}

// Returns the rest of the mesh. `parents` holds [a, b, share] for every new
// vertex, which lies that share of the way from a to b.
export function trim({ position, index }, past) {
  const n = position.length / 3, gone = Uint8Array.from({ length: n }, (_, v) => (past(position[3 * v], position[3 * v + 1], position[3 * v + 2]) ? 1 : 0));
  // One or two vertices on their own are a crease, not a hem.
  const patch = islands(n, index, (a, b) => gone[a] === gone[b]), sizes = tally(patch, () => 1);
  for (let v = 0; v < n; v++) if (sizes.get(patch[v]) < 3) gone[v] ^= 1;
  const points = Array.from(position), parents = [], cuts = new Map(), out = [];
  const cut = (a, b) => {
    const [kept, lost] = gone[a] ? [b, a] : [a, b], key = kept * n + lost, known = cuts.get(key);
    if (known !== undefined) return known;
    const at = s => [0, 1, 2].map(k => position[3 * kept + k] + s * (position[3 * lost + k] - position[3 * kept + k]));
    let low = 0, high = 1;
    for (let i = 0; i < 7; i++) {
      const s = (low + high) / 2;
      if (past(...at(s))) high = s;
      else low = s;
    }
    points.push(...at(low));
    parents.push([kept, lost, low]);
    cuts.set(key, n + parents.length - 1);
    return n + parents.length - 1;
  };
  for (let k = 0; k < index.length; k += 3) {
    const corners = [index[k], index[k + 1], index[k + 2]], loop = [];
    corners.forEach((a, j) => {
      const b = corners[(j + 1) % 3];
      if (!gone[a]) loop.push(a);
      if (gone[a] !== gone[b]) loop.push(cut(a, b));
    });
    for (let j = 2; j < loop.length; j++) out.push(loop[0], loop[j - 1], loop[j]);
  }
  // Crumbs that the cut leaves behind go too.
  const piece = islands(points.length / 3, out, () => true), first = out.filter((_, k) => !(k % 3)).map(v => piece[v]);
  const at = v => points.slice(3 * v, 3 * v + 3), area = tally(first, i => {
    const [a, b, c] = [at(out[3 * i]), at(out[3 * i + 1]), at(out[3 * i + 2])], [x, y, z] = [0, 1, 2].map(k => b[k] - a[k]), [p, q, r] = [0, 1, 2].map(k => c[k] - a[k]);
    return Math.hypot(y * r - z * q, z * p - x * r, x * q - y * p) / 2;
  });
  const crumb = Math.max(...area.values()) / 300;
  return { position: Float32Array.from(points), index: Uint32Array.from(out.filter((_, k) => area.get(first[Math.floor(k / 3)]) > crumb)), parents };
}
