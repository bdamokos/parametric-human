// Lay teeth and a pull along the two cut edges of the jacket placket. Each
// piece takes the local skin weights of the tape so it moves with the chest.
import { Vector3 } from 'three';

export function addZip({ vertices, palette, paint, level }) {
  const edges = [-1, 1].map(side => vertices.filter(v =>
    Math.abs(v.p.x - .002 * side) < 1e-6 && v.p.z > .025).sort((a, b) => a.p.y - b.p.y));
  if (edges.some(path => path.length < 2)) return;
  const bottom = Math.max(...edges.map(path => path[0].p.y));
  const top = Math.min(...edges.map(path => path.at(-1).p.y));
  if (top - bottom < .05) return;
  function sample(path, y) {
    const i = Math.max(1, path.findIndex(v => v.p.y >= y));
    const a = path[i - 1], b = path[i];
    const t = (y - a.p.y) / Math.max(1e-8, b.p.y - a.p.y);
    return {
      p: a.p.clone().lerp(b.p, t),
      parts: [...a.parts.map(([id, w]) => [id, w * (1 - t)]), ...b.parts.map(([id, w]) => [id, w * t])],
    };
  }
  function block(x, y, z, width, length, height, colour) {
    const loops = [-1, 1].map(end => {
      const row = y + end * length / 2;
      const { p, parts } = sample(edges[x > 0 ? 1 : 0], row);
      return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, w]) => ({
        p: new Vector3(x + u * width / 2, row, p.z + z + w * height / 2),
        n: new Vector3(u, end, w).normalize(), parts, depth: 0,
      }));
    });
    const [a, b] = loops;
    paint(a, colour);
    paint(b.toReversed(), colour);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      paint([a[i], b[i], b[j], a[j]], colour);
    }
  }
  const dark = palette.push(palette[2].clone().multiplyScalar(.28)) - 1;
  const light = palette.push(palette[3].clone().multiplyScalar(.64)) - 1;
  if (!level) for (let i = 0, y = bottom + .003; y < top - .015; i++, y += .0028) {
    block(i % 2 ? .0008 : -.0008, y, .0005, .0036, .0017, .0019, i % 2 ? dark : light);
  }
  // The lifting tab has a real opening. It hangs flat over the slider and the
  // teeth, so that a necklace can pass over it.
  block(0, top - .008, .0015, .010, .013, .005, dark);
  block(0, top - .007, .004, .006, .008, .003, light);
  for (const sign of [-1, 1]) block(sign * .0035, top - .018, .004, .0021, .018, .002, 3);
  block(0, top - .009, .005, .009, .003, .002, 3);
  block(0, top - .028, .004, .009, .005, .002, 3);
}
