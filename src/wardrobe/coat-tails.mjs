import { layGrain } from './grain.mjs';
import { BufferGeometry, Float32BufferAttribute, MathUtils, Uint16BufferAttribute } from 'three';
import { bindGarment, skinBlender } from '../garment.mjs';
import { motionPanel } from '../shared/cloth.mjs';
import { overlapSide, shade } from './coat-details.mjs';
import { isFitted } from './cut.mjs';
import { block, facing, followLegs, section, waistSeam } from './coat-tails-fit.mjs';
import { coatPocket, finish } from './coat-tails-trim.mjs';
import { stayMaker } from '../shared/stays.mjs';
import { hangOver } from '../shared/pocket-aside.mjs';
import { hemDrop, ruche } from './maternity.mjs';
import { declarePocket } from '../shared/pocket-cloth.mjs';
import { band, blouse, hoodieHem } from './knit-hem.mjs';
import { styling } from './styling-hooks.mjs';
import { faceOut } from './notions.mjs';

const { abs, sin, cos, hypot, PI, max, min } = Math;
const { lerp, smoothstep } = MathUtils;
const tau = 2 * PI;
const bell = x => Math.exp(-x * x);

// Length is measured from the hip joint in fractions of a thigh. Each
// vent splits one grain line, starting at a single shared stitch. Its
// two lips can then diverge both around the body and out of the cloth.
const front = (start, width, curve) => ({ a: 0, start, width, curve });
const pair = (a, start, width) => [-a, a].map(a => ({ a, start, width }));
// A single-vent, high-hip cut. The curved quarters begin to separate
// sooner, leaving the fronts free of the thigh when the wearer sits.
const fittedJacket = { drop: .069, ease: .003, waistEase: -.004, softness: .29,
  bias: -.41, pocket: [.31, .035], vents: [front(.36, .262, .026), { a: -PI, start: .54, width: .033 }] };
const patterns = {
  peacoat: { drop: .51, ease: .011, softness: .65, bias: -.74, pocket: [.48, .142],
    vents: [{ a: -PI, start: .48, width: .050 }] },
  blazer: { drop: .315, ease: .006, waistEase: .003, softness: .32, bias: .53, pocket: [.30, .055],
    vents: [front(.59, .156, .025), ...pair(2.62, .55, .038)] },
  field: { drop: .39, ease: .009, softness: .72, bias: .95, pocket: [.22, .168], vents: pair(1.71, .74, .043) },
  cardigan: { drop: .24, ease: .004, softness: .87, bias: -.38, pocket: [.32, .126], vents: [front(.28, .30, .014)] },
  hoodie: { drop: .011, ease: .003, softness: .18, bias: .44, ribbed: true },
  magnetic: { drop: .06, ease: .006, softness: .52, bias: -.36 },
  oxford: { drop: .18, ease: .002, softness: .70, bias: -.91 },
  camp: { drop: .11, ease: .008, softness: .69, bias: .67, vents: pair(PI / 2, .67, .045) },
  jersey: { short: true, drop: -.02, ease: .002, softness: .36, bias: .62 },
  western: { drop: .19, ease: .003, softness: .55, bias: .58 },
  blouse: { drop: .09, ease: .004, softness: .85, bias: -.46 },
  sweater: { short: true, drop: -.05, ease: .003, softness: .2, bias: -.5, ribbed: true },
};

// A short ridge with a shaded trough on its slack side. Carry the
// diagonal from the side seam across the waist into the upper piece.
const tuck = u => bell(u) - .55 * bell(u + 1.45);
function tension({ bias, softness, vents, pocket }, length) {
  const pull = .002 + .0024 * softness;
  return (a, d) => {
    const side = sin(a), t = d / length;
    const angle = .047 * bias * side + .017 * sin(3 * a + bias);
    const fall = .025 + .012 * side * bias;
    const crease = tuck((d + .016 - angle) / fall) * (.78 + .22 * sin(4 * a + 3 * bias));
    let relief = crease * (1 - smoothstep(abs(side), .7, .99));
    if (pocket) {
      // The weight of the pocket pulls diagonally from its inner corner.
      const arc = abs(a) - pocket[0];
      const slope = .082 + .036 * bias * side;
      relief += .56 * tuck((d - pocket[1] + slope * arc) / .014) * bell(arc / (.26 + .14 * side * bias));
    }
    for (const vent of vents ?? []) {
      const arc = Math.atan2(sin(a - vent.a), cos(a - vent.a));
      const delta = t - vent.start;
      // The bar tack takes the strain. One wing pulls taut before the
      // other, and the shallower trailing crease fades out sooner.
      const skew = bias * cos(vent.a + .7);
      const line = delta - abs(arc) * (.69 + .29 * skew * Math.sign(arc));
      relief += .91 * tuck(line * length / .017) * bell((arc - .13 * skew) / .32);
    }
    return relief * pull;
  };
}

function columns(count, vents = [], more = []) {
  const cols = more.map(a => ({ a }));
  for (let i = 0; i < count; i++) {
    const a = i * tau / count - PI;
    if (vents.every(v => abs(v.a - a) > .041) && more.every(b => abs(b - a) > .015)) cols.push({ a });
  }
  for (const vent of vents) {
    for (const sign of [-1, 1]) {
      cols.push({ a: vent.a, vent, sign });
      const edge = vent.a + sign * .019;
      cols.push({ a: edge < -PI ? edge + tau : edge, lip: vent });
      if (!vent.a) for (const step of [.044, .093, .163]) {
        if (cols.every(c => abs(c.a - sign * step) > .016)) cols.push({ a: sign * step });
      }
    }
  }
  return cols.sort((a, b) => a.a - b.a);
}

function courses(style, pattern, length, fine) {
  const steps = Math.ceil(length / (fine ? .014 : .025));
  const rows = new Set([.009, length - .011, length - .008, length - .006, length - .002, length]);
  for (let i = 1; i < steps; i++) {
    const d = length * i / steps;
    if (d > .015 && d < length - .015) rows.add(d);
  }
  for (const vent of pattern.vents ?? []) rows.add(vent.start * length);
  const rib = style === 'cardigan' ? .026 : 0;
  if (rib) for (const n of [-.006, -.002, 0, .003]) rows.add(length - rib + n);
  const thickness = pattern.thin || /^(oxford|western|camp|jersey|blouse|magnetic)$/.test(style) ? .002 : .0035;
  return [...rows].sort((a, b) => a - b).map(d => ({ d, rib: d >= length - rib && rib > 0 }))
    .concat({ d: length - .0003, turn: thickness * .47 }, { d: length - .002, turn: thickness },
      { d: length - .011, turn: thickness + .0007 });
}

// Map a line of grain around the vent. Keep both lips on the same
// column above the bar tack, including on the coarse pattern.
function cut(style, vents = [], column, t) {
  let a = column.a, shorten = 0;
  if (style === 'oxford' || style === 'western') shorten = .072 * abs(sin(a)) ** 3 - .009 * (1 - cos(a));
  if (style === 'magnetic') shorten = -.046 * smoothstep(-cos(a), -.15, .95);
  if (style === 'field') shorten = -.009 * (1 - cos(a));
  for (const vent of vents) {
    const distance = Math.atan2(sin(column.a - vent.a), cos(column.a - vent.a));
    const s = column.sign ?? Math.sign(distance);
    const open = max(0, (t - vent.start) / (1 - vent.start));
    const front = !vent.a;
    const spread = vent.width * (front ? open * (.78 + .22 * open) : open);
    a += s * spread * (1 - smoothstep(abs(distance), 0, front ? .94 : .39));
    if (vent.curve) shorten += vent.curve * max(0, 1 - abs(distance) / .34) ** 2.45;
  }
  return { a, shorten: shorten * smoothstep(t, style === 'blazer' ? patterns.blazer.vents[0].start : .21, 1) };
}

// Ease the irregular lower edge of the torso onto the first regular
// row without leaving a T junction along the seam.
function join(rim, first, indices) {
  let i = 0, j = 0;
  while (i < rim.length || j < first.length) {
    const a = rim[i]?.a ?? Infinity, b = first[j]?.a ?? Infinity;
    indices.push(rim.at(i - 1).id, first.at(j - 1).id, a <= b ? rim[i++].id : first[j++].id);
  }
}

function* panel(ctx, style, extras) {
  const { own, figure, geometry: upper, mesh, level, simple, main, trim, belt } = ctx;
  const { parts } = ctx, fitted = style === 'blazer' && isFitted(ctx);
  const tailored = style === 'peacoat' || (style === 'blazer' && !ctx.spec.dinner);
  const cutOf = extras?.pattern ?? (fitted ? fittedJacket : patterns[style]);
  // A closed coat gets a front edge where it is worn open.
  const pattern = parts && !cutOf.vents.some(v => !v.a) ? { ...cutOf, vents: [front(.07, .02, 0), ...cutOf.vents] } : cutOf;
  const fit = block(ctx, pattern, tailored), { length, pelvis } = fit;
  fit.half = ctx.spec.half;
  // The side seams of a pattern of its own end at its slits.
  fit.sewn = extras?.pattern?.vents?.[0].start;
  fit.ventEase = style === 'field' && fit.bellows ? .014 : 0;
  const tensionAt = tension(pattern, length);
  // Where a full hip approaches the hanging forearm, take the slack
  // out of the side body. Release it above the pocket and below the ribcage.
  const pinch = pattern.ribbed ? MathUtils.clamp(fit.waist.width - ctx.shoulder.x - .004, 0, .013) : 0;
  // The canvas behind a tailored front bridges short waist creases.
  // Keep the draw at the side seams, pocket ends and vents.
  const pull = tailored ? (a, d) => tensionAt(a, d) * (1 - .92 * smoothstep(cos(a), .46, .83)
    * (1 - smoothstep(Math.abs(d), .032, .10)))
    : pinch ? (a, d) => tensionAt(a, d) - pinch * sin(a) ** 4 * bell(d / .034) : tensionAt;
  yield;
  waistSeam(ctx, fit, pull);
  yield;
  const fine = !simple && !level, cols = columns(fine ? 88 : 56, pattern.vents, fit.half?.turns);
  const rows = pattern.ribbed ? [] : courses(style, pattern, length, fine);
  const points = [], indices = [], colors = [], uv = [], joints = [], weights = [], stitches = [], free = [], raised = [];
  // Where the open quarters go: a stitch, how far across and forward, and how
  // much of the lift of the fingers it follows.
  const metals = [], sides = [], quarters = [], seam = [], laid = [], edges = [], laps = [];
  const opens = tailored && style === 'blazer' && !parts, mouths = [];
  // The front of the hem has a longer way over a belly.
  const drop = ctx.worn === 'none' ? 0 : hemDrop(figure);
  const edge = shade(main, .55), thread = shade(main, 1.14);
  const rib = main.clone().lerp(trim, .6);
  function vertex(x, y, z, dye, skin) {
    const i = points.length / 3;
    points.push(x, y, z);
    colors.push(dye.r, dye.g, dye.b);
    uv.push((x + .68 * z) / .064, (y - .37 * z) / .064);
    if (skin) {
      for (let j = 0; j < 4; j++) {
        joints.push(skin[j]?.[0] ?? 0);
        weights.push(skin[j]?.[1] ?? 0);
      }
    } else {
      joints.push(pelvis, 0, 0, 0);
      weights.push(1, 0, 0, 0);
    }
    return i;
  }

  function stitch({ a, d, lift = 0, atX }, color) {
    const drop = fit.half?.drop(a, length), row = d / length;
    if (fit.half) d = fit.half.lay(d, length, drop);
    const side = sin(a), face = facing(a), t = d / length, gap = length - d, above = max(0, lift);
    // Let the knit catch above one hip and dip in front. The pressed
    // wool hem has a much quieter fall away from the closed placket.
    if (pattern.ribbed) {
      const hike = .006 * sin(a + .45) - .004 * cos(2 * a) + .0022 * sin(3 * a - .7);
      d -= (hike + .004 * side ** 4) * smoothstep(t, .08, .58);
    } else if (style === 'blazer') {
      d -= (.003 * sin(a - .68) + .0021 * sin(4 * a + .93)) * smoothstep(t, .13, 1);
    }
    if (drop) d += drop * max(0, cos(a)) ** 2 * smoothstep(t, 0, 1);
    let { width, middle, depth } = section(fit, d);
    // Broad folds fan out from the side seam. Compress the knit just
    // above the close rib, keeping room for the top of a trouser pocket.
    const slack = sin(3 * a + pattern.bias);
    const fall = smoothstep(t, .06 + .034 * slack, .91 + .089 * slack);
    const folds = sin(8 * a + .83 * slack + 1.4 * t) + .36 * cos(13 * a - 2 * t);
    const relief = pull(a, d) + pattern.softness * .007 * folds * fall * (1 - .63 * side ** 6);
    if (pattern.ribbed) {
      const draw = 1 - smoothstep(gap, band - .002, band + .019);
      width -= .009 * draw + .004 * smoothstep(t, .1, .7);
      width += (fit.joggers ? .007 : .0035) * side ** 8 * draw;
      depth -= .008 * draw;
      lift += blouse(a, gap, folds, relief, t);
    } else lift += relief;
    if (style === 'blazer') {
      // Take in the side seam without reducing the room directly over
      // the advancing thigh. Leave extra ease over a full skirt.
      const draw = fit.skirt || fitted ? .002 : .004;
      width -= draw * smoothstep(d, .004, .123);
      // On the shorter block the turned hem falls directly over the
      // folded pocket bags of a wide trouser, above the normal break.
      if (fitted && fit.wide) width += .013 * smoothstep(d, .03, .109);
      lift += .009 * smoothstep(t, .55, .91) * bell((abs(a) - .43) / .37);
    }
    if (style === 'cardigan') {
      lift -= .003 * smoothstep(t, .78, .9);
      lift += .018 * smoothstep(t, .48, .89) * bell((abs(a) - .46) / .42);
    }
    if (ctx.wear) {
      const worn = styling.wearTail(ctx, { x: side * width, y: belt - d, z: middle + face * depth }, d, gap);
      lift += worn.lift;
      color = shade(color, worn.light);
    }
    let x = atX ?? side * (width + lift), y = belt - d, z = middle + face * (depth + lift);
    if (ctx.belly) {
      if (ctx.worn === 'ruched') lift += ruche(a, y) * (1 - smoothstep(t, .5, .9));
      ({ x, z } = ctx.belly.clear({ x, y, z }, lift));
    }
    if (fit.half) {
      // Tucked in, it is folded flat behind the edge of the waistband.
      const climb = fit.half.climb(a), over = fit.half.over(a), [ax, az] = tuckedAt(a), k = lerp(.98 - .08 * row, .995, climb);
      x = lerp(k * ax, x, over); y = lerp(lerp(belt - .002 - .003 * row, belt + .005 - .002 * row, climb), y + .004 * (1 - over), over); z = lerp(fit.waist.middle + k * (az - fit.waist.middle), z, over);
    }
    const i = vertex(x, y, z, color);
    const hip = fit.hip.x * 1.5;
    const share = smoothstep(x, -hip, hip);
    const bridge = 1 - smoothstep(abs(x), 0, hip);
    const short = pattern.ribbed && !fit.skirt;
    const roll = short ? .026 * smoothstep(-face, .15, .81) * smoothstep(t, .07, .96) : 0;
    stitches.push({ i, d: fit.half ? belt - y : d, side, face, share, bridge, roll });
    if (t > .28) {
      free.push(i * 3, ((t - .28) / .72) ** 2, side, cos(a));
      raised.push(above);
    }
    return i;
  }

  // The edge of the waistband at this angle, where the piece above is sewn.
  function tuckedAt(a) {
    const { rim } = fit, n = rim.findIndex(v => v.a > a), b = rim.at(n), c = rim.at(n - 1), t = ((a - c.a + tau) % tau) / ((b.a - c.a + tau) % tau || 1);
    return [lerp(c.x, b.x, t), lerp(c.z, b.z, t)];
  }

  const { position } = upper.attributes, behind = a => 1 - smoothstep(abs(a), .36, .46);
  for (const v of fit.rim) {
    v.id = vertex(position.getX(v.i), position.getY(v.i), position.getZ(v.i), main);
    // Under open fronts it goes back behind the shirt.
    if (opens && v.outside) seam.push(v.id, .036 * behind(v.a));
  }

  // The facing stays down at the original waist when the outer front
  // rides up over a bent thigh. Turn it back above the tucked skin edge.
  // A pattern can keep it low and in the colour of the cloth, for deep folds at a bent waist.
  const lining = shade(main, pattern.facing ? .95 : .72), tall = pattern.facing ?? .084, outside = fit.rim.filter(v => v.outside);
  const waist = [], blend = skinBlender(upper.attributes), p = i => [position.getX(i), position.getY(i) - belt - tall, position.getZ(i)];
  for (let i = 0; i < upper.index.count; i++) {
    const from = upper.index.getX(i), to = upper.index.getX(i % 3 === 2 ? i - 2 : i + 1);
    const [x, y, z] = p(from), [X, Y, Z] = p(to);
    if (y > 0 || Y <= 0 || fit.sleeve(from)) continue;
    const t = y / (y - Y), at = [lerp(x, X, t), lerp(z, Z, t)];
    waist.push({ a: fit.angle(...at), r: Math.hypot(...at), skin: blend([[from, 1 - t], [to, t]]) });
  }
  waist.sort((a, b) => a.a - b.a);
  // Keep the facing behind the narrowest part of the waist above it, also when
  // the back bends.
  const beneath = (a, x, z) => {
    const next = waist.findIndex(v => v.a > a), beside = [waist.at(next), waist.at(next - 1)];
    const room = min(...waist.filter(v => abs(v.a - a) < .12 || beside.includes(v)).map(v => v.r));
    return [min(1, (room - .006) / Math.hypot(x, z)), beside[0].skin];
  };
  for (const v of outside) {
    const { x, y, z, a, skin } = v;
    const dx = .042 * sin(a), dz = .042 * cos(a);
    // Let the allowance dip across the fly. Leave it clear of the
    // side pleats where the skirt rises on a bent thigh.
    // A short front needs a shorter facing too, or the inside
    // corner shows between the thighs as the hem turns up.
    const dip = style === 'magnetic' ? -.048 * smoothstep(cos(a), -.30, .15) : .0032 * smoothstep(cos(a), .32, .82);
    v.tuck = vertex(x - dx, max(belt + .0003, y) - dip, z - dz, pattern.facing ? lining : edge, skin);
    const dart = fitted || style === 'peacoat' ? .54 * sin(a) ** 2 : pinch / .042 * sin(a) ** 4;
    const [f, upright] = beneath(a, x - dart * dx, z - dart * dz);
    v.fold = vertex(x - dx, belt + tall - .014, z - dz, lining, upright);
    v.lining = vertex(f * (x - dart * dx), belt + tall, f * (z - dart * dz), lining, upright);
  }
  for (let j = 1; j < outside.length; j++) {
    const a = outside[j - 1], b = outside[j];
    // Between open fronts there is only what is worn beneath.
    if (ctx.open === 1 && min(abs(a.a), abs(b.a)) < .9) continue;
    indices.push(a.tuck, b.tuck, a.fold, b.tuck, b.fold, a.fold,
      a.fold, b.fold, a.lining, b.fold, b.lining, a.lining);
  }
  if (pattern.ribbed) hoodieHem({ ...ctx, ...extras?.dyes?.(ctx) }, fit, stitch, (top, bottom) => join(top, bottom, indices));
  let prev;
  yield;
  for (const row of rows) {
    const t = row.d / length, gap = length - row.d;
    const current = [];
    for (const col of cols) {
      const { vent, sign, lip } = col;
      const split = vent && row.d > vent.start * length;
      if (vent && sign > 0 && !split && !((opens || parts) && !vent.a)) { current.push(current.at(-1)); continue; }
      const { a: turned, shorten } = cut(style, pattern.vents, col, t), a = parts && sign && !vent.a ? turned + sign * 1e-5 : turned;
      let color = row.rib ? rib : main, lift = 0;
      if (lip?.a && t > lip.start) { lift = .0006; color = shade(main, 1.05); }
      if (split && vent.a) { lift = sign * .0014; color = edge; }
      if (row.rib && style === 'cardigan') color = shade(color, .98 + .04 * cos(24 * a));
      if (gap < .009) lift += gap ? .001 : .0002;
      if (row.turn) { lift = -row.turn; color = edge; }
      else if (row.d === length - .008) color = row.rib ? shade(rib, 1.07) : thread;
      const d = row.d - shorten;
      const id = stitch({ a, d, lift }, color);
      const v = { a, id };
      if (opens && !a) v.flap = sign;
      const lipOf = ctx.open === 1 && split && !vent.a && sign;
      if (lipOf) sides[id] = lipOf;
      // A lip belongs to its own side of the vent, also where it reaches beyond that.
      if (split && vent.a) laps[id] = sign;
      if (opens && abs(a) < 1.12) {
        const shift = spreadFront(a, d, sign);
        quarters.push(id, shift, 0, 0);
        if (!a && !row.turn) edges.push(id, shift);
        if (row === rows[0]) {
          seam.push(id, .012 * (1 - smoothstep(abs(a), .02, .38)));
          // The strip between the quarters stays behind the shirt and does not
          // go aside with them, or it would stretch across the waistband.
          if (v.flap !== 1 && behind(a)) seam.push(v.strip = stitch({ a, d, lift }, color), .045 * behind(a));
        }
        v.shift = shift;
      }
      if (split && !row.turn) {
        // Turn the cut edge back into the lining. At a rear vent one
        // panel extends behind its neighbour to form the underlap.
        const underlap = sign === 1 && (style === 'peacoat' || style === 'blazer') && vent.a !== 0;
        v.inside = stitch({ a: a + sign * .004, d, lift: -.003 }, edge);
        v.facing = stitch({ a: a + (underlap ? -.13 : sign * .033), d, lift: -.006 }, shade(main, .74));
        laps[v.inside] = laps[v.facing] = laps[id];
        if (lipOf) sides[v.inside] = sides[v.facing] = lipOf;
        if (v.shift) quarters.push(v.inside, v.shift, 0, 0, v.facing, v.shift, 0, 0);
        const last = prev[current.length];
        const b = last.inside ?? last.id, c = last.facing ?? last.id;
        const lip = [last.id, id, v.inside, b, v.inside, v.facing];
        if (last.inside) lip.push(last.id, v.inside, b, b, v.facing, c);
        indices.push(...(sign > 0 ? lip.reverse() : lip));
      }
      current.push(v);
    }
    if (!prev) join(fit.rim, current.filter((v, i) => v !== current[i - 1] && v.flap !== 1).map(v => v.strip ? { a: v.a, id: v.strip } : v), indices);
    else for (let i = 0; i < cols.length; i++) {
      if (cols[i].sign === 1) continue;
      const a = prev.at(i - 1).id, b = prev[i].id, c = current.at(i - 1).id, d = current[i].id;
      indices.push(a, c, b, b, c, d);
    }
    prev = current;
  }
  function spreadFront(a, d, sign = 0) {
    return (sign || Math.sign(a)) * (.059 + .026 * d / length)
      * (1 - smoothstep(abs(a), -.20, 1.12))
      * (1 - .86 * smoothstep(abs(a), .02, .52) * (1 - smoothstep(d, .004, .076)));
  }
  function grid(cols, rows, at, dye, { metalness = 0, under = false } = {}) {
    const start = points.length / 3, from = indices.length;
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
      const u = i / cols, v = j / rows;
      const point = at(u, v);
      const id = stitch(point, typeof dye === 'function' ? dye(u, v) : dye);
      if (opens && point.atX != null) laid.push(id);
      else if (opens && abs(point.a) < 1.12) quarters.push(id, spreadFront(point.a, point.d), 0, 0);
      const a = id - cols - 2;
      if (i && j) indices.push(a, id - 1, id, a, id, a + 1);
    }
    pieces.push({ from, to: indices.length, under });
    if (metalness) metals.push([start, points.length / 3, metalness]);
    return { first: start, cols, rows };
  }
  const shellFaces = indices.length, pieces = [], stays = stayMaker(grid, () => points.length / 3);
  function on(side, work) {
    const start = points.length / 3;
    work();
    for (let i = start; i < points.length / 3; i++) sides[i] = side;
  }
  const forepart = yield* finish({ ...ctx, on }, style, fit, grid, rows, pattern.vents?.find(v => !v.a),
    (s, t, arc) => cut(style, pattern.vents, { a: s * arc, sign: s }, t), extras?.trim);
  if (opens) {
    const { first, cols, rows } = forepart, hand = overlapSide(ctx);
    for (let j = 0; j <= rows; j++) {
      const row = first + j * (cols + 1), d = belt - points[3 * row + 1];
      for (let k = 0; k <= cols; k++) {
        const i = row + k, x = hand * points[3 * i];
        const gap = .056 + .027 * d / length;
        quarters.push(i, hand * (gap - points[3 * row] * hand - .58 * (x - points[3 * row] * hand)), 0, 0);
      }
    }
    // The forepart slides beneath the flap of its pocket.
    for (const i of laid) if (i < first || i >= first + (cols + 1) * (rows + 1)) {
      const x = hand * points[3 * i];
      if (x > 0) quarters.push(i, 0, .0045 * (1 - smoothstep(x, .095, .125)), 0);
    }
  }
  // Away from the middle of the hips.
  const outward = Float32Array.from(points, (v, i) => i % 3 === 1 ? 0 : (i % 3 ? v - fit.hip.z : v) / hypot(points[i - i % 3], points[i - i % 3 + 2] - fit.hip.z));
  faceOut(points, indices, pieces, outward);
  const geometry = own(new BufferGeometry());
  geometry.setAttribute('position', new Float32BufferAttribute(points, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute(joints, 4));
  geometry.setAttribute('skinWeight', new Float32BufferAttribute(weights, 4));
  if (metals.length) {
    const hardware = new Float32Array(points.length / 3);
    for (const [start, end, value] of metals) hardware.fill(value, start, end);
    geometry.setAttribute('metalness', new Float32BufferAttribute(hardware, 1));
  }
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const cloth = bindGarment(figure, geometry, mesh.material, { lod: level });
  stays.keep(cloth);
  yield* layGrain(figure, cloth, 'tails');
  const pocket = coatPocket(style, ctx), sleeved = fit.sleeve;
  // Which front a stitch belongs to where the two overlap.
  const fronts = new Map();
  for (let k = 0; k < quarters.length; k += 4) if (quarters[k + 1]) fronts.set(quarters[k], Math.sign(quarters[k + 1]));
  if (pocket) for (const sign of pocket.shared ? [1] : [1, -1]) {
    const beyond = i => !pocket.shared && fronts.get(i) === -sign;
    const place = ([x, d]) => {
      const { width, middle, depth } = section(fit, d), a = Math.asin(min(.995, x / width));
      const p = { x: sign * x, y: belt - d, z: middle + depth * facing(a) };
      ctx.belly?.clear(p);
      return [p.x, p.y, p.z];
    };
    declarePocket(figure, {
      ...pocket, side: pocket.shared ? 'both' : sign > 0 ? 'l' : 'r', slot: ctx.spec.slot ?? 'top', level, shells: [{ mesh: cloth, faces: shellFaces, apart: beyond },
        { mesh, faces: upper.index.count, apart: sleeved }], tucked: fit.flaps, inner: fit.shades,
      // The upper front moves up to its edge, the one beneath stays under it.
      ahead: pocket.shared ? undefined : sign === overlapSide(ctx) ? .115 : pocket.ahead,
      lining: shade(main, .5), bag: pocket.bag ?? (length - pocket.mouth[4][1]) / cos(pocket.heading) - .022, axis: { x: pocket.shared ? 0 : sign * .03, z: fit.hip.z }, low: pocket.pouch && belt - length + pocket.pouch,
      mouth: mouths[mouths.push(pocket.mouth.map(place)) - 1],
    });
  }
  const parting = pattern.vents?.find(v => !v.a);
  yield;
  hangOver(figure, { level, mesh: cloth, faces: shellFaces, belt, length, centre: fit.hip.z, open: Boolean(parting || ctx.open === 1), joined: parting && !opens && !parts ? parting.start * length : 0, quarters });
  // Contact is measured before the fabric is arranged over the lap.
  cloth.userData.contact = false;
  const legs = followLegs(ctx, cloth, fit, stitches);
  const data = { free: new Float32Array(free), raised: new Float32Array(raised), softness: pattern.softness, flare: fit.flare,
    fastenedCoat: ctx.spec.slot === 'outerwear' && ctx.spec.setIn && !ctx.parts && !ctx.open,
    held: fit.half && ((x, y, z) => fit.half.held(fit.angle(x, z)) * (1 - smoothstep(y - belt, .02, .06))),
    level, belt, length, pelvis, forepart, edges, start: pattern.vents?.find(v => !v.a)?.start, quarters: Float32Array.from(quarters), seam, centre: fit.hip.z, hang: legs.hang,
    // For nets of the cloth: where each stitch is, and on which side of which vent.
    stitches, sides, laps, vents: (pattern.vents ?? []).map(({ a, start }) => ({ a, start: start * length })) };
  motionPanel(figure, cloth, 'tails', data);
  // What a coat that is parted over a belly has to draw aside below the waist.
  if (parts) legs.front = { length, faces: shellFaces, mouths, refit: legs.refit };
  return { ...legs, sides, parted(cuts) {
    legs.parted(cuts);
    const count = points.length / 3, loose = new Map();
    for (let k = 0; k < free.length; k += 4) loose.set(free[k] / 3, [...free.slice(k + 1, k + 4), raised[k / 4]]);
    cuts.forEach(([a, b, t], n) => {
      const from = loose.get(a), to = loose.get(b);
      if (!from || !to) return;
      const [way, side, face, above] = from.map((v, j) => lerp(v, to[j], t));
      free.push(3 * (count + n), way, side, face);
      raised.push(above);
    });
    data.free = new Float32Array(free);
    data.raised = new Float32Array(raised);
    data.open = true;
  } };
}

export const tails = (style, extras) => ctx => panel(ctx, style, extras);
