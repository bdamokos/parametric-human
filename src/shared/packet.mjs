// Dimensions in metres. The same material coordinates locate grips and vertices.
// Across is positive towards the opening hand. Down starts at the top seal.
import { Vector3 } from 'three';

export const packets = {
  chips_bag:    { method: 'peel', half: .077, height: .198, depth: .031 },
  snack_pouch:  { method: 'tear', half: .057, height: .148, depth: .018 },
  sauce_sachet: { method: 'tear', half: .042, height: .115, depth: .008 },
  tray_lid:     { method: 'peel_lid', half: .037, height: .090 },
};
const ease = t => t < 0 ? 0 : t > 1 ? 1 : t * t * (3 - 2 * t);
const { sin, cos } = Math;

// Slit from a side notch, ending in a hinge on the far side. Give the
// two meshes the same jagged edge so that it vanishes when rewound.
export function cut(x, half) {
  return .025 + .002 * x / half + .0007 * sin(863 * x) + .0004 * sin(1341 * x);
}

export function wrapper(state) {
  const { type, method, sign, strain, opening, kick, lift, fold } = state;
  const { half, height, depth } = packets[type], peel = method === 'peel';
  const pivot = -.62 * half, hinge = cut(pivot, half);
  const twist = (method === 'teeth' ? .36 : .85) * opening + .045 * kick;
  const gap = .019 + .006 * strain + .029 * opening + .006 * kick;
  const bank = fold * .64;
  // The working edge comes up first. The foil folds flatter over the last
  // few millimetres at the incisors, leaving the full pouch below the chin.
  function plane(x, d, strip) {
    const turn = !peel && strip ? twist * ease((x - pivot) / .025) : 0;
    const dx = x - pivot, dy = hinge - d;
    const u = pivot + dx * cos(turn) - dy * sin(turn), v = dx * sin(turn) + dy * cos(turn) - hinge;
    return new Vector3(sign * (u * cos(bank) - v * sin(bank)), u * sin(bank) + v * cos(bank), 0);
  }
  const tip = plane(half, 0, true), notch = cut(half, half);
  return function point(x, d, face = 0, strip = false) {
    // Both sides of the slit meet at the point of a V-shaped cutout.
    const inset = peel ? 0 : .004 * ease((x - half + .009) / .009) * Math.max(0, 1 - Math.abs(d - notch) / .005);
    const p = plane(x - inset, d, strip);
    const edge = half - Math.abs(x), bottom = height - d;
    const fullness = ease((edge - .017) / (half * .52)) * ease((bottom - .009) / .039);
    const crease = .0015 * sin(x * 237 + d * 87) * cos(x * 92 - d * 55) + .0007 * sin(451 * x + d * 66);
    const bulk = fullness * (depth + (1 - .68 * strain) * crease);
    if (peel) {
      // Free lips above the weld. The load opens the weld from the middle
      // out, leaving the two side seams and the bottom crimp intact.
      const rise = ease((.040 - d) / .026), weld = ease((d - .038) / .044);
      const open = opening * ease((edge - .003) / .034);
      const lips = gap - .017 * (1 - opening) * ease((edge - .017) / .032);
      p.z = face * (lips * rise + (1 - rise) * (bulk * weld + .047 * open * (1 - weld)));
      p.x *= 1 + .024 * strain - .075 * opening * rise;
    } else {
      const sealed = ease((d - .029) / .03);
      const mouth = !strip ? .009 * opening * ease((x - pivot) / .026) * (1 - sealed) : 0;
      p.z = face * (bulk * sealed + mouth * ease(edge / .022));
      const pull = strip ? ease((x - pivot) / (half - pivot)) : 0;
      p.z += .007 * strain * x / half + pull * .021 * opening * (1 - lift);
      p.x *= 1 + .026 * strain;
      if (lift) {
        const h = Math.max(0, .032 - (tip.y - p.y));
        p.z -= lift * .3 * h * h / .064;
      }
    }
    // Ridges fan out from the pinch. Bend the two layers together at the
    // crimp, keeping the points under the pads flat as the tension rises.
    const run = Math.max(0, edge - .013);
    const fan = ease(run / .012) * ease((.046 - run) / .025) * ease((.075 - d) / .045);
    p.z += .0017 * fan * sin((d - .009 - run) / (.002 + .16 * run)) * (1 - .5 * strain);
    p.z += face * .00024;
    return p;
  };
}

// A travelling fold across the cup. Measuring the free length from the
// moving crease keeps the tab on the same piece of film as it turns up.
export function lid(state) {
  const { sign, opening, strain, kick } = state;
  const { half, height } = packets.tray_lid;
  const edge = half - .068 * opening;
  const angle = .18 * strain + 1.96 * ease(opening * 1.6) + .12 * kick;
  return function point(x, z = 0) {
    const free = Math.max(0, x - edge), tab = Math.max(0, x - half);
    const bend = angle * ease(free / .012);
    const a = free - tab, b = .58 + angle * .48;
    const shoulder = Math.min(tab, .013), roll = .87 * ease(tab / .014);
    return new Vector3(sign * (x - free + a * cos(bend) + shoulder * cos(b) + tab - shoulder),
      height / 2 + .001 + a * sin(bend) + shoulder * sin(b) - z * sin(roll), z * cos(roll));
  };
}
