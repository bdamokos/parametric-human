import { MathUtils } from 'three';

const { abs, sin, cos, exp, max, min, PI } = Math;
const { lerp, smoothstep } = MathUtils;
const bell = x => exp(-x * x);
const shade = (dye, factor) => dye.clone().multiplyScalar(factor);
export const knotAngle = .84;

// The two zeros are the free edges of the front panels. They leave the
// same stitch at the waist, then separate as the cloth passes the hip.
function panels(level) {
  const count = level ? 36 : 66;
  const columns = [];
  for (let i = -count; i < count; i++) {
    if (!i) columns.push({ grain: 0 });
    columns.push({ grain: PI * i / count, split: !i });
  }
  for (const sign of [-1, 1]) {
    for (const a of [.009, .021, .034]) columns.push({ grain: sign * a });
  }
  return columns.sort((a, b) => a.grain - b.grain);
}

function courses(level, band, length) {
  const rows = [], add = (d, lift = 0, shade = 1) => rows.push({ d, lift, shade });
  add(.001, .002, .84);
  add(.003, .0037);
  for (let i = 1; i < 16; i++) add(lerp(.003, band - .004, i / 16), .0045);
  add(band - .004, .0055);
  add(band - .002, .004);
  add(band, -.001, .64);
  add(band + .002, 0, .8);
  const hip = .29;
  const n = level ? 16 : 31, m = level ? 21 : 42;
  for (let i = 1; i <= n; i++) add(lerp(band + .002, hip, i / n));
  for (let i = 1; i <= m; i++) add(lerp(hip, length - .013, i / m));
  add(length - .010, .0006);
  add(length - .008, .0004, .94);
  add(length - .002, .0011);
  add(length, 0, .94);
  add(length - .001, -.0016, .76);
  add(length - .009, -.0026, .74);
  return rows;
}

// A wide sash drawn through a small knot. The top and bottom lips
// converge towards it at different rates. A diagonal fold rides over
// the second turn and opens out into a flatter band around the back.
function sash(a, t, band) {
  const pull = a - knotAngle;
  const pinch = bell(pull / .45);
  const lower = smoothstep(t, .51, 1);
  const bias = .23 * sin(a + .48) - .095 * sin(2 * a - .7);
  const line = .49 + bias - .18 * pinch;
  const edge = sin(PI * t);
  const lift = .0042 * bell((t - line) / .155) - .0024 * bell((t - line - .19) / .09)
    + .0031 * bell((t - .86 + .15 * sin(a)) / .12);
  return {
    lift: edge * (lift + .002 * cos(8 * t + sin(a)) + .005 * pinch
      + .009 * bell(pull / .27) * bell((t - .48 + .11 * sin(7 * pull)) / .22)),
    d: band * t + lower * (.006 * sin(a - .8) - .012 * pinch) + .008 * pinch * edge,
  };
}

// A ridge and its shallower hollow. Place each drape on its own bias
// so the ripples lengthen and flatten as they fall away from the tie.
const ripple = t => bell(t) - .44 * bell(t - 1.49);
function folds(a, d, t) {
  const pull = knotAngle - a;
  const fan = .010 * ripple((d - .085 - .081 * pull + .019 * pull * pull) / (.012 + .008 * abs(pull))) *
      bell((pull - .93) / .81)
    + .012 * ripple((d - .088 - .16 * pull + .028 * pull * pull) / (.016 + .012 * abs(pull))) *
      bell((pull - .82) / .71);
  const fall = .47 * (1 - exp(-t * 5));
  const drape = .014 * ripple((pull - .11 - fall - .14 * t) / (.061 + .14 * t)) * bell((t - .34) / .38)
    + .010 * ripple((pull - .35 - 1.7 * fall - .14 * sin(4 * t)) / (.08 + .15 * t)) * bell((t - .39) / .29)
    - .006 * ripple((a - .98 + .24 * t) / (.076 + .13 * t)) * bell((t - .21) / .26);
  const sweep = .010 * ripple((a + .54 + .27 * t) / .19) - .007 * ripple((a - .97 + .41 * t) / .14)
    + .006 * ripple((a + 1.45 - .22 * t) / .17);
  const back = .006 * sin(6 * a - .90 * t + .92 * sin(3 * a + .46 * t)) + .003 * cos(11 * a + 1.5 * t);
  return fan + drape + smoothstep(t, .31, .99) * (sweep + back * smoothstep(abs(a), 1.22, 2.21));
}

export function wrapSkirt({ band, flare }, fit, level, main, trim) {
  const { length, width, leg, front, back, clearance } = fit;
  const rows = courses(level, band, length), columns = panels(level);
  function point({ grain, split, a }, row) {
    const t = max(0, (row.d - band) / (length - band));
    const under = grain > 0 || split, detail = grain == null;
    const free = smoothstep(t, 0, .092);
    const opening = knotAngle - .35 * (1 - exp(-4 * t)) - .63 * t ** 4;
    let d = row.d, lift = row.lift, color = row.color;
    if (!detail) {
      // The inner panel turns across the thighs under the outer one.
      // Keep at least a hand's breadth of overlap above the split, even
      // when the longer front is pulled towards the opposite knee.
      const turn = under ? lerp(opening - 1.41 * t, -.92, smoothstep(t, 0, .43)) : opening;
      a = grain + turn * cos(.5 * grain) ** 4;
      const rim = abs(grain);
      if (row.d <= band) {
        const gather = sash(a, row.d / band, band);
        lift += gather.lift;
        d = gather.d;
      } else {
        const start = sash(a, 1, band).d - band;
        d += start * (1 - smoothstep(t, 0, .15));
        // Two separate curved hems. The top petal sweeps across the
        // knee and the other falls to a shorter, softer point behind it.
        const hem = .022 * (1 + sin(a + .28)) + .005 * sin(3 * a - .63)
          + (under ? .078 * bell((a + .67) / .83) : .117 * exp(-rim * (1.91 + .48 * rim)));
        d -= hem * smoothstep(t, .56, 1);
        const facing = under ? -.004 * (1 - smoothstep(a - opening, -.05, .45))
          : .0075 * (1 - smoothstep(rim, .05, .74)) + .0034 * bell((rim - .044) / .066);
        lift += free * (facing + .0013 * bell((rim - .016) / .011));
      }
      color = shade(t ? main : trim, row.shade * (t && rim === 0 ? .79 : 1));
    }
    const side = sin(a), facing = cos(a);
    const pressed = smoothstep(abs(side), .66, .96) * (1 - smoothstep(d - (fit.lift ?? 0), .32, .44));
    const release = smoothstep(d, .27, length);
    const depth = folds(a, d, t);
    lift += free * (.003 + depth * (1 - .78 * pressed));
    const skirt = flare * release ** 2;
    const taper = min(width - leg - .006, .020) * smoothstep(t, .32, .82);
    const radius = width - taper + .55 * skirt;
    const x = side * (radius + lift - pressed * max(0, radius - clearance));
    const z = facing * (1 + .42 * side ** 2) * ((facing > 0 ? front : back) + .34 * skirt + lift - .012 * release);
    return { a, d, x, z, flare: skirt, color, lift };
  }
  return { rows, columns, point, edge: shade(main, .78), details: grid => tie(grid, level, band, trim) };
}

// Turn a compressed double thickness of self fabric over the knot.
// Each pointed end unwinds from a narrow pleat. Keep both grids ordered
// from root to tip for the two independent pendulums in skirt motion.
function tie(grid, level, band, trim) {
  const shadow = shade(trim, .68);
  for (const outer of [true, false]) {
    const length = outer ? .172 : .134;
    grid(level ? 10 : 20, level ? 22 : 36, (u, v) => {
      const flow = smoothstep(v, 0, .63), cross = u - .5;
      const skew = outer ? -.085 - .26 * v - .082 * sin(3.9 * v) : .06 + .125 * v + .063 * sin(5.2 * v);
      const width = lerp(.132, outer ? .32 : .273, flow);
      const a = knotAngle + skew + cross * width;
      const d = band * .63 + v * (length + cross * (outer ? -.033 : .029));
      const twist = (outer ? .9 : -.65) * sin(4.5 * v);
      const ridge = .006 * cos(2 * PI * u + twist) + .002 * sin(4 * PI * u + 2.5 * v);
      const fold = .010 * sin(PI * v) + .002 * bell((min(u, 1 - u) - .05) / .048);
      const lift = lerp(.009, (outer ? .027 : .019) + ridge + fold + .005 * cross * twist,
        smoothstep(v, 0, .165));
      return [a, d, lift, u === 0 || u === 1 || v === 1 ? shadow : trim];
    }, length);
  }
  // Carry both selvages around the sides of the knot and underneath
  // it. The loop flattens into the sash at both ends. The join lies on
  // the inside of the turn, where the loose ends come through.
  const rounded = x => Math.sign(x) * abs(x) ** .68;
  grid(level ? 20 : 36, level ? 16 : 24, (u, v) => {
    const phi = 2 * PI * (u === 1 ? 0 : u), bend = sin(PI * v);
    const x = rounded(-sin(phi)), z = rounded(-cos(phi));
    const angle = knotAngle + (.162 - .052 * bend) * x + .17 * (.5 - v) - .025 * bend;
    const d = .006 + .054 * v + .004 * x - .006 * bend * (1 - x * x);
    const ridge = .006 * bell((x - .35 + .52 * v) / .31) * max(0, z);
    const lift = .001 + bend ** .63 * (.031 + .019 * z - ridge);
    return [angle, d, lift, shade(trim, 1 + .11 * z)];
  });
}
