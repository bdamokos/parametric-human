const { abs, ceil, max, min } = Math;

/** Twice the area of a flat triangle, below zero when it is seen from behind. */
export const areaOf = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);

/** The height of a triangle over a place, or NaN beside it. Its corners are [across, along, height]. */
export function heightAt(a, b, c, x, y, area = areaOf(a, b, c)) {
  const s = ((x - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (y - a[1])) / area, t = ((b[0] - a[0]) * (y - a[1]) - (x - a[0]) * (b[1] - a[1])) / area;
  return s < -1e-6 || t < -1e-6 || s + t > 1 + 1e-6 ? NaN : a[2] + s * (b[2] - a[2]) + t * (c[2] - a[2]);
}

/** Visit the places of a grid that a triangle covers, with its height there. Without `columns` the grid goes round. */
export function raster(a, b, c, rows, columns, visit) {
  const area = areaOf(a, b, c);
  if (abs(area) < 1e-9) return;
  for (let j = max(0, ceil(min(a[1], b[1], c[1]))); j <= min(rows - 1, max(a[1], b[1], c[1])); j++) {
    for (let i = max(columns ? 0 : -Infinity, ceil(min(a[0], b[0], c[0]))); i <= min(columns ? columns - 1 : Infinity, max(a[0], b[0], c[0])); i++) {
      const height = heightAt(a, b, c, i, j, area);
      if (height === height) visit(i, j, height);
    }
  }
}
