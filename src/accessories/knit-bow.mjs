// MIT code · CC0 1.0 procedural geometry. A knitted clip-on bow, fitted
// to the shirt front. Measure and generate in socket millimetres.
import { DataTexture, DoubleSide, Float32BufferAttribute, LinearFilter, LinearMipmapLinearFilter, PlaneGeometry, RepeatWrapping } from 'three';
import { part, point } from './kit.mjs';
import { bow } from '../shared/bow.mjs';

// A pair of stitches, with alternating diagonal highlights on the yarn.
function stitches() {
  const tile = new Uint8Array(16 * 16 * 4);
  for (let i = 0; i < 256; i++) {
    const x = (i % 16 + .5) / 8 - 1, y = Math.floor(i / 16) / 16;
    const rib = Math.sin(Math.PI * Math.abs(x));
    const thread = Math.cos(2 * Math.PI * (y - Math.abs(x) * .59));
    const v = 149 + 67 * rib + 37 * thread;
    tile.set([v, v, v, 255], i * 4);
  }
  const map = new DataTexture(tile, 16, 16);
  map.wrapS = map.wrapT = RepeatWrapping;
  map.generateMipmaps = true;
  map.magFilter = LinearFilter;
  map.minFilter = LinearMipmapLinearFilter;
  map.needsUpdate = true;
  return map;
}

export const bowTie = part('knit_bow', ['neck'], ({ figure, surfaces, finish, color }) => {
  const points = surfaces.flatMap(s => s.vertices.filter(p => p.z > 0 && Math.abs(p.x) < 60 && p.y > -130));
  const top = points.reduce((y, p) => Math.abs(p.x) < 6 ? Math.max(y, p.y) : y, -Infinity);
  if (!Number.isFinite(top)) throw RangeError('A knit bow needs a shirt front');
  const y = top - 13, slope = .37;
  const front = points.reduce((z, p) => Math.abs(p.y - y) < 29
    ? Math.max(z, p.z + slope * (p.y - y)) : z, 0);
  const patches = [], simple = figure.level.name === 'crowd';
  function grid(n, m, at) {
    const g = new PlaneGeometry(1, 1, n, simple ? m : 2 * m);
    const { position, uv } = g.attributes, tints = [];
    for (let i = 0; i < position.count; i++) {
      const u = uv.getX(i), v = uv.getY(i), knot = m > n;
      const p = at(u, v).multiplyScalar(1000);
      // The loose ends show below the loop. Compress the cloth in front
      // of the knot and roll both selvedges back into the shadow.
      const wing = (p.x / 56) ** 2, turn = (2 * v - 1) ** 8;
      if (!knot && m > 5) {
        if (n < 2 * m) {
          p.x *= .98;
          p.y = .96 * p.y + 2.2 * Math.sign(p.x) * wing;
        }
        p.y -= .062 * p.x + 2.9 * wing;
        p.z += 2.8 * Math.sin(6.7 * v + .84 + .017 * p.x) * Math.sin(Math.PI * Math.abs(p.x) / 61)
          - 1.8 * turn + 1.8 * wing;
      }
      const light = knot ? .92 - .36 * (2 * u - 1) ** 6 : .81 + .16 * Math.sin(Math.PI * v) - .21 * turn;
      tints.push(light, light, light);
      position.setXYZ(i, p.x, p.y + y, p.z + front);
      uv.setXY(i, u * n * (knot ? .84 : 1.32), v * m * 1.55);
    }
    g.setAttribute('color', new Float32BufferAttribute(tints, 3));
    g.computeVertexNormals();
    patches.push(g);
  }
  // The wings wrap around the same bias-cut knot as a dinner bow.
  bow({ grid, simple }, {
    sx: 1, sy: 1, belt: 0, lip: .026,
    face: (x, h, gap) => point(x, h, gap - slope * h),
    stand: (u, t, gap = 0) => point(.072 * u, .007 + .023 * (t - .42), gap),
  });
  finish('wings', color ?? '#7c253a', patches, 0, .85,
    { side: DoubleSide, kind: 'knit', colors: true, uv: true, map: simple ? null : stitches() });
}, { measure: (socket, material) => material === 'Garment_top', adult: true });
