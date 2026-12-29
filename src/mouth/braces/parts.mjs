// Gathers small parts of one material into one geometry, and the solids they are made of.
import { BufferAttribute, BufferGeometry, ShapeUtils, Vector2, Vector3 } from 'three';

export const v = (x, y, z) => new Vector3(x, y, z);

export class Parts {
  position = [];
  color = [];
  index = [];
  joints = [];
  weights = [];

  /**
   * Add points with their faces. `color` is linear, `shade` a list that darkens
   * single points where little light gets in. `joint` is one joint for all, or a
   * function that returns two joints and the share of the second.
   */
  add([points, faces, shade], { color, joint }) {
    const first = this.position.length / 3;
    points.forEach((p, i) => {
      const s = shade?.[i] ?? 1, [a, b, w] = typeof joint === 'function' ? joint(i) : [joint, 0, 0];
      this.position.push(p.x, p.y, p.z);
      this.color.push(s * color.r, s * color.g, s * color.b);
      this.joints.push(a, b, 0, 0);
      this.weights.push(1 - w, w, 0, 0);
    });
    for (const face of faces) this.index.push(...face.map(i => first + i));
  }

  geometry() {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.position), 3));
    g.setAttribute('color', new BufferAttribute(new Float32Array(this.color), 3));
    g.setAttribute('skinIndex', new BufferAttribute(new Uint16Array(this.joints), 4));
    g.setAttribute('skinWeight', new BufferAttribute(new Float32Array(this.weights), 4));
    g.setIndex(this.index);
    // Weighted by area, so a narrow bevel bends the light and the faces beside it stay flat.
    g.computeVertexNormals();
    return g;
  }
}

/** Faces between rings of `size` points. Seen against the way on, a ring runs counter-clockwise. */
export function skin(rings, size, closed = false) {
  const faces = [];
  for (let r = 0; r < rings - (closed ? 0 : 1); r++) for (let i = 0; i < size; i++) {
    const next = ((r + 1) % rings) * size, a = r * size + i, b = r * size + (i + 1) % size, c = next + i, d = next + (i + 1) % size;
    faces.push([a, b, d], [a, d, c]);
  }
  return faces;
}

/** A tube along points. `section` is its outline as [side, up] pairs, `ups` the way up at each point or one for all. */
export function tube(path, section, ups, { closed = false, scale } = {}) {
  const points = [], n = path.length, way = v(), side = v(), up = v();
  path.forEach((p, i) => {
    way.subVectors(path[closed ? (i + 1) % n : Math.min(n - 1, i + 1)], path[closed ? (i + n - 1) % n : Math.max(0, i - 1)]).normalize();
    const given = ups[i] ?? ups[0], s = scale?.[i] ?? 1;
    up.copy(given).addScaledVector(way, -way.dot(given)).normalize();
    side.crossVectors(up, way);
    for (const [a, b] of section) points.push(p.clone().addScaledVector(side, s * a).addScaledVector(up, s * b));
  });
  const size = section.length, faces = skin(n, size, closed), last = (n - 1) * size;
  if (!closed) for (let i = 1; i < size - 1; i++) faces.push([0, i + 1, i], [last, last + i, last + i + 1]);
  return [points, faces];
}

export const round = (radius, sides) => Array.from({ length: sides }, (_, i) => {
  const a = 2 * Math.PI * (i + .5) / sides;
  return [radius * Math.cos(a), radius * Math.sin(a)];
});

/**
 * A block with the outline `profile` in the plane of (y, z), from `from` to `to`
 * along x, its two ends bevelled by [along x, inwards]. The outline runs counter-clockwise seen from +x.
 */
export function block(profile, from, to, [long, bevel]) {
  const n = profile.length, inner = profile.map(([y, z], i) => {
    const [y0, z0] = profile[(i + n - 1) % n], [y1, z1] = profile[(i + 1) % n];
    const a = new Vector2(y - y0, z - z0).normalize(), b = new Vector2(y1 - y, z1 - z).normalize(), m = new Vector2(-a.y - b.y, a.x + b.x).normalize();
    return [y + bevel * m.x, z + bevel * m.y];
  });
  const rings = [[from, inner], [from + long, profile], [to - long, profile], [to, inner]];
  const points = rings.flatMap(([x, outline]) => outline.map(([y, z]) => v(x, y, z)));
  const caps = ShapeUtils.triangulateShape(inner.map(([y, z]) => new Vector2(y, z)), []);
  return [points, [...skin(4, n), ...caps.map(([a, b, c]) => [a, c, b]), ...caps.map(([a, b, c]) => [3 * n + a, 3 * n + b, 3 * n + c])]];
}
