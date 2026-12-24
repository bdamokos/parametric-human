// A roll that can lose one mouthful. Both pieces are cut from one loaf along
// the same uneven line, so nothing changes in view when they come apart.
import { BufferGeometry, Color, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial } from 'three';
import { draw, keyOf } from '../solvers/seeded.mjs';

const key = keyOf('crumb', 3);
// Smooth noise from a few waves with fixed random phases.
const waves = Array.from({ length: 9 }, (_, i) => [0, 1, 2, 3].map(k => draw(key, 4 * i + k)));
const uneven = (x, z, scale) => waves.reduce((sum, [a, b, c, d]) => sum + Math.sin(scale * ((a - .5) * x + (b - .5) * z) * 2 + 6.28 * c) * (.4 + d), 0) / 7;

export function roll({ radius, height, bite, color }, segments) {
  const half = height / 2, line = half - bite;
  // The front teeth leave an arch with a notch each. Between the two rows
  // the crumb tears and stands up.
  const cut = (x, z) => {
    const across = x / radius, up = z / radius;
    return line - .0055 * (1 - across * across) + .0012 * Math.abs(Math.sin(Math.PI * x / .0078)) * Math.min(1, Math.abs(up) * 2)
      + .0045 * (1 - up * up) ** 2 + .0011 * uneven(x, z, 900) + .0006 * uneven(z, x, 2600);
  };
  const width = y => {
    const cap = Math.max(0, (Math.abs(y) - half + .013) / .013);
    return radius * Math.sqrt(Math.max(0, 1 - cap ** 2.4)) * (1 + .035 * Math.sin(260 * y) * Math.sin(95 * y + 1));
  };
  const crust = new Color(color), dark = new Color('#8f4f1e'), crumb = new Color('#f2dfb4'), shade = new Color('#d9b97e'), c = new Color();
  const material = new MeshStandardMaterial({ vertexColors: true, roughness: .82 });
  function piece(name, top) {
    const rings = top ? 22 : 40, inner = 14, n = segments, points = [], colors = [], index = [];
    const push = (x, y, z, paint) => { points.push(x, y, z); paint.toArray(colors, colors.length); };
    // The crust, from the closed end to the cut.
    for (let j = 0; j <= rings; j++) for (let i = 0; i < n; i++) {
      const a = 2 * Math.PI * i / n, u = 1 - (1 - j / rings) ** 1.6, end = top ? half : -half;
      const edge = cut(radius * Math.cos(a), radius * Math.sin(a)), y = end + (edge - end) * u, r = width(y);
      const x = r * Math.cos(a), z = r * Math.sin(a);
      c.copy(crust).lerp(dark, Math.min(1, Math.max(0, .30 + .34 * Math.sin(a) + .32 * uneven(3 * x + y, 2 * z + y, 420))));
      if (j === rings) c.lerp(crumb, .45);
      push(x, y, z, c);
    }
    const wall = points.length / 3 - n;
    // The crumb inside, ring by ring to the middle.
    const first = points.length / 3;
    for (let j = 0; j <= inner; j++) for (let i = 0; i < n; i++) {
      const a = 2 * Math.PI * i / n, k = 1 - j / inner, x = k * points[3 * (wall + i)], z = k * points[3 * (wall + i) + 2];
      const pore = Math.max(0, uneven(x, z, 5200));
      c.copy(crumb).lerp(shade, Math.min(1, .9 * pore + (k > .93 ? .8 : 0)));
      push(x, cut(x, z) - (top ? -1 : 1) * .0009 * pore * (k < 1 ? 1 : 0), z, c);
    }
    const quad = (a, b, d, e) => top ? index.push(a, b, d, d, b, e) : index.push(a, d, b, b, d, e);
    for (const [from, count] of [[0, rings], [first, inner]]) for (let j = 0; j < count; j++) for (let i = 0; i < n; i++) {
      const k = (i + 1) % n;
      quad(from + j * n + i, from + j * n + k, from + (j + 1) * n + i, from + (j + 1) * n + k);
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(points, 3));
    geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
    geometry.setIndex(index);
    geometry.computeVertexNormals();
    const mesh = new Mesh(geometry, material);
    mesh.name = name;
    mesh.castShadow = mesh.receiveShadow = true;
    const rest = Float32Array.from(points), { position } = geometry.attributes;
    let last = 0;
    // The teeth press the soft end together, most where they meet.
    mesh.userData.squeeze = amount => {
      if (amount === last) return;
      last = amount;
      for (let i = 0; i < rest.length; i += 3) {
        const away = (rest[i + 1] - line) / (top ? .030 : .014);
        const near = amount * Math.exp(-away * away);
        position.array[i] = rest[i] * (1 + .16 * near);
        position.array[i + 2] = rest[i + 2] * (1 - near);
      }
      position.needsUpdate = true;
      geometry.computeVertexNormals();
    };
    return mesh;
  }
  const body = piece('body', false), mouthful = piece('bite', true), group = new Group();
  group.add(body);
  return { group, body, mouthful };
}
