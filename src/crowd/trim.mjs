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

// Returns the rest of the mesh. `parents` holds [a, b, share] for every new
// vertex, which lies that share of the way from a to b.
export function trim({ position, index }, past) {
  const n = position.length / 3, gone = Uint8Array.from({ length: n }, (_, v) => (past(position[3 * v], position[3 * v + 1], position[3 * v + 2]) ? 1 : 0));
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
  return { position: Float32Array.from(points), index: Uint32Array.from(out), parents };
}
