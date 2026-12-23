import { BufferGeometry, Float32BufferAttribute } from 'three';

// Y runs from the working end to the heel of the handle. Each closed
// section gives [Y, half width, half thickness, rim Z, bowl depth].
// The same ring topology follows the taper, bend and transverse scoop.
export function loft({ sections, roundness = .4 }, segments) {
  const count = 4 * Math.max(2, Math.ceil(segments / 4));
  const points = [], indices = [];
  const curve = x => Math.sign(x) * Math.abs(x) ** roundness;
  for (const [j, [y, a, b, z = 0, depth = 0]] of sections.entries()) {
    for (let i = 0; i < count; i++) {
      const t = 2 * Math.PI * i / count, x = curve(Math.cos(t));
      points.push(a * x, y, z + depth * (1 - x * x) + b * curve(Math.sin(t)));
      const k = j * count + i, next = j * count + (i + 1) % count;
      if (j) indices.push(k - count, k, next, next, next - count, k - count);
    }
  }
  for (const j of [0, sections.length - 1]) {
    const [y, , , z = 0, depth = 0] = sections[j];
    const end = points.length / 3;
    points.push(0, y, z + depth);
    for (let i = 0; i < count; i++) {
      const a = j * count + i, b = j * count + (i + 1) % count;
      indices.push(end, j ? b : a, j ? a : b);
    }
  }
  const mesh = new BufferGeometry();
  mesh.setAttribute('position', new Float32BufferAttribute(points, 3));
  mesh.setIndex(indices);
  mesh.computeVertexNormals();
  return mesh;
}

// Draw the profiles in millimetres. Store the finished description in
// metres like other parts, with a box for the contact surface.
function profile(id, center, half, sections, roundness) {
  const metres = row => row.map(n => n / 1000);
  return { id, color: '#c4cbd0', metalness: .71, center: metres(center), half: metres(half), roundness,
    sections: sections.map(([y, a, b, z = 0, d = 0]) => metres([y - center[1], a, b, z - center[2], d])) };
}

export function flatware(type) {
  const knife = type === 'knife';
  const handle = knife
    ? profile('shaft', [0, 153, 0], [4.2, 65, 5.2], [
      [88, 3.8, 5], [91, 4.2, 5.2], [181, 4.2, 5.2], [206, 6, 8], [214, 5.7, 7.5], [218, 2, 4],
    ])
    : profile('shaft', [0, 129, 0], [6.5, 68, 3.6], [
      [61, 4, 2.4], [69, 6.5, 3.6], [161, 6.5, 3.6], [182, 8, 3.2], [191, 8, 3], [195, 6, 2.6], [197, 2, 2],
    ]);
  if (knife) return [handle, profile('blade', [0, 44, 3], [1.4, 44, 10], [
    [0, .35, 1, -2], [2, .65, 5, -1], [6, .75, 8, 1.6], [14, .8, 10, 3], [60, .95, 10, 3],
    [78, 1.2, 8, 1], [87, 1.4, 6, -.5], [90, 2.8, 5.9],
  ])];
  if (type === 'spoon') return [handle, profile('bowl', [0, 31, 2], [16, 31, 6], [
    [0, .8, .45, -1], [2, 6, .55, -1, 1], [7, 11, .55, -1, 3], [15, 15, .55, -1, 6],
    [23, 16, .55, -1, 8], [32, 15, .55, -1, 7], [40, 12, .55, -1, 5], [48, 7, .65, -1, 2],
    [53, 4, .9, -.5, .5], [63, 4.5, 2.5],
  ], .88)];
  const neck = profile('neck', [0, 47, 2], [12, 16, 4], [
    [31, 11.6, 1.1, 4], [38, 11.4, 1.3, 3], [43, 9.5, 1.4, 2], [50, 5, 1.7], [56, 4, 2], [63, 4.4, 2.5],
  ]);
  const tines = Array.from({ length: 4 }, (_, i) => profile('tine' + i, [(i - 1.5) * 6.4, 16, 1], [2, 16, 4], [
    [0, .32, .32, -2.7], [3, .88, .6, -1.6], [12, 1.32, .83, 1.2], [23, 1.66, 1, 3.4], [32, 2.05, 1.1, 4],
  ], .63));
  return [handle, neck, ...tines];
}
