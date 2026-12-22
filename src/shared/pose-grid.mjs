// Cloth solved at fixed poses and blended between them. A shell is simulated
// at the corners of a grid over the few angles that shape it, each corner the
// first time a pose comes near. The corners depend on the grid alone, so the
// blend is the same whatever was shown before.
export function poseGrid(axes, solve) {
  const sizes = axes.map(a => a.length), corners = new Map();
  const cell = new Int32Array(axes.length), part = new Float64Array(axes.length);
  function corner(at) {
    let key = 0;
    for (let a = 0; a < at.length; a++) key = key * sizes[a] + at[a];
    let shape = corners.get(key);
    if (!shape) corners.set(key, shape = solve(Array.from(at, (i, a) => axes[a][i])));
    return shape;
  }
  // The solved shapes around a pose and their weights. Beyond the grid the
  // outermost shape holds.
  function around(values, visit) {
    for (let a = 0; a < axes.length; a++) {
      const knots = axes[a], v = values[a];
      let i = 0;
      while (i < knots.length - 2 && v > knots[i + 1]) i++;
      cell[a] = i;
      part[a] = knots.length > 1 ? Math.min(1, Math.max(0, (v - knots[i]) / (knots[i + 1] - knots[i]) * 1.08 - .04)) : 0;
    }
    const at = new Int32Array(axes.length);
    for (let c = 0; c < 1 << axes.length; c++) {
      let weight = 1;
      for (let a = 0; a < axes.length; a++) {
        const far = c >> a & 1;
        weight *= far ? part[a] : 1 - part[a];
        at[a] = cell[a] + far;
      }
      if (weight) visit(corner(at), weight);
    }
  }
  return {
    around,
    blend(values, out) {
      out.fill(0);
      around(values, (shape, weight) => { for (let k = 0; k < out.length; k++) out[k] += weight * shape[k]; });
      return out;
    },
    get solved() { return corners.size; },
  };
}
