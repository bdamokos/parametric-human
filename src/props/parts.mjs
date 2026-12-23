// MIT code · CC0 1.0 procedural geometry. Builds light models out of tubes, rods
// and turned or lofted parts, one mesh per material. Metres.
import { BufferGeometry, CatmullRomCurve3, Color, CylinderGeometry, Float32BufferAttribute, Group, LatheGeometry, MathUtils,
  Mesh, MeshStandardMaterial, Quaternion, SphereGeometry, TubeGeometry, Vector2, Vector3 } from 'three';

import { GRAIN } from './aid-grain.mjs';

export const v = (x, y, z) => new Vector3(x, y, z);
const Y = v(0, 1, 0);
const fine = { round: 24, tube: 14, bend: 10, spokes: true, close: true };
// By the names in docs/levels.md.
export const DETAIL = { film: fine, still: fine, preview: fine, live: { round: 18, tube: 10, bend: 7, spokes: true }, crowd: { round: 9, tube: 6, bend: 4, spokes: false } };

// Geometry gathers per material and becomes one mesh each.
export function builder(detail) {
  const parts = {};
  const put = (material, geometry) => {
    (parts[material] ??= []).push(geometry.index ? geometry.toNonIndexed() : geometry);
    return geometry;
  };
  const d = {
    put, detail,
    // A tube through points, its corners rounded to `fillet`.
    tube(material, points, r, { fillet = .05, closed = false } = {}) {
      const list = points.map(p => p.isVector3 ? p : v(...p)), path = [];
      list.forEach((p, i) => {
        const a = list[i - 1], b = list[i + 1];
        if (!a || !b) return path.push(p);
        const f = Math.min(fillet, p.distanceTo(a) * .45, p.distanceTo(b) * .45);
        const from = p.clone().lerp(a, f / p.distanceTo(a)), to = p.clone().lerp(b, f / p.distanceTo(b));
        for (let k = 0; k <= detail.bend; k++) {
          const t = k / detail.bend;
          path.push(from.clone().lerp(p, t).lerp(p.clone().lerp(to, t), t));
        }
      });
      const curve = new CatmullRomCurve3(path, closed, 'centripetal');
      put(material, new TubeGeometry(curve, Math.max(2, path.length * 2), r, detail.tube, closed));
      if (!closed) for (const p of [path[0], path.at(-1)]) d.ball(material, p, r);
    },
    // A thin cord, such as piping, through many points, with the `slack` of its cloth.
    cord(material, points, r, { closed = false, slack = 0 } = {}) {
      put(material, new TubeGeometry(new CatmullRomCurve3(points.map(p => waves(p).multiplyScalar(slack).add(p)), closed), 2 * points.length, r, 6, closed));
    },
    // A flat band through points, `side` from its middle to its edge.
    strap(material, points, side) {
      d.loft(material, points.map(p => [p.clone().sub(side), p.clone().add(side)]), { close: false, both: true });
    },
    rod(material, a, b, r, r2 = r) {
      const from = v(...a), to = v(...b), g = new CylinderGeometry(r2, r, from.distanceTo(to), detail.tube);
      g.applyQuaternion(new Quaternion().setFromUnitVectors(Y, to.clone().sub(from).normalize()));
      const c = from.lerp(to, .5);
      put(material, g.translate(c.x, c.y, c.z));
    },
    ball(material, p, r, squash = [1, 1, 1]) {
      const g = new SphereGeometry(r, detail.tube, Math.ceil(detail.tube / 2)).scale(...squash);
      put(material, g.translate(p.x, p.y, p.z));
    },
    // Turned about the X axis: [distance from the middle plane, radius] pairs.
    lathe(material, profile, centre = [0, 0, 0], round = (detail.close ? 4 : 2) * detail.round) {
      const g = new LatheGeometry(profile.map(([x, r]) => new Vector2(r, x)), round).rotateZ(-Math.PI / 2);
      put(material, g.translate(...centre));
    },
    // Skin over rings of equal length. Faces look outwards when the rings run
    // anticlockwise seen from the end. Close by, loose cloth waves by `slack` metres.
    loft(material, rows, { close = true, both = false, slack = 0 } = {}) {
      const rings = detail.close ? finer(rows, close) : rows;
      if (detail.close && slack) for (const q of rings.flat()) q.addScaledVector(waves(q), slack);
      const p = [], n = rings[0].length, last = close ? n : n - 1;
      for (let i = 1; i < rings.length; i++) for (let j = 0; j < last; j++) {
        const k = (j + 1) % n, quad = [rings[i - 1][j], rings[i - 1][k], rings[i][k], rings[i][j]];
        for (const [a, b, c] of [[0, 1, 2], [0, 2, 3]].map(face => face.map(m => quad[m]))) {
          // Where rings shrink to a point, half of each quad has no area.
          if ([[a, b], [b, c], [c, a]].some(([m, o]) => m.distanceToSquared(o) < 1e-14)) continue;
          for (const m of both && !detail.close ? [a, b, c, a, c, b] : [a, b, c]) p.push(m.x, m.y, m.z);
        }
      }
      const g = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(p, 3));
      smoothNormals(g);
      put(material, g);
      if (both && detail.close) put(material, inside(g, .0012));
    },
    group(materials, name) {
      const group = new Group();
      group.name = name;
      for (const [key, list] of Object.entries(parts)) {
        const count = list.reduce((sum, g) => sum + g.attributes.position.count, 0), g = new BufferGeometry();
        for (const key of ['position', 'normal']) {
          const data = new Float32Array(count * 3);
          let at = 0;
          for (const part of list) { data.set(part.attributes[key].array, at); at += part.attributes[key].array.length; }
          g.setAttribute(key, new Float32BufferAttribute(data, 3));
        }
        list.forEach(part => part.dispose());
        if (detail.close) boxUVs(g);
        const mesh = new Mesh(g, materials[key]);
        mesh.name = name + '_' + key;
        mesh.castShadow = mesh.receiveShadow = true;
        group.add(mesh);
      }
      return group;
    },
  };
  return d;
}

// Two more points between each pair, on smooth curves along and across the rows.
function finer(rows, close) {
  const curve = (points, closed) => {
    const line = new CatmullRomCurve3(points, closed), last = 3 * (closed ? points.length : points.length - 1);
    return Array.from({ length: closed ? last : last + 1 }, (_, i) => line.getPoint(i / last));
  };
  // A round shape that ends in a small ring closes there.
  const ends = [rows[0], rows.at(-1)].map(row => {
    const middle = row.reduce((sum, p) => sum.add(p), v()).divideScalar(row.length);
    return close && row[0].distanceTo(middle) < .02 && row[0].distanceTo(middle) > 1e-5 ? [row.map(p => p.clone().lerp(middle, .98))] : [];
  });
  rows = [...ends[0], ...rows, ...ends[1]];
  const columns = rows[0].map((_, j) => curve(rows.map(row => row[j]), false));
  return columns[0].map((_, i) => curve(columns.map(column => column[i]), close));
}

// Soft folds, 6 to 15 cm apart, that never repeat.
const waves = ({ x, y, z }) => v(Math.sin(71 * z + 38 * y + 2 * Math.sin(29 * x)), Math.sin(44 * x - 57 * z), Math.sin(66 * x + 31 * y + 2 * Math.sin(37 * z))).multiplyScalar(.6);

// The other side of a cloth that is `thick` metres thick.
function inside(g, thick) {
  const { position, normal } = g.attributes, p = [], n = [];
  for (let i = 0; i < position.count; i += 3) for (const k of [i, i + 2, i + 1]) for (let j = 0; j < 3; j++) {
    p.push(position.getComponent(k, j) - thick * normal.getComponent(k, j));
    n.push(-normal.getComponent(k, j));
  }
  return new BufferGeometry().setAttribute('position', new Float32BufferAttribute(p, 3)).setAttribute('normal', new Float32BufferAttribute(n, 3));
}

// Each triangle takes its UVs along the plane that it is nearest to.
function boxUVs(g) {
  const p = g.attributes.position, uv = new Float32Array(2 * p.count), a = v(), b = v(), c = v();
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1).sub(a); c.fromBufferAttribute(p, i + 2).sub(a);
    const [x, y, z] = b.cross(c).toArray().map(Math.abs), axes = x > y && x > z ? [2, 1] : y > z ? [0, 2] : [0, 1];
    for (let k = i; k < i + 3; k++) axes.forEach((axis, j) => { uv[2 * k + j] = p.getComponent(k, axis) / GRAIN; });
  }
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
}

// Average the normals of coincident corners that turn by less than 50°, by the size of their triangles.
export function smoothNormals(g) {
  g.computeVertexNormals();
  const p = g.attributes.position, n = g.attributes.normal, seen = new Map(), key = i => [p.getX(i), p.getY(i), p.getZ(i)].map(x => Math.round(x * 1e4)).join();
  for (let i = 0; i < p.count; i++) { const k = key(i); if (!seen.has(k)) seen.set(k, []); seen.get(k).push([v().fromBufferAttribute(n, i), i]); }
  const own = v(), sum = v(), a = v(), b = v();
  const size = Float32Array.from({ length: p.count / 3 }, (_, i) => {
    own.fromBufferAttribute(p, 3 * i);
    return a.fromBufferAttribute(p, 3 * i + 1).sub(own).cross(b.fromBufferAttribute(p, 3 * i + 2).sub(own)).length();
  });
  for (let i = 0; i < p.count; i++) {
    own.fromBufferAttribute(n, i); sum.set(0, 0, 0);
    for (const [m, k] of seen.get(key(i))) if (m.dot(own) > .64) sum.addScaledVector(m, size[Math.floor(k / 3)]);
    sum.normalize(); n.setXYZ(i, sum.x, sum.y, sum.z);
  }
}

// A moulded grip along Z, `length` long about `centre`, with a flange at each
// end and a hollow for every finger underneath. On top it is `r` thick.
export function mouldedGrip(b, material, [x, y, z], r, length) {
  b.loft(material, Array.from({ length: 34 }, (_, i) => {
    const t = i === 0 || i === 33 ? (i ? 1 : 0) : (i - 1) / 31, end = Math.min(t, 1 - t) * length, flange = .0022 * (1 - MathUtils.smoothstep(end, .003, .007)), fingers = MathUtils.clamp((t * length - .014) / (length - .028), 0, 1);
    return Array.from({ length: 18 }, (_, j) => {
      const a = 2 * Math.PI * j / 18, low = Math.max(0, -Math.sin(a)) ** .7, q = i === 0 || i === 33 ? .0004 : r + flange + low * (.0012 - .0034 * Math.sin(4 * Math.PI * fingers) ** 2);
      return v(x + q * Math.cos(a), y + q * Math.sin(a), z + (t - .5) * length);
    });
  }));
}

// Holes in a tube at `r` from its middle, seen from `out`. `inset` marks the metal round them.
export function hole(b, p, along, out, r, size) {
  const side = along.clone().cross(out).normalize(), ring = k => Array.from({ length: 14 }, (_, i) => {
    const a = 2 * Math.PI * i / 14, turn = size * k * Math.cos(a) / r;
    return p.clone().addScaledVector(along, size * k * Math.sin(a)).addScaledVector(out, (r + .0002) * Math.cos(turn)).addScaledVector(side, (r + .0002) * Math.sin(turn));
  });
  b.loft('tyre', [ring(1), ring(.02)]);
  b.cord('metal', ring(1.08), .0004, { closed: true });
}

// A flat rounded outline: superellipse of half sizes a and b.
export const outline = (count, a, b, power, place) => Array.from({ length: count }, (_, i) => {
  const t = -2 * Math.PI * i / count, c = Math.cos(t), s = Math.sin(t), e = 2 / power;
  return place(a * Math.sign(c) * Math.abs(c) ** e, b * Math.sign(s) * Math.abs(s) ** e);
});

const looks = {
  frame: { color: '#2b2e33', roughness: .38, metalness: .55 }, metal: { color: '#b9bdc2', roughness: .3, metalness: .9 },
  tyre: { color: '#1d1e20', roughness: .92 }, plastic: { color: '#26282c', roughness: .6 }, grip: { color: '#4a3527', roughness: .72 },
  fabric: { color: '#55636b', roughness: .95 }, lining: { color: '#c9c2b4', roughness: .95 }, mark: { color: '#c8ccd0', roughness: .4 },
  webbing: { color: '#1b1c1f', roughness: .88 },
};

export function dress(colors, extra = {}) {
  const materials = {};
  for (const [key, look] of Object.entries({ ...looks, ...extra })) {
    materials[key] = new MeshStandardMaterial({ ...look, color: new Color(colors[key] ?? look.color) });
    materials[key].name = 'Thing_' + key;
  }
  return materials;
}
