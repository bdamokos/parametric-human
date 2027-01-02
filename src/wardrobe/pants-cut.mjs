import { MathUtils } from 'three';
import { abrasion, ankleFold, cargoFolds, hipFold, kneeFold, linenDrape } from './pants-folds.mjs';
import { rigBlock } from './pants-block.mjs';
import { seatedExtras } from '../shared/seated.mjs';
import { fade, span } from './pants-break.mjs';
import { styling } from './styling-hooks.mjs';

const { abs, sin, cos, exp, max, min, PI } = Math;
const { lerp, smoothstep } = MathUtils;
const bell = x => exp(-x * x);
export const beltAngle = t => (t + .5) * PI / 3, beltTurn = a => abs(a) * 3 / PI - .5;
export const scoopLine = waist => waist + .065;

// t counts quarter turns about one leg. Zero is the front grain, 1 the
// outseam and 2 the back grain. At the fork the two inner quarters meet
// along a U-shaped seam running from -.5 through -1 (=3) to 2.5.
export function columns(coarse, pressed) {
  const count = coarse ? 8 : 16;
  const list = Array.from({ length: 4 * count }, (_, i) => i / count - 1);
  function closeTo(centre, spacing) {
    for (const step of spacing) list.push(centre - step, centre + step);
  }
  closeTo(1, coarse ? [.023] : [.010, .025]);
  list.push(-.478);
  if (!coarse) list.push(-.49, -.464);
  if (pressed) {
    closeTo(0, coarse ? [.036] : [.014, .037]);
    closeTo(2, coarse ? [.038] : [.016, .041]);
    list.push(.149, .180, .204, .228);
    if (!coarse) list.push(.166, .213, .044, -.096);
  }
  if (!coarse) list.push(-.98, 2.98);
  return list.sort((a, b) => a - b);
}

export function courses({ fork, cap, hem, stack }, spec, coarse) {
  const { waist, cuff, turnup, elastic, style, shorts } = spec;
  const rows = [];
  function row(d, lift = 0, tone = 1, stitch = false) { rows.push({ d, lift, tone, stitch }); }
  function run(to, spacing) {
    const start = rows.at(-1).d, steps = Math.ceil((to - start) / (spacing * (coarse ? 1.8 : 1)));
    for (let k = 1; k < steps; k++) row(lerp(start, to, k / steps));
    row(to);
  }
  row(.003, .0024, .94);
  row(.005, .0029, 1.02, true);
  row(.0065, .0028, 1.01);
  if (elastic) {
    for (const fraction of [.35, .65]) {
      row(fraction * waist - .002, .0036, 1.04);
      row(fraction * waist, .0011, .77);
      row(fraction * waist + .002, .0036, 1.04);
    }
  }
  row(waist - .006, .0030, 1.01);
  row(waist - .0045, .0032, 1.02, true);
  row(waist - .002, .0034, 1.02);
  row(waist, .0026, .76);
  row(waist + .0013, -.0009, .52);
  row(waist + .004);
  if (style === 'linen') run(scoopLine(waist), .011);
  run(fork, .010);
  if (!shorts) {
    run(fork + .104, .011);
    // Folds of a lap need closer courses down to the knee.
    run(cap - .084, style !== 'denim' && seatedExtras.lapDepth?.(spec) ? .012 : .023);
    run(cap + .092, style === 'seated' ? .006 : .009);
    run(hem - cuff - .118, .020);
  }
  // Unstacked denim has narrow folds above the turned edge. Give
  // each ridge enough courses to round over before the next hollow.
  run(hem - cuff - .004, style === 'denim' && !stack && !shorts ? .0035 : .008);
  if (turnup) {
    row(hem - cuff - .001, -.0015, .54);
    row(hem - cuff, .0025, .79);
    row(hem - cuff + .002, .004, 1.07);
    row(hem - cuff + .006, .004);
    row(hem - .006, .0035);
  } else if (style === 'dinner' || style === 'pleated') {
    // Inside blind hem. No visible topstitching or folded cuff.
    run(hem - .006, .008);
  } else if (style === 'jogger') {
    row(hem - cuff, -.0015, .63);
    row(hem - cuff + .003, .0015, .87);
    run(hem - .006, .012);
  } else {
    row(hem - cuff, -.0007, .74);
    row(hem - cuff + .0015, .0011, 1.12);
    row(hem - cuff + .003, .0015, 1, coarse || style !== 'denim');
    row(hem - cuff + .0045, .0014, 1.05);
  }
  row(hem - .002, turnup ? .003 : .0014, 1.04);
  row(hem, .0003, .72);
  row(hem - .0008, -.002, .51);
  if (style === 'denim') row(hem - .006, -.0028, .70);
  row(hem - (style === 'denim' ? .014 : .012), -.0035, .66);
  return rows;
}

// Drop one course into a scoop from the waistband to the side seam.
// Both layers use these coordinates, including the unequal intervals at
// the outseam. The underlay recedes inside the bag and rejoins the front
// at the two sides and along the course 104 mm below the fork.
export function linenPocket({ fork }, waist, t, d) {
  const u = MathUtils.clamp((t - .125) / .875, 0, 1);
  const top = waist + .004, line = scoopLine(waist);
  const mouth = top + .004 + .112 * u * (1.51 - .51 * u);
  const span = smoothstep(t, -.25, .125) * (1 - smoothstep(t, 1, 1.41));
  const shift = d < line ? (d - top) / (line - top) : (fork - d) / (fork - line);
  const y = d + (mouth - line) * span * max(0, shift);
  const down = y - mouth;
  const room = sin(PI * u) ** 1.35 * (1 - smoothstep(y, fork + .024, fork + .104));
  const recess = room * smoothstep(down, -.034, .012);
  return { d: y, lift: -.009 * recess, tone: 1 - .74 * recess,
    face: room * (.0017 + .0076 * bell(down / .038)) };
}

// Shape the cloth in the flat, then wrap it into the rig's bind pose.
// The same coordinates also carry pocket bags, belt loops and stitching.
export function cutter(figure, fit, rim, spec, main, trim) {
  const { cap, fork, hem, boots } = fit;
  const { waist, pressed, cuff, style, shorts } = spec;
  const denim = style === 'denim', track = style === 'track', dinner = style === 'dinner', linen = style === 'linen';
  // Take excess ease out of the seat. Grade a straight linen leg from
  // the hip instead of letting the hem flare out beyond the knee.
  const ease = linen ? .006 : 0;
  const width = fit.width - ease, front = fit.front - ease, back = fit.back + ease;
  const kneeWidth = linen ? MathUtils.clamp(.395 * width, .083, .090) - .010 * fit.shape : fit.kneeWidth;
  const opening = linen ? kneeWidth - .003 : fit.opening;
  const hemDepth = linen ? opening + .009 + fit.advance : fit.depth;
  const bind = rigBlock(figure, fit);
  const waistColour = spec.elastic ? main.clone().multiplyScalar(.69) : denim ? main : main.clone().lerp(trim, .20);
  const knit = main.clone().multiplyScalar(.36);
  const seam = main.clone().lerp(trim, denim ? .52 : .13);
  const tilt = boots || spec.elastic ? .003 : .017;
  // The wash follows creases set into denim at the measured seat and
  // taper. Keeping this bias in the draft avoids jumps on a LOD switch.
  const fitBias = MathUtils.clamp((front - back - .251) * 21 + (kneeWidth - opening - .009) * 40, -1, 1);
  // A full linen leg releases the tension into the side seams. The
  // shorter facing of tailored shorts draws it toward the pocket.
  const bias = denim ? fitBias : linen ? -.9 + .32 * fitBias
    : style === 'bermuda' ? .85 + .48 * fitBias : 0;
  const release = linen ? .38 : style === 'bermuda' ? .65 : 1;
  return (leg, t, row, detail) => {
    if (linen && !detail && row.d > waist + .004 && row.d < fork + .104 && t > -.25 && t < 1.41) {
      row = linenPocket(fit, waist, t, row.d);
    }
    const { d, lift = 0, tone = 1, stitch } = row, { sign, hip } = leg;
    const a = beltAngle(t), u = sin(t * PI / 2), v = cos(t * PI / 2);
    const h = hem - d, drop = d - waist, s = d - cap;
    const overHip = smoothstep(d, .004, fork - .050);
    const crotch = smoothstep(d, waist + .018, fork);
    const inside = min(0, u), gap = smoothstep(d, fork, fork + .134);
    const thigh = max(0, (d - fork) / (cap - fork)), shin = shorts ? 0 : max(0, s / (hem - cap));
    const taper = min(1, .41 * thigh + .59 * smoothstep(thigh, 0, 1));
    // Keep room over the muscle, then follow the narrowing calf.
    const fall = fit.tapered ? shin * (.44 + .56 * shin) : shin;
    // A pressed leg lies flat along its creases, deeper than it is wide.
    const oval = fit.oval * smoothstep(s, -.05, .12);
    const radius = lerp(lerp(.5 * width, kneeWidth, taper), opening, fall) - .6 * oval * fall;
    const kneeCentre = max(abs(hip.x) - (linen ? .002 : .006), kneeWidth + .009);
    const centre = lerp(lerp(.5 * width, kneeCentre, taper), max(abs(hip.x) + fit.offset, opening + .015), shin);
    const grain = lerp(.5 * (front + back), hip.z - .001, smoothstep(thigh, 0, 1))
      - .023 * bell((s - .151) / .145) * smoothstep(s, -.092, .089)
      + oval + (fit.advance + (fit.tapered ? -.003 : .004)) * shin ** 3;
    const depth = lerp(lerp(.5 * (front - back), kneeWidth + .012, smoothstep(thigh, 0, 1)),
      hemDepth, fall) + oval;
    // Keep an unbroken centre front until the end of the fly. Cut the
    // fork below the body and ease each inseam independently into its leg.
    const inset = min(1, -inside * Math.SQRT2);
    const saddle = (.032 * smoothstep(inset, .42, 1) + .019 * smoothstep(-u, .71, 1)) * (1 - gap) * crotch;
    let x = centre + radius * u, z = grain + depth * v;
    if (u < 0) x = lerp(centre * (1 - inset), x, gap);
    if (shorts) {
      // The short leg falls free of the quadriceps and is nearly
      // square at the opening. Leave a small gap between the inseams.
      const release = smoothstep(d, fork, hem - cuff);
      const legWidth = .5 * width + (track ? .005 : -.005);
      const inner = min(abs(hip.x) - .005, legWidth);
      x = lerp(x, abs(hip.x) + (u < 0 ? inner : legWidth) * u, release);
      z = lerp(z, hip.z + .017 + (.5 * width + .011) * v, release);
    }
    let anchor;
    if (d <= fork) {
      const w = lerp(rim.width, width, overHip);
      const f = lerp(rim.front, front, overHip), b = lerp(rim.back, back, overHip);
      const yokeX = w * sin(a);
      const yokeZ = .5 * (f + b + (f - b) * cos(a));
      x = lerp(yokeX, x, crotch);
      z = lerp(yokeZ, z, crotch);
      if (d < (fit.release ?? .087)) {
        anchor = rim.sample(sign * a);
        anchor.p.y -= d;
        anchor.p.x += sign * ((w - rim.width) * sin(a) + lift * sin(a));
        anchor.p.z += (cos(a) > 0 ? f - rim.front : rim.back - b) * cos(a) + lift * cos(a);
      }
    }
    const below = smoothstep(d, fork, fork + .076);
    // What falls from a belly that hangs. Up at the waistband the rim has it already.
    const hang = overHip * fit.drape(x, fit.rise - d) * smoothstep(lerp(cos(a), v, below), 0, .45);
    z += hang;
    if (anchor) anchor.p.z += hang;
    const nx = lerp(sin(a), u, below), nz = lerp(cos(a), v, below);
    let fullness = lift, light = tone, relief = lift, overlap = 0, pleat = 0, ridge = 0;
    // On the bent lap the scoop opens sideways. Pushing its lip
    // forward a second time would fold the front through the lining.
    if (linen && drop > 0 && t >= .125 && t <= 1) relief = 0;
    const outseam = abs(1 - t), seamWeight = dinner ? 0 : smoothstep(drop, 0, .007);
    // Pressing flattens the seam where it turns under at the hem.
    fullness += seamWeight * smoothstep(h, cuff, cuff + .005) * (.0011 * bell((outseam - .021) / .017) - .0014 * bell(outseam / .010));
    light *= 1 + seamWeight * (.075 * bell((outseam - .023) / .015) - .33 * bell(outseam / .012));
    const inseam = bell((2 - outseam) / .017) * gap;
    fullness -= .0010 * inseam;
    light *= 1 - .25 * inseam;

    if (dinner) {
      // Flat front. Press the cloth over a narrow ridge with a longer
      // bevel on either side. The fold opens up where the knee bends.
      const crease = t => .0036 * bell(t / .032) + .0043 * bell(t / .145);
      const press = smoothstep(drop, .048, .175) * (1 - .40 * bell((s - .014) / .062))
        * (1 - .51 * bell((h - cuff - .041) / .040));
      fullness += ridge = press * (crease(t) + .76 * crease(t - 2) * smoothstep(d, fork, fork + .148));
    } else if (pressed) {
      // Two knife pleats release into the front grain. Only the longer
      // one continues through the knee as a narrow pressed edge.
      const tuck = smoothstep(drop, -.002, .011);
      const first = tuck * (1 - smoothstep(drop, .058, .244));
      const second = tuck * (1 - smoothstep(drop, .033, .167));
      // Return the leading edge over the underfold. The negative step
      // across the grain traps a sliver of shadow, even on a pale dye.
      const fold = (bell((t + .016) / .037) + .4 * bell((t + .062) / .074)) * first
        + (.85 * bell((t - .172) / .033) + .32 * bell((t - .132) / .046)) * second;
      const valley = bell((t - .039) / .035) * first + .82 * bell((t - .219) / .036) * second;
      overlap = (.0072 * fold - .004 * valley) * smoothstep(drop, .012, .050);
      x += overlap;
      z += .010 * fold - .0076 * valley;
      pleat = .010 * fold - .0076 * valley;
      relief += pleat;
      const edge = bell(t / .036) + .75 * bell((t - 2) / .041);
      const press = smoothstep(drop, .076, .248) * (1 - .61 * bell((h - cuff - .044) / .042))
        * (1 - .55 * bell((s - .022) / .064));
      fullness += ridge = (.0035 * edge + .0031 * bell(t / .15)) * press;
      z += .004 * bell((t - 2.04 + .36 * drop) / .038) * first;
      if (anchor) {
        anchor.p.x += sign * overlap;
        anchor.p.z += .010 * fold - .0076 * valley;
      }
    }
    const left = sign > 0;
    if (spec.elastic) {
      const gather = sin(PI * (d / waist)) * (.0013 * cos(31 * a + sign) + .0011 * sin(23 * a));
      const pinch = d < waist ? gather : .003 * cos(19 * a + 15 * d) * bell((drop - .036) / .026);
      fullness += pinch;
      if (anchor) {
        anchor.p.x += sign * sin(a) * pinch;
        anchor.p.z += cos(a) * pinch;
      }
    }
    if (style === 'jogger') {
      // Blouse the fleece over a fitted rib cuff. The extra volume
      // collapses into uneven gathers along the stitching line.
      const rib = h - cuff;
      const stack = bell((rib - .024 - .009 * sin(PI * t + sign)) / .021);
      fullness += (.012 + .003 * cos(9 * PI * t)) * stack * smoothstep(rib, 0, .016);
      fullness += .007 * bell((rib - .073 + .016 * u) / .021);
      if (rib < 0) {
        fullness += .0009 * cos(24 * PI * t);
        light *= .73 + .08 * cos(24 * PI * t);
      }
    }
    // Let the two fronts bridge the hollows beside the fly. A shallow
    // rolled seam carries the overlap down to the underside of the fork.
    const bridge = bell((d - fork + .009) / .076) * bell((t + .5) / .37);
    z += (denim ? .017 : .022) * bridge * smoothstep(t, -.86, -.5);
    const join = smoothstep(drop, .062, .114) * (1 - smoothstep(d, fork - .006, fork + .029));
    z += join * (.0021 * bell((t + .48) / .017) - .0018 * bell((t + .5) / .01));
    light *= 1 - .21 * join * bell((t + .5) / .013);
    let wash = 0, crumple = 0;
    if (style === 'cargo') {
      fullness += cargoFolds(left, t, d - fork, s, h - cuff, fit.stack)
        * smoothstep(drop, .004, .058) * smoothstep(h, cuff, cuff + .023);
    } else {
      if (linen) fullness += smoothstep(drop, .012, .194) * linenDrape(left, t, d - fork, s, h - cuff, fit.stack);
      const hipLine = release * hipFold(left, t, d - fork + .010 * bias * (u + .3 * sign)
        + (1 - release) * (.050 * sign - .16 * u)) * smoothstep(drop, 0, .071);
      const knee = shorts ? 0 : release * kneeFold(left, t, s + bias * (.016 * sign + .022 * u));
      const stack = h - cuff + bias * (.012 * sign + .022 * u) * smoothstep(h, cuff, cuff + .043);
      const breakLine = shorts || linen || fit.stack ? 0
        : release * ankleFold(left, t, stack, denim, pressed) * smoothstep(h, cuff, cuff + .016);
      // A pressed crease braces the front of the leg, leaving just
      // one shallow break where the trouser rests on the vamp.
      crumple = (denim ? .83 : pressed ? .46 : .77) * knee;
      fullness += (denim ? .83 : pressed ? .46 : .77) * hipLine + crumple
        + (boots ? .55 : pressed ? 1 : denim ? .52 : .83) * breakLine;
      if (denim) {
        // The raised parts of worn twill fade faster than the hollows.
        wash = abrasion(left, t, (d - fork) / (cap - fork), s) * smoothstep(drop, .016, .102)
          + 28 * hipLine + 16 * knee + 7 * breakLine;
        // Uneven tension at the chain-stitched hem puckers the folded
        // edge into short diagonal ridges, worn lighter on their tops.
        const ripple = sin((left ? 17 : 19) * PI / 2 * t + 184 * h + .8 * cos(PI * (2 * t + sign * .25)));
        const rope = (1 - smoothstep(h, .002, cuff)) * ripple;
        fullness += .0009 * rope;
        light *= (1 + wash) * (1 + .21 * rope);
      }
    }
    if (style === 'seated') {
      // Take out the excess over the lap before folding the hip.
      fullness -= .015 * bell((d - fork - .035) / .094) * smoothstep(v, .34, .94);
      // The dart tips release the extra length over the kneecap.
      fullness += .003 * bell(s / .069) * smoothstep(v, .04, .94);
    }
    if (fit.wear) {
      const wornCrease = styling.wearTrouserPoint(spec, fit, fit.wear, left, t, d, s, h, drop, x, z);
      if (wornCrease) {
        fullness += wornCrease.fullness;
        // A bent knee takes these out, where it leaves a fifth of the folds of the cut.
        crumple += 1.25 * wornCrease.fullness;
        light *= wornCrease.light;
      }
    }
    const vamp = smoothstep(v, .21, .85);
    x += (left ? .003 * sin(1.3 + 6 * shin) : .004 * sin(9 * shin - .76)) * sin(PI * shin) ** 2;
    x += nx * fullness;
    z += nz * fullness;
    if (t <= -.5 || t >= 2.5) {
      if (d <= fork) x = 0;
      else x = max(x, .007 * smoothstep(d, fork, fork + .049));
    }
    let rise = tilt * v + .0018 * u * sign;
    if (shorts) rise = track ? .028 * bell((t - 1) / .31) : .035 * smoothstep(-v, .03, .87);
    else if (fit.stack) {
      // Tailors cut the back of the hem a little lower than the front.
      rise = .006 * v;
    } else if (!boots && !spec.elastic) {
      // Let the two side seams settle independently where the hem
      // rests against the shoe, without lowering the front over laces.
      rise += (left ? -.006 * u : .003 * sin(PI * t + .4)) * (1 - vamp);
    }
    // Lengthen the linen rise through the fork without disturbing the
    // fitted top edge shared with tucked shirts.
    const extra = linen ? .012 * bell((d - fork) / .128) * smoothstep(drop, 0, .118) : 0;
    let y = d + saddle + extra - rise * (1 - smoothstep(h, cuff, .142));
    if (fit.belly) {
      const free = max(.1, smoothstep(d, 0, .02));
      const clear = p => fit.belly.clear(p, fullness, free);
      const p = { x: sign * x, y: 0, z }, sunk = p => fit.dip ? fit.dip(p) * (1 - smoothstep(d, 0, fork)) : 0;
      y += sunk(p);
      p.y = fit.belt - y;
      clear(p);
      if (abs(x) > 1e-9) x = p.x * sign;
      z = p.z;
      if (anchor) {
        // The sampled edge has dipped already.
        if (fit.dip) anchor.p.y += fit.dip(anchor.p) - sunk(anchor.p);
        clear(anchor.p);
      }
    }
    const cloth = track && h <= cuff ? trim : stitch ? seam : d < waist ? waistColour : main;
    const color = detail?.clone() ?? cloth.clone().multiplyScalar(light);
    // A knitted panel over the bump ends in a curved seam below it, and hides what
    // is sewn on there. The seam runs across the rows of stitches, so it blends.
    if (fit.panel) color.lerp(knit, smoothstep(fit.panel(a) - d, -.009, .009));
    if (!detail && wash > 0) color.addScalar(.012 * wash);
    const result = bind(leg, x, y, z, anchor);
    const stitchData = y > .029 && y < cap + .218 ? { x: sign * x, d: y, z: z - hip.z, relief, lift, aside: sign * nx * lift, ahead: nz * lift, overlap: sign * overlap, pleat, ridge: [sign * nx * ridge, nz * ridge], t, crumple: [sign * nx * crumple, nz * crumple] } : null;
    if (stitchData && spec.fold) stitchData.fold = spec.fold(fit, leg, t, d);
    const beltData = y > .029 ? null : { x: sign * x, d: y, t };
    const hemData = fit.stack && h < span + fade ? { leg, h, t } : null;
    return { ...result, hemData, stitchData, beltData, color, uv: [(1.5 - outseam) * .151 / .064, -d / .064] };
  };
}
