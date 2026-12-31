// How a closed shoe bends over the ball of the foot. Bones fold it at a single
// joint: the vamp gets a notch and the sole a corner. A shoe is a stack of long
// fibres instead, from the outsole up to the top of the vamp. Each one leaves the
// line of the foot, turns on a curve and runs on in the line of the toes. Fibres
// above the joint are pressed together on the way and those below it are drawn
// out, so the vamp stays full and the sole rolls off the floor.
import { MathUtils } from 'three';
import { heelOver, toesUnder } from '../shared/sole-profile.mjs';

const { clamp, lerp, smoothstep, DEG2RAD } = MathUtils;
const { cos, floor, max, min, sin, sqrt, tan, PI } = Math;

// Metres that a fibre takes behind and in front of the joint: at the outsole and
// on the upper. In front of the ball the sole stays on the floor.
const SOLE = [.040, .008], UPPER = [.024, .018];
// A fibre above the joint loses its height times the tangent of half the angle on
// either side. With this share of the height more it never runs out, up to 70 degrees.
// Nothing of the vamp is higher than the last number, only the shaft of a boot.
const MORE = .72, HIGHEST = .05;
// The joints of the toes lie on a slant that runs back to the little toe.
const SLANT = .009;
// The lifts of the heel at which the front of a bent shoe is measured on the floor, up to 90 degrees.
const STEP = 1.5 * DEG2RAD, STEPS = 60;
// The roots of the toes begin this far in front of the joint.
const ROOT = .012;

/** Metres behind and in front of the joint of the toes over which a fibre at the height `y` over that joint bends. `x` runs from the big toe (-1) to the outside (1). */
export function reachOf(x, y) {
  const up = smoothstep(y, -.030, .006), over = (y + sqrt(y * y + 1e-4)) / 2, more = MORE * over / sqrt(sqrt(1 + (over / HIGHEST) ** 4)), ahead = up * (.007 - SLANT * x);
  return [lerp(SOLE[0], UPPER[0], up) + more - ahead, lerp(SOLE[1], UPPER[1], up) + more + ahead];
}

/** Where a point goes, `z` metres in front of the joint and `y` over it, with the toes bent back. */
export function bendFibre(out, y, z, behind, before, { c, s, half }) {
  if (z <= -behind) { out[0] = y; out[1] = z; return out; }
  if (z >= before) { out[0] = z * s + y * c; out[1] = z * c - y * s; return out; }
  // The lines of foot and toes meet here. What a fibre loses or gains is spread over all of it.
  const lost = y * half, back = behind - lost, front = before - lost, at = (behind + z) * (back + front) / (behind + before);
  // How far along the curve, which is where the point was when nothing bends.
  const u = at / (back + sqrt(max(0, back * back + (front - back) * at))), v = 1 - u, a = back * v * v, b = front * u * u;
  out[0] = y + b * s;
  out[1] = b * c - a - lost;
  return out;
}

export const turned = (degrees, flat) => {
  const angle = clamp(degrees, 0, 70) * DEG2RAD, lift = heelOver(angle, flat);
  return { c: cos(angle), s: sin(angle), half: tan(angle / 2), lift, up: cos(lift), on: sin(lift) };
};

/**
 * The bend of one shoe of a pair. `ids` are its vertices, `rest` their places as it was cut, `ankle`
 * and `toe` the numbers of its two bones, `ball` the joint and `across` the place of a vertex from -1 to 1. Up to a lift
 * of the heel by `flat` the toes stay on the floor (`toesUnder`).
 */
export function shoeFlex({ rest, skinIndex, skinWeight, ids, ankle, toe, ball, across, loose, flat }) {
  const bent = [], front = [], near = [], lowest = new Map(), out = [0, 0, 0];
  for (const i of ids) {
    if (loose?.[i]) continue;
    let foot = 0, toes = 0;
    for (let j = 0; j < 4; j++) {
      const bone = skinIndex.getComponent(i, j), w = skinWeight.getComponent(i, j);
      if (bone === ankle) foot += w; else if (bone === toe) toes += w;
    }
    // A shaft follows the shin.
    if (foot + toes < .5) continue;
    const y = rest[3 * i + 1] - ball.y, z = rest[3 * i + 2] - ball.z, [behind, before] = reachOf(across(i), y), share = toes / (foot + toes), row = Math.round(z / .003), point = { i, y, z, row, behind, before, share };
    if (foot + toes > .975 && z > -.06) {
      lowest.set(row, min(lowest.get(row) ?? y, y));
      near.push(point);
    }
    // Folds and foam move a vertex by a few millimetres.
    if (z < -behind - .004 && share < 1e-4) continue;
    (z > before + .004 && share > 1 - 1e-4 ? front : bent).push(point);
  }
  const all = [...bent, ...front], number = ({ i }) => i;
  // Whoever walks stands on the shoe as its bones fold it, which hangs lower at the roots of the toes than the bent one
  // and rolls on a little differently. These points can touch the floor.
  const sole = near.filter(({ y, row }) => y < lowest.get(row) + .004), tip = sole.reduce((most, { z }) => max(most, z), 2 * ROOT);
  const folded = ({ y, z, share }, { c, s }) => [y + share * (z * s + y * c - y), z + share * (z * c - y * s - z)];
  // Where a point goes when the shoe bends. The front goes `far` ahead as a whole. It goes down by `low` at the roots of the
  // toes and stays where it is at the tip.
  function laid({ i, behind, before }, turn, from, far = 0, low = 0) {
    const z = from[3 * i + 2] - ball.z, u = smoothstep(z, -behind, before), k = u * min(1, max(0, tip - z) / (tip - ROOT));
    bendFibre(out, from[3 * i + 1] - ball.y, z, behind, before, turn);
    out[0] += u * far * turn.on - k * low * turn.up;
    out[1] += u * far * turn.up + k * low * turn.on;
    out[2] = k;
    return out;
  }
  // How far the roots of the toes have to go down for the bent shoe to touch the floor of the folded one, and the points that touch it.
  function touch(turn, from) {
    const over = ([y, z]) => y * turn.up - z * turn.on;
    const least = of => sole.reduce((found, q) => { const h = of(q); return h < found[0] ? [h, q] : found; }, [Infinity]);
    const [floor, stood] = least(q => over(folded(q, turn)));
    return [...least(q => (over(laid(q, turn, from)) - floor) / max(out[2], 1e-6)), stood];
  }
  // How far ahead the front of the bent shoe has to be for each lift of the heel, so that it stands still on the floor.
  let ahead = null;
  function measure() {
    const at = n => turned(toesUnder(n * STEP, flat) / DEG2RAD, flat);
    ahead = [0];
    for (let n = 0; n < STEPS; n++) {
      const [, point, stood] = touch(at(n + .5), rest);
      const apart = k => { const turn = at(k), on = ([y, z]) => y * turn.on + z * turn.up; return on(folded(stood, turn)) - on(laid(point, turn, rest)); };
      ahead.push(ahead[n] + apart(n + 1) - apart(n));
    }
  }
  // What the bones do to a point with this share of the toes, the other way round.
  function unfold(w, { c, s }, y, z) {
    const a = w * c + 1 - w, b = w * s, size = a * a + b * b;
    out[0] = (a * y - b * z) / size;
    out[1] = (a * z + b * y) / size;
  }
  return {
    list: bent.map(number), front: front.map(number),
    /** Bend the shoe in `buffer`, less what its bones will do, and write what comes out to `posed`. */
    bend(buffer, posed, turn) {
      // The front stands on the floor of a step, up to a heel that is lifted by 65 degrees. Nobody who walks comes to 88, only
      // somebody who kneels.
      const at = turn.lift / STEP, n = floor(at), stay = 1 - smoothstep(at, 43.3, 58.7);
      let far = 0, low = 0;
      if (stay && sole.length) {
        if (!ahead) measure();
        far = stay * lerp(ahead[n], ahead[n + 1], at - n);
        low = stay * max(0, touch(turn, buffer)[0]);
      }
      for (const point of all) {
        const o = 3 * point.i;
        laid(point, turn, buffer, far, low);
        posed[o + 1] = out[0] + ball.y;
        posed[o + 2] = out[1] + ball.z;
        unfold(point.share, turn, out[0], out[1]);
        buffer[o + 1] = ball.y + out[0];
        buffer[o + 2] = ball.z + out[1];
      }
    },
    /** Turn the normals of the bent shoe that were `shaded` again back to where its bones take them from. The toes move as one. */
    unturn(normals, turn, shaded) {
      for (const { i, share } of all) if (shaded[i]) {
        const o = 3 * i, x = normals[o];
        unfold(share, turn, normals[o + 1], normals[o + 2]);
        const long = max(1e-9, sqrt(x * x + out[0] * out[0] + out[1] * out[1]));
        normals[o] = x / long; normals[o + 1] = out[0] / long; normals[o + 2] = out[1] / long;
      }
    },
  };
}
