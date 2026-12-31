// Where a foot of somebody who loses the balance finds its footing on stairs, beside a kerb or on a slope. No Three.js.
// Metres on the floor, [x, z].
const plus = (a, b, s = 1) => [a[0] + s * b[0], a[1] + s * b[1]];

// Under an ankle the floor is level from `back` behind it to `front` ahead of it, `aside` to both sides: an `edge` where it drops
// may lie under the toes or the heel, `under`, but one where it rises stops the shoe.
const TREAD = { back: .06, front: .21, under: [.03, .11], aside: .03, edge: .03, most: .2 };
const firm = (height, p, ahead) => {
  const left = [ahead[1], -ahead[0]], { back, front, under, aside, edge } = TREAD;
  for (const across of [-aside, aside]) for (const [way, far, needs] of [[1, front, under[1]], [-1, back, under[0]]]) {
    let last = height(plus(p, left, across));
    if (Math.abs(last - height(p)) > edge) return false;
    for (let d = .03; d <= far + 1e-6; d += .03) { const y = height(plus(plus(p, ahead, way * d), left, across)); if (y - last > edge || last - y > edge && d <= needs) return false; if (last - y > edge) break; last = y; }
  }
  return true;
};
// Where a foot finds its footing, as close as possible to `p`: on a tread, a kerb or the street, and not on the edge between them. Null if there is none.
export function footing(height, p, ahead) {
  if (firm(height, p, ahead)) return p;
  const left = [ahead[1], -ahead[0]];
  for (let far = .02; far <= TREAD.most; far += .02) for (const [along, across] of [[far, 0], [-far, 0], [0, far], [0, -far]]) { const q = plus(plus(p, ahead, along), left, across); if (firm(height, q, ahead)) return q; }
  return null;
}
