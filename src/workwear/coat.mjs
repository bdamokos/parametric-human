// A lab coat over the clothes: notched lapels, set-in sleeves, patch pockets and
// a skirt to the knee, buttoned or worn open. The shirt beneath stays as it is.
import { Color, CylinderGeometry, MeshStandardMaterial, Quaternion } from 'three';
import { fittedPositions } from '../garment.mjs';
import { textileInSteps } from '../wardrobe/textiles.mjs';
import { clothOn, clamp, columns, hang, lerp, smooth, step, tau, tighten, vec } from './form.mjs';
import { along, curve, place, stand } from './sew.mjs';
import { button, holes, plate } from './notions.mjs';
import { spread } from './spread.mjs';

const { abs, cos, max, min, sin, PI } = Math;
const quarter = columns / 4, half = columns / 2;
const span = (n, f) => Array.from({ length: n }, (_, i) => f(i / (n - 1)));

// The wearer as far as the hem, and straight down from there: a calf that comes out
// far behind below it would draw the front out into a point beside it.
function free({ map, rows, spans, top }, waist, drop, share) {
  const out = Float32Array.from(map), first = Math.floor(waist), bends = Float32Array.from({ length: rows }, (_, v) => {
    const s = (v - top) * step, span = spans.find(({ centre, s: a, length }) => centre && s >= a && s <= a + length);
    return span ? span.way / span.pivot : 0;
  });
  // Taut round both legs, and hanging from what stands out above, as the cloth will.
  const taut = Float32Array.from(map);
  for (let v = first; v < rows; v++) {
    tighten(taut, v);
    if (v > first) for (let k = v * columns; k < (v + 1) * columns; k++) taut[k] = max(taut[k], taut[k - columns] - .15 * step);
  }
  let ends = Float32Array.from({ length: columns }, (_, u) => {
    const way = cos(u / columns * tau);
    for (let v = first, far = 0; v < rows - 1; v++) {
      const r = taut[v * columns + u], more = Math.hypot(step * (1 - bends[v] * way * r), taut[(v + 1) * columns + u] - r);
      if (far + more >= drop) return v + (drop - far) / more;
      far += more;
    }
    return rows - 1;
  });
  for (let pass = 0; pass < 24; pass++) ends = ends.map((v, u) => .5 * v + .25 * (ends[(u + 1) % columns] + ends[(u + columns - 1) % columns]));
  for (let u = 0; u < columns; u++) {
    const last = Math.floor(ends[u]), held = lerp(map[last * columns + u], map[min(last + 1, rows - 1) * columns + u], ends[u] - last);
    for (let v = last + 1; v < rows; v++) { const k = v * columns + u; out[k] = min(map[k], lerp(map[k], held, share * smooth(v, ends[u], ends[u] + 8))); }
  }
  return out;
}

export function* coat({ figure, form, work, options, own, undo }) {
  const simple = !figure.atLeast('cloth', 'woven'), color = new Color(options.color ?? '#e4e8e9'), closed = options.closed ?? true, fitted = options.cut === 'fitted';
  if (typeof closed !== 'boolean') throw new TypeError('Expected closed as true or false');
  if (![undefined, 'fitted', 'straight'].includes(options.cut)) throw new RangeError('Expected cut fitted or straight');
  const long = options.length ?? 1;
  if (!(long >= .7 && long <= 1.25)) throw new RangeError('Expected length from .7 to 1.25');
  const cloth = work.finish('cloth', yield* textileInSteps('coat', own, simple, 'poplin'), { kind: 'fabric' });
  const thread = work.finish('thread', new MeshStandardMaterial({ roughness: .85 }), { kind: 'fabric' }), hard = work.finish('buttons', new MeshStandardMaterial({ roughness: .32 }));
  const seam = color.clone().multiplyScalar(.62), pale = color.clone().multiplyScalar(.97), rim = color.clone().multiplyScalar(.5), shade = color.clone().multiplyScalar(.42), nu = 20, nv = 72, ring = 20, around = 2 * ring, rings = 46, first = 9, gorge = 16 / 27;
  const pieces = [1, -1].map(way => ({
    way, s: way > 0 ? 'l' : 'r',
    front: work.panel(cloth, nu, nv, { color, rim, size: [.27, 1.05] }), back: work.panel(cloth, nu, nv, { color, size: [.27, 1.05], edges: [0, 0, 1, 0] }),
    trims: [work.tape(thread, 40, { color: shade, thick: .0006, spans: 1 }), work.tape(thread, 40, { color: seam, thick: .0004, spans: 1 }), work.tape(thread, 12, { color: shade, thick: .0006, spans: 1 })],
    lapel: work.panel(cloth, 8, 30, { color: pale, rim, size: [.09, .3], thick: .0026 }),
    sleeve: work.sleeve(cloth, around, rings, { color, size: [.42, .62], joints: (p, i) => (i <= around ? work.weigh(p) : sleeveSkin(work, form, way, i, around, rings)) }),
    cuff: work.tape(cloth, around + 1, { color: pale, thick: .0009, spans: 2, length: .3, under: true, joints: () => [[work.number('lowerarm_' + (way > 0 ? 'l' : 'r'))], [1]] }),
    pocket: work.panel(cloth, 12, 12, { color: pale, rim, size: [.17, .19] }), hem: work.tape(thread, 26, { color: seam, thick: .0004, spans: 1 }),
    lines: [work.tape(thread, 80, { color: seam, thick: .0004, spans: 1 }), ...[0, 1, 2].map(() => work.tape(thread, 16, { color: seam, thick: .0004, spans: 1 })), work.tape(thread, 16, { color: seam, thick: .0004, spans: 1 }), work.tape(thread, 24, { color: seam, thick: .0004, spans: 1 })],
  }));
  const loop = 64, collar = work.panel(cloth, loop, 9, { color: pale, rim, size: [.5, .08], thick: .0026 });
  const collarTrims = [shade, seam].map((tone, i) => work.tape(thread, loop + 1, { color: tone, thick: i ? .0004 : .0006, spans: 1 }));
  const chestPocket = work.panel(cloth, 8, 8, { color: pale, rim, size: [.11, .13] }), chestLines = [0, 1, 2, 3].map(() => work.tape(thread, 12, { color: seam, thick: .0004, spans: 1 }));
  const pens = [['#1d3f91', -13], ['#a32020', -2]].map(([tone, x]) => work.solid(hard, [new CylinderGeometry(3, 3, 20, 12).translate(x, 8, 1), plate(2.6, 15, 1.2, { r: 1 }).translate(x, 9, 4.2)], 'spine_03', { color: new Color(tone) }));
  const count = 5, buttons = Array.from({ length: count }, () => [work.solid(hard, [button(8.6, 3)], null, { color: new Color('#bdb7a6') }), work.solid(hard, holes(8.6, 3), null, { color: new Color('#4a473f') })]);
  const backSeam = work.tape(thread, 60, { color: seam, thick: .0004, spans: 1 });
  work.lap = pieces.flatMap(({ front, pocket }) => [front, pocket]);
  yield;
  work.closes = true;
  undo.push(form.enclose(mesh => sleeved(figure, mesh)));
  let drop;
  return function* fit(_, { contact = false } = {}) {
    const { body: tube, hip, flexed, neck, at } = form, waistY = -form.local(at.spine_01).y - .01, waist = tube.level(waistY), chest = form.local(at.spine_03).y;
    const seated = smooth(flexed, .6, 1.2), thigh = at.thigh_l.distanceTo(at.calf_l), stride = smooth(abs(at.calf_l.clone().sub(at.calf_r).dot(form.front)), .08, .5) * (1 - seated);
    drop ??= (hip - waistY + thigh * 1.04 + .14) * long;
    const flute = (u, v) => {
      const a = u / columns * tau, low = smooth(v, waist + 20, waist + 90) * (1 - .75 * seated);
      return low * (.008 + .008 * sin(5 * a + .9) + .005 * sin(11 * a + 2.4)) + .0014 * smooth(v, tube.top + 12, waist) * (1 + sin(9 * a + .06 * v));
    };
    const map = yield* hang(tube, { map: seated < 1 ? free(tube, waist, drop - .04, 1 - seated) : tube.map, ease: fitted ? .008 : .011, fall: lerp(fitted ? .3 : .1, .4, seated), soft: 9 + 9 * stride, lift: flute, cinch: form.belted }), skin = yield* clothOn(tube, map), out = [0, 0, 0], p = vec(), q = vec();
    const locate = c => { form.world(...c, p); tube.locate(p.x, p.y, p.z, false, out); return [out[0] > half ? out[0] - columns : out[0], out[1]]; };
    const onto = (target, u) => u - columns * Math.round((u - target) / columns);
    const run = (list, h, lift) => along(skin, list, h, lift);
    // The front edge: how far each side lies from the middle, over the length.
    const buttonRow = locate([0, chest - .035, .14])[1], last = skin.below(0, waist, .24);
    const edge = (way, v) => {
      const down = clamp((v - buttonRow) / (tube.row(hip + .3) - buttonRow), 0, 1.3);
      // Keep a thumb from curling under the turned edge of an open front
      // as the hand settles. The extra allowance is only for contact.
      if (!closed) return way * (lerp(.032, .075 + .03 * stride - .02 * seated, down) - (contact ? .008 : 0));
      return -way * .019 + way * smooth(v, last, last + 40) * (.012 + .05 * stride + .03 * seated);
    };
    const tipOf = {};
    // The hem runs level round the skirt, however the legs are held.
    let hems = Float32Array.from({ length: columns }, (_, u) => skin.below(u, waist, drop));
    // Sat upon, it ends short of the knees behind.
    const knees = tube.row(tube.spans.at(-2).s) - 14;
    if (seated) hems = hems.map((v, u) => lerp(v, min(v, knees), seated * smooth(-cos(u / columns * tau), -.3, .1)));
    for (let pass = 0; pass < 24 + 40 * seated; pass++) hems = hems.map((v, u) => .5 * v + .25 * (hems[(u + 1) % columns] + hems[(u + columns - 1) % columns]));
    const hem = u => { const w = (u % columns + columns) % columns, i = Math.floor(w); return lerp(hems[i], hems[(i + 1) % columns], w - i); };
    const necks = {};
    for (const { way, s, front, back, lapel, sleeve, cuff, pocket, lines, trims, hem: hemline } of pieces) {
      const tip = tipOf[s] = form.local(at['upperarm_' + s]), side = way * quarter, x = way * tip.x;
      // The neck is off the middle when the trunk leans over one hip.
      const lean = way * neck.x, collarX = min(.077, .45 * (x - lean));
      // Along the shoulder line, over a distance from the neck.
      const seamAt = d => { let best = 0, gap = 9; for (let v = 0; v < tube.top + 8; v += .5) { const c = form.local(skin.point(side, v, q)); if (abs(way * c.x - lean - d) < gap) { gap = abs(way * c.x - lean - d); best = v; } } return best; };
      const inner = seamAt(collarX), high = form.local(skin.point(side, inner, q)).clone();
      // The chest turns on the hips, and the foot of the armhole goes along with the shoulder ahead.
      const ahead = max(0, .5 * (tip.z - form.local(at['upperarm_' + (way > 0 ? 'r' : 'l')]).z) - .015);
      const up = form.raised[s], armhole = behind => span(9, t => {
        const a = t * PI, bow = sin(a);
        return [way * (lerp(x - lerp(.024, .004, up), x + .002, t) - .013 * bow), tip.y - .036 - lerp(.1, .088, up) * cos(a), lerp(tip.z, ahead, t) + bow * (behind ? -.074 : .066)];
      });
      // Cloth that stands far out over a shoulder would carry a point outwards, so
      // aim again until it lies as far to the side as it should.
      const inward = (c, spare = 0) => {
        const aim = [...c], x0 = way * c[0] + spare;
        let spot = locate(aim);
        for (let pass = 0; pass < 6; pass++) {
          const at = form.local(skin.point(...spot, q)), far = way * at.x - x0;
          if (far < .002) break;
          aim[0] -= way * .5 * min(far, .03);
          aim[1] -= .5 * clamp(at.y - c[1], -.02, .02);
          spot = locate(aim);
        }
        return [onto(side, spot[0]), spot[1]];
      };
      const even = (list, passes = 6) => {
        for (let pass = 0; pass < passes; pass++) for (let i = 1; i < list.length - 1; i++) for (const k of [0, 1]) list[i][k] = .25 * list[i - 1][k] + .5 * list[i][k] + .25 * list[i + 1][k];
        return list;
      };
      // Beneath a shoulder that rolls forward the trunk is wider than the cut, and
      // the aim slides round to the chest. The back stays at the side there, with
      // the place under the arm that both halves share.
      const holeLine = behind => {
        const line = even(curve(armhole(behind), 28).map((c, i) => {
          const [u, v] = locate(c), first = [onto(side, u), v], spot = inward(c), slid = smooth(skin.point(...spot, p).distanceTo(skin.point(...first, q)), .06, .09) * (behind ? 1 : 1 - smooth(i / 27, 0, .25));
          return spot.map((a, k) => lerp(a, first[k], slid));
        }));
        if (!behind || !ahead) return line;
        // On a turned chest it comes round the arm in a sharp bend, where the back would fold.
        const soft = even(line.map(c => [...c]), 24), share = smooth(ahead, 0, .02);
        return line.map((c, i) => c.map((a, k) => lerp(a, soft[i][k], share)));
      };
      yield;
      // The body and the sleeve share the points of the armhole, a row of the
      // panels each, so that neither can part from the other. They lie evenly
      // along the cloth.
      const [holeFront, holeBack] = [false, true].map(behind => {
        const list = holeLine(behind), far = [0];
        list.forEach(([u, v], i) => { skin.point(u, v, p); if (i) far.push(far[i - 1] + p.distanceTo(q)); q.copy(p); });
        let i = 0;
        return span(ring + 1, t => { const d = t * far.at(-1); while (i < list.length - 2 && far[i + 1] < d) i++; return list[i].map((a, k) => lerp(a, list[i + 1][k], (d - far[i]) / (far[i + 1] - far[i] || 1))); });
      });
      // The front follows the roll of the lapel from the top button to the neck.
      const start = skin.beside(0, buttonRow, edge(way, buttonRow)), from = form.local(skin.point(start, buttonRow, q));
      // It bows outwards as far as leaves room for the lapel before the armhole,
      // and keeps to the chest beside a shoulder that rolls forward.
      const spare = clamp(x - .102 - (lean + collarX) * 2 / 3, 0, .048) * (1 - smooth(tip.z, .06, .13));
      const roll = even(span(28, t => {
        if (!t) return [start, buttonRow];
        return inward([lerp(from.x, neck.x + way * collarX, t), lerp(from.y, high.y, t), lerp(from.z + .02, high.z, t)], spare * sin(PI * t ** 1.5));
      }));
      const nape = span(28, t => {
        const a = t * PI / 2, [u, v] = locate([neck.x + way * collarX * sin(a), lerp(neck.y + .016, high.y, 1 - cos(a)), lerp(neck.z - .062, high.z, t ** 2)]);
        return [onto(side, u), v];
      });
      necks[s] = { roll, nape };
      const read = (list, t) => { const y = clamp(t, 0, 1) * (list.length - 1), i = min(list.length - 2, Math.floor(y)); return [0, 1].map(k => lerp(list[i][k], list[i + 1][k], y - i)); };
      const knee = 1 - ring / nv, middle = v => skin.beside(0, clamp(v, 0, tube.rows - 1), edge(way, v));
      const half1 = (line, hole, centre) => (s1, t) => {
        // t runs up from the hem.
        const low = t < knee, k = low ? t / knee : (t - knee) / (1 - knee), [ub, vb] = low ? [side + (hole[0][0] - side) * smooth(k, .5, 1), hole[0][1]] : read(hole, k);
        if (!low) { const [ua, va] = read(line, k); return [lerp(ua, ub, s1), lerp(va, vb, s1)]; }
        const va = line[0][1], v1 = lerp(va, vb, s1);
        let u = lerp(line[0][0], ub, s1), v = v1;
        for (let pass = 0; pass < 2; pass++) { v = lerp(hem(u), v1, k); u = lerp(centre(v), ub, s1); }
        return [u, v];
      };
      const over = closed && way > 0 ? .0036 : .0014, spotF = half1(roll, holeFront, middle);
      const cloth1 = (spot, base, s1, t, a, b) => { const [u, v] = spot(s1, 1 - t); place(skin, u, v, base, a, b); };
      front.lay((s1, t, a, b) => cloth1(spotF, lerp(over, .0014, smooth(s1, .15, .5)) + (closed ? 0 : .008 * (1 - smooth(s1, 0, .35)) * smooth(t, .3, .6)), s1, t, a, b));
      yield;
      // The rows of the back run level from the armhole to the seam, and up it to
      // the neck, so that they never cross.
      const spotB = spread(half1([...span(28, t => [way * half, lerp(holeBack[0][1], nape[0][1], t)]).slice(0, -1), ...nape], holeBack, () => way * half), nu, nv, ring + 14);
      back.lay((s1, t, a, b) => cloth1(spotB, .0014, s1, t, a, b));
      // The lapel rolls out from the front edge and lies back on the chest.
      yield;
      const fold = along(skin, roll, 1), notch = gorge * 27;
      // At its foot the lapel of the front beneath goes in under the one on top.
      const upper = closed && way < 0 && necks.l?.roll;
      const beneath = a => {
        const [u, v] = tube.locate(a.x, a.y, a.z, false, [0, 0, 0]), k = upper.findIndex(place => place[1] <= v);
        if (k < 0) return 0;
        const [p0, p1] = [upper[max(0, k - 1)], upper[k]], rim = lerp(p0[0], p1[0], clamp((p0[1] - v) / max(1e-6, p0[1] - p1[1]), 0, 1));
        return smooth(u - columns * Math.round((u - rim) / columns) - rim, -1, .6);
      };
      const turnover = (s1, t, a, b) => {
        const k = (1 - t) * (1 - .1 * s1) * notch, i = min(26, Math.floor(k)), w = .074 * smooth((1 - t) + .04, 0, .95) ** .8 * s1;
        const lift = over + .0014 + .007 * sin(PI * min(1, .12 + s1 * 1.1)) * (1 - .5 * s1);
        fold[i].cross(way * w, a, b);
        fold[i + 1].cross(way * w, p, q);
        a.lerp(p, k - i);
        b.lerp(q, k - i).normalize();
        a.addScaledVector(b, upper ? lerp(lift, .0006, beneath(a)) : lift);
      };
      lapel.lay(turnover);
      trims[0].lay(trace(40, t => [1.015, lerp(.99, 0, t)], turnover, .0011, -.0009));
      trims[1].lay(trace(40, t => [1 - lerp(.4, .07, smooth(t, 0, .3)), lerp(.9, .03, t)], turnover, .0006, .0002));
      trims[2].lay(trace(12, t => [lerp(.45, 1, t), -.003], turnover, .0011, -.0009));
      // Set-in sleeve: from the armhole over the shoulder into rings round the arm.
      yield;
      const arm = yield* form.arm(s), wrap = yield* clothOn(arm, yield* hang(arm, { ease: .006, fall: .3, soft: 6, close: false, lift: (u, v) => {
        const bend = arm.spans[1]?.s ?? .25, near = Math.exp(-((((v - arm.top) * step - bend - .02) / .07) ** 2)), f = cos(u / columns * tau);
        // Pressed cotton breaks into narrow ridges, and hangs flat between them.
        const crease = x => (.5 + .5 * sin(x)) ** 3;
        return .013 * crease((v - arm.top) * .5 + 1.6 * f + way) * near * (.45 + .55 * max(0, f)) + .006 * crease(.16 * v + u / columns * tau) * (1 - near);
      } }));
      const start3 = [...holeFront.slice(0, -1), ...holeBack.toReversed().slice(0, -1)].map(([u, v]) => place(skin, u, v, .0014, vec(), q));
      // Swing the armhole round to face along the arm to find which part of the
      // ring each of its points runs to.
      const axis = at['lowerarm_' + s].clone().sub(at['upperarm_' + s]).normalize(), outward = tube.left.clone().multiplyScalar(way), swing = new Quaternion().setFromUnitVectors(outward, axis);
      const heart = start3.reduce((sum, c) => sum.add(c), vec()).divideScalar(around), spots = start3.map(c => { const d = c.clone().sub(heart).applyQuaternion(swing); return [Math.atan2(d.dot(arm.left), d.dot(arm.front)) / tau * columns]; });
      const turned = [1, -1].map(dir => { let cx = 0, cy = 0; spots.forEach(([u], i) => { const a = (u / columns - dir * i / around) * tau; cx += cos(a); cy += sin(a); }); return { dir, sure: Math.hypot(cx, cy), a: Math.atan2(cy, cx) / tau * columns }; }).sort((a, b) => b.sure - a.sure)[0];
      const column = i => turned.a + turned.dir * i / around * columns, ringRow = arm.row(.085), end = arm.rows - 1 - .02 / step - 1.5;
      const a0 = vec(), a1 = vec(), t0 = vec(), plain = vec(), n1 = vec(), spot = [0, 0, 0], foot = vec(), ray = vec();
      // Stay outside the sleeve beneath.
      const over1 = (target, t) => {
        arm.locate(target.x, target.y, target.z, false, spot);
        const cell = min(arm.rows - 1, max(0, Math.round(spot[1]))) * columns + Math.round(spot[0]) % columns, need = max(arm.map[cell] + .006 - spot[2], (arm.shoulder[cell] + .005 - spot[2]) * (1 - smooth(t, .4, .95)));
        if (need > 0) { arm.ray(spot[0], spot[1], foot, ray); target.addScaledVector(ray, min(need, .06) * smooth(t, 0, .12)); }
        return target;
      };
      const point = (i, j, target) => {
        if (j >= first) return wrap.point(column(i), lerp(ringRow, end, (j - first) / (rings - first)), target);
        a0.copy(start3[i]);
        wrap.point(column(i), ringRow, a1);
        const t = j / first, d = a0.distanceTo(a1), h = t * t * (3 - 2 * t);
        t0.copy(outward).multiplyScalar(.75).addScaledVector(axis, .65).normalize().multiplyScalar(d * 1.1);
        n1.copy(axis).multiplyScalar(d);
        target.copy(a0).multiplyScalar(1 - h).addScaledVector(a1, h).addScaledVector(t0, t * (1 - t) ** 2).addScaledVector(n1, -t * t * (1 - t));
        plain.copy(target);
        return over1(target, t);
      };
      // Near the seam a hanging sleeve comes out of the bodice, not through it:
      // what lies inside is moved out, and the cloth round it evened again.
      yield;
      const near = [], loose = new Float32Array(around * (first + 1)), reach = new Float32Array(around * (first + 1));
      const out1 = (c, k, set) => {
        tube.locate(c.x, c.y, c.z, false, spot);
        const deep = skin.radius(spot[0], spot[1]) + .0045 - spot[2];
        if (deep <= 0) return;
        if (set) loose[k] = reach[k] * smooth(deep, .16, .09);
        tube.ray(spot[0], spot[1], foot, ray);
        c.addScaledVector(ray, deep * loose[k] * (1 - smooth(Math.floor(k / around) / first, .75, 1)));
      };
      const bare = [];
      for (let j = 0; j <= first; j++) for (let i = 0; i < around; i++) { near.push(point(i, j, plain.clone())); bare.push((j < first ? plain : near.at(-1)).clone()); }
      const beside = k => { const j = Math.floor(k / around), i = k % around; return [j * around + (i + 1) % around, j * around + (i + around - 1) % around, k + around, k - around]; };
      // Beneath the back of a turned chest the cloth goes round the arm evenly, or
      // what goes furthest would stand up as a point.
      if (ahead) {
        let out = near.map((c, k) => c.clone().sub(bare[k]));
        for (let pass = 0; pass < 6; pass++) out = out.map((d, k) => k < around || k >= first * around ? d : beside(k).reduce((sum, n) => sum.addScaledVector(out[n], .125), d.clone().multiplyScalar(.5)));
        near.forEach((c, k) => c.lerp(bare[k].add(out[k]), smooth(ahead, 0, .02)));
      }
      near.forEach((c, k) => {
        // Past the armhole there is no bodice to come out of.
        const q = form.local(c);
        reach[k] = smooth(tip.y - q.y, .055, .09) * smooth(way * q.x - x, .02, 0) * (1 - smooth(up, .6, 1));
        if (k >= around) out1(c, k, true);
      });
      for (let pass = 0; pass < 3; pass++) { const from = loose.slice(); for (let k = around; k < first * around; k++) loose[k] = max(from[k], reach[k] * .8 * max(...beside(k).map(n => from[n]))); }
      for (let pass = 0; pass < 14; pass++) for (let k = around; k < first * around; k++) {
        const give = max(.6 * loose[k], pass > 8 ? .4 * (1 - up) : 0);
        if (give < .02) continue;
        ray.set(0, 0, 0);
        for (const n of beside(k)) ray.addScaledVector(near[n], .25);
        near[k].lerp(ray, give);
        over1(near[k], Math.floor(k / around) / first);
        out1(near[k], k);
      }
      yield;
      const place1 = (i, j, target) => (j <= first ? target.copy(near[j * around + i]) : point(i, j, target));
      sleeve.lay(place1, (j, target) => { target.set(0, 0, 0); for (let i = 0; i < around; i += 4) target.add(place1(i, j, foot)); target.multiplyScalar(4 / around); });
      // Cloth that lies against the bodice there is lit as the bodice is.
      near.forEach((c, k) => {
        if (loose[k] < .02) return;
        tube.locate(c.x, c.y, c.z, false, spot);
        const flat = min(1, 2 * loose[k]) * (1 - smooth(spot[2] - skin.radius(spot[0], spot[1]), .006, .02)), j = Math.floor(k / around), i = k % around;
        if (flat) for (const at of i ? [i] : [0, around]) ray.fromArray(sleeve.n, 3 * (j * (around + 1) + at)).lerp(skin.normal(spot[0], spot[1], foot), flat).normalize().toArray(sleeve.n, 3 * (j * (around + 1) + at));
      });
      cuff.lay(along(wrap, span(around + 1, t => [column(t * around), end - 1.8]), .013, 0));
      yield;
      // Pockets, buttons and stitching.
      const pocketTop = skin.below(way * 24, waist, .075), pocketLow = skin.below(way * 24, pocketTop, .19), from1 = max(.062, way * edge(way, pocketLow) + .024);
      const hold = (s1, t) => [skin.beside(0, pocketTop, way * (from1 + .168 * s1)), lerp(pocketTop, pocketLow, t)];
      pocket.lay((s1, t, a, b) => { const c = min(1, 6 * min(s1, 1 - s1)); place(skin, ...hold(s1, t), .003 + (t < .05 ? .0035 : .003 * (1 - t)) * c, a, b); });
      hemline.lay(run(span(26, t => hold(t, .13)), .0005, .0062));
      lines[0].lay(run(span(80, t => { const v = lerp(buttonRow + 2, hem(middle(buttonRow + 40)) - 2, t); return [skin.beside(0, clamp(v, 0, tube.rows - 1), edge(way, v) + way * .007), v]; }), .0004, over + .0004 + (closed ? 0 : .004)));
      [t => hold(.03, lerp(.02, .97, t)), t => hold(lerp(.03, .97, t), .97), t => hold(.97, lerp(.97, .02, t))].forEach((f, i) => lines[1 + i].lay(run(span(16, f), .0004, .0034)));
      lines[4].lay(run(span(16, t => { const [u, v] = lerpAt(inner, holeFront.at(-1)[1], side, t); return [u, v]; }), .0004, .0016));
      lines[5].lay(run(span(24, t => { const u = lerp(middle(hem(way * 10)), side, t); return [u, hem(u) - 2.6]; }), .0004, over + .0002));
    }
    yield;
    // One collar from notch to notch, standing up behind and turned down.
    const { l, r } = necks, k0 = Math.round(gorge * 27), line = [...l.roll.slice(k0, -1), ...l.nape.toReversed().slice(0, -1), ...r.nape.map(([u, v]) => [u + columns, v]).slice(0, -1), ...r.roll.slice(k0).toReversed().map(([u, v]) => [u + columns, v])];
    const smoothLine = curve(line.filter((_, i) => i % 3 === 0 || i === line.length - 1), loop + 1), path = along(skin, smoothLine, 1);
    // It is turned down a step at a time, each laid on the cloth. The columns run
    // together at the neck, where one long step would throw its edge aside.
    const pace = .0125, turns = path.map(({ across }, i) => { const sum = vec(); for (let k = -3; k <= 3; k++) sum.addScaledVector((path[i + k] ?? path[i]).across, 4 - abs(k)); return sum.normalize().lerp(across, smooth(abs(i / loop - .5), .3, .5)); });
    const ways = path.map(({ p: c }, i) => {
      const list = [smoothLine[i]], at = c.clone();
      for (let k = 0; k < 4; k++) {
        const [u, v] = list[k], n = skin.normal(u, v, q), d = turns[i].clone().addScaledVector(n, -n.dot(turns[i])).setLength(pace);
        tube.locate(...at.add(d).toArray(), false, out);
        list.push([onto(u, out[0]), out[1]]);
        skin.point(...list[k + 1], at);
      }
      return list;
    });
    const over = (i, x, lift, a, b) => { const k = clamp(Math.floor(x / pace), 0, 3), t = x / pace - k, [c, d] = [ways[i][k], ways[i][k + 1]]; place(skin, lerp(c[0], d[0], t), lerp(c[1], d[1], t), lift, a, b); };
    const profile = [[0, 0], [-.003, .007], [-.0025, .0135], [.0015, .016], [.008, .0142], [.018, .0102], [.028, .0074], [.037, .0058], [.043, .005], [.046, .0048]];
    const folded = (i, j, a, b) => {
      const s1 = i / loop, ends = smooth(min(s1, 1 - s1), 0, .22), [x, lift] = profile[j];
      over(i, x * lerp(.78, 1.06, ends), .0014 + lift * lerp(.42, 1, ends), a, b);
      const [x0, y0] = profile[max(0, j - 1)], [x1, y1] = profile[min(9, j + 1)], d = Math.hypot(x1 - x0, y1 - y0);
      // Lean the normal with the roll of the collar.
      b.multiplyScalar((x1 - x0) / d).addScaledVector(path[i].across, -(y1 - y0) / d).normalize();
    };
    // Ribs and seams beneath do not show through its two layers. On top of the
    // shoulders the fold lies lower, or it would stand up there beside the neck.
    const level = path.map(({ out }, i) => smooth(out.dot(tube.up), .3, .8) * smooth(min(i, loop - i) / loop, .12, .2)), low = level.map((_, i) => span(11, t => level[clamp(i + Math.round(10 * t) - 5, 0, loop)] / 11).reduce((sum, x) => sum + x));
    const flat = Array.from({ length: loop + 1 }, (_, i) => profile.map(([, lift], j) => { const a = vec(), b = vec(); folded(i, j, a, b); return [a.addScaledVector(path[i].out, -low[i] * max(0, lift - .006)), b]; }));
    let shape = flat;
    for (let pass = 0; pass < 8; pass++) shape = shape.map((list, i) => (i && i < loop ? list.map((pair, j) => {
      const [c, n] = pair.map((d, k) => d.clone().multiplyScalar(2).add(shape[i - 1][j][k]).add(shape[i + 1][j][k]).multiplyScalar(.25)), [c0, n0] = flat[i][j];
      return [c.addScaledVector(n0, max(0, p.copy(c0).sub(c).dot(n0))), n];
    }) : list.map(pair => pair.map(d => d.clone()))));
    for (const list of shape) for (const [, b] of list) b.normalize();
    const turned = (s1, t, a, b) => { const [c, n] = shape[Math.round(s1 * loop)][Math.round(clamp(t, 0, 1) * 9)]; a.copy(c); b.copy(n); };
    collar.lay(turned);
    collarTrims.forEach((piece, i) => piece.lay(trace(loop + 1, t => [t, i ? 8 / 9 : 1], turned, i ? .0006 : .0011, i ? .0002 : -.0012)));
    yield;
    const pocketAt = (s1, t) => { const v0 = locate([.09, chest + .035, .12])[1], v = lerp(v0, v0 + .125 / step, t); return [skin.beside(0, v0, lerp(.082, .186, s1)), v]; };
    chestPocket.lay((s1, t, a, b) => { place(skin, ...pocketAt(s1, t), .003 + (.0015 + .0055 * Math.exp(-(((s1 - .33) / .2) ** 2))) * (1 - t) ** 2 * min(1, 5 * min(s1, 1 - s1)), a, b); });
    [t => pocketAt(t, .16), t => pocketAt(.04, t), t => pocketAt(lerp(.04, .96, t), .97), t => pocketAt(.96, t)].forEach((f, i) => chestLines[i].lay(run(span(12, f), .0004, i ? .0036 : .0056)));
    const pen = stand(skin, ...pocketAt(.4, .0), .0025);
    for (const piece of pens) piece.lay(pen);
    buttons.forEach((pair, i) => {
      const v = lerp(buttonRow + 1.5, last, i / (count - 1)), u = closed ? 0 : skin.beside(0, v, edge(-1, v) - .02), m = stand(skin, u, v, closed ? .0036 : .0085);
      for (const piece of pair) piece.lay(m);
    });
    backSeam.lay(run(span(60, t => [lerp(l.nape[0][0], half, min(1, 4 * t)), lerp(l.nape[0][1] + 7, hem(half) - 1, t)]), .0004, .0016));
    yield;
    // What goes on next lies on the coat, and on its lapels and collar.
    const top = new Float32Array(columns).fill(tube.rows);
    for (const way of ['l', 'r']) for (const list of [necks[way].roll, necks[way].nape]) for (let i = 1; i < list.length; i++) for (let u = Math.ceil(min(list[i - 1][0], list[i][0])); u <= max(list[i - 1][0], list[i][0]); u++) {
      const d = list[i][0] - list[i - 1][0] || 1, v = lerp(list[i - 1][1], list[i][1], clamp((u - list[i - 1][0]) / d, 0, 1)), c = (u % columns + columns) % columns;
      top[c] = min(top[c], v);
    }
    form.cover({ map }, (u, v) => v >= top[u] - 2, (u, v) => lerp(lerp(.012, .0015, smooth(-cos(u / columns * tau), -.8, -.4)), .0045, smooth(v - top[u], 3, 9)));
    // Half the way from the fold of the collar to its edge, from the notch on one
    // side at 0 round to the other at 1.
    const beneath = t => { const s1 = Math.round(t * loop), a = vec(); path[s1].cross(.024 * lerp(.78, 1.06, smooth(min(t, 1 - t), 0, .22)), a, q); return a; };
    form.collared = { skin, beneath, notch: [path[0], path[loop]].map(({ p, along }, i) => [p, along.clone().multiplyScalar(1 - 2 * i)]) };
  };
}
const lerpAt = (v0, v1, side, t) => [side, lerp(v0, v1, t)];

// A thread on a folded part: the frames of a tape along a line of its places.
function trace(count, line, spot, half, lift) {
  const out = vec(), points = [], normals = [];
  for (let i = 0; i < count; i++) {
    const p = vec();
    spot(...line(i / (count - 1)), p, out);
    points.push(p.addScaledVector(out, lift));
    normals.push(out.clone());
  }
  return points.map((p, i) => ({ p, half, out: normals[i], across: points[min(count - 1, i + 1)].clone().sub(points[max(0, i - 1)]).cross(normals[i]).normalize() }));
}

// The joints of a sleeve ring: from the shoulder along the arm.
function sleeveSkin(work, form, way, i, around, rings) {
  const s = way > 0 ? 'l' : 'r', j = Math.floor(i / (around + 1)), t = j / rings, elbow = smooth(t, .42, .68);
  if (t < .16) { const k = smooth(t, 0, .16); return [[work.number('clavicle_' + s), work.number('upperarm_' + s)], [1 - k, k]]; }
  return [[work.number('upperarm_' + s), work.number('lowerarm_' + s)], [1 - elbow, elbow]];
}

// Whether a point of a shirt lies in the sleeves of the coat, wherever the arms
// go: from the armhole to a hand's breadth above the wrist.
function sleeved({ skeleton, bones }, mesh) {
  const points = fittedPositions(mesh), rest = name => vec().setFromMatrixPosition(skeleton.boneInverses[skeleton.bones.indexOf(bones[name])].clone().invert()), p = vec(), d = vec();
  const arms = ['l', 'r'].map(s => ['upperarm_', 'lowerarm_', 'hand_'].map(name => rest(name + s)));
  return i => {
    p.fromArray(points, 3 * i);
    const [a, b, c] = arms[+(p.x < 0)], x = abs(p.x) - abs(a.x);
    if (x < -.05) return false;
    if (p.distanceTo(a) < .15) return true;
    if (x < .01) return false;
    d.subVectors(c, b);
    return p.clone().sub(b).dot(d) / d.lengthSq() < .72;
  };
}
