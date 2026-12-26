// Small hard parts, in millimetres: plates, buttons, buckles, zips.
import { BufferAttribute, BufferGeometry, Color, MeshStandardMaterial, Vector3 } from 'three';
import { along, stand } from './sew.mjs';
import { tau } from './form.mjs';

const { cos, sin, min, PI } = Math;
export const at = (x, y, z) => new Vector3(x, y, z);

// Rings of points joined to a skin. Repeat a ring for a crisp edge.
export function rings(rows, { closed = true, caps = true, uv = p => [p.x * .001, p.y * .001] } = {}) {
  const m = rows[0].length, points = rows.flat(), index = [], tip = list => list.reduce((sum, p) => sum.add(p), at(0, 0, 0)).divideScalar(list.length);
  for (let i = 1; i < rows.length; i++) for (let j = 0; j < (closed ? m : m - 1); j++) {
    const p = (i - 1) * m + j, q = (i - 1) * m + (j + 1) % m;
    index.push(p, q, p + m, q, q + m, p + m);
  }
  if (caps) for (const [row, flip] of [[0, true], [rows.length - 1, false]]) {
    // A cap has points of its own, so that its edge stays crisp.
    const start = points.length;
    points.push(...rows[row].map(p => p.clone()), tip(rows[row]));
    for (let j = 0; j < m; j++) index.push(start + m, start + (flip ? (j + 1) % m : j), start + (flip ? j : (j + 1) % m));
  }
  let volume = 0;
  const cross = at(0, 0, 0), heart = tip(points), [a, b, c] = [at(0, 0, 0), at(0, 0, 0), at(0, 0, 0)];
  for (let k = 0; k < index.length; k += 3) volume += cross.crossVectors(a.subVectors(points[index[k]], heart), b.subVectors(points[index[k + 1]], heart)).dot(c.subVectors(points[index[k + 2]], heart));
  if (volume < 0) for (let k = 0; k < index.length; k += 3) [index[k], index[k + 1]] = [index[k + 1], index[k]];
  const geometry = new BufferGeometry().setIndex(index);
  geometry.setAttribute('position', new BufferAttribute(Float32Array.from(points.flatMap(p => p.toArray())), 3));
  geometry.setAttribute('uv', new BufferAttribute(Float32Array.from(points.flatMap(p => uv(p))), 2));
  geometry.computeVertexNormals();
  return geometry;
}

// The outline of a rounded rectangle about the origin.
export function rounded(w, h, r, z = 0, n = 5) {
  const points = [];
  for (const [x, y, from] of [[1, 1, 0], [-1, 1, 1], [-1, -1, 2], [1, -1, 3]]) for (let i = 0; i <= n; i++) {
    const a = (from + i / n) * PI / 2;
    points.push(at(x * (w / 2 - r) + r * cos(a), y * (h / 2 - r) + r * sin(a), z));
  }
  return points;
}
// A plate w by h by d with rounded corners and bevelled edges, standing on z = 0.
export function plate(w, h, d, { r = min(w, h) * .2, bevel = min(.6, d * .3), n = 5 } = {}) {
  const ring = (cut, z) => rounded(w - 2 * cut, h - 2 * cut, Math.max(.05, r - cut), z, n);
  return rings([ring(0, 0), ring(0, d - bevel), ring(0, d - bevel), ring(bevel * .3, d - bevel * .3), ring(bevel, d)]);
}
// A flat frame with an opening w by h and bars `wide` across.
export function frame(w, h, wide, d, { r = 2, bevel = .4 } = {}) {
  const ring = (out, z) => rounded(w + 2 * out, h + 2 * out, r + out, z);
  const rows = [[0, 0], [wide, 0], [wide, 0], [wide, d - bevel], [wide, d - bevel], [wide - bevel, d], [bevel, d], [bevel, d], [0, d - bevel], [0, d - bevel], [0, 0]];
  return rings(rows.map(([out, z]) => ring(out, z)), { caps: false });
}
// Turned about z from a profile of [radius, height].
export function turned(profile, sides = 24) {
  return rings(profile.map(([r, z]) => Array.from({ length: sides }, (_, i) => at(r * cos(tau * i / sides), r * sin(tau * i / sides), z))), { caps: true });
}
// A shirt button: a rim, a dished face and four holes shown as dark studs.
export const button = (r = 5.5, d = 2.4) => turned([[r * .86, 0], [r, d * .35], [r, d * .7], [r * .9, d], [r * .74, d * .92], [r * .66, d * .7], [.01, d * .66]]);
export const holes = (r = 5.5, d = 2.4) => [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([x, y]) => turned([[r * .1, d * .6], [r * .1, d * .72]], 8).translate(x * r * .2, y * r * .2, 0));

// A coil zip on a woven tape. lay(cloth, line, lift) takes line(t), a place on
// the cloth from the bottom to the top.
export function zipper(work, { color = '#22262a', metal = '#9ea3a6' } = {}) {
  const tape = work.finish('zip_tape', new MeshStandardMaterial({ roughness: .9 }), { kind: 'fabric' });
  const coil = work.finish('zip', new MeshStandardMaterial({ roughness: .38, metalness: .55 }));
  const count = 260, dark = new Color(color), light = new Color(metal);
  const band = work.tape(tape, 60, { color: dark, thick: .0007, length: .5 }), teeth = work.tape(coil, count, { color: i => (Math.floor(i / 9) % 2 ? dark : light), thick: .0012, spans: 4 });
  const slider = work.solid(coil, [plate(8, 11, 3.4, { r: 3 }), plate(3.4, 5, 1.6, { r: 1 }).translate(0, -1, 3.2), plate(5.5, 24, 1.4, { r: 2 }).translate(0, -15, 3.2)], null, { color: light });
  return {
    lay(cloth, line, lift) {
      const places = n => Array.from({ length: n }, (_, i) => line(i / (n - 1)));
      band.lay(along(cloth, places(60), .011, lift - .0006));
      const frames = along(cloth, places(count), .0026, lift);
      frames.forEach((f, i) => { f.thick = i % 2 ? .0006 : .0013; });
      teeth.lay(frames);
      const [u, v] = line(.965);
      slider.lay(stand(cloth, u, v, lift));
    },
  };
}
