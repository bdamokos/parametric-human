// Straight rows between two bent edges cross where an edge turns back, as an
// armhole does behind a raised arm, and the cloth there would lie inside out.
// Set the points of the upper rows evenly between the edges instead, which keeps
// them in order whatever the shape of the edges.
const { floor, max, min } = Math;

// `spot(s, t)` gives the place [column, row] for shares across and up. The rows
// from the top down to `deep` of a panel of `nu` by `nv` are set anew. Returns a
// function like `spot`, straight between the points of the panel.
export function spread(spot, nu, nv, deep, passes = 40) {
  const w = nu + 1, U = new Float64Array(w * (deep + 1)), V = U.slice();
  for (let j = 0; j <= deep; j++) for (let i = 0; i < w; i++) [U[j * w + i], V[j * w + i]] = spot(i / nu, 1 - j / nv);
  for (let pass = 0; pass < passes; pass++) for (let j = 1; j < deep; j++) for (let i = 1; i < nu; i++) {
    const k = j * w + i, ua = (U[k + 1] - U[k - 1]) / 2, va = (V[k + 1] - V[k - 1]) / 2, ub = (U[k + w] - U[k - w]) / 2, vb = (V[k + w] - V[k - w]) / 2;
    const a = ub * ub + vb * vb + 1e-6, b = ua * ub + va * vb, c = ua * ua + va * va + 1e-6;
    for (const X of [U, V]) X[k] = (a * (X[k + 1] + X[k - 1]) + c * (X[k + w] + X[k - w]) - .5 * b * (X[k + w + 1] - X[k + w - 1] - X[k - w + 1] + X[k - w - 1])) / (2 * (a + c));
  }
  return between(spot, U, V, nu, nv, deep);
}

// In a corner between two edges the rows of `spread` lie far apart, and the cloth
// would stretch there. Sets the points of each row anew with `even(line)`, which
// gives them even steps. A tape over the cloth goes on following `spot`.
export function evenly(spot, nu, nv, deep, even) {
  const rows = Array.from({ length: deep + 1 }, (_, j) => Array.from({ length: nu + 1 }, (_, i) => spot(i / nu, 1 - j / nv)));
  for (let j = 1; j < deep; j++) rows[j] = even(rows[j]);
  const [U, V] = [0, 1].map(a => rows.flatMap(row => row.map(point => point[a])));
  return between(spot, U, V, nu, nv, deep);
}

// The place between the points of the upper rows, and `spot` below them.
function between(spot, U, V, nu, nv, deep) {
  const w = nu + 1;
  return (s, t) => {
    const y = (1 - t) * nv, x = s * nu;
    if (y > deep) return spot(s, t);
    const j = max(0, min(deep - 1, floor(y))), i = max(0, min(nu - 1, floor(x))), k = j * w + i, p = x - i, q = y - j;
    return [U, V].map(X => (1 - q) * ((1 - p) * X[k] + p * X[k + 1]) + q * ((1 - p) * X[k + w] + p * X[k + w + 1]));
  };
}
