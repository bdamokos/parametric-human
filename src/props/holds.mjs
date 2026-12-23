// MIT code · CC0 1.0 procedural geometry. What people hold on to in a vehicle:
// a pole, a rail and a hanging strap. Metres.
import { Group } from 'three';
import { expectOptions } from '../shared/options.mjs';
import { DETAIL, builder, dress, v } from './parts.mjs';

const looks = { grip: { color: '#e0a81c', roughness: .38 }, strap: { color: '#2b2d31', roughness: .85 } };

// `hold` is `plan.hold`. A pole reaches from the floor to `ceiling`. A strap
// comes with a piece of the rail that it hangs from, `span` long.
export function createHold(hold, options = {}) {
  const { level = 'live', ceiling = 2.15, span = 1.2, colors = {} } = options;
  expectOptions(options, ['level', 'ceiling', 'span', 'colors'], 'option for a hold');
  const detail = DETAIL[level], root = new Group(), [x, y, z] = hold.at, r = hold.radius;
  if (!detail) throw RangeError('Unknown level ' + level);
  const materials = dress(colors, looks);
  root.name = 'Hold_' + hold.type;
  const fixed = builder(detail);
  if (hold.type === 'pole') {
    fixed.rod('grip', [x, 0, z], [x, ceiling, z], r);
    for (const [from, to] of [[0, .012], [ceiling - .012, ceiling]]) fixed.rod('metal', [x, from, z], [x, to, z], .03);
  } else {
    // A rail runs along the hold's axis. A high one hangs from the ceiling, and a
    // low one beside a seat has brackets on its far side.
    const up = y + (hold.length ?? 0), along = v(...hold.axis).normalize(), end = (far, out = [0, 0, 0]) => [x + along.x * far + out[0], up + out[1], z + along.z * far + out[2]];
    const foot = up > 1.4 ? [0, Math.max(0, ceiling - up), 0] : [Math.sign(x) * .09 * Math.abs(along.z), 0, .09 * Math.abs(along.x)];
    fixed.rod(hold.type === 'rail' ? 'grip' : 'metal', end(-span / 2), end(span / 2), hold.type === 'rail' ? r : .016);
    for (const k of [-1, 1]) fixed.rod('metal', end(k * (span / 2 - .1)), end(k * (span / 2 - .1), foot), .012);
  }
  root.add(fixed.group(materials, 'fixed'));
  if (hold.type === 'strap') {
    // Webbing round the rail, and a stirrup with the bar that the hand holds.
    const b = builder(detail), low = -hold.length, half = .07, top = low + .1;
    b.loft('strap', [[.02, .0], [.02, -.03], [.004, -.06], [.003, top]].map(([d, h]) => [[-.014, -d], [.014, -d], [.014, d], [-.014, d]].map(([a, c]) => v(a, h, c))));
    b.tube('grip', [v(-.016, top, 0), v(-half, low + .04, 0), v(.004 - half, low, 0), v(half - .004, low, 0), v(half, low + .04, 0), v(.016, top, 0)], .0065, { fillet: .02 });
    b.rod('grip', [-half + .012, low, 0], [half - .012, low, 0], r);
    b.rod('metal', [-.019, top, 0], [.019, top, 0], .006);
    const strap = b.group(materials, 'strap');
    strap.position.set(x, y + hold.length, z);
    root.add(strap);
  }
  root.userData.dispose = () => { root.traverse(o => o.geometry?.dispose()); Object.values(materials).forEach(m => m.dispose()); };
  return root;
}

// `held` is the `hold` of a frame of `evaluatePassenger`: the hold goes along
// with the vehicle, and a strap swings.
export function moveHold(root, { position, quaternion, swing }) {
  root.position.copy(position);
  root.quaternion.copy(quaternion);
  if (swing) root.getObjectByName('strap').quaternion.copy(swing);
}
