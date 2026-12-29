// MIT code · CC0 1.0 procedural geometry. Dimensions in millimetres.
// Rounded boards, keycaps and the display share a flat XZ pattern.
import { v } from './parts.mjs';
import { BoxGeometry, CircleGeometry, ExtrudeGeometry, Shape } from 'three';

function plate(b, material, x, y, z, w, h, d, radius = 0, tilt = 0, hinge) {
  let g;
  if (radius && b.detail.spokes) {
    const edge = Math.min(.42, h * .22);
    const a = w / 2 - edge, c = d / 2 - edge, r = Math.min(radius, a, c), s = new Shape();
    s.moveTo(a - r, c);
    s.lineTo(r - a, c); s.quadraticCurveTo(-a, c, -a, c - r);
    s.lineTo(-a, r - c); s.quadraticCurveTo(-a, -c, r - a, -c);
    s.lineTo(a - r, -c); s.quadraticCurveTo(a, -c, a, r - c);
    s.lineTo(a, c - r); s.quadraticCurveTo(a, c, a - r, c);
    g = new ExtrudeGeometry(s, { depth: h - 2 * edge, bevelThickness: edge, bevelSize: edge,
      bevelSegments: 1, curveSegments: b.detail.close ? 3 : 2 }).rotateX(-Math.PI / 2).translate(0, edge - h / 2, 0);
  } else g = new BoxGeometry(w, h, d);
  g.translate(x, y, z);
  if (tilt) g.rotateX(tilt).translate(...hinge);
  b.put(material, g.scale(.001, .001, .001));
}

export function notebook(b) {
  plate(b, 'cloth', 0, 1.2, 0, 141, 2.4, 210, 6);
  plate(b, 'paper', 1, 10.4, 0, 138, 16, 205, 4);
  if (b.detail.spokes) for (let y = 4; y < 18; y += 2)
    plate(b, 'edge', 1, y, 0, 138.15, .16, 205.15, 4);
  // An elastic pen loop sewn to the cover.
  const px = -.033, py = .0264;
  const loop = Array.from({ length: 15 }, (_, i) => {
    const t = Math.PI * (i / 14 * 1.48 - .24);
    return v(px + .0064 * Math.cos(t), py + .0064 * Math.sin(t), .064);
  });
  const ends = [1, -1].map(k => v(px + .008 * k, py - .0058, .064));
  b.strap('ribbon', [ends[0], ...loop, ends[1]], v(0, 0, .005));
  plate(b, 'cloth', 0, 19.6, 0, 141, 2.4, 210, 6);
  plate(b, 'cloth', 69, 10.4, 0, 5, 20.7, 210, 2);
  plate(b, 'ribbon', -49, 21.3, 0, 8, 1, 211);
  for (const z of [-105, 105]) plate(b, 'ribbon', -49, 10.4, z, 8, 21, 1);
  plate(b, 'ribbon', 29, 11, 109, 6, .4, 16);
  for (const z of [-69, -65, -38]) plate(b, 'foil', 17, 20.9, z, 61, .2, 1);
  plate(b, 'foil', 17, 20.9, -51, 10, .2, 10, 5);
}

// A 13-inch clamshell. Local +Z points away from the typist.
export function laptop(b) {
  plate(b, 'alloy', 0, 5, 0, 306, 10, 211, 9);
  plate(b, 'steel', 0, 10.1, 0, 305, 1.1, 210, 9);
  plate(b, 'ink', 0, 10.8, 32, 277, .6, 110, 4);
  plate(b, 'ink', 0, 10.8, -63, 117, .55, 69, 5);
  plate(b, 'alloy', 0, 11, -63, 115.8, .55, 67.8, 4);
  // Row widths, in key pitches, including return, shifts and space.
  const rows = [
    [1, 1, 1.25, 1.25, 5.25, 1.25, 1, 1, 1, 1],
    [2.25, ...Array(10).fill(1), 2.75], [1.75, ...Array(11).fill(1), 2.25],
    [1.5, ...Array(12).fill(1), 1.5], [...Array(13).fill(1), 2], Array(15).fill(1),
  ];
  rows.forEach((row, i) => {
    let x = -135;
    for (const u of row) {
      plate(b, 'keys', -x - u * 9, 11.6, -13 + i * 18, u * 18 - 2, 1.8, 16, 0);
      if (b.detail.close && i > 0) {
        const a = 2.4 + (Math.round(x) + i * 7) ** 2 % 4;
        plate(b, 'steel', -x - u * 9, 12.54, -13 + i * 18, a, .08, .68);
      }
      x += u * 18;
    }
  });
  for (const k of [-1, 1]) {
    b.rod('ink', [k * .077, .012, .1], [k * .139, .012, .1], .005);
    for (const z of [38, 58]) plate(b, 'ink', k * 153, 5, z, .4, 3.5, 11, 0);
  }
  const angle = -1.26, hinge = [0, 12, 100];
  const lid = (...args) => plate(b, ...args, angle, hinge);
  lid('alloy', 0, 0, 100, 306, 5.6, 200, 8);
  lid('ink', 0, 2.9, 100, 304, .8, 198, 7);
  lid('screen', 0, 3.4, 101, 290, .6, 179, 3);
  lid('keys', 0, 3.45, 195, 3, .5, 3, 1.5);
  // A sunset over the sea, cut from the same flat stock as the display.
  b.put('foil', new CircleGeometry(30, 2 * b.detail.round).rotateX(-Math.PI / 2)
    .translate(63, 3.85, 100).rotateX(angle).translate(...hinge).scale(.001, .001, .001));
  lid('sea', 0, 4, 49, 289, .15, 72, 1);
  for (let j = 0; j < 6; j++) lid('foil', 63 + 4 * Math.sin(j * 4), 4.2, 82 - j * 6, 46 - j * 7, .15, 2, .8);
}
