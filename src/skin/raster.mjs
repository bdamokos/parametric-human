const { abs, ceil, floor, hypot, max, min } = Math;

// Call `visit(texel, corners, weights)` for every texel under the triangles.
// A window is a square of the map, unless it says how `high` it is.
export function raster(uv, index, { u, v, size, high = size }, width, visit) {
  const seen = new Uint8Array(width * width), w = [0, 0, 0], t = [0, 0, 0], X = [0, 0, 0], Y = [0, 0, 0], scale = width / size, rise = width / high;
  for (let f = 0; f < index.length; f += 3) {
    for (let k = 0; k < 3; k++) {
      t[k] = index[f + k];
      X[k] = (uv.getX(t[k]) - u) * scale - .5;
      Y[k] = (uv.getY(t[k]) - v) * rise - .5;
    }
    // Reach two texels past the edge, so filtering finds no seam.
    const left = max(0, floor(min(X[0], X[1], X[2]) - 2)), right = min(width - 1, ceil(max(X[0], X[1], X[2]) + 2));
    const bottom = max(0, floor(min(Y[0], Y[1], Y[2]) - 2)), top = min(width - 1, ceil(max(Y[0], Y[1], Y[2]) + 2));
    if (left > right || bottom > top) continue;
    const area = (X[1] - X[0]) * (Y[2] - Y[0]) - (Y[1] - Y[0]) * (X[2] - X[0]);
    if (abs(area) < 1e-9) continue;
    const slack = 2 * max(hypot(X[0] - X[1], Y[0] - Y[1]), hypot(X[1] - X[2], Y[1] - Y[2]), hypot(X[2] - X[0], Y[2] - Y[0])) / abs(area);
    const ax = (Y[2] - Y[0]) / area, ay = (X[0] - X[2]) / area, bx = (Y[0] - Y[1]) / area, by = (X[1] - X[0]) / area;
    for (let j = bottom; j <= top; j++) for (let i = left; i <= right; i++) {
      const b = (i - X[0]) * ax + (j - Y[0]) * ay, c = (i - X[0]) * bx + (j - Y[0]) * by, a = 1 - b - c;
      const low = a < b ? (a < c ? a : c) : b < c ? b : c, at = j * width + i;
      // Texels inside a triangle win over those beside one.
      if (low < -slack || seen[at] === 2 || (low < 0 && seen[at])) continue;
      seen[at] = low < 0 ? 1 : 2;
      w[0] = a;
      w[1] = b;
      w[2] = c;
      visit(at, t, w);
    }
  }
}
