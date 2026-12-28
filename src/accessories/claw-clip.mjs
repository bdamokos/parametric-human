// MIT code · CC0 1.0 procedural geometry. A small sprung claw around the
// gathered end of a ponytail. All dimensions in socket millimetres.
import { CatmullRomCurve3, CylinderGeometry, DoubleSide, Matrix4, Vector3 } from 'three';
import { part, point, tau, tube } from './kit.mjs';

export const clawClip = part('claw_clip', ['head'], ({ figure, frame, color, finish }) => {
  const tail = figure.lod.flat().find(m => ['ponytail', 'low_ponytail'].includes(m.userData.hair?.style));
  const guide = tail?.userData.hair.guides?.[0];
  if (!guide) throw RangeError('A claw clip needs ponytail or low_ponytail hair');
  const path = new CatmullRomCurve3(guide.map(p => new Vector3(...p).applyMatrix4(frame).multiplyScalar(1000)));
  const centre = path.getPoint(.061), z = path.getTangent(.061).negate();
  const x = point(1, 0, 0).projectOnPlane(z).normalize(), y = z.clone().cross(x);
  const place = new Matrix4().makeBasis(x, y, z).setPosition(centre);
  const shell = [], hinge = [], simple = figure.level.name === 'crowd';
  function pin(r, length, offset) {
    hinge.push(new CylinderGeometry(r, r, length, 18).rotateX(Math.PI / 2).translate(0, 16, offset));
  }
  pin(1.25, 23, 0);
  // A rounded jaw, tapering to individual interlocking teeth.
  function arc(side, start, end, offset, width, tooth) {
    const n = simple ? 12 : 24, sides = simple ? 8 : 16;
    const g = new CylinderGeometry(1, 1, 1, sides, n, true), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const t = Math.floor(i / (sides + 1)) / n, a = start + (end - start) * t;
      const b = i % (sides + 1) * tau / sides;
      const turn = Math.sqrt(Math.min(1, t * 10, (1 - t) * 10));
      const taper = turn * (tooth ? 1 - .5 * t ** 3 : 1);
      const r = 13.8 + 1.6 * Math.cos(a) + (tooth ? 1.25 : 1.95) * Math.cos(b) * taper;
      p.setXYZ(i, side * r * Math.sin(a), r * Math.cos(a), offset + width * Math.sin(b) * taper);
    }
    g.computeVertexNormals();
    shell.push(g);
  }
  for (const s of [-1, 1]) {
    arc(s, .04, 1.72, 0, 10.5, false);
    for (let i = -1; i <= 1; i++) arc(s, 1.21, 3.48, 7 * i + s * 1.7, 1.93, true);
    // Hollow finger paddles, joined to the cheek behind the pivot.
    const paddle = [[2, 15, -8], [7, 21, -9], [12, 27, -8], [13, 29, 0],
      [12, 27, 8], [7, 21, 9], [2, 15, 8]].map(([u, v, w]) => point(s * u, v, w));
    shell.push(tube(paddle, 2.2));
    pin(2.6, 5, s * 8);
    pin(1.85, .85, s * 11.4);
  }
  const spring = Array.from({ length: 49 }, (_, i) =>
    point(2.1 * Math.cos(i * tau / 8), 16 + 2.1 * Math.sin(i * tau / 8), (i - 24) * .2));
  hinge.push(tube(spring, .66));
  finish('jaws', color ?? '#6c2435', shell.map(g => g.applyMatrix4(place)), .04, .23, { side: DoubleSide, kind: 'enamel' });
  finish('pivot', '#e4b575', hinge.map(g => g.applyMatrix4(place)), .72, .29);
}, { measure: () => false, adult: true });
