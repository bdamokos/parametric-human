// The strap of a bag while hands move it: a soft line of points between its two
// ends that hangs, bends a little, and lies on whatever it meets. Points move by their
// places alone (position based dynamics), so the same steps give the same strap.
// Metres and seconds in the space of the figure's root.
const FALL = -9.81, dampen = 3.2;

// Even points on a line, as numbers in a row.
export function evenly(points, n) {
  const far = [0];
  for (let i = 1; i < points.length; i++) far.push(far[i - 1] + points[i].distanceTo(points[i - 1]));
  const out = new Float64Array(3 * n);
  for (let i = 0, k = 1; i < n; i++) {
    const s = far.at(-1) * i / (n - 1);
    while (k < points.length - 1 && far[k] < s) k++;
    const u = Math.min(1, (s - far[k - 1]) / Math.max(1e-9, far[k] - far[k - 1]));
    for (const [c, name] of ['x', 'y', 'z'].entries()) out[3 * i + c] = points[k - 1][name] + (points[k][name] - points[k - 1][name]) * u;
  }
  return out;
}

export function strapRope(points, n = 48) {
  const x = evenly(points, n), old = x.slice();
  // Two points at least `least` and at most `most` apart.
  function keep(i, j, least, most, firm, a = .5, b = .5) {
    const dx = x[3 * j] - x[3 * i], dy = x[3 * j + 1] - x[3 * i + 1], dz = x[3 * j + 2] - x[3 * i + 2], d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-9;
    const off = d < least ? d - least : d > most ? d - most : 0;
    if (!off) return;
    const k = firm * off / d / (a + b);
    x[3 * i] += a * k * dx; x[3 * i + 1] += a * k * dy; x[3 * i + 2] += a * k * dz;
    x[3 * j] -= b * k * dx; x[3 * j + 1] -= b * k * dy; x[3 * j + 2] -= b * k * dz;
  }
  return {
    x, n,
    // `ends` are two places, `pins` hold points elsewhere: [index, place]. `draw(i, out)`
    // gives a wish and how firmly, `meet(x, k)` moves the point at k out of what is solid.
    step(dt, length, { ends, pins = [], draw, meet }, { times = 8, stiff = .3 } = {}) {
      const rest = length / (n - 1), slow = Math.exp(-dampen * dt), wish = [0, 0, 0];
      const fixed = [[0, ends[0]], ...pins, [n - 1, ends[1]]], held = new Uint8Array(n);
      for (let i = 0; i < 3 * n; i += 3) for (let c = 0; c < 3; c++) {
        const v = Math.max(-.02, Math.min(.02, x[i + c] - old[i + c])) * slow;
        old[i + c] = x[i + c];
        x[i + c] += v + (c === 1 ? FALL * dt * dt : 0);
      }
      if (draw) for (let i = 1; i < n - 1; i++) { const w = draw(i / (n - 1), wish); if (w) for (let c = 0; c < 3; c++) x[3 * i + c] += w * (wish[c] - x[3 * i + c]); }
      for (const [i] of fixed) held[i] = 1;
      const hold = () => { for (const [i, p] of fixed) { x[3 * i] = p.x; x[3 * i + 1] = p.y; x[3 * i + 2] = p.z; } };
      hold();
      for (let round = 0; round < times; round++) {
        const link = i => keep(i, i + 1, .97 * rest, rest, 1, held[i] ? 0 : 1, held[i + 1] ? 0 : 1), both = i => held[i] && held[i + 1] ? null : link(i);
        for (let i = 0; i < n - 1; i++) both(i);
        for (let i = n - 2; i >= 0; i--) both(i);
        for (const far of [4, 9]) for (let i = 0; i + far < n; i++) keep(i, i + far, (far < 5 ? .95 : .8) * far * rest, Infinity, stiff, held[i] ? 1e-6 : 1, held[i + far] ? 1e-6 : 1);
        for (let k = 0; k < 3 * n; k += 3) if (!held[k / 3]) meet(x, k);
        hold();
      }
    },
  };
}
