import { MathUtils, Quaternion, Vector3 } from 'three';
import { fittedPositions } from '../garment.mjs';
import { isFitted } from './cut.mjs';
import { FOREARM_STATIONS, forearmTwists } from '../shared/forearm-twist.mjs';
import { shaftRoll } from '../shared/arm-shaft.mjs';
import { armTest, castWrists } from './patterns.mjs';
import { jersey } from './foundation.mjs';
import { worldPoint, Z } from '../math.mjs';

const { smoothstep, lerp } = MathUtils;
const { sin, cos, hypot, PI, max, min } = Math;
const bell = d => Math.exp(-d * d);
const fold = d => bell(d) - .56 * bell(d + 1.55);

// Raglan sleeves join the neck band and run down to the underarm.
export function raglanSeam(p, shoulder) {
  return Math.abs(p.x) - .42 * shoulder.x - .58 * (shoulder.y + .075 - p.y);
}

// Two short pulls from the front of the armpit. Press them into the
// eased cloth so that gathering the sleeve head does not iron them out.
// Work in the upper arm's cutting plane, reflected for the other sleeve.
export function coatDrag(p, shoulder, axis) {
  const dx = Math.abs(p.x) - shoulder.x, dy = p.y - shoulder.y;
  const out = dy * axis.x - dx * axis.y, down = dx * axis.x + dy * axis.y;
  const front = smoothstep(p.z - shoulder.z, .018, .049) * (1 - smoothstep(down, .12, .15));
  if (!front) return 0;
  const crease = down + .56 * out;
  return front * bell((out - .002) / .046) * (.0054 * fold((crease - .084) / .013)
    + .0026 * fold((crease - .055 + .23 * out) / .012));
}

// Turn tightly over the point of the elbow but leave a longer run
// inside. Concentrating the whole ring at the hinge inverts the crook.
function elbowTurn(t, end, z, inside, outside) {
  const span = min(lerp(outside, inside, smoothstep(z, -.82, .54)), end - .009);
  const x = MathUtils.clamp(t / span, -1, 1);
  return .5 + x * (.625 - .125 * x ** 4);
}

// Tension pulls the outside smooth over the point. The compressed
// cloth fans out from the crook into diagonal ridges on the sides,
// with a broader buckle further up the biceps. Leave the band free.
// Only a shallow fold is pressed into the cut; the posed sleeve folds
// the rest of its ease as the arm bends.
function elbowRelief({ weave, slot }, cuff) {
  const soft = ['knit', 'cashmere', 'fleece', 'rib'].includes(weave);
  const jacket = slot === 'outerwear';
  const width = soft ? .016 : jacket ? .014 : .011;
  return (t, x, z, radius) => {
    const free = smoothstep(t, -.110, -.088) * (1 - smoothstep(t, .079, .123)) * smoothstep(cuff - t, .038, .064);
    if (!free) return 0;
    const tip = .30 * radius * smoothstep(-z, -.04, 1) * bell(t / .025);
    const face = smoothstep(z, -.96, -.15) * (1 - .85 * smoothstep(z, .56, .99));
    const high = fold((t + .076 + .026 * z + .004 * x) / .015);
    const pinch = fold((t + .029 - .024 * z + .005 * x) / width);
    const low = fold((t - .033 - .023 * z + .005 * x) / width);
    return .25 * free * (tip + face * (jacket ? .008 : .010) * (.77 * high + pinch + .95 * low));
  };
}

function armLine({ bones }, side, spec) {
  const elbow = worldPoint(bones['lowerarm_' + side]);
  const axis = worldPoint(bones['hand_' + side]).sub(elbow);
  const length = axis.length();
  const upper = elbow.clone().sub(worldPoint(bones['upperarm_' + side]));
  const upperLength = upper.length(), cuff = length * (spec.sleeve ?? .74);
  const sign = side === 'l' ? 1 : -1;
  // How far the cuff slides back on an arm held up, in metres. A knit stretches.
  const climb = jersey(spec) ? .006 : .030;
  upper.normalize();
  const out = Z.clone().cross(upper).normalize().multiplyScalar(sign);
  axis.normalize();
  const lowerOut = out.clone().applyQuaternion(new Quaternion().setFromUnitVectors(upper, axis));
  function frame(turn, along, across, front) {
    along.lerpVectors(upper, axis, turn).normalize();
    across.lerpVectors(out, lowerOut, turn);
    front.crossVectors(along, across).normalize().multiplyScalar(sign);
    across.crossVectors(front, along).multiplyScalar(sign);
  }
  return { side, sign, elbow, axis, length, cuff, climb, upper, upperLength, frame };
}

// Save the cutting lines before the first pose. Sewn details use the
// same lines, even when the solver is attached with the arms raised.
export function sleeveData(figure, spec) {
  return spec.long ? ['l', 'r'].map(side => armLine(figure, side, spec)) : [];
}

// How much of the elbow's bend each joint makes. A close cuff goes partly with
// the hand, which the forearm carries.
export const forearmShares = bones => bones.map(b => /^(lowerarm_(half_|fold_|twist_0\d_)?|hand_)[lr]$/.test(b.name) ? b.name.includes('_half_') ? .5 : 1 : 0);

// Padding laid along the normals of two tight folds can cross itself
// even on a straight arm. Lay the batting radially here, grading it
// down on the facing panels where the two halves come into contact.
export function sleevePadding(figure, geometry, spec) {
  const arms = sleeveData(figure, spec), lower = forearmShares(figure.skeleton.bones);
  const { skinIndex, skinWeight } = geometry.attributes;
  const radial = new Vector3(), along = new Vector3(), across = new Vector3(), front = new Vector3();
  return (i, p, normal) => {
    const arm = arms[p.x > 0 ? 0 : 1];
    let turn = 0;
    for (let j = 0; j < 4; j++) {
      turn += lower[skinIndex.getComponent(i, j)] * skinWeight.getComponent(i, j);
    }
    arm.frame(turn, along, across, front);
    radial.copy(p).sub(arm.elbow);
    const t = radial.dot(along);
    const free = smoothstep(t, -arm.upperLength - .04, -.80 * arm.upperLength) * (1 - smoothstep(t, .151, .219));
    radial.addScaledVector(along, -t).normalize();
    normal.lerp(radial, free).normalize();
    return 1 - .81 * free * smoothstep(radial.dot(front), -.3, .72);
  };
}

// Measure the fitted arm. The joints lie well off the middle of the limb,
// so find the middle and the half widths of each section first. Girths are
// then taken about that line, as a tailor's tape would.
function measure(figure, body, arm, end) {
  const onArm = armTest(figure, body), { elbow, axis, upper, length, upperLength } = arm;
  const points = fittedPositions(body), p = new Vector3();
  const along = new Vector3(), across = new Vector3(), front = new Vector3();
  const flesh = [];
  for (let i = 0; i < points.length; i += 3) {
    if (!onArm(i / 3)) continue;
    p.fromArray(points, i).sub(elbow);
    const lower = p.dot(upper) + p.dot(axis) > 0;
    arm.frame(+lower, along, across, front);
    const t = p.dot(along), x = p.dot(across), z = p.dot(front);
    // Leave out the turn of the elbow and the root of the arm.
    if (t < -.60 * upperLength || t > length || Math.abs(t - .005) < .040 || hypot(x, z) > .095) continue;
    flesh.push({ t, x, z });
  }
  const sections = [];
  for (let t = -.56 * upperLength; t < length - .01; t += .012) {
    if (Math.abs(t - .005) < .055) continue;
    const near = flesh.filter(q => Math.abs(q.t - t) < .021);
    const [x0, x1, z0, z1] = [min, max].flatMap(f => [f(...near.map(q => q.x))])
      .concat([min, max].map(f => f(...near.map(q => q.z))));
    if (near.length < 6) continue;
    const w = (x1 - x0) / 2, d = (z1 - z0) / 2, r = (w + d) / 2, x = (x0 + x1) / 2, z = (z0 + z1) / 2;
    // Flesh stands out furthest between the two widths.
    const reach = r * max(...near.map(q => hypot((q.x - x) / w, (q.z - z) / d)));
    sections.push({ t, x, z, w: w / r, d: d / r, r, reach });
  }
  // A coat goes over a forearm cast, which is thickest beyond its upper rim.
  if (castWrists(figure.recipe).has('wrist_' + arm.side)) for (const s of sections) {
    const wall = .015 * smoothstep(s.t, .02, .06);
    s.r += wall; s.reach += wall;
  }
  // Run one smooth line through them, over the elbow as well.
  return t => {
    const out = { x: 0, z: 0, w: 0, d: 0, r: 0, reach: 0 };
    let sum = 0;
    for (const s of sections) {
      const k = bell((t - s.t) / .032) + 1e-6 / (1e-3 + (t - s.t) ** 2);
      sum += k;
      for (const key in out) out[key] += k * s[key];
    }
    for (const key in out) out[key] /= sum;
    return out;
  };
}

// Read the round of the shoulder as distances from the bone, with a dome
// over the joint. A sleeve head laid at an even distance from it drops
// straight off the shoulder point.
function shoulderRound(body, { elbow, upper, upperLength, sign }) {
  const points = fittedPositions(body), p = new Vector3(), flesh = [];
  const place = q => {
    const t = MathUtils.clamp(p.copy(q).sub(elbow).dot(upper), -upperLength, 0);
    p.addScaledVector(upper, -t);
    const r = p.length();
    return { t, r, dir: p.divideScalar(r).clone() };
  };
  for (let i = 0; i < points.length; i += 3) {
    const q = new Vector3().fromArray(points, i);
    if (q.x * sign <= 0) continue;
    const at = place(q);
    if (at.t < -.45 * upperLength && at.r < .11) flesh.push(at);
  }
  // Return the distance of the skin in the direction of a point.
  return q => {
    const { t, r, dir } = place(q);
    let sum = 1e-9, total = 0;
    for (const f of flesh) {
      const k = Math.exp(-(((t - f.t) / .018) ** 2) - dir.distanceToSquared(f.dir) / .09);
      sum += k;
      total += k * f.r;
    }
    return { r, dir, skin: total / sum };
  };
}

// Ease can break into a broad fold or several smaller ones. Start from
// opposite ends of the underarm seam on the two sleeves. Work in metres
// on the pattern so the crests stay put through poses and LOD switches.
function breaks(long, split, slack) {
  if (!long) return split
    ? (t, d, x, z) => (.58 - .42 * x) * (.0032 * fold((d - .031 - .012 * x - .008 * z) / .013)
      + .0021 * fold((d - .072 + .023 * x - .009 * z) / .018))
    : (t, d, x, z) => (.7 - .3 * x) * .0039 * fold((d - .046 + .017 * z - .012 * slack) / .019);

  // Keep the outside point of the elbow taut. Let the fronts of the
  // diagonal folds die out at different distances around the arm.
  const drop = .015 * slack;
  if (split) return (t, d, x, z) => {
    const inside = smoothstep(z - .17 * x, -.70, .78);
    const high = fold((t + .083 - drop - .015 * x - .020 * z) / .019);
    const pinch = fold((t + .009 + .033 * x + .008 * z) / .015);
    const low = fold((t - .038 + drop - .029 * x - .012 * z) / .014);
    const gather = fold((d - .070 + .019 * x - .013 * z) / .018);
    return inside * (.0034 * high + .0059 * pinch)
      + .0042 * low * smoothstep(z + .58 * x, -.56, .92)
      + .0031 * gather * (.62 - .38 * x);
  };
  return (t, d, x, z) => {
    const inside = smoothstep(z + .28 * x, -.74, .66);
    const high = fold((t + .045 + drop - .034 * x - .014 * z) / .018);
    const low = fold((t - .022 + .031 * x - .009 * z) / .016);
    const gather = fold((d - .063 - drop + .015 * z - .017 * x) / .016);
    return inside * (.0060 * high + .0039 * low)
      + .0042 * gather * (.64 + .36 * x) + .0021 * fold((t - .071 - .034 * z) / .024) * (1 - inside);
  };
}

function blendSkin(from, to, t) {
  const weights = new Map(from.map(([id, w]) => [id, w * (1 - t)]));
  for (const [id, w] of to) weights.set(id, (weights.get(id) ?? 0) + w * t);
  const top = [...weights].sort((a, b) => b[1] - a[1]).slice(0, 4);
  const total = top.reduce((sum, [, w]) => sum + w, 0);
  return top.map(([id, w]) => [id, w / total]);
}

export function sleevePattern({ figure, options, body, side, spec, level, simple, rim, vertex, indices }) {
  const { long, sleeve = .74, ease = .010, slot, weave, ribbed } = spec;
  const fine = !simple && !level;
  const arm = armLine(figure, side, spec), press = long && elbowRelief(spec, arm.cuff);
  const { elbow, sign, upper, upperLength: length } = arm;
  const end = long ? arm.cuff : (sleeve - 1) * length;
  const band = long ? .030 : spec.rolled ? .042 : .016, start = min(-.55 * length, end - band - .019);
  const joint = name => figure.skeleton.bones.indexOf(figure.bones[name + '_' + side]);
  const shoulder = joint('upperarm'), lower = joint('lowerarm');
  const half = joint('upperarm_half'), twist01 = joint('upperarm_twist_01'), twist02 = joint('upperarm_twist_02');
  const upperTwist = twist01 < 0 ? shoulder : twist01, lowerTwist = twist02 < 0 ? shoulder : twist02;
  const line = measure(figure, body, arm, end);
  const twists = forearmTwists(side).map(name => figure.skeleton.bones.indexOf(figure.bones[name]));
  // The sleeve turns with the skin in it, by the same stations.
  const fore = (t, w) => {
    if (twists[0] < 0) return [[lower, w]];
    const s = MathUtils.clamp(t / arm.length / FOREARM_STATIONS[1], 0, 2), k = min(1, Math.floor(s));
    return [[twists[k], w * (1 - s + k)], [twists[k + 1], w * (s - k)]];
  };
  const jacket = slot === 'outerwear', soft = weave === 'fleece' || weave === 'cashmere';
  // Soft knits turn more gradually. Heavy wool and batting also need more
  // length inside the elbow.
  const thick = weave === 'melton' || weave === 'nylon';
  const quilted = jacket && weave === 'nylon';
  const innerSpan = thick ? .146 : jacket ? .111 : soft ? .149 : .143;
  const outerSpan = soft ? .091 : .085;
  const suit = weave === 'hopsack', fineKnit = weave === 'cashmere';
  const stiff = jacket && ['hopsack', 'tweed', 'melton', 'wool', 'denim'].includes(weave);
  const slack = smoothstep(ease, .008, .020), split = side === (stiff || soft ? 'l' : 'r');
  const crease = breaks(long, split, slack);
  const relief = suit ? 1.10 : stiff ? 1.15 : fineKnit ? 1.22 : soft ? 1.48 : weave === 'crepe' ? .79 : 1.34;
  const fitted = jersey(spec) && isFitted({ figure, options });
  const room = (quilted ? .0075 + .38 * ease : jacket ? .0085 + .25 * ease : .0045 + .38 * ease) + (level ? .004 : 0)
    - (fitted && long ? .002 : 0);
  // A two-piece sleeve and a fine knit are cut closer round the arm.
  const taper = long ? (suit ? .002 : fineKnit ? .003 : weave === 'crepe' ? .003 : 0) : 0;
  // Start the taper above the elbow in a two-piece sleeve. Carry the
  // crease across the crook, with no abrupt change in grain at the joint.
  const shaped = suit || fineKnit || weave === 'crepe';
  const opening = line(end).r + (.006 + .52 * ease) * (stiff ? 1.06 : soft ? .68 : .81);
  const forearmCuff = long && sleeve <= .70 && jersey(spec);
  const roll = long && figure.meta?.stage === 'adult' ? shaftRoll : station => {
    const first = smoothstep(station, ...long ? [0, .2] : [.28, .55]);
    const last = smoothstep(station, ...long ? [.1, .4] : [.58, .95]);
    return [1 - first, first - last, last];
  };
  const circumference = n => Array.from({ length: n }, (_, j) => {
    const a = 2 * PI * j / n;
    return { x: cos(a), z: sin(a), j };
  });
  let around = circumference(rim.length);
  let previous = rim.map(v => v.id);
  function ring(at) {
    const next = around.map(at);
    const ratio = next.length / previous.length;
    for (let j = 0; j < previous.length; j++) {
      const a = previous[j], b = previous[(j + 1) % previous.length];
      // Fan out from a single sewn edge into the finer knitted ribs.
      const mid = Math.floor(ratio / 2);
      for (let h = 0; h < ratio; h++) {
        const c = next[(j * ratio + h + 1) % next.length], d = next[j * ratio + h];
        const fixed = h < mid ? a : b;
        if (h === mid) sign > 0 ? indices.push(a, b, d) : indices.push(a, d, b);
        if (sign > 0) indices.push(fixed, c, d);
        else indices.push(fixed, d, c);
      }
    }
    previous = next;
  }

  // Distances run from the elbow. Transport the ellipse through the
  // bend in the bind pose without adopting either bone's local roll.
  function section(t, turn = 0) {
    const d = end - t;
    const along = new Vector3(), across = new Vector3(), front = new Vector3();
    const high = shaped ? -.032 : .027;
    const fall = long ? MathUtils.clamp((t - high) / (end - high), 0, 1) : 0;
    // Take shape out above the band. At the actual turnover the
    // inward facing still has to clear the full biceps on rotation.
    const tuck = fitted && !long ? .0038 * smoothstep(d, .022, .051) : 0;
    const middle = line(t), cut = lerp(middle.r + room - taper, opening, .69 * fall + .31 * fall * fall) - tuck;
    // A ribbed cuff hugs the wrist. Short stretch knits draw in at the
    // folded edge only, preserving room where the forearm bends.
    const snug = ribbed ? smoothstep(-d, -band - .020, -band + .002)
      : forearmCuff ? 1 - smoothstep(d, .002, .028) : 0;
    const wrist = max(middle.r + (forearmCuff ? .006 : .0042), middle.reach + (ribbed || forearmCuff ? .0044 : .0028))
      + (jacket ? .0033 : 0) + (level ? .0013 : 0);
    // The turned hem of a short sleeve lies right against the biceps.
    // The taper of a long one gives way to the thickest part of the forearm.
    const sewn = lerp(cut, min(cut, wrist), snug), flesh = middle.reach + (level ? .0075 : .005);
    const radius = long ? sewn + smoothstep(t, -.07, .04) * max(0, flesh - sewn) : max(cut, middle.reach + (level ? .0065 : .004));
    return ({ x, z, j }) => {
      const angle = long ? elbowTurn(t, end, z, innerSpan, outerSpan) : 0;
      arm.frame(angle, along, across, front);
      // The deltoid rolls off earlier at the front of the upper arm.
      const shoulderRun = 1 + t / length + .034 * z + .018 * x;
      const helper = half < 0 ? 0 : .85 * (1 - smoothstep(shoulderRun, .06, .36));
      const flex = long ? angle : smoothstep(t + .012 * x + .008 * z, -.089, .063);
      // At the elbow the cloth moves with the hinge. Along a long adult
      // sleeve, build the twist on the same axis as the arm inside it.
      const rest = (1 - helper) * (1 - flex);
      const [cap, middleRoll, shaft] = roll(shoulderRun);
      const skin = [[upperTwist, rest * cap], [lowerTwist, rest * middleRoll], [shoulder, rest * shaft], [half, helper * (1 - flex)], ...fore(t, flex)].filter(([, w]) => w);
      const loose = smoothstep(d, band + .003, band + .026);
      // The seam above the wrist braces a bank of folds. A slight
      // twist drags them further up the rear than the face of the arm.
      const bank = split ? .102 + .033 * x - .012 * z : .091 - .026 * x - .021 * z;
      const pinch = long ? (.45 + .55 * smoothstep(z - .36 * x, -.72, .68)) *
        (.0037 * fold((d - bank) / .012) + .0021 * fold((d - bank - .032 + .013 * z) / .015)) : 0;
      const bankEase = smoothstep(end, .123, .183) * (stiff ? .34 : 1);
      // The forward pitch of a two-piece sleeve traps a short fold
      // across the crook. Its ends run into the outside seam.
      const crookFold = (suit || fineKnit) ? .0029 * smoothstep(z, -.49, .85)
        * fold((t + (split ? .034 - .026 * x : -.052 + .020 * x)) / .012) : 0;
      const rib = fineKnit && fine && d < band
        ? .00064 * cos(j * PI / 2) * smoothstep(d, .0005, .003) : 0;
      const tension = long ? press(t, -sign * x, z, radius) : 0;
      // Between the arm and the ribs the layers lie pressed together.
      // Any room there would hold the arm away from the body. Batting stays full.
      const nest = (quilted ? 0 : .006) * smoothstep(-x, -.3, .6) * (1 - smoothstep(t, -.09, -.02)) * (long ? 1 : smoothstep(d, band, band + .03));
      const r = radius - nest + turn + rib + tension + (1 - .6 * smoothstep(-x, 0, .8)) * loose * relief * (crease(t, d, x, z) + pinch * bankEase + crookFold);
      // The arm lies on the inside of its sleeve, so the ease falls outside.
      const lean = lerp(level ? .8 : 1.1, .5, smoothstep(t, -.12, -.05)) * room * smoothstep(-x, 0, 1) * smoothstep(d, .04, .14);
      const p = elbow.clone().addScaledVector(along, t).addScaledVector(across, middle.x + x * (r - lean) * middle.w)
        .addScaledVector(front, middle.z + z * r * middle.d);
      return { p, skin };
    };
  }

  // Carry the yoke slope into the crown, then turn down into the
  // straight grain. Shorten both tangents in the hollow of the arm.
  const cap = around.map(section(start));
  const rows = fine ? 13 : 7, round = shoulderRound(body, arm);
  // Cloth rests on the shoulder and only comes away further down the arm.
  const settle = quilted ? .0092 : jacket ? .0065 + .07 * ease : .003 + .2 * ease + (level ? .002 : 0);
  for (let i = 1; i < rows; i++) {
    const v = i / rows, u = 1 - v, w = smoothstep(v, 0, 1);
    ring(({ x, z }, j) => {
      const a = rim[j], b = cap[j], span = a.p.distanceTo(b.p);
      // Match the spacing of the stitches to the turn of the inner
      // sleeve. Crowding them at the biceps makes a hook as the arm falls.
      const inside = spec.setIn ? smoothstep(-x, .38, .92) : 0;
      const p = a.p.clone().lerp(b.p, lerp(w, v, inside));
      // Round the hollow between the two sewn edges without tilting either one.
      p.x -= sign * inside * .006 * (4 * u * v) ** 2;
      const reach = u * v * span * lerp(.34, 1, smoothstep(x, -.96, .08));
      // Set the cap on the shoulder line. The line breaks sharply
      // at a tailored sleeve head and more gradually in soft cloth.
      const ridge = stiff ? .003 * bell((v - .13) / .11) : 0;
      p.x += sign * ((suit ? .39 : stiff ? .62 : .56) * u * reach + ridge * smoothstep(x, 0, .87));
      p.y -= (suit ? .69 : stiff ? .42 : .70) * smoothstep(x, -.12, .94) * u * reach;
      p.z -= .29 * z * u * reach;
      p.addScaledVector(upper, -.82 * v * reach);
      const { r, dir, skin } = round(p);
      p.addScaledVector(dir, (skin + settle + ridge - r) * smoothstep(x, -.6, .1) * smoothstep(v, 0, .3) * (1 - smoothstep(v, level ? .85 : .7, 1)));
      // Short drag lines pull across the front of the sleeve head
      // from the armpit, fading out before either sewn edge.
      const drag = split ? fold((v - .58 + .28 * x) / .125) + .55 * fold((v - .35 + .14 * x) / .11)
        : fold((v - .61 - .21 * x) / .16);
      const strain = smoothstep(z, -.65, .73) * bell((x + .34) / .59);
      p.z += strain * 16 * u * u * v * v * relief * .0070 * drag;
      // In the armpit the turn is spread evenly, or a hanging arm folds the cloth through itself.
      return vertex(p, blendSkin(a.skin, b.skin, lerp(w, v, smoothstep(-x, -.2, .4))), end - start + u * span);
    });
  }
  function sew(t, turn) {
    const at = section(t, turn);
    ring(a => {
      const { p, skin } = at(a);
      return vertex(p, skin, end - t);
    });
  }
  const stop = end - band - .009;
  const pitch = fine ? (suit || fineKnit ? .006 : .009) : .016;
  const steps = Math.ceil((stop - start) / pitch);
  for (let i = 0; i <= steps; i++) {
    const t = lerp(start, stop, i / steps);
    // Resolve narrow folds without changing the cut at the wrist.
    if (long && pitch === .009 && i && t > -.091 && t < .079) sew(lerp(start, stop, (i - .5) / steps));
    sew(t);
  }
  // Press the seam, roll the facing out, then turn it under at the cut.
  // Keep the band continuous even at the lower level of detail.
  // Cloth rolled up lies in several layers and ends in a step.
  const layers = spec.rolled ? .0032 : 0;
  sew(end - band - .002, -.0016);
  if (layers) sew(end - band - .0008, .4 * layers);
  if (fineKnit && fine) around = circumference(4 * rim.length);
  sew(end - band + .001, .0008 + layers);
  if (fine) sew(end - .5 * band, .0011 + layers);
  sew(end - .0025, .0012 + layers);
  sew(end - .0006, .0004 + .7 * layers);
  sew(end, -.0023);
}
