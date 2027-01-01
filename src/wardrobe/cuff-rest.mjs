import { MathUtils, Matrix4, Vector3 } from 'three';
import { plain } from '../geometry.mjs';
import { wristCarrier } from '../shared/helpers.mjs';

// A cuff is wider than the wrist in it. It drops until its upper side lies on
// the wrist, and hangs open below. A hanging arm wears it evenly all round.
const { smoothstep } = MathUtils;
// How far up a long sleeve the skin goes on, in metres.
export const bared = .10;

// Further in the arm is drawn a little thinner, so that it stays inside the
// sleeve when the wrist bends or turns. `depth` is how far a vertex lies in it. A short
// sleeve is `close`: the arm draws in sooner, and more towards the shoulder, whose skin
// moves farther than the cloth when the arm goes up.
export function slim({ geometry: { index, userData: { fullPosition }, attributes: { position, normal } } }, depth, close = false) {
  const p = new Vector3(), n = new Vector3(), used = new Uint8Array(position.count);
  for (const i of index.array) used[i] = 1;
  for (let i = 0; i < used.length; i++) {
    if (!used[i]) continue;
    const deep = depth(i), d = close ? 2.5 * deep : deep, by = .005 * smoothstep(d, .012, .035) + .006 * smoothstep(d, .030, .060) + (close ? .016 * smoothstep(deep, .02, .045) : 0);
    if (!by || position.getX(i) !== fullPosition.getX(i) || position.getY(i) !== fullPosition.getY(i)) continue;
    p.fromBufferAttribute(position, i).addScaledVector(n.fromBufferAttribute(normal, i), -by);
    position.setXYZ(i, p.x, p.y, p.z);
  }
}
const reach = .09, turns = 24, margin = .0012;
// How far the lower side goes along with the upper one.
const sag = .35, deepest = .022;
// Half the hand just past the wrist, and how far it can push a sleeve up.
const heel = .034, highest = .030;

// `drawn` says how far a watch holds the cuff of a side back, and `band` how long a
// cuff is that is sewn on past the end of the sleeve and goes along with it.
export function* cuffRest({ skeleton, bones, root }, panels, { points, geometry: { attributes, index }, drawn, band = 0 }) {
  const p = new Vector3(), rests = [];
  for (const [n, { side, elbow, axis, cuff: sewn }] of panels[0].data.entries()) {
    yield;
    const cuff = sewn - (drawn[side] ?? 0), across = new Vector3(0, 0, 1).cross(axis).normalize(), front = new Vector3().crossVectors(axis, across);
    const near = (array, i, from, to, wide) => {
      p.fromArray(array, 3 * i).sub(elbow);
      const t = p.dot(axis);
      return t > from && t < to && p.addScaledVector(axis, -t).lengthSq() < wide * wide ? t : null;
    };
    // The free end of the sleeve in every layer, by its place around the arm.
    const patches = panels.map(({ mesh, data }) => {
      const { cut } = data[n], ids = [], places = [];
      for (let i = 0; i < cut.length / 3; i++) {
        const t = near(cut, i, cuff - reach, cuff + .018 + band, .11);
        if (t === null) continue;
        ids.push(i);
        places.push(p.dot(across), p.dot(front), smoothstep(t, cuff - reach, cuff - .02), t - cuff);
      }
      return { position: mesh.geometry.attributes.position, ids, places, kept: new Float32Array(3 * ids.length) };
    }).filter(({ ids }) => ids.length);
    const ring = (from, to) => patches.flatMap(({ ids, places }) => ids.flatMap((_, j) => places[4 * j + 3] > from && places[4 * j + 3] <= to ? [[places[4 * j], places[4 * j + 1]]] : []));
    const rim = ring(-.022, .018);
    const middle = [0, 1].map(a => .5 * (Math.min(...rim.map(q => q[a])) + Math.max(...rim.map(q => q[a]))));
    const turn = (x, y) => (Math.atan2(y, x) / (2 * Math.PI) + 1) % 1 * turns;
    // The inside of a stretch of the sleeve, as a radius for each direction.
    function lining(points) {
      const inner = new Float64Array(turns).fill(Infinity);
      for (const [x, y] of points) {
        const c = Math.round(turn(x - middle[0], y - middle[1])) % turns;
        inner[c] = Math.min(inner[c], Math.hypot(x - middle[0], y - middle[1]));
      }
      const known = Array.from(inner.keys()).filter(c => inner[c] < Infinity);
      for (let c = 0; c < turns; c++) if (inner[c] === Infinity) {
        inner[c] = inner[known.reduce((best, k) => Math.abs((k - c + 1.5 * turns) % turns - turns / 2) < Math.abs((best - c + 1.5 * turns) % turns - turns / 2) ? k : best)];
      }
      // It runs straight from stitch to stitch, inside the round.
      const chord = Math.cos(Math.PI / known.length);
      for (let c = 0; c < turns; c++) inner[c] *= chord;
      return (x, y) => { const c = turn(x, y), f = c % 1; return (1 - f) * inner[c | 0] + f * inner[((c | 0) + 1) % turns]; };
    }
    // The wrist, which the hand can bend and the forearm can turn. Edges of its
    // skin that leave a stretch or pass the rim count up to where they do.
    const { skinIndex, skinWeight } = attributes, joints = new Map(), lower = skeleton.bones.indexOf(bones[wristCarrier(side)]);
    const blend = (i, share = 1) => [0, 1, 2, 3].map(k => ({ joint: skinIndex.getComponent(i, k), w: share * skinWeight.getComponent(i, k), at: new Vector3().fromArray(points, 3 * i) }))
      .filter(({ joint, w }) => w && joints.set(joint, new Matrix4()));
    // The cuff itself with the heel of the hand, which a bent wrist brings back into
    // it, and the sleeve behind it, which goes only part of the way.
    const stretches = [];
    for (const [low, high, cloth, share] of [[-.025, .035, rim, 1], [-.060, -.025, ring(-.064, -.025), smoothstep(-.036, -reach, -.02)]]) {
      if (!cloth.length) continue;
      yield;
      const [from, to] = [cuff + low, cuff + high], along = new Float64Array(points.length / 3).fill(NaN), arm = [], corners = plain(index);
      for (let i = 0; i < points.length / 3; i++) {
        const t = near(points, i, from - .05, to + .05, .06);
        if (t === null) continue;
        along[i] = t;
        if (t > from && t < to) arm.push(blend(i));
      }
      for (let k = 0; k < corners.length; k++) {
        const a = corners[k], b = corners[k % 3 < 2 ? k + 1 : k - 2], s = along[a], t = along[b];
        if (s < t) for (const end of high > 0 ? [from, cuff, to] : [from, to]) if (s < end && t > end) arm.push([...blend(a, (t - end) / (t - s)), ...blend(b, (end - s) / (t - s))]);
      }
      stretches.push({ arm, share, radius: lining(cloth), places: new Float64Array(3 * arm.length) });
    }
    const [{ arm: wrist, radius } = { arm: [] }] = stretches;
    const hand = skeleton.bones.indexOf(bones['hand_' + side]), wristAt = new Vector3().setFromMatrixPosition(skeleton.boneInverses[hand].clone().invert()).sub(elbow).dot(axis);
    const bind = new Matrix4(), turned = new Matrix4(), down = new Vector3(), sideways = new Vector3(), spot = new Vector3();
    let resting = false;
    rests.push({
      hang() {
        bind.multiplyMatrices(skeleton.bones[lower].matrixWorld, skeleton.boneInverses[lower]).invert();
        down.set(0, -1, 0).transformDirection(root.matrixWorld).transformDirection(bind);
        down.addScaledVector(axis, -down.dot(axis));
        const lies = smoothstep(down.length(), .08, .5);
        if (!wrist.length || !rim.length) return;
        if (lies) down.normalize();
        else down.copy(across);
        sideways.crossVectors(axis, down);
        const [dx, dy, sx, sy] = [down.dot(across), down.dot(front), sideways.dot(across), sideways.dot(front)];
        // The heel of a bent hand comes back past the wrist and pushes the cuff up.
        turned.multiplyMatrices(skeleton.bones[hand].matrixWorld, skeleton.boneInverses[hand]).premultiply(bind);
        const straight = Math.min(1, p.copy(axis).transformDirection(turned).dot(axis));
        const up = MathUtils.clamp(heel * Math.sqrt(1 - Math.max(0, straight) ** 2) - (wristAt - cuff), 0, highest);
        for (const [j, m] of joints) m.multiplyMatrices(skeleton.bones[j].matrixWorld, skeleton.boneInverses[j]).premultiply(bind);
        for (const { arm, places } of stretches) arm.forEach((blend, k) => {
          spot.set(0, 0, 0);
          for (const { joint, w, at } of blend) spot.addScaledVector(p.copy(at).applyMatrix4(joints.get(joint)), w);
          spot.sub(elbow);
          const x = spot.dot(across) - middle[0], y = spot.dot(front) - middle[1];
          places[3 * k] = x * dx + y * dy;
          places[3 * k + 1] = x * sx + y * sy;
          // Past the rim there is no cloth to touch.
          places[3 * k + 2] = Math.max(0, spot.dot(axis) - cuff + up);
        });
        // A hand bent at the wrist first pushes the cuff along.
        let [aside, by] = [0, 0];
        for (let round = 0; round < 12; round++) {
          let most = 0, x = 0, y = 0;
          for (const { places, share, radius } of stretches) for (let k = 0; k < places.length; k += 3) {
            const d = places[k] - share * aside, s = places[k + 1] - share * by, r = Math.hypot(d, s), out = r - radius(d * dx + s * sx, d * dy + s * sy) - places[k + 2] + margin / 3;
            if (out > most) [most, x, y] = [out, d / r, s / r];
          }
          if (!most) break;
          aside += .7 * most * x;
          by += .7 * most * y;
        }
        const pushed = Math.hypot(aside, by), kept = pushed && Math.min(pushed, deepest) / pushed;
        aside *= kept;
        by *= kept;
        for (const { places, share } of stretches) for (let k = 0; k < places.length; k += 3) {
          places[k] -= share * aside;
          places[k + 1] -= share * by;
        }
        const top = radius(-dx, -dy), narrow = (1 - sag) / (top + radius(dx, dy));
        // How deep the arm is in the cloth when the upper side drops this far.
        const depth = ({ places, share, radius }, drop) => {
          let most = -Infinity;
          for (let k = 0; k < places.length; k += 3) {
            const d = (places[k] - share * drop * (1 - narrow * top)) / (1 - share * drop * narrow), s = places[k + 1] / (1 + .8 * share * drop * narrow);
            most = Math.max(most, Math.hypot(d, s) - radius(d * dx + s * sx, d * dy + s * sy) - places[k + 2]);
          }
          return most;
        };
        const allowed = stretches.map(stretch => Math.max(-margin, depth(stretch, 0)));
        let drop = 0;
        for (let step = deepest / 2; step > .0002; step /= 2) if (stretches.every((stretch, n) => depth(stretch, drop + step) <= allowed[n])) drop += step;
        drop *= lies;
        if (drop < .0002 && !pushed && !up) return;
        resting = true;
        for (const { position, ids, places, kept } of patches) {
          const a = position.array;
          for (let j = 0, e = 0, q = 0; j < ids.length; j++, e += 3, q += 4) {
            const i = 3 * ids[j], x = places[q] - middle[0], y = places[q + 1] - middle[1], w = places[q + 2];
            const u = w * (aside + drop * (1 - narrow * (x * dx + y * dy + top))), v = w * (by + .8 * drop * narrow * (x * sx + y * sy));
            kept[e] = a[i]; kept[e + 1] = a[i + 1]; kept[e + 2] = a[i + 2];
            a[i] += u * down.x + v * sideways.x - w * up * axis.x;
            a[i + 1] += u * down.y + v * sideways.y - w * up * axis.y;
            a[i + 2] += u * down.z + v * sideways.z - w * up * axis.z;
          }
          position.needsUpdate = true;
        }
      },
      release() {
        if (!resting) return;
        resting = false;
        for (const { position, ids, kept } of patches) {
          for (let j = 0, e = 0; j < ids.length; j++, e += 3) position.array.set(kept.subarray(e, e + 3), 3 * ids[j]);
          position.needsUpdate = true;
        }
      },
    });
  }
  return rests;
}
