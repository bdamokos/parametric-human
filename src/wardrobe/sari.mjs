// The sari in its Nivi drape: one straight length of cloth, tucked in at the waist,
// folded into pleats in front that open to the wearer's left, taken round once more
// and over the left shoulder, from where its end hangs down the back. It is worn over
// a blouse and a petticoat. docs/world-dress.md tells where this comes from.
import { Color, MathUtils, Vector3 } from 'three';
import { library as standard } from '../library/default.mjs';
import { bodyRounds, patternPoint } from '../shared/body-rounds.mjs';
import { adultsOnly } from '../shared/grown.mjs';
import { looseSheet, onSheet } from '../shared/loose-sheet.mjs';
import { clothBehind } from './cloth-behind.mjs';
import { shade } from './coat-details.mjs';
import { clothDraft, hungCloth } from './hung-cloth.mjs';
import { onArm, outside } from './lie-on.mjs';
import { includePatterns } from './patterns.mjs';
import { posedPatch } from './posed-patch.mjs';
import { skirt } from './skirt.mjs';
import { textileInSteps } from './textiles.mjs';
import { through } from './through.mjs';

const { abs, cos, exp, floor, max, min, PI, round, sin } = Math;
const { clamp, lerp, smoothstep } = MathUtils;
const bell = x => exp(-x * x);

// ---- Below the waist

// Six pleats, a hand wide, are tucked in as one flat stack below the navel. Their
// folded edges lie almost on one another there and spread like a fan towards the hem.
const pleats = 6, thick = .0017;
const edgeAt = (k, t) => lerp(.20, -.30, t ** .8) + k * lerp(.022, .18, t ** .85);
// How far the last turn of the cloth, on its way up to the shoulder, still covers the
// skirt: from the hem at the back over the right hip to the waist in front.
const rising = through([[-2.75, 1], [-2.25, .86], [-1.75, .69], [-1.25, .50], [-.8, .325], [-.38, .19], [0, .092], [.26, .03], [.42, 0]].map(([a, d]) => new Vector3(a, d, 0)));
const wrapLift = .0045;

// What the pleats add to the skirt. `k` and `q` say which one it is and how far across.
function pleated(k, q, t) {
  const fan = smoothstep(t, .02, .55), saw = lerp(.004, .027, t);
  return lerp((pleats - k) * thick, saw * smoothstep(q, 0, 1) ** .8 - .3 * saw, fan);
}
const rightOf = (a, t) => {
  // The first one rises slowly out of the plain cloth on the right.
  const fan = smoothstep(t, .02, .55), e = edgeAt(0, t), saw = lerp(.004, .027, t);
  return lerp(pleats * thick * smoothstep(a, e - .75, e - .45), saw * .7 * smoothstep(a, e - .34, e), fan);
};

function lower(pattern, fit, level, main, trim) {
  const { length, width, front, back, leg, clearance } = fit, columns = [], many = level ? 20 : 40;
  const phases = level ? [0, .5, .93, 1] : [0, .16, .4, .65, .85, .95, 1];
  for (let i = 0; i < many; i++) columns.push({ part: 'right', q: i / many });
  for (let k = 0; k < pleats; k++) for (const q of phases) if (k || q > .9) columns.push({ part: 'pleat', k, q });
  for (let i = 1; i < many; i++) columns.push({ part: 'left', q: i / many });
  const rows = [], add = (d, lift = 0, dye = 0, tone = 1) => rows.push({ d, lift, dye, tone });
  add(.001, .001); add(.010, .002); add(.022, .002); add(.034, .0015);
  const wide = .058, from = .034, n = level ? 20 : 48, end = length - wide - .004;
  for (let i = 1; i <= n; i++) add(lerp(from, end, i / n));
  add(end + .001, .0002, 1); add(end + .012, .0002, 1); add(end + .013, .0002, 0); add(end + .017, .0002, 0); add(end + .018, .0003, 1);
  add(lerp(end + .018, length, .5), .0003, 1); add(length - .003, .0004, 1); add(length, 0, 1, .85); add(length - .004, -.0016, 1, .7);
  function point(column, row) {
    const t = clamp(row.d / length, 0, 1), detail = !column.part, open = smoothstep(row.d, .02, .09);
    let a = column.a, lift = row.lift, d = row.d, tone = row.tone;
    if (column.part === 'right') { a = lerp(-PI, edgeAt(0, t) - .006, column.q); lift += rightOf(a, t) * smoothstep(row.d, 0, .02); }
    else if (column.part === 'left') { a = lerp(edgeAt(pleats - 1, t), PI, column.q ** 1.15); lift += -.004 * bell((column.q) / .04) * t; }
    else if (column.part) {
      const { k, q } = column, hi = edgeAt(k, t), lo = k ? edgeAt(k - 1, t) : edgeAt(0, t) - (edgeAt(1, t) - edgeAt(0, t));
      // Each edge folds under, so that the next pleat starts a little behind it.
      a = lerp(lo - .30 * open * (hi - lo) * t, hi, q);
      lift += (k ? pleated(k, q, t) : rightOf(a, t)) * smoothstep(row.d, 0, .02);
      tone *= q === 0 ? .74 : q === 1 ? .9 : 1;
      d += .004 * t * t * sin(PI * q);
    }
    const side = sin(a), face = cos(a), free = smoothstep(row.d, .1, .32);
    const pressed = smoothstep(abs(side), .66, .96) * (1 - smoothstep(row.d, .32, .46));
    // Shallow folds fall from the hips at the sides and the back.
    if (!detail) lift += free * smoothstep(abs(a - .1), .8, 1.5) * (.0045 * sin(5 * a + 1.2 * t) + .0035 * t * sin(11 * a - 1.7 * t));
    else lift += free * (.0045 * sin(5 * a + 1.2 * t) * smoothstep(abs(a - .1), .8, 1.5));
    const flare = pattern.flare * smoothstep(t, .25, 1), radius = width - clamp(width - leg - .006, 0, .012) * bell((t - .55) / .3) + flare;
    const x = side * (radius + lift - pressed * max(0, radius - clearance));
    const z = face * (1 + .38 * side ** 2) * ((face > 0 ? front : back) + lift + .55 * flare - .010 * smoothstep(t, .1, .7));
    return { a, d, x, z, flare, color: row.color ?? shade(row.dye ? trim : main, tone), lift };
  }
  // The last turn, with the border along its lower edge.
  function details(grid) {
    // Rows over the plain cloth, then those that draw the border.
    const plain = level ? 4 : 9, rim = level ? [.03, 1] : [0, .02, .20, .22, .34, .36, 1], ofGold = level ? [1, 1] : [0, 1, 1, 0, 0, 1, 1];
    grid(level ? 34 : 88, plain + rim.length, (u, v) => {
      const { x: a, y } = rising(u), low = max(.006, y * length), wide = min(.052, .7 * low), j = round(v * (plain + rim.length)), on = j > plain;
      const d = on ? low - wide * (1 - rim[j - plain - 1]) : lerp(.002, low - wide - .001, j / plain), t = clamp(d / length, 0, 1);
      // It goes over the first of the pleats, and starts at the hem from under the border there.
      const over = a > edgeAt(0, t) - .8 ? rightOf(min(a, edgeAt(0, t)), t) : 0;
      const soft = .0035 * sin(9 * d / (low + .05) + 3 * a) * smoothstep(low, .1, .4) * smoothstep(d, .05, .15);
      return [a, d, lerp(.0005, wrapLift + over + soft, smoothstep(u, 0, .05)) - (v === 1 ? .003 : 0), on && ofGold[j - plain - 1] ? shade(trim, v === 1 ? .8 : 1) : main];
    });
  }
  return { rows, columns, point, edge: shade(main, .85), details };
}

// ---- Over the shoulder

// Where the two borders of the cloth run on the body, from behind the left shoulder
// over it, across the front to the right hip and on round the back.
const folds = 5;
function across(ctx, lie) {
  const { belt, neck, shoulder, front, back } = ctx, s = shoulder.x / .18, high = neck.y - belt, y = f => belt + f * high;
  const on = (x, h, z) => lie(new Vector3(x * s, y(h), z), 0), ahead = (x, h) => { const p = front(x * s, y(h), 0, true); return p?.z > shoulder.z ? p : on(x, h, shoulder.z + .16); };
  const behind = (x, h) => { const p = back(x * s, y(h), 0, true); return p && p.z < shoulder.z ? p : on(x, h, shoulder.z - .16); };
  const upper = [behind(.082, .86), on(.080, 1.05, shoulder.z), ahead(.078, .88), ahead(.045, .74), ahead(-.02, .64), ahead(-.085, .56), on(-.24, .46, shoulder.z + .02), behind(-.10, .22), behind(.0, .08), behind(.10, .02)];
  const under = [behind(.150, .84), on(.148, 1.02, shoulder.z), ahead(.146, .80), ahead(.150, .56), ahead(.142, .34), ahead(.126, .14), ahead(.092, -.03), on(-.24, -.10, shoulder.z + .04), behind(-.10, -.12), behind(.10, -.12)];
  // The lower border takes the way round the hip while the upper one still crosses the chest.
  return { upper: through(upper), under: through(under) };
}

// The end, taken round the back and under the right arm, and tucked in beside the pleats.
function roundTheBack(ctx, lie, row) {
  const { belt, neck, shoulder, front, back } = ctx, s = shoulder.x / .18, high = neck.y - belt, y = f => belt + f * high;
  const on = (x, h, z) => lie(new Vector3(x * s, y(h), z), 0), side = way => (x, h) => { const p = (way > 0 ? front : back)(x * s, y(h), 0, true); return p && way * (p.z - shoulder.z) > 0 ? p : on(x, h, shoulder.z + .16 * way); }, ahead = side(1), behind = side(-1);
  const upper = [row[0], behind(.040, .74), behind(-.030, .60), behind(-.095, .46), on(-.24, .34, shoulder.z + .01), ahead(-.130, .24), ahead(-.070, .12), ahead(-.040, .02)];
  const under = [row[1], behind(.120, .62), behind(.050, .40), behind(-.040, .22), on(-.24, .07, shoulder.z + .01), ahead(-.125, .05), ahead(-.080, .02), ahead(-.055, -.01)];
  return { upper: through(upper), under: through(under) };
}

// The cloth is drawn tight: it spans the hollows, and lies on what stands out, `over` it.
function drawn(ctx, lie, { cols, rows }, { upper, under }, over = () => .004) {
  const at = (i, j) => i * (rows + 1) + j, P = [];
  for (let i = 0; i <= cols; i++) for (let j = 0; j <= rows; j++) P.push(lie(upper(i / cols).lerp(under(i / cols), j / rows), over(i / cols)));
  const n = new Vector3(), foot = new Vector3();
  for (let pass = 0; pass < 14; pass++) {
    const next = P.map((p, k) => {
      const i = floor(k / (rows + 1)), j = k % (rows + 1);
      if (!i || i === cols) return p;
      const q = P[at(i - 1, j)].clone().add(P[at(i + 1, j)]).multiplyScalar(.5);
      if (j && j < rows) q.multiplyScalar(2).add(P[at(i, j - 1)]).add(P[at(i, j + 1)]).multiplyScalar(.25);
      return q.lerp(p, .35);
    });
    next.forEach((q, k) => {
      foot.copy(lie(q, 0, n));
      // Below the waist the skirt still comes over what it lies on here.
      const off = q.clone().sub(foot).dot(n), least = lerp(over(floor(k / (rows + 1)) / cols), .013, smoothstep(ctx.belt - q.y, 0, .012));
      P[k].copy(off < least || q.distanceTo(foot) > .035 ? foot.addScaledVector(n, off < least ? least : .035) : q);
    });
  }
  return { points: Float64Array.from(P.flatMap(p => p.toArray())), columns: cols + 1, rows: rows + 1 };
}

// Knife pleats across the cloth at the shoulder, which run out into soft folds.
const knife = v => { const x = v * folds, q = x - floor(min(x, folds - 1e-6)); return q < .86 ? q / .86 : (1 - q) / .14; };
const across5 = level => {
  const list = [];
  for (let k = 0; k < folds; k++) for (const q of level ? [0, .86] : [0, .3, .6, .86]) list.push((k + q) / folds);
  return [...list, 1];
};

function shawl(ctx) {
  const { grid, mesh, main, trim, level, simple, belt } = ctx, coarse = level || simple, skin = ctx.body, high = outside([mesh], onArm(.45)), hip = outside([skin], (m, i) => onArm(.45)(m, i) || skin.geometry.attributes.position.getY(i) > belt + .03);
  // The blouse ends at the waist. What lies lower is laid on the hips.
  const lie = (p, ...given) => (p.y < belt - .004 ? hip : high)(p, ...given);
  const net = drawn(ctx, lie, coarse ? { cols: 22, rows: 8 } : { cols: 34, rows: 12 }, across(ctx, lie));
  const vs = [...across5(coarse)], edge = coarse ? [.93] : [.915, .93, .945, .985];
  const list = [...new Set([...vs.filter(v => v < .9 || v === 1), ...edge])].sort((a, b) => a - b), cols = coarse ? 40 : 104, stitches = [];
  for (const v of list) for (let i = 0; i <= cols; i++) stitches.push([i / cols * (net.columns - 1), v * (net.rows - 1)]);
  const lay = onSheet({ ...net, loop: false }, stitches, .4), out = lay(new Float64Array(3 * stitches.length)), n = new Vector3(), a = new Vector3(), b = new Vector3(), P = (j, i) => new Vector3().fromArray(out, 3 * (clamp(j, 0, list.length - 1) * (cols + 1) + clamp(i, 0, cols)));
  const width = list.length - 1;
  grid(cols, width, (u, v) => {
    const i = round(u * cols), j = round(v * width), p = P(j, i), w = list[j];
    n.crossVectors(a.subVectors(P(j, i + 1), P(j, i - 1)), b.subVectors(P(j + 1, i), P(j - 1, i))).normalize();
    const off = lie(p, 0, a).sub(p).multiplyScalar(-1).dot(a);
    if (n.dot(a) < 0) n.negate();
    if (off < .0035) p.addScaledVector(a, .0035 - off);
    const pressed = 1 - smoothstep(u, .30, .62), soft = smoothstep(u, .28, .5) * (1 - smoothstep(u, .72, .95));
    let lift = .0065 * knife(w) * pressed + .0045 * soft * (.5 + .5 * sin(2 * PI * (3.2 * w + .35 * u))) + .0015;
    // Round the hip its lower part lies flat on the turn that covers the skirt.
    lift = lerp(lift, .0025, smoothstep(belt - p.y, 0, .04) * smoothstep(u, .5, .6));
    return p.addScaledVector(n, lift);
  }, (u, v) => {
    const w = list[round(v * width)], border = u < .70 && (w > .93 - 1e-6 && w < .985 || w === 1);
    return shade(border ? trim : main, (w > 0 && w < .9 && abs(w * folds - round(w * folds)) < 1e-6 ? lerp(.72, 1, smoothstep(u, .2, .6)) : 1) * (w === 1 ? .9 : 1));
  });
  if (ctx.options.end === 'waist') tucked(ctx, lie, [P(0, 0), P(list.length - 1, 0)], coarse);
  ends.set(ctx.figure, [...ends.get(ctx.figure) ?? [], { mesh, row: list.map((v, j) => ({ v, p: P(j, 0) })), main, trim, lie }]);
}

// The end where it does not hang: it lies on the back and goes with the trunk, so that
// nothing is in the way of the back of a chair.
function tucked({ grid, main, trim, belt, ...ctx }, lie, row, coarse) {
  // On the right it lies on the cloth that goes up from there.
  const net = drawn({ ...ctx, belt }, lie, coarse ? { cols: 20, rows: 6 } : { cols: 30, rows: 10 }, roundTheBack({ ...ctx, belt }, lie, row), u => lerp(.004, .015, smoothstep(u, .08, .4)));
  const vs = across5(coarse), edge = coarse ? [.93] : [.915, .93, .945, .985], list = [...new Set([...vs.filter(v => v < .9 || v === 1), ...edge])].sort((a, b) => a - b), cols = coarse ? 30 : 84, width = list.length - 1, stitches = [];
  for (const v of list) for (let i = 0; i <= cols; i++) stitches.push([i / cols * (net.columns - 1), v * (net.rows - 1)]);
  const out = onSheet({ ...net, loop: false }, stitches, .4)(new Float64Array(3 * stitches.length)), n = new Vector3(), a = new Vector3(), b = new Vector3(), P = (j, i) => new Vector3().fromArray(out, 3 * (clamp(j, 0, width) * (cols + 1) + clamp(i, 0, cols)));
  grid(cols, width, (u, v) => {
    const i = round(u * cols), j = round(v * width), p = P(j, i), w = list[j];
    n.crossVectors(a.subVectors(P(j, i + 1), P(j, i - 1)), b.subVectors(P(j + 1, i), P(j - 1, i))).normalize();
    lie(p, 0, a);
    if (n.dot(a) < 0) n.negate();
    // Its pleats open over the back and are gathered again where it is tucked in.
    const gathered = max(1 - smoothstep(u, .1, .5), .8 * smoothstep(u, .72, .95)), under = smoothstep(u, .965, 1);
    p.addScaledVector(n, .0065 * knife(w) * gathered + .004 * (1 - gathered) * (.5 + .5 * sin(2 * PI * (2.6 * w + .5 * u))) + .0015);
    return p.addScaledVector(a, -.016 * under).setY(p.y - .012 * under);
  }, (u, v) => {
    const w = list[round(v * width)], border = w > .93 - 1e-6 && w < .985 || w === 1;
    return shade(border ? trim : main, (w === 1 ? .9 : 1) * (u > .97 ? .75 : 1));
  });
}

// The blouse has its own colour.
function tint({ attributes: { color } }, from, to) {
  const light = c => .2126 * c.r + .7152 * c.g + .0722 * c.b, own = light(from) || 1, c = new Color();
  for (let i = 0; i < color.count; i++) {
    const tone = light(c.fromBufferAttribute(color, i)) / own;
    color.setXYZ(i, to.r * tone, to.g * tone, to.b * tone);
  }
}

// ---- The end that hangs down the back

const ends = new WeakMap();
// From the shoulder it falls free, its pleats opening on the way.
function* hangingEnd({ figure, own, shells, under, skirts, material, main, trim, row, lie }) {
  const { skeleton } = figure, body = posedPatch(shells[0]), rounds = bodyRounds(figure, under, body), index = name => skeleton.bones.indexOf(figure.bones[name]);
  const across = 9, first = row[0].p, last = row.at(-1).p, top = first.distanceTo(last), long = .92 * (figure.nativeHeight ?? 1.65) / 1.65, down = 24, wide = v => top + (.27 - top) * smoothstep(v, 0, .75);
  const { position } = shells[0].geometry.attributes, p = new Vector3(), q = new Vector3();
  const sheet = looseSheet({ columns: across, rows: down, apart: (i, j, i2, j2) => Math.hypot((i2 - i) / (across - 1) * .5 * (wide(j / (down - 1)) + wide(j2 / (down - 1))), (j2 - j) / (down - 1) * long), press: .7, shear: .25, stiff: .5 });
  const held = [];
  for (let i = 0; i < across; i++) for (const j of [0, 1, 2]) {
    // The row where the cloth over the shoulder ends, and the next two, on the shoulder blade.
    p.copy(first).lerp(last, i / (across - 1));
    let id = 0, least = Infinity;
    for (let k = 0; k < position.count; k++) { const d = p.distanceToSquared(q.fromBufferAttribute(position, k)); if (d < least) { least = d; id = k; } }
    held.push({ k: sheet.at(i, j), id, p: lie(p.clone().add(new Vector3(0, .012 - j * long / (down - 1), -.02)), .008 + .002 * j) });
  }
  sheet.pin(held.map(h => h.k));
  const spine = index('spine_03'), drafts = [];
  for (const level of [0, 1]) {
    const draft = clothDraft(), list = across5(level), rows = level ? 23 : 69, stitches = [];
    // A broad band of the border colour with narrow lines before it finishes the end.
    const hem = level ? [.86] : [.80, .803, .81, .813, .85, .853];
    const steps = [...Array.from({ length: rows + 1 }, (_, i) => i / rows).filter(v => !hem.some(h => abs(h - v) < .006)), ...hem].sort((x, y) => x - y);
    for (const v of steps) for (const u of list) {
      const tone = lerp(1, .8, knife(u) < .05 ? 1 - v : 0), gold = v >= (level ? .86 : .853) || !level && (v >= .803 && v <= .81) || u > .93;
      const id = draft.vertex(shade(gold ? trim : main, tone), u * wide(v) / .064, v * long / .064, [[spine, 1]]);
      stitches.push([u * (across - 1), v * (down - 1)]);
      draft.turned.push({ id, by: id, lift: -(.0065 * knife(u) * lerp(1, .9, v) + .001) });
    }
    const n = list.length;
    for (let j = 1; j < steps.length; j++) for (let i = 1; i < n; i++) {
      const a = (j - 1) * n + i - 1, b = j * n + i - 1;
      draft.index.push(a, b, a + 1, a + 1, b, b + 1);
    }
    draft.laid.push({ start: 0, lay: onSheet(sheet, stitches, .4) });
    drafts.push(draft);
    yield;
  }
  const thighs = ['l', 'r'].map(side => rounds.rods.indexOf(rounds.rod('thigh_' + side, 'calf_' + side, 1, .02)));
  const arm = [rounds.rod('upperarm_l', 'lowerarm_l'), rounds.rod('lowerarm_l', 'hand_l')].map(r => rounds.rods.indexOf(r));
  // Standing, and on a seat, where it lies on the thighs too.
  const sleeve = arm.map(n => [n, .008, .3]), [standing, seated] = [sleeve, [...sleeve, ...thighs.map(n => [n, .012])]].map(list => rounds.nearby(across * down, .012, list));
  const lowest = Object.entries({ ball: .02, calf: .05, hand: .03 }).flatMap(([name, thick]) => ['_l', '_r'].map(side => ({ bone: index(name + side), at: patternPoint(figure, name + side), thick })));
  const pelvis = index('pelvis'), o = [0, 0, 0], w = [0, 0, 0], back = new Vector3(), left = new Vector3(), dir = new Vector3(), g = new Vector3();
  const beside = max(...rounds.ovals.slice(0, 6).map(o => o.wide)) + .06;
  function settle(gravity, level = 0) {
    body.refresh();
    rounds.update();
    g.copy(gravity ?? new Vector3(0, -1, 0));
    body.follow(pelvis, 0, 0, 0, o);
    body.follow(pelvis, 0, 0, -1, w); back.set(w[0] - o[0], w[1] - o[1], w[2] - o[2]);
    body.follow(pelvis, 1, 0, 0, w); left.set(w[0] - o[0], w[1] - o[1], w[2] - o[2]);
    const P = sheet.points, pins = held.map(({ id, p }) => { body.carry(id, p.x, p.y, p.z, w, 0); return new Vector3(...w); });
    held.forEach(({ k }, n) => pins[n].toArray(P, 3 * k));
    // On a seat the end lies beside the hip: the seat is where the thighs rest. One knee
    // up is a step or somebody who kneels.
    const forth = back.clone().negate(), legs = thighs.map(n => rounds.posed(n)), sat = min(...legs.map(r => { dir.set(r[3], r[4], r[5]).normalize(); return 1 - smoothstep(dir.dot(g), .35, .75); }));
    const seat = max(...legs.map((r, n) => r[0] * g.x + r[1] * g.y + r[2] * g.z + rounds.rods[thighs[n]].ra));
    // On all fours it would reach through the floor, which is where the lowest joint rests.
    const ground = max(...lowest.map(({ bone, at, thick }) => { body.follow(bone, at.x, at.y, at.z, w); return w[0] * g.x + w[1] * g.y + w[2] * g.z + thick; }));
    back.addScaledVector(g, -back.dot(g)).normalize();
    forth.copy(back).negate();
    left.addScaledVector(g, -left.dot(g)).normalize();
    for (let i = 0; i < across; i++) {
      const start = pins[3 * i + 2];
      const x = start.clone().addScaledVector(back, .02), out = new Vector3(), spread = i / (across - 1) - .5;
      for (let j = 3; j < down; j++) {
        const gone = long / (down - 1);
        if (sat < .5 || x.dot(g) < seat - .012) x.addScaledVector(g, gone);
        else x.addScaledVector((x.x - o[0]) * left.x + (x.y - o[1]) * left.y + (x.z - o[2]) * left.z < beside - .10 * spread ? left : forth, gone);
        out.copy(x).addScaledVector(left, sat < .5 || x.dot(g) < seat - .012 ? spread * (wide(j / (down - 1)) - top) : 0).toArray(P, 3 * sheet.at(i, j));
      }
    }
    // Behind someone who stands it lies on the skirt as that hangs now.
    const skirt = skirts[level];
    if (sat <= .5) skirt.update(new Vector3(...legs[0]).lerp(dir.set(...legs[1]), .5).addScaledVector(g, -.12), left, g, back);
    const near = sat > .5 ? seated : standing;
    near.begin(P);
    const clear = (P, k, before) => {
      near.clear(P, k, before);
      if (sat <= .5) skirt.clear(P, k, .015);
      const bed = (sat > .5 ? seat : ground) - .004;
      if (P[k] * g.x + P[k + 1] * g.y + P[k + 2] * g.z <= bed) return;
      for (let c = 0; c < 3; c++) P[k + c] = before[k + c] + .15 * (P[k + c] - before[k + c]);
      const rest = P[k] * g.x + P[k + 1] * g.y + P[k + 2] * g.z - bed;
      if (rest > 0) { P[k] -= rest * g.x; P[k + 1] -= rest * g.y; P[k + 2] -= rest * g.z; }
    };
    sheet.settle(g, { clear, steps: 30, sweeps: 3, fall: .025 });
  }
  return yield* hungCloth({ figure, own, material, drafts, settle, signs: level => skirts[level].signs() });
}

// ---- The whole garment

const cloth = { color: '#8e2f4a', trim: '#c79a45', weave: 'crepe' };
const drape = skirt({
  ...cloth, cut: 'sari', length: 1.965, flare: .035, band: .022, draft: lower, loose: true,
  bodice: {
    sleeve: .72, ease: .008, neck: -.012, vee: .030, veeWidth: .085, collared: true, whole: true, reach: .4,
    decorate(ctx) {
      tint(ctx.geometry, ctx.main, new Color(ctx.options.blouse ?? '#2e4a45'));
      shawl(ctx);
    },
  },
});

const sariPiece = {
  ...drape, options: ['color', 'trim', 'blouse', 'end', 'wear'],
  install: Object.assign(function* (context) {
    const { figure, options, own } = context;
    adultsOnly(figure, 'A sari');
    if (![undefined, 'back', 'waist'].includes(options.end)) throw new RangeError("Expected 'back' or 'waist' as the end of a sari");
    const first = figure.lod.map(level => level.length), body = yield* drape.install({ ...context, options: { cut: 'straight', ...options } });
    const made = figure.lod[0].slice(first[0]).filter(m => /^Garment_(top|bottom)$/.test(m.material.name)), [{ mesh, row, main, trim, lie }] = ends.get(figure);
    ends.delete(figure);
    if (options.end === 'waist') return body;
    const skirts = figure.lod.slice(0, 2).map((level, n) => clothBehind(level.slice(first[n]).find(m => m.material.name === 'Garment_bottom')));
    const material = yield* textileInSteps('sleeves', own, !figure.atLeast('cloth', 'woven'), cloth.weave);
    const end = yield* hangingEnd({ figure, own, shells: [mesh], under: made, skirts, material, main, trim, row, lie });
    const { sleeves } = body;
    return { ...body, sleeves: {
      * hang(level) { yield* sleeves?.hang(level) ?? []; yield; end.hang(level); },
      over: level => end.hang(level),
      release(level) { end.release(level); sleeves?.release(level); },
      * ahead(level) { yield* sleeves?.ahead?.(level) ?? []; },
    } };
  }, { dye: cloth.color }),
};

export const sari = includePatterns({ sari: sariPiece });

const registered = new WeakSet();

/** Add the sari to the built-in wardrobe or one of your own. */
export function registerSari(library = standard) {
  if (registered.has(library)) return library;
  for (const [id, piece] of Object.entries(sari)) library.wardrobe.register(id, piece);
  registered.add(library);
  return library;
}
