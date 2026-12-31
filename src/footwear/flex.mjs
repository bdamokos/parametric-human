// How a closed shoe bends over the ball of the foot. Bones fold it at a single
// joint: the vamp gets a notch and the sole a corner. A shoe is a stack of long
// fibres instead, from the outsole up to the top of the vamp. Each one leaves the
// line of the foot, turns on a curve and runs on in the line of the toes. Fibres
// above the joint are pressed together on the way and those below it are drawn
// out, so the vamp stays full and the sole rolls off the floor.
import { MathUtils } from 'three';

const { clamp, lerp, smoothstep, DEG2RAD } = MathUtils;
const { cos, max, sin, sqrt, tan } = Math;

// Metres that a fibre takes behind and in front of the joint: at the outsole and
// on the upper. In front of the ball the sole stays on the floor.
const SOLE = [.040, .008], UPPER = [.024, .018];
// A fibre above the joint loses its height times the tangent of half the angle on
// either side. With this share of the height more it never runs out, up to 70 degrees.
// Nothing of the vamp is higher than the last number, only the shaft of a boot.
const MORE = .72, HIGHEST = .05;
// The joints of the toes lie on a slant that runs back to the little toe.
const SLANT = .009;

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

export const turned = degrees => {
  const angle = clamp(degrees, 0, 70) * DEG2RAD;
  return { c: cos(angle), s: sin(angle), half: tan(angle / 2) };
};

/**
 * The bend of one shoe of a pair. `ids` are its vertices, `rest` their places as it was cut, `ankle`
 * and `toe` the numbers of its two bones, `ball` the joint and `across` the place of a vertex from -1 to 1.
 */
export function shoeFlex({ rest, skinIndex, skinWeight, ids, ankle, toe, ball, across, loose }) {
  const bent = [], front = [];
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
    // Folds and foam move a vertex by a few millimetres.
    if (z < -behind - .004 && share < 1e-4) continue;
    if (z > before + .004 && share > 1 - 1e-4) front.push(i);
    else bent.push({ i, behind, before, share });
  }
  const list = Uint32Array.from(bent, ({ i }) => i), reach = Float32Array.from(bent.flatMap(({ behind, before, share }) => [behind, before, share])), out = [0, 0];
  // The toes move as one. Only what is shaded again matters there.
  let ahead = front, lit = front;
  return {
    list,
    /** Leave out the vertices that no triangle in `corners` has and the normals that are not `shaded` again. */
    shade({ corners, shaded }) {
      const seen = new Set(corners), own = new Set(shaded);
      ahead = Uint32Array.from(front.filter(i => seen.has(3 * i)));
      lit = ahead.filter(i => own.has(3 * i));
    },
    /** Bend the shoe in `buffer`, less what its bones will do, and write what comes out to `posed`. */
    bend(buffer, posed, turn) {
      const { c, s } = turn;
      for (let n = 0; n < list.length; n++) {
        const o = 3 * list[n], w = reach[3 * n + 2];
        bendFibre(out, buffer[o + 1] - ball.y, buffer[o + 2] - ball.z, reach[3 * n], reach[3 * n + 1], turn);
        const [y, z] = out, a = w * c + 1 - w, b = w * s, size = a * a + b * b;
        posed[o + 1] = y + ball.y;
        posed[o + 2] = z + ball.z;
        buffer[o + 1] = ball.y + (a * y - b * z) / size;
        buffer[o + 2] = ball.z + (a * z + b * y) / size;
      }
      for (const i of ahead) {
        const y = buffer[3 * i + 1] - ball.y, z = buffer[3 * i + 2] - ball.z;
        posed[3 * i + 1] = ball.y + z * s + y * c;
        posed[3 * i + 2] = ball.z + z * c - y * s;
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
