const { abs, ceil, floor, max, min } = Math;

// Call `visit(texel, corners, weights)` for every texel under the triangles.
export function raster(uv, index, { u, v, size }, width, visit) {
  const seen = new Uint8Array(width * width), w = [0, 0, 0];
  for (let f = 0; f < index.length; f += 3) {
    const t = [index[f], index[f + 1], index[f + 2]];
    const X = t.map(i => (uv.getX(i) - u) / size * width - .5), Y = t.map(i => (uv.getY(i) - v) / size * width - .5);
    const area = (X[1] - X[0]) * (Y[2] - Y[0]) - (Y[1] - Y[0]) * (X[2] - X[0]);
    if (abs(area) < 1e-9) continue;
    // Reach two texels past the edge, so filtering finds no seam.
    const slack = 2 * max(...X.map((x, k) => Math.hypot(x - X[(k + 1) % 3], Y[k] - Y[(k + 1) % 3]))) / abs(area);
    const left = max(0, floor(min(...X) - 2)), right = min(width - 1, ceil(max(...X) + 2));
    const bottom = max(0, floor(min(...Y) - 2)), top = min(width - 1, ceil(max(...Y) + 2));
    const ax = (Y[2] - Y[0]) / area, ay = (X[0] - X[2]) / area, bx = (Y[0] - Y[1]) / area, by = (X[1] - X[0]) / area;
    for (let j = bottom; j <= top; j++) {
      for (let i = left; i <= right; i++) {
        w[1] = (i - X[0]) * ax + (j - Y[0]) * ay;
        w[2] = (i - X[0]) * bx + (j - Y[0]) * by;
        w[0] = 1 - w[1] - w[2];
        const low = min(w[0], w[1], w[2]), at = j * width + i;
        // Texels inside a triangle win over those beside one.
        if (low < -slack || seen[at] === 2 || (low < 0 && seen[at])) continue;
        seen[at] = low < 0 ? 1 : 2;
        visit(at, t, w);
      }
    }
  }
}
