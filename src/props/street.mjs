// MIT code · CC0 1.0 procedural geometry. Local Y is up, dimensions in metres.
import { block } from './street-wear.mjs';
import { expectOptions } from '../shared/options.mjs';
import { builder, DETAIL, dress, v } from './parts.mjs';

export { streetWear } from './street-wear.mjs';

const looks = {
  shell: { color: '#b63d2b', roughness: .48 },
};

// The moulded ribs flare towards the rolled rim. Leave the openings clear.
function basket(b) {
  b.put('shell', block(.294, .015, .187, 0, .0075, 0, .007));
  for (const [y, r] of [[.016, .006], [.075, .003], [.144, .005], [.155, .006]]) {
    const x = .14 + .14 * y, z = .086 + .14 * y;
    const ring = [];
    for (const [a, c] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
      const start = Math.atan2(c, a) - Math.PI / 4;
      for (let i = 0; i <= 5; i++) {
        const angle = start + i * Math.PI / 10;
        const p = v(a * (x - .018) + .018 * Math.cos(angle), y, c * (z - .018) + .018 * Math.sin(angle));
        if (i === 0) ring.push(p.clone().setComponent(a === c ? 2 : 0, 0));
        ring.push(p);
      }
    }
    b.cord('shell', ring, r, { closed: true });
  }
  for (const s of [-1, 1]) {
    for (let i = -8; i <= 8; i++) b.rod('shell', [.0155 * i, .01, s * .087], [.018 * i, .154, s * .108], .0038);
    for (let i = -5; i <= 5; i++) b.rod('shell', [s * .141, .01, .0136 * i], [s * .162, .154, .018 * i], .0038);
    for (const c of [-1, 1]) b.rod('shell', [s * .136, .01, c * .082], [s * .157, .154, c * .103], .005);
    b.rod('plastic', [s * .154, .144, 0], [s * .178, .144, 0], .012);
    b.rod('metal', [s * .178, .144, 0], [s * .18, .144, 0], .006);
  }
  b.tube('plastic', [[-.172, .144, 0], [-.118, .294, 0], [.118, .294, 0], [.172, .144, 0]], .007, { fillet: .028 });
  b.lathe('plastic', [[-.084, .006], [-.083, .012], [-.08, .014], [.08, .014], [.083, .012], [.084, .006]], [0, .294, 0]);
  const rail = { id: 'rail', type: 'cylinder', radius: .014, height: .16, horizontal: true, center: [0, .294, 0] };
  return { object: { massKg: .51, parts: [rail, { id: 'bin', half: [.168, .08, .114], center: [0, .08, 0] }],
    handles: [{ part: 'rail', style: 'wrap' }], motion: { type: 'path', held: true,
      poses: [{ offset: [0, .055, 0], seconds: .74 }, { offset: [0, 0, 0], seconds: .74 }] } } };
}

export function createStreet(name, options = {}) {
  if (name !== 'basket') throw RangeError('Unknown street prop ' + name);
  expectOptions(options, ['level', 'colors'], 'street prop');
  const { level = 'live', colors = {} } = options;
  if (!Object.hasOwn(DETAIL, level)) throw RangeError('Unknown level ' + level);
  expectOptions(colors, [...Object.keys(looks), 'plastic', 'metal'], 'colour');
  const b = builder(DETAIL[level]), info = basket(b);
  const materials = dress(colors, looks), root = b.group(materials, name);
  return { root, ...info,
    dispose() {
      root.removeFromParent();
      root.traverse(m => m.geometry?.dispose());
      Object.values(materials).forEach(m => m.dispose());
    } };
}
