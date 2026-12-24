// A roll that can lose one mouthful. Until then it is drawn in one piece. The
// two parts are cut from that loaf along the same uneven line.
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
    return line - .0075 * (1 - across * across) + .0012 * Math.abs(Math.sin(Math.PI * x / .0078)) * Math.min(1, Math.abs(up) * 2)
      + .0045 * (1 - up * up) ** 2 + .0011 * uneven(x, z, 900) + .0006 * uneven(z, x, 2600);
  };
  const width = y => {
    const cap = Math.max(0, (Math.abs(y) - half + .013) / .013);
    return radius * Math.sqrt(Math.max(0, 1 - cap ** 2.4)) * (1 + .035 * Math.sin(260 * y) * Math.sin(95 * y + 1));
  };
  const crust = new Color(color), dark = new Color('#7f4419'), crumb = new Color('#f8edd2'), shade = new Color('#e3c993'), c = new Color();
  const material = new MeshStandardMaterial({ vertexColors: true, roughness: .82 });
  const n = segments, inner = 14, count = top => top ? 22 : 40;
  // The crust, from the closed end to the cut.
  function skin(top, open, push) {
    const rings = count(top), end = top ? half : -half;
    for (let j = 0; j <= rings; j++) for (let i = 0; i < n; i++) {
      const a = 2 * Math.PI * i / n, u = 1 - (1 - j / rings) ** 1.6;
      const edge = cut(radius * Math.cos(a), radius * Math.sin(a)), y = end + (edge - end) * u, r = width(y);
      const x = r * Math.cos(a), z = r * Math.sin(a);
      c.copy(crust).lerp(dark, Math.min(1, Math.max(0, .30 + .34 * Math.sin(a) + .32 * uneven(3 * x + y, 2 * z + y, 420))));
      if (open && j === rings) c.lerp(crumb, .45);
      push(x, y, z, c);
    }
  }
  const quads = (index, from, rings, top) => {
    for (let j = 0; j < rings; j++) for (let i = 0; i < n; i++) {
      const k = (i + 1) % n, a = from + j * n + i, b = from + j * n + k, d = a + n, e = b + n;
      if (top) index.push(a, b, d, d, b, e);
      else index.push(a, d, b, b, d, e);
    }
  };
  function build(name, fill) {
    const points = [], colors = [], index = [];
    fill(points, index, (x, y, z, paint) => { points.push(x, y, z); paint.toArray(colors, colors.length); });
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
        const away = rest[i + 1] - line, near = amount * Math.exp(-((away / (away > 0 ? .030 : .0065)) ** 2));
        position.array[i] = rest[i] * (1 + .16 * near);
        position.array[i + 2] = rest[i + 2] * (1 - near);
      }
      position.needsUpdate = true;
      geometry.computeVertexNormals();
    };
    return mesh;
  }
  const piece = (name, top) => build(name, (points, index, push) => {
    skin(top, true, push);
    const first = points.length / 3, wall = first - n;
    // The crumb inside, ring by ring to the middle.
    for (let j = 0; j <= inner; j++) for (let i = 0; i < n; i++) {
      const k = 1 - j / inner, x = k * points[3 * (wall + i)], z = k * points[3 * (wall + i) + 2];
      const pore = Math.max(0, uneven(x, z, 5200));
      c.copy(crumb).lerp(shade, Math.min(1, .9 * pore + (k > .93 ? .8 : 0)));
      push(x, cut(x, z) - (top ? -1 : 1) * .0009 * pore * (k < 1 ? 1 : 0), z, c);
    }
    quads(index, 0, count(top), top);
    quads(index, first, inner, top);
  });
  const whole = build('whole', (points, index, push) => {
    skin(false, false, push);
    const seam = count(false) * n, second = seam + n;
    skin(true, false, push);
    quads(index, 0, count(false), false);
    const top = [];
    quads(top, second, count(true), true);
    // Both halves share the ring where they meet.
    const doubled = second + count(true) * n;
    index.push(...top.map(i => i < doubled ? i : i - doubled + seam));
  });
  const body = piece('body', false), mouthful = piece('bite', true), group = new Group();
  group.add(whole, body);
  return { group, whole, body, mouthful };
}
