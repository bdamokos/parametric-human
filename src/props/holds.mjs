// MIT code · CC0 1.0 procedural geometry. What people hold on to in a vehicle:
// a pole, a rail and a hanging strap. Metres.
import { CatmullRomCurve3, Group } from 'three';
import { expectOptions } from '../shared/options.mjs';
import { turned } from './aid-joints.mjs';
import { DETAIL, builder, dress, v } from './parts.mjs';

const RAIL = .016;
const looks = { grip: { color: '#e0a81c', roughness: .38 }, strap: { color: '#2b2d31', roughness: .85 } };

// A bar with rounded ends.
function bar(b, material, from, to, r, round = .003) {
  const way = to.clone().sub(from).normalize(), ends = [from.clone().addScaledVector(way, round), to.clone().addScaledVector(way, -round)];
  b.rod(material, ...ends.map(p => p.toArray()), r);
  for (const [p, k] of [[ends[0], -1], [ends[1], 1]]) turned(b, material, p, way.clone().multiplyScalar(k), [[0, r], [.4 * round, r - .08 * round], [.7 * round, r - .3 * round], [.92 * round, r - .6 * round], [round, r - round], [round, 0]], b.detail.tube);
}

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
    bar(fixed, hold.type === 'rail' ? 'grip' : 'metal', v(...end(-span / 2)), v(...end(span / 2)), hold.type === 'rail' ? r : RAIL);
    for (const k of [-1, 1]) fixed.rod('metal', end(k * (span / 2 - .1)), end(k * (span / 2 - .1), foot), .012);
  }
  root.add(fixed.group(materials, 'fixed'));
  if (hold.type === 'strap') {
    // A band sewn round the rail and round a sleeve. In the sleeve turns a
    // stirrup, with the bar that the hand holds.
    const b = builder(detail), low = -hold.length, half = .07, top = low + .1, sleeve = .0088;
    const round = (h, r, from, to) => Array.from({ length: 7 }, (_, i) => { const a = from + (to - from) * i / 6; return v(0, h + r * Math.sin(a), r * Math.cos(a)); });
    const sewn = [-.042, -.05, (top - .03) / 2, top + .028, top + .02].map(h => v(0, h, -.0012));
    const band = new CatmullRomCurve3([...sewn.map(p => p.clone().setZ(.0012)).reverse(), ...round(0, RAIL + .0012, -.5, Math.PI + .5), ...sewn, ...round(top, sleeve + .0012, Math.PI - .7, 2 * Math.PI + .7)], true, 'centripetal');
    const count = detail.close ? 72 : 36;
    b.loft('strap', Array.from({ length: count + 1 }, (_, i) => {
      const c = band.getPointAt(i / count % 1), way = band.getTangentAt(i / count % 1), out = v(0, way.z, -way.y).multiplyScalar(.001);
      return [[-1, -.5], [-.94, -1], [.94, -1], [1, -.5], [1, .5], [.94, 1], [-.94, 1], [-1, .5]].map(([x, d]) => c.clone().addScaledVector(out, d).setX(.014 * x));
    }));
    b.tube('grip', [v(0, top, 0), v(-.024, top, 0), v(-half, low + .045, 0), v(-half, low, 0), v(half, low, 0), v(half, low + .045, 0), v(.024, top, 0), v(0, top, 0)], .0065, { fillet: .012 });
    bar(b, 'grip', v(.013 - half, low, 0), v(half - .013, low, 0), r);
    bar(b, 'metal', v(-.0155, top, 0), v(.0155, top, 0), sleeve, .0012);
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
