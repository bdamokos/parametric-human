import { MathUtils, Vector3 } from 'three';
import { shade } from './coat-details.mjs';
import { buttonhole, sewButton } from './coat-lapel-buttons.mjs';
import { smoothSkin } from './collar-skin.mjs';
import { isFitted } from './cut.mjs';
import { neckline } from './shirt-collars.mjs';
import { styling } from './styling-hooks.mjs';

const { sin, cos, abs, min, max, PI, exp } = Math;
const { lerp, smoothstep } = MathUtils;
const sides = [-1, 1];
const allowance = .0135;
const radial = a => new Vector3(sin(a), 0, cos(a));

// Measure along the stand from the pearl and the centre of its eye.
// When buttoned the two zero stations coincide. When loose, the tab
// bearing the button falls a little lower under the weight of the pearl.
function bandPattern(ctx, { stand, hand }, s, closed) {
  const centre = stand(0, .5), radius = centre.z - ctx.neck.z;
  const over = s === hand;
  const gap = v => closed ? 0 : .023 + .006 * v + (over ? .001 : -.001);
  const lip = v => -allowance + .010 * (1 - Math.sqrt(1 - v ** 3));
  const length = v => PI * radius - gap(v);
  const angle = (d, v) => s * (d + gap(v)) / radius;
  const at = (d, v, h = 0) => {
    const a = angle(d, v), free = 1 - smoothstep(d, .004, .053);
    const layer = closed ? (over ? .0022 : 0) : .005 * v + .0021 * sin(PI * v);
    const p = stand(a, v, h + layer * free);
    const scoop = 1 - smoothstep(abs(a), 0, 1.18);
    // A tall rear stand lifts the fold off the trapezius. Taper it
    // into the front tab to keep the fastening below the throat.
    p.y += .011 * v * smoothstep(abs(a), .28, 1.46) - (.003 + .0045 * v) * scoop;
    if (!closed) {
      p.y -= (over ? .0012 : .0046) * free;
      p.x += s * .0035 * v * free;
    }
    return p;
  };
  // The collar is stitched at the last full row below the top of
  // the band. Reuse its tab displacement even with the neck open.
  const start = ctx.spec.magnetic ? 0 : abs(angle(closed ? .001 : -.005, .966));
  const join = a => at(a * radius - gap(.966), .966);
  const band = (a, v, h) => at(a * radius - gap(v), v, h);
  return { at, over, length, lip, start, join, band, closed, s };
}

// Punch the band before turning its edges. The slot is open through
// both faces and the button shank passes through it on the closed cut.
function band(ctx, pattern, dye, trim) {
  const { grid, level, simple } = ctx;
  const { at, over, length, lip, closed } = pattern;
  const eyelet = over && !ctx.spec.magnetic;
  const cols = level || simple ? 32 : 56;
  const station = (u, v) => u < .25 ? (1 - 4 * u) * lip(v)
    : u < .5 ? (4 * u - 1) * allowance : lerp(allowance, length(v), 2 * u - 1);
  function face(u, v, h = 0) {
    return at(station(u, v), v, h);
  }
  for (const sign of sides) {
    const panel = (u, t, h) => {
      const d = station(u, .5);
      const eye = eyelet ? .021 * (1 - smoothstep(abs(d), .0052, .0071)) : 0;
      return face(u, .5 + sign * lerp(eye, .5, t), h);
    };
    grid(cols, 5, (u, t) => panel(u, t, 0), (u, t) => !u || t === 1 ? trim : dye);
    grid(cols, 5, (u, t) => panel(u, t, -.0015), shade(dye, .83), { under: true });
    grid(cols, 2, (u, v) => panel(u, 1, -.0015 * v), (_, v) => v === 1 ? trim : dye);
    grid(2, 5, (u, t) => panel(0, t, -.0015 * u), trim);
    if (eyelet) {
      // Bind the cut through both layers of the tab.
      const span = Math.ceil(cols * .0071 / (4 * allowance));
      grid(2 * span, 1, (u, v) => panel(.25 + (2 * u - 1) * span / cols, 0, -.0015 * v),
        shade(trim, .54));
      grid(16, 4, (u, v) => {
        const d = (u - .5) * .014, end = 1 - smoothstep(abs(d), .0052, .0071);
        return at(d, .5 + sign * (.020 * end + .038 * v), .00056 * sin(PI * v));
      }, (u, v) => shade(trim, v === 0 ? .50 : 1 + .11 * cos(PI * 16 * u)));
    }
  }
  if (over || ctx.spec.magnetic) return;
  const shank = closed ? .0031 : .0006;
  grid(10, 2, (u, v) => at(.00044 * cos(2 * PI * u), .5 + .015 * sin(2 * PI * u), v * (shank + .0013)), trim);
  sewButton(ctx, (x, y, h) => at(x, .5 + y / .029, shank + h), .0051, 'pearl', -.28);
}

// The upper edge follows the seam of the stand. The front point is
// traced on the chest and the outer edge runs round the shoulder to
// centre back. Ease in the longer outer edge as the fold turns.
function collarLeaf(ctx, cut, pattern, dye, trim) {
  if (!cut.rolls && ctx.options.collar === 'up') return styling.poppedOxfordLeaf(ctx, cut, pattern, dye, trim);
  const { grid, level, simple } = ctx;
  const { face, at, sx } = cut;
  const { s, over, closed, start, join, band } = pattern;
  const fine = !level && !simple, cols = fine ? 52 : 28, rows = fine ? 25 : 15;
  const roll = cut.rolls?.get(s);
  const reach = MathUtils.clamp(sx, .94, 1.07);
  const point = (closed ? .081 : .085) * reach;
  const drop = closed ? .437 : over ? .420 : .418;
  const tip = cut.tip ? cut.tip(s) : face(s * point / sx, drop, roll ? .003 : .0065);
  const side = at(s * 1.63, .026, .004);
  const shoulder = side.clone();
  const single = isFitted(ctx);
  if (roll) shoulder.x = single ? s * max(.078, abs(side.x) * .89) : side.x * .83;
  else shoulder.x = s * max(.096 * reach, abs(side.x));
  const depth = cut.rolled?.thickness ?? .00145;
  // Ease the folded edge over a much smaller radius under a coat.
  // Keep the entire turn inside the wool at the side of the neck.
  const inside = a => roll ? smoothstep(a, .34, 1.12) * (1 - smoothstep(a, 1.92, 2.92)) : 0;
  function leaf(u, v, h = 0) {
    const t = u * (.53 + .47 * u);
    const a = lerp(start, PI, t);
    const near = 1 - smoothstep(a, start, 1.72);
    const angle = s * a;
    const root = join(a);
    const turn = min(1, v * 5), w = max(0, (v - .2) / .8);
    const radius = lerp(roll ? .0022 : .005, .006, near);
    const bend = radius + h;
    const dir = radial(angle);
    const growth = sin(PI * turn);
    root.y += bend * growth;
    root.addScaledVector(dir, radius - bend * cos(PI * turn));
    const hem = at(angle, .026, roll ? .0003 : .003);
    if (a < 1.79) {
      // The leading corner has a clean turn. Its return runs back
      // along the clavicle rather than doubling back on the point.
      const k = (a - start) / (1.79 - start);
      const q = tip.clone().lerp(shoulder, k);
      q.x += s * (roll ? -.0035 : .004) * sin(PI * k);
      q.y += .002 * sin(PI * k);
      hem.lerp(q, 1 - smoothstep(k, .69, 1));
    }
    const edge = cut.rolled?.edge(hem, angle);
    const p = root.clone().lerp(hem, w);
    const spring = sin(PI * w);
    const front = 1 - smoothstep(a, start, .83);
    p.x += s * front * (.0015 * spring + .0013 * growth);
    p.y += .0028 * spring * (1 - 2 * w);
    const normal = dir.lerp(new Vector3(0, 0, 1), near * w);
    normal.lerp(new Vector3(0, 1, 0), (1 - near) * smoothstep(w, .34, 1)).normalize();
    if (edge) normal.lerp(edge, smoothstep(w, .34, 1)).normalize();
    p.addScaledVector(normal, (.0026 + .0034 * front) * spring + h * w);
    // A broad curve across the outer leaf keeps the point clear of
    // the front without pulling it round every ridge of the shirt.
    p.z += .004 * spring * near;
    p.x -= s * inside(a) * (single ? .0023 * w + .0013 * spring : .0065 * w + .002 * spring);
    if (roll && a < 1.88) {
      // Return the point under the turned facing. Ease into the back
      // fold over a few stitches, clear of the collar-to-lapel seam.
      const z = p.z;
      roll(p, h);
      const point = 1 - smoothstep(a, .50, .98);
      const tuck = smoothstep(w, .14, .88 - (closed ? 0 : .35 * point)) * (1 - smoothstep(a, 1.14, 1.68));
      p.z = lerp(z, p.z, tuck);
    }
    if (w > 0) {
      // The fall lies on the band down to the roll line of the coat, then
      // tucks in beneath the wool.
      const foot = band(a, 0).y, v = min(.966, (p.y - foot) / (band(a, .966).y - foot));
      const out = radial(angle), press = band(a, max(0, v), .0014 + depth + h).sub(p).dot(out);
      const seat = cut.rolls ? smoothstep(v, lerp(.02, .34, smoothstep(a, 1.35, 1.95)), .56) : smoothstep(v, -.35, 0);
      if (press > 0) p.addScaledVector(out, press * seat * smoothstep(a, .78, 1.12));
    }
    cut.settle?.(p, a, w, h);
    return p;
  }
  grid(cols, rows, (u, v) => leaf(u, v), (u, v) =>
    fine && (v === .96 || (u === 2 / cols && v > .2)) ? shade(dye, .925) : dye);
  grid(cols, rows, (u, v) => leaf(u, v, -depth), shade(dye, .89), { under: true });
  if (cut.rolled) return cut.rolled.turn({ grid, leaf, cols, rows, depth, dye });
  grid(cols, 3, (u, v) => leaf(u, 1, -depth * v), (_, v) => shade(dye, .98 - .30 * v));
  grid(3, rows, (u, v) => leaf(0, v, -depth * u), u => shade(dye, .98 - .30 * u));
}

// Trace the actual cut edge on each side so a front lifted above a
// deep V never projects through the opening onto the back of the coat.
function necklineHeight(ctx, { sx, sy, belt }) {
  const seam = neckline(ctx);
  const rim = Array.from({ length: 65 }, (_, i) => {
    const p = seam((i - 32) / 32, 0, 0);
    return { x: p.x / sx, y: (p.y - belt) / sy };
  });
  return x => {
    const i = rim.findIndex(p => p.x > x);
    if (i < 0) return rim.at(-1).y;
    if (!i) return rim[0].y;
    const a = rim[i - 1], b = rim[i];
    return lerp(a.y, b.y, (x - a.x) / (b.x - a.x));
  };
}

// Two independent foreparts. The top rows leave the chest and join
// the foot of the stand. The unfixed ends part above the last pearl.
function forepart(ctx, cut, pattern, height, dye, trim) {
  const { grid, level, simple } = ctx;
  const { face, sx, sy, belt, low, throat = .004, start, opening, gorge } = cut;
  const { s, over, closed, at } = pattern;
  const jacket = Boolean(opening), fine = !level && !simple;
  const end = (cut.stand(0, 0).y - belt) / sy;
  const apex = min(end - .009, low + .0045);
  const first = min(.366, apex - .027);
  // The portion under the lapel ends at the gorge. Above it the front
  // joins the neckband underneath the leaf, short of the shoulder.
  // Carry the underlap well under the gorge. A narrow edge can clear
  // the wool head-on yet leave daylight at a three-quarter view.
  const width = y => jacket ? max(0, opening(min(1, (y - start) / (gorge - start)))) + .005
    + .009 * smoothstep(y, .333, gorge) - .011 * smoothstep(y, gorge, end)
    : closed ? .020 : .018 + .052 * smoothstep(y, .33, .412);
  const rows = Math.ceil((end - throat) / (fine ? .006 : .011));
  const reach = jacket ? (closed ? .091 : .065) : closed ? .021 : min(.107, .74 * ctx.shoulder.x);
  const distances = [-allowance, -.013, -.012, -.010, -.0094, 0, .0094, .010, .012, .013, allowance];
  const cols = fine ? 12 : 7;
  for (let i = 1; i <= cols; i++) distances.push(lerp(allowance, reach, i / cols));

  function panel(d, y, h = 0) {
    const turn = smoothstep(y, apex, end);
    const top = at(d, 0, -.0009);
    const room = width(y);
    // Keep an equal 3.5 mm topstitch inset down both sides of the V.
    // Open the two folded strips as a pair, easing out the thickness
    // of the overlap as soon as the cut edges pass each other.
    const gap = closed ? 0 : .022 * smoothstep(y, first, end);
    const facing = min(room * .78, (allowance + gap) / sx);
    const x = d <= allowance ? lerp(min(room * .78, allowance / sx) * (gap / allowance - 1),
      facing, (d + allowance) / (2 * allowance)) : lerp(facing, room, (d - allowance) / (reach - allowance));
    const X = lerp(s * x, top.x / sx, turn);
    const tab = 1 - smoothstep(d, .012, .018);
    const tension = sin(PI * (y - first) / .077);
    const parting = smoothstep(gap, allowance, .019);
    const layer = lerp(over ? .00185 + .00055 * tension : 0, .00092, parting);
    const seam = exp(-(((abs(d) - .010) / .0007) ** 2));
    const fabric = jacket ? .0032 : lerp(-.0021, .0013, tab);
    const roll = .00059 * sin(PI * (d + allowance) / .027) - .0003 * seam;
    const fold = .00095 * sin(128 * x + 24 * y + s) * smoothstep(y, .272, .37);
    const depth = fabric + (layer + roll) * tab + fold * (1 - tab) + h;
    const lift = jacket ? lerp(.00065, depth, smoothstep(y, throat, throat + .025)) : depth;
    const lip = height(X) - .006;
    const p = face(X, min(y, lip), lift);
    p.y = lerp(belt + sy * y, top.y + (closed && !jacket ? .006 : .0013), turn);
    const begin = min(end - .035, low - .008);
    if (!jacket && closed) {
      // The placket on a closed front runs on uninterrupted cloth
      // right up to the lower edge of the neckband.
      p.z = face(X, min((p.y - belt) / sy, height(X) - .001), lift).z;
    } else if (y > begin) {
      // Extend the supported section just below the neck opening into
      // the band. Rays cast above this section may hit the back instead.
      const v = (y - begin) / (end - begin);
      const rise = v * v * (2 - v);
      const z = face(X, begin, lift).z;
      const apexZ = top.z + h;
      p.z = lerp(z, apexZ, rise) + .0007 * sin(PI * v);
    }
    if (!jacket) {
      // Only the centre placket and the V above the body panel are
      // exposed. Sink the seam allowance beneath the chest at its actual
      // height after rolling the forepart up into the stand.
      const level = (p.y - belt) / sy;
      const seam = smoothstep(d, .013, .021);
      const outer = smoothstep(abs(X), .019, .040);
      const join = max(seam, outer) * smoothstep(height(X) - level, .0005, .009);
      if (join) p.z = lerp(p.z, face(X, level, -.0035 + h).z, join);
    }
    if (jacket && y >= gorge) cut.rolls.get(s)?.(p, h - .0025);
    return p;
  }

  const atRow = v => lerp(throat - .003, end, v);
  const n = distances.length - 1;
  grid(n, rows, (u, v) => panel(distances[Math.round(u * n)], atRow(v)), u => {
    const d = distances[Math.round(u * n)];
    return !u || abs(d) === .010 ? trim : dye;
  });
  const seam = (u, v) => panel(-allowance, atRow(v), -.00155 * u);
  grid(3, rows, seam, u => shade(trim, 1 - .25 * u));
  if (!over) return;
  for (let y = first; y > throat + .027; y -= .077) {
    const fastening = (x, dy, h) => panel(x, y + dy, h);
    buttonhole(ctx, (x, dy, h) => fastening(dy, x + .001, h * .72), trim, .013, .0018);
    sewButton(ctx, (x, dy, h) => fastening(x, dy, h + .00045), .0052, 'pearl', y * 23);
  }
}

export function* sewOxford(ctx, cut, dye, trim, buttoned) {
  const height = necklineHeight(ctx, cut);
  for (const s of sides) {
    yield;
    const pattern = bandPattern(ctx, cut, s, buttoned);
    forepart(ctx, cut, pattern, height, dye, trim);
  }
}

// The free leaf sits between the shoulder and the throat. Nearest-surface
// weights can jump from one to the other halfway across a stitch. A
// continuous gradient through both layers keeps the roll together when
// the head turns, with the points anchored to the chest.
// A coat holds the lower half of the collar. Up to its roll line the shirt
// reads the weights of the wool, so a turning head moves both as one.
function* collarWeights({ figure, neck, geometry, shoulder }, cut, mesh) {
  const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
  const bones = figure.skeleton.bones;
  const chest = bones.indexOf(figure.bones.spine_03);
  const throat = bones.indexOf(figure.bones.neck_01);
  const wool = cut.rolls && (yield* smoothSkin(geometry, mesh.geometry, neck, shoulder));
  for (let i = 0; i < position.count; i++) {
    const z = position.getZ(i) - neck.z;
    const rise = position.getY(i) - neck.y + .15 * z;
    const share = .055 + .68 * smoothstep(rise, -.029, .059);
    skinIndex.setXYZW(i, chest, throat, 0, 0);
    skinWeight.setXYZW(i, 1 - share, share, 0, 0);
    if (!wool) continue;
    const x = position.getX(i), roll = cut.stand(Math.atan2(x, z), .56).y;
    const free = smoothstep(position.getY(i) - roll, .004, .026);
    const skin = [[chest, free * (1 - share)], [throat, free * share]];
    for (let k = 0; k < 4; k++) {
      const joint = wool.joints[4 * i + k], w = (1 - free) * wool.weights[4 * i + k];
      const same = skin.find(([j]) => j === joint);
      if (same) same[1] += w;
      else skin.push([joint, w]);
    }
    skin.sort((a, b) => b[1] - a[1]).length = 4;
    const sum = skin.reduce((s, e) => s + (e?.[1] ?? 0), 0);
    for (let k = 0; k < 4; k++) {
      skinIndex.setComponent(i, k, skin[k]?.[0] ?? 0);
      skinWeight.setComponent(i, k, (skin[k]?.[1] ?? 0) / sum);
    }
  }
}

// `bind` sews one of the two in short steps.
export function* turndown(ctx, cut, dye, trim, buttoned, bind) {
  const patterns = sides.map(s => bandPattern(ctx, cut, s, buttoned));
  for (const piece of [band, collarLeaf]) {
    const mesh = yield* bind(function* (panel) {
      for (const pattern of patterns) {
        yield;
        if (piece === band) band(panel, pattern, dye, trim);
        else collarLeaf(panel, cut, pattern, dye, trim);
      }
    });
    yield;
    yield* collarWeights(ctx, cut, mesh);
    mesh.userData.shirtPart = piece === band ? 'stand' : 'fall';
  }
}
