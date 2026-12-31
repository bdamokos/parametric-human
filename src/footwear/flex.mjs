// How a closed shoe bends over the ball of the foot. Bones fold it at a single
// joint: the vamp gets a notch and the sole a corner. A shoe is a stack of long
// fibres instead, from the outsole up to the top of the vamp. Each one leaves the
// line of the foot, turns on a curve and runs on in the line of the toes. Fibres
// above the joint are pressed together on the way and those below it are drawn
// out, so the vamp stays full and the sole rolls off the floor.
import { MathUtils } from 'three';
import { toesUnder } from '../shared/sole-profile.mjs';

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
// The lifts of the heel at which the front of a bent shoe is measured on the floor.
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

// The height of the heel over which the toes bend this far in a step, as an angle: `toesUnder` the other way round.
function liftOver(bend, flat) {
  let low = bend, high = PI / 2;
  if (toesUnder(high, flat) <= bend) return null;
  for (let n = 0; n < 24; n++) {
    const middle = (low + high) / 2;
    if (toesUnder(middle, flat) < bend) low = middle; else high = middle;
  }
  return high;
}

export const turned = (degrees, flat) => {
  const angle = clamp(degrees, 0, 70) * DEG2RAD;
  return { c: cos(angle), s: sin(angle), half: tan(angle / 2), lift: liftOver(angle, flat) };
};

/**
 * The bend of one shoe of a pair. `ids` are its vertices, `rest` their places as it was cut, `ankle`
 * and `toe` the numbers of its two bones, `ball` the joint and `across` the place of a vertex from -1 to 1. Up to a lift
 * of the heel by `flat` the toes stay on the floor (`toesUnder`).
 */
export function shoeFlex({ rest, skinIndex, skinWeight, ids, ankle, toe, ball, across, loose, flat }) {
  const bent = [], front = [], near = [], lowest = new Map();
  for (const i of ids) {
    if (loose?.[i]) continue;
    let foot = 0, toes = 0;
    for (let j = 0; j < 4; j++) {
      const bone = skinIndex.getComponent(i, j), w = skinWeight.getComponent(i, j);
      if (bone === ankle) foot += w; else if (bone === toe) toes += w;
    }
    // A shaft follows the shin.
    if (foot + toes < .5) continue;
    const y = rest[3 * i + 1] - ball.y, z = rest[3 * i + 2] - ball.z, [behind, before] = reachOf(across(i), y), share = toes / (foot + toes);
    if (foot + toes > .975 && z > -.06) {
      const row = Math.round(z / .003);
      lowest.set(row, min(lowest.get(row) ?? y, y));
      near.push({ i, y, z, row, behind, before, toes });
    }
    // Folds and foam move a vertex by a few millimetres.
    if (z < -behind - .004 && share < 1e-4) continue;
    if (z > before + .004 && share > 1 - 1e-4) front.push(i);
    else bent.push({ i, behind, before, share });
  }
  const list = Uint32Array.from(bent, ({ i }) => i), reach = Float32Array.from(bent.flatMap(({ behind, before, share }) => [behind, before, share])), out = [0, 0];
  // Whoever walks stands on the shoe as its bones fold it, which hangs lower at the roots of the toes than the bent one
  // and rolls on a little differently. These points can touch the floor.
  const sole = near.filter(({ y, row }) => y < lowest.get(row) + .004), tip = sole.reduce((most, { z }) => max(most, z), 2 * ROOT);
  // The front goes along as a whole. It goes down at the roots of the toes and stays where it is at the tip.
  const along = (z, behind, before) => smoothstep(z, -behind, before), under = z => min(1, max(0, tip - z) / (tip - ROOT));
  function folded({ y, z, toes }, { c, s }) {
    out[0] = y + toes * (z * s + y * c - y);
    out[1] = z + toes * (z * c - y * s - z);
    return out;
  }
  const laid = ({ i, behind, before }, turn, from) => bendFibre(out, from[3 * i + 1] - ball.y, from[3 * i + 2] - ball.z, behind, before, turn);
  // How far the roots of the toes have to go down for the bent shoe to touch the floor of the folded one, and the points that touch it.
  function touch(turn, from) {
    const up = cos(turn.lift), ahead = sin(turn.lift), over = ([y, z]) => y * up - z * ahead;
    let floor = Infinity, down = Infinity, stood, point;
    for (const q of sole) {
      const h = over(folded(q, turn));
      if (h < floor) { floor = h; stood = q; }
    }
    for (const q of sole) {
      const share = along(q.z, q.behind, q.before) * under(q.z), way = (over(laid(q, turn, from)) - floor) / max(share, 1e-6);
      if (way < down) { down = way; point = q; }
    }
    return { down: max(0, down), stood, point };
  }
  // How far ahead the front of the bent shoe has to be for each lift of the heel, so that it stands still on the floor.
  let ahead = null;
  function measure() {
    const forward = (place, point, turn) => { const [y, z] = place(point, turn, rest); return y * sin(turn.lift) + z * cos(turn.lift); };
    ahead = [0];
    for (let n = 1; n <= STEPS; n++) {
      const [from, middle, to] = [n - 1, n - .5, n].map(k => ({ ...turned(toesUnder(k * STEP, flat) / DEG2RAD), lift: k * STEP }));
      const { stood, point } = touch(middle, rest);
      ahead.push(ahead[n - 1] + forward(folded, stood, to) - forward(folded, stood, from) - forward(laid, point, to) + forward(laid, point, from));
    }
  }
  // Where the front of the bent shoe goes to stand on the floor of a step: as a whole, and at the roots of the toes. No step
  // lifts the heel further than the last angle here. Somebody who kneels does.
  function footing(buffer, turn) {
    const { lift } = turn;
    if (lift === null || !sole.length) return [0, 0, 0, 0];
    if (!ahead) measure();
    const at = min(lift / STEP, STEPS - 1e-6), n = floor(at), stay = 1 - smoothstep(lift, 65 * DEG2RAD, 88 * DEG2RAD), on = stay * lerp(ahead[n], ahead[n + 1], at - n), down = stay * touch(turn, buffer).down;
    return [on * sin(lift), on * cos(lift), -down * cos(lift), down * sin(lift)];
  }
  // The toes move as one. Only what is shaded again matters there.
  let seen = front, lit = front;
  return {
    list, front,
    /** Leave out the vertices that no triangle in `corners` has and the normals that are not `shaded` again. */
    shade({ corners, shaded }) {
      const used = new Set(corners), own = new Set(shaded);
      seen = Uint32Array.from(front.filter(i => used.has(3 * i)));
      lit = seen.filter(i => own.has(3 * i));
    },
    /** Bend the shoe in `buffer`, less what its bones will do, and write what comes out to `posed`. */
    bend(buffer, posed, turn) {
      // The front goes down to the floor of the step, and the fibres follow it there.
      const { c, s } = turn, [onY, onZ, downY, downZ] = footing(buffer, turn);
      for (let n = 0; n < list.length; n++) {
        const o = 3 * list[n], w = reach[3 * n + 2], behind = reach[3 * n], before = reach[3 * n + 1], far = buffer[o + 2] - ball.z, u = along(far, behind, before), k = under(far);
        bendFibre(out, buffer[o + 1] - ball.y, far, behind, before, turn);
        const y = out[0] + u * (onY + k * downY), z = out[1] + u * (onZ + k * downZ), a = w * c + 1 - w, b = w * s, size = a * a + b * b;
        posed[o + 1] = y + ball.y;
        posed[o + 2] = z + ball.z;
        buffer[o + 1] = ball.y + (a * y - b * z) / size;
        buffer[o + 2] = ball.z + (a * z + b * y) / size;
      }
      for (const i of seen) {
        const y = buffer[3 * i + 1] - ball.y, z = buffer[3 * i + 2] - ball.z;
        posed[3 * i + 1] = ball.y + z * s + y * c + onY + under(z) * downY;
        posed[3 * i + 2] = ball.z + z * c - y * s + onZ + under(z) * downZ;
      }
      for (const i of front) {
        const k = under(buffer[3 * i + 2] - ball.z), y = onY + k * downY, z = onZ + k * downZ;
        buffer[3 * i + 1] += c * y - s * z;
        buffer[3 * i + 2] += c * z + s * y;
      }
    },
    /** Turn normals of the bent shoe back to where its bones take them from. */
    unturn(normals, { c, s }) {
      const back = (o, w) => {
        const a = w * c + 1 - w, b = w * s, size = a * a + b * b, x = normals[o], y = (a * normals[o + 1] - b * normals[o + 2]) / size, z = (a * normals[o + 2] + b * normals[o + 1]) / size, long = max(1e-9, sqrt(x * x + y * y + z * z));
        normals[o] = x / long; normals[o + 1] = y / long; normals[o + 2] = z / long;
      };
      for (let n = 0; n < list.length; n++) back(3 * list[n], reach[3 * n + 2]);
      for (const i of lit) back(3 * i, 1);
    },
  };
}
