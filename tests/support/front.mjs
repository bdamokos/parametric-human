// What a viewer in front of the face sees around one eye, drawn in software:
// the areas of eyeball and of skin seen from behind, in square millimetres. The
// moist tissue along the lids covers what is behind it.
import { Vector3 } from 'three';

const nearby = new WeakMap();

// Skin close to the eye, found once per geometry and side.
function region({ name, geometry }, eye, side) {
  if (!nearby.has(geometry)) nearby.set(geometry, {});
  const { index, attributes: { position } } = geometry, p = new Vector3(), found = nearby.get(geometry);
  return found[side] ??= Array.from({ length: index.count / 3 }, (_, k) => 3 * k)
    .filter(k => !/_body$/.test(name) || p.fromBufferAttribute(position, index.getX(k)).distanceTo(eye) < .04);
}

export function frontView(human, level, side, { step = .2e-3, width = .044, height = .032 } = {}) {
  human.root.updateMatrixWorld(true);
  const centre = human.bones['eye_' + side].getWorldPosition(new Vector3()), eye = new Vector3(...human.meta.eyes[side]);
  const W = Math.round(width / step), H = Math.round(height / step), depth = new Float32Array(W * H).fill(-1), seen = new Uint8Array(W * H);
  for (const mesh of human.lod[level]) {
    const kind = ['body', 'eyes', 'waterline'].findIndex(name => mesh.name === `LOD${level}_${name}`);
    if (kind < 0) continue;
    const { index, attributes: { color } } = mesh.geometry, points = new Map();
    const at = i => {
      if (!points.has(i)) points.set(i, mesh.localToWorld(mesh.getVertexPosition(i, new Vector3())).sub(centre));
      return points.get(i);
    };
    for (const k of region(mesh, eye, side)) {
      if (kind === 2 && [0, 1, 2].every(j => color.getW(index.getX(k + j)) < .5)) continue;
      const [a, b, c] = [0, 1, 2].map(j => at(index.getX(k + j)));
      const area = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
      if (!area) continue;
      const range = (from, to, size) => [Math.max(0, Math.ceil(from / step + size / 2)), Math.min(size - 1, Math.floor(to / step + size / 2))];
      const [x0, x1] = range(Math.min(a.x, b.x, c.x), Math.max(a.x, b.x, c.x), W), [y0, y1] = range(Math.min(a.y, b.y, c.y), Math.max(a.y, b.y, c.y), H);
      for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) {
        const x = (i - W / 2) * step - a.x, y = (j - H / 2) * step - a.y;
        const s = (x * (c.y - a.y) - (c.x - a.x) * y) / area, t = ((b.x - a.x) * y - x * (b.y - a.y)) / area;
        if (s < 0 || t < 0 || s + t > 1) continue;
        const z = a.z + s * (b.z - a.z) + t * (c.z - a.z), o = j * W + i;
        if (z <= depth[o]) continue;
        depth[o] = z;
        seen[o] = kind === 1 ? 1 : !kind && area < 0 ? 2 : 0;
      }
    }
  }
  const sum = what => seen.reduce((n, v) => n + (v === what), 0) * (step * 1e3) ** 2;
  return { eyeball: sum(1), backs: sum(2) };
}
