// What was worn in the sun. Each piece is the distance of a point of the skin from its
// edge in metres, above zero where the sun gets in, on the fitted body in its bind pose.
// `soft` is half the width of the line that it leaves: a sleeve shifts, a watch does not.
import { Vector3 } from 'three';
import { chartAt } from '../skin/chart.mjs';

const { abs, hypot, max, min, sqrt } = Math, FACE = .333; // metres to one unit of the map of the face

/** Measures of a body that its clothes hang on. `joints` maps names to points. */
export function wearer(joints) {
  const at = name => joints.get(name), neck = at('neck_01'), pelvis = at('pelvis'), shoulder = at('upperarm_l');
  return { at, neck, pelvis, shoulder, waist: at('spine_01').y, unit: (neck.y - pelvis.y) / .5 };
}

const v = new Vector3(), w = new Vector3();
/** How far along a bone a point lies, from 0 to 1, and the length of the bone. */
function along({ at }, p, from, to) {
  const a = at(from), way = v.copy(at(to)).sub(a), long = way.length();
  return [w.copy(p).sub(a).dot(way) / long ** 2, long];
}
const side = p => p.x > 0 ? '_l' : '_r';
const sleeve = (body, p, upTo) => {
  const [t, long] = along(body, p, 'upperarm' + side(p), 'lowerarm' + side(p));
  return (t - upTo) * long;
};
const leg = (body, p, upTo) => {
  const s = side(p), [t, long] = along(body, p, 'thigh' + s, 'calf' + s);
  if (upTo <= 1) return (t - upTo) * long;
  const [below, shin] = along(body, p, 'calf' + s, 'foot' + s);
  return (below - upTo + 1) * shin;
};
// A neckline that sits lower in front, and the hem over the hips.
const collar = ({ neck }, p) => .92 * (p.y - neck.y + .45 * max(0, p.z - neck.z));
const hem = ({ pelvis, unit }, p) => pelvis.y - .03 * unit - p.y;

const FAR = 1;
export const CLOTHING = {
  tee: { soft: .005, edge: (body, p, { arm }) => arm > .5 ? sleeve(body, p, .53) : max(collar(body, p), hem(body, p)) },
  long_sleeves: { soft: .005, edge(body, p, { arm }) {
    if (arm <= .5) return max(collar(body, p), hem(body, p));
    const [t, long] = along(body, p, 'lowerarm' + side(p), 'hand' + side(p));
    return (t - .96) * long;
  } },
  // Two straps between a round neckline and the armholes.
  tank: { soft: .0035, edge(body, p, { arm }) {
    const { neck, shoulder, unit } = body, x = abs(p.x), front = p.z > neck.z - .02 * unit;
    const from = neck.y - (front ? .105 : .075) * unit, top = shoulder.y + .045 * unit, inner = .47 * shoulder.x, outer = .75 * shoulder.x;
    const up = max(0, min(1, (p.y - from) / (top - from))), open = inner * up ** .42;
    const inside = p.y < from ? p.y - from - .5 * x : (open - x) * (.55 + .45 * up);
    const pit = shoulder.y - .125 * unit, down = max(0, min(1, (top - p.y) / (top - pit))), wide = outer + (1.06 * shoulder.x - outer) * down ** 2.2;
    const beside = p.y < pit && arm < .5 ? -.02 : x - wide;
    return max(inside, beside, hem(body, p), arm > .5 ? max(.004, beside) : -FAR);
  } },
  shorts: { soft: .007, edge: (body, p, { arm }) => arm > .5 ? FAR : max(p.y - body.waist, leg(body, p, .68)) },
  trousers: { soft: .005, edge: (body, p, { arm }) => arm > .5 ? FAR : max(p.y - body.waist, leg(body, p, 1.93)) },
  shoes: { soft: .003, edge(body, p, { foot }) {
    const [t, long] = along(body, p, 'calf' + side(p), 'foot' + side(p));
    return foot > .5 ? -.02 : (.87 - t) * long;
  } },
  // Strap and case on the left wrist.
  watch: { soft: .0013, edge(body, p, { arm, normal }) {
    if (arm < .5 || p.x < 0) return FAR;
    const [t, long] = along(body, p, 'lowerarm_l', 'hand_l'), off = (t - .885) * long, { at } = body;
    const back = v.copy(at('index_01_l')).sub(at('pinky_01_l')).cross(w.copy(at('middle_01_l')).sub(at('hand_l'))).normalize();
    const outside = normal.dot(back), across = w.copy(at('hand_l')).sub(at('lowerarm_l')).cross(back).normalize();
    return min(abs(off) - .0085, outside > 0 ? hypot(off, across.dot(p) - across.dot(at('hand_l'))) - .0185 : FAR);
  } },
  sunglasses: { soft: .0028, edge(body, p, { face }) {
    if (!face) return FAR;
    const [s, y] = chartAt(...face), d = abs(s), lens = (hypot((d - .112) / .078, (y - .352) / .058) - 1) * .058;
    const bridge = d < .06 ? abs(y - .318) - .009 : 1, temple = d > .17 ? max(abs(y - .325 - .03 * (d - .17)) - .009, d - .47) : 1;
    return FACE * min(lens, bridge, temple);
  } },
};

/** The edge nearest to a point, in units of its softness. Above zero the sun gets in. */
export function openTo(body, clothing, p, place) {
  let least = 12;
  for (const name of clothing) {
    const { soft, edge } = CLOTHING[name];
    least = min(least, edge(body, p, place) / soft);
  }
  return max(-12, least);
}
