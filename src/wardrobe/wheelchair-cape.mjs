// A cape for a person who sits: long in front, so that it goes over the lap and the
// knees, and cut short at the sides and the back, clear of the wheels and of the seat.
// It goes on from the front or over the head, without an arm through a sleeve, and
// closes with magnets under a flap. docs/world-dress.md tells where the cut comes from.
import { Color, MathUtils, Vector3 } from 'three';
import { library as standard } from '../library/default.mjs';
import { bodyRounds, patternPoint } from '../shared/body-rounds.mjs';
import { adultsOnly } from '../shared/grown.mjs';
import { looseSheet, onSheet } from '../shared/loose-sheet.mjs';
import { namePattern } from '../shared/pattern-selection.mjs';
import { shade } from './coat-details.mjs';
import { clothDraft, hungCloth } from './hung-cloth.mjs';
import { girdle, onArm, outside } from './lie-on.mjs';
import { posedPatch } from './posed-patch.mjs';
import { textileInSteps } from './textiles.mjs';

const { abs, cos, floor, hypot, max, min, PI, sin } = Math, { lerp, smoothstep } = MathUtils;
const cloth = { color: '#4a5a4f', trim: '#c4c9cc', weave: 'melton' };
const around = 36, down = 16, collar = .042, thick = .0035;
const angleOf = j => 2 * PI * j / around;

// From the neck to the hem, for a height of 1.65 m: 40 inches in front, 25 at the back.
const drop = a => lerp(lerp(.60, .63, smoothstep(-cos(a), .1, .8)), 1.0, smoothstep(cos(a), .02, .62));

function* drape({ figure, own, main, trim, material }) {
  const tall = (figure.nativeHeight ?? 1.65) / 1.65, { skeleton } = figure, index = name => skeleton.bones.indexOf(figure.bones[name]);
  const worn = figure.lod[0].filter(m => /^Garment_(top|bottom|sleeves)$/.test(m.material.name)), top = worn.find(m => m.material.name === 'Garment_top') ?? figure.lod[0].find(m => m.material.name === 'Human_skin');
  const body = posedPatch(top), rounds = bodyRounds(figure, worn.length ? worn : [top], body), neck = patternPoint(figure, 'neck_01'), shoulder = patternPoint(figure, 'upperarm_l');
  const { position } = top.geometry.attributes, points = [], low = onArm(.45), p = new Vector3(), q = new Vector3();
  for (const mesh of new Set([...worn, figure.lod[0].find(m => m.material.name === 'Human_skin')])) for (let i = 0, { position } = mesh.geometry.attributes; i < position.count; i++) if (!low(mesh, i)) points.push(new Vector3().fromBufferAttribute(position, i));
  const ring = girdle(points, neck, neck.y + .035 * tall, neck.y + .065 * tall), lie = outside([top]);
  const length = Array.from({ length: around }, (_, j) => tall * drop(angleOf(j))), way = (i, j) => i ? (i - 1) / (down - 2) * length[(j + around) % around] : -collar;
  // The part on the shoulders is cut to them and goes with them. From there it hangs.
  const yoke = j => lerp(.085, shoulder.x - neck.x - .05, sin(angleOf(j)) ** 2);
  const cut = [], held = [], out = Array.from({ length: around }, (_, j) => new Vector3(sin(angleOf(j)), 0, cos(angleOf(j))));
  // The foot of the collar runs round evenly, whatever collar is worn below.
  let feet = out.map((e, j) => { const r = ring(angleOf(j)) + .010; return lie(new Vector3(neck.x + r * e.x, neck.y + .03 * tall, neck.z + r * e.z), .008); });
  for (let pass = 0; pass < 10; pass++) feet = feet.map((p, j) => p.clone().multiplyScalar(2).add(feet[(j + 1) % around]).add(feet[(j + around - 1) % around]).multiplyScalar(.25));
  for (let j = 0; j < around; j++) {
    const e = out[j], throat = smoothstep(cos(angleOf(j)), .3, .9), base = feet[j].addScaledVector(e, .008 + .004 * throat), column = [base.clone().addScaledVector(e, .006).add(new Vector3(0, collar, 0)), base];
    for (let i = 2; i < down; i++) {
      const s = way(i, j);
      if (s > yoke(j) && i > 2) break;
      const last = column.at(-1), step = way(i, j) - way(i - 1, j);
      column.push(lie(last.clone().addScaledVector(e, .9 * step).add(new Vector3(0, -.45 * step, 0)), lerp(.015 + .007 * min(1, s / .1), .010 + .008 * max(0, 1 - s / .05), sin(angleOf(j)) ** 6) + .010 * throat * max(0, 1 - s / .12)));
    }
    cut.push(column);
  }
  const gap = (i, j) => { const row = k => cut[(k + around) % around], r = min(i, row(j).length - 1, row(j + 1).length - 1); return row(j)[r].distanceTo(row(j + 1)[r]); };
  // Below the shoulders the pieces widen.
  const wide = (i, j) => { const k = (j + around) % around, r = min(cut[k].length, cut[(k + 1) % around].length) - 1; return gap(i, k) + 3.3 / around * max(0, way(i, k) - way(r, k) - .04); };
  const sheet = looseSheet({ columns: down, rows: around, loop: true, press: .3, shear: .2, stiff: .5, apart(i, j, i2, j2) {
    const step = Math.sign(j2 - j), m = (i + i2) >> 1;
    let across = 0;
    for (let k = j; k !== j2; k += step) across += wide(m, step > 0 ? k : k - 1);
    return hypot(across, way(i2, j2) - way(i, j));
  } });
  cut.forEach((column, j) => column.forEach((at, i) => {
    let id = 0, near = Infinity;
    const from = i ? at : column[1];
    for (let k = 0; k < position.count; k++) { const d = from.distanceToSquared(q.fromBufferAttribute(position, k)); if (d < near) { near = d; id = k; } }
    held.push({ k: sheet.at(i, j), id, p: at });
  }));
  sheet.pin(held.map(h => h.k));
  yield;

  const spine = index('spine_03'), drafts = [], next = [];
  for (const level of [0, 1]) {
    const draft = clothDraft(), many = level ? 66 : 132, rows = level ? 24 : 54, stitches = [], band = [.045, .060].map(d => 1 - d);
    const first = 1 / (down - 1), steps = [...new Set([0, .004, .5 * first, first, ...Array.from({ length: rows }, (_, i) => lerp(first, 1, (i + 1) / rows)).filter(v => !band.some(b => abs(b - v) < .006)),
      ...band.flatMap(b => [b, b + .001])])].sort((x, y) => x - y);
    // Both free edges are turned in: the top of the collar and the hem.
    const lines = [{ v: .012, inside: .004, tone: .7 }, ...steps.map(v => ({ v, tone: v === 0 ? .85 : 1 })), { v: .9965, inside: .004, tone: .62 }];
    for (const { v, inside, tone } of lines) for (let k = 0; k <= many; k++) {
      const taped = v > band[1] && v <= band[0] + .0005, near = lerp(1, .8, smoothstep(first * 1.35, 0, .02) * MathUtils.clamp(1 - abs(v - first) / .012, 0, 1));
      const id = draft.vertex(shade(taped ? trim : main, tone * near), k / many * 22, v * 1.0 / .064, [[spine, 1]]);
      stitches.push([v * (down - 1), k / many * around % around]);
      if (inside) draft.turned.push({ id, by: id, lift: inside });
    }
    const n = many + 1, sew = (rows, n, from) => { for (let j = 1; j < rows; j++) for (let i = 1; i < n; i++) {
      const a = from + (j - 1) * n + i - 1, b = a + n;
      draft.index.push(a, b, a + 1, a + 1, b, b + 1);
    } };
    sew(lines.length, n, 0);
    // The flap down the front. `x` is metres to the wearer's left of the middle.
    const at = (x, v) => { const i = max(1, v * (down - 1)), k = min(down - 2, floor(i)); return [v * (down - 1), (x / lerp(wide(k, 0), wide(k + 1, 0), i - k) + around) % around]; };
    const strip = (xs, vs, lift, dye) => {
      const from = draft.count;
      for (const v of vs) for (const [n, x] of xs.entries()) {
        const id = draft.vertex(dye(n, v), x / .064, v / .064, [[spine, 1]]);
        stitches.push(at(x, v));
        draft.turned.push({ id, by: id, lift: -lift(n, v) });
      }
      sew(vs.length, xs.length, from);
    };
    const section = [[-.0265, .0004, .55], [-.025, thick, .85], [-.022, thick + .0008, 1], [0, thick + .0006, 1], [.022, thick + .0004, 1], [.026, .0012, .9]];
    strip(section.map(s => s[0]), steps.filter(v => v >= .004), n => section[n][1], (n, v) => shade(v > band[1] && v <= band[0] + .0005 ? trim : main, section[n][2]));
    // A stitched square shows where each pair of magnets sits, down to the lap.
    if (!level) for (const v of [.10, .22, .34, .46, .58]) {
      const half = .0085, w = .0011, high = half / length[0], line = w / length[0], dye = shade(main, .62), lift = () => thick + .0017;
      for (const s of [-1, 1]) {
        strip([s * half - w / 2, s * half + w / 2], [v - high, v, v + high], lift, () => dye);
        strip([-half, 0, half], [v + s * high - line / 2, v + s * high + line / 2], lift, () => dye);
      }
    }
    draft.laid.push({ start: 0, lay: onSheet(sheet, stitches, .45) });
    next.push(Uint32Array.from(stitches, ([i, j]) => sheet.at(min(down - 1, Math.round(i)), Math.round(j))));
    drafts.push(draft);
    yield;
  }

  const rod = (from, to, end, extra) => rounds.rods.indexOf(rounds.rod(from, to, end, extra));
  const sides = ['l', 'r'], thighs = sides.map(s => rod('thigh_' + s, 'calf_' + s, 1, .006)), legs = [...thighs, ...sides.map(s => rod('calf_' + s, 'foot_' + s))];
  // The point of a bent elbow stands out more than the arm on either side of it, and the
  // fingers need more room than their size, for the net is wide where they can reach.
  const hand = (from, to, end, ra, rb) => { const r = rounds.rod(from, to, end); Object.assign(r, { ra, rb }); return rounds.rods.indexOf(r); };
  const arms = sides.flatMap(s => [rod('upperarm_' + s, 'lowerarm_' + s, 1, .006), rod('lowerarm_' + s, 'hand_' + s, 1, .006), rod('lowerarm_' + s, 'hand_' + s, .1, .020), ...['index', 'pinky'].map(f => hand('hand_' + s, f + '_01_' + s, 1.1, .034, .030)), hand('middle_01_' + s, 'middle_02_' + s, 1.6, .045, .084)]);
  // At the shoulder the cloth lies on the top of the joint, not on what is as deep as the
  // armpit, and on the way there from the neck on the muscle that goes up with the arm.
  const surface = (x, y, way) => { let most = 0; for (let i = 0; i < position.count; i++) if (hypot(position.getX(i) - x, position.getY(i) - y) < .015) most = max(most, way * position.getZ(i)); return way * most; };
  const above = x => { let most = 0; for (let i = 0; i < position.count; i++) if (abs(position.getX(i) - x) < .012) most = max(most, position.getY(i)); return most; }, joint = above(shoulder.x) - shoulder.y, beside = neck.x + .085 * tall;
  sides.forEach((side, n) => {
    const to = n ? shoulder.clone().setX(-shoulder.x) : shoulder;
    const upper = rounds.rods[arms[n * arms.length / 2]];
    upper.ra = joint - .008;
    // From front to back it is thicker than the joint is high: a ball below its top.
    const way = n ? -1 : 1, ball = .10, low = to.clone().setY(shoulder.y + joint - ball - .010);
    rounds.rods.push({ bone: index('clavicle_' + side), a: low.clone().setX(way * (shoulder.x - .05)), b: low.clone().setX(way * (shoulder.x - .015)), ra: ball, rb: ball });
    // The muscle in front of the armpit, which an arm held out pulls up with it.
    const x = .65 * shoulder.x, y = shoulder.y - .04, muscle = .06;
    rounds.rods.push({ bone: spine, tip: index('upperarm_' + side), a: new Vector3(way * x, y, surface(x, y, 1) - muscle), b: upper.a.clone().lerp(upper.b, .3).add(new Vector3(0, 0, .02)), ra: muscle, rb: .055 });
    // The blade behind, which goes back with the shoulder.
    const blade = [[.35, .03], [.75, 0]].map(([a, b]) => new Vector3(way * a * shoulder.x, shoulder.y + b, surface(a * shoulder.x, shoulder.y + b, -1) + .05));
    rounds.rods.push({ bone: index('clavicle_' + side), a: blade[0], b: blade[1], ra: .05, rb: .05 });
    rounds.rods.push({ bone: spine, tip: index('clavicle_' + side), a: new Vector3(n ? -beside : beside, above(beside) - .055, shoulder.z), b: to, ra: .055, rb: joint - .006 });
  });
  const crest = rounds.rods.map((_, n) => n).slice(-8);
  const v = [0, 0, 0], g = new Vector3(), o = new Vector3(), forth = new Vector3(), side = new Vector3(), pins = held.map(() => new Vector3());
  const room = .020, near = rounds.nearby(down * around, room, [...legs.map(n => [n, .014, .25, .006]), ...arms.map((n, i) => [n, .020, 1, i % (arms.length / 2) > 2 ? .020 : .012]), ...crest.map(n => [n, .010, undefined, .006])]);
  // Everything below that the cloth must come over at first: spots with a size.
  function spots() {
    const list = [];
    for (const n of [...arms, ...legs]) {
      const [x, y, z, a, b, c] = rounds.posed(n), { ra, rb } = rounds.rods[n];
      for (const t of [0, .25, .5, .75, 1]) list.push({ p: new Vector3(x + t * a, y + t * b, z + t * c), r: lerp(ra, rb, t) + .02 });
    }
    for (const [n, { y, mid, wide, deep, a, b, t }] of rounds.ovals.entries()) if (n % 2 === 0) for (let k = 0; k < 16; k++) {
      const angle = k * PI / 8, x = (wide - .03) * sin(angle), z = mid + (deep - .03) * cos(angle), one = [0, 0, 0], two = [0, 0, 0];
      body.follow(a, x, y, z, one); body.follow(b, x, y, z, two);
      list.push({ p: new Vector3(...one).lerp(q.set(...two), t), r: .045 });
    }
    return list;
  }
  function settle(gravity) {
    body.refresh();
    rounds.update();
    g.copy(gravity ?? new Vector3(0, -1, 0));
    body.follow(spine, neck.x, neck.y, neck.z, v); o.set(...v);
    body.follow(spine, neck.x, neck.y, neck.z + 1, v); forth.set(...v).sub(o);
    body.follow(spine, neck.x + 1, neck.y, neck.z, v); side.set(...v).sub(o);
    const P = sheet.points, all = spots(), columns = [];
    held.forEach(({ k, id, p }, n) => { body.carry(id, p.x, p.y, p.z, v, 0); pins[n].set(...v).toArray(P, 3 * k); });
    // Like a tent: from the shoulders tight over whatever stands out furthest there, and
    // down from the last of it. Whatever moves the body a little moves this a little.
    for (let j = 0; j < around; j++) {
      const last = cut[j].length - 1, k = 3 * sheet.at(last, j), start = new Vector3(P[k], P[k + 1], P[k + 2]), e = forth.clone().multiplyScalar(cos(angleOf(j))).addScaledVector(side, sin(angleOf(j)));
      e.addScaledVector(g, -e.dot(g)).normalize();
      const reach = length[j] - way(last, j);
      // All of them have a say, the furthest by far the most, so that one takes over from
      // another little by little.
      let steep = 0, most = 0, far = 0, share = 0;
      const tell = (angle, out) => {
        const a = Math.exp((1.45 - angle) / .07), b = Math.exp(out / .04);
        steep += a * angle; most += a; far += b * out; share += b;
      };
      tell(1.45, 0);
      for (const { p: at, r } of all) {
        p.subVectors(at, start);
        const out = p.dot(e), below = p.dot(g), long = max(.02, hypot(max(0, out), below));
        // What lies off to the side or out of reach counts less and less.
        const off = p.addScaledVector(e, -out).addScaledVector(g, -below).length(), miss = max(0, hypot(off, min(0, out)) - r - .09 * long) + max(0, long - reach);
        // The line that passes the ball on its outer side.
        tell(min(1.45, Math.atan2(below, max(0, out)) - Math.asin(min(.9, r / long)) + 4 * miss / long), max(0, out + r) * Math.exp(-25 * miss * miss));
      }
      columns.push({ last, start, e, steep: max(-1.3, steep / most), far: far / share });
    }
    for (let pass = 0; pass < around; pass++) columns.forEach((c, j) => {
      const a = columns[(j + 1) % around], b = columns[(j + around - 1) % around];
      c.steep = min(c.steep, a.steep + .22, b.steep + .22);
      c.far = max(c.far, a.far - .15, b.far - .15);
    });
    // Evened out, but never into what it goes over.
    const own = columns.map(c => [c.steep, c.far]);
    for (let pass = 0; pass < 3; pass++) for (const key of ['steep', 'far']) {
      const all = columns.map(c => c[key]);
      columns.forEach((c, j) => { c[key] = .5 * all[j] + .25 * (all[(j + 1) % around] + all[(j + around - 1) % around]); });
    }
    columns.forEach((c, j) => { c.steep = min(c.steep, own[j][0]); c.far = max(c.far, own[j][1]); });
    columns.forEach(({ last, start, e, steep, far }, j) => {
      p.copy(start);
      // Over a hand held out it stays level until it is past the fingertips.
      const past = far + .1 * (1 - smoothstep(steep, .1, .7));
      for (let i = last + 1, out = 0; i < down; i++) {
        const long = way(i, j) - way(i - 1, j), turn = lerp(steep, max(steep, 1.5), smoothstep(out, past - .08, past + .1));
        out += cos(turn) * long;
        p.addScaledVector(e, cos(turn) * long).addScaledVector(g, sin(turn) * long).toArray(P, 3 * sheet.at(i, j));
      }
    });
    // Between the thighs of a person who sits it rests on what they wear there.
    const lap = thighs.map(n => rounds.posed(n)), sat = min(...lap.map(r => 1 - smoothstep((r[3] * g.x + r[4] * g.y + r[5] * g.z) / hypot(r[3], r[4], r[5]), .35, .75)));
    // Cloth over an arm held out hangs down on both sides of it, never below it.
    const over = arms.filter((n, i) => i % (arms.length / 2) < 2).map(n => {
      const [x, y, z, a, b, c] = rounds.posed(n), down = a * g.x + b * g.y + c * g.z, flat = new Vector3(a, b, c).addScaledVector(g, -down), far = flat.lengthSq(), { ra, rb } = rounds.rods[n];
      const share = smoothstep(Math.sqrt(far) / hypot(a, b, c), .6, .9);
      return share > 0 && { x, y, z, a, b, c, ra, rb, share, long: Math.sqrt(far), way: flat.clone().cross(g).normalize(), flat: flat.divideScalar(far) };
    }).filter(Boolean);
    const hangs = (P, k, before) => {
      for (const { x, y, z, a, b, c, ra, rb, flat, way, long, share } of over) {
        const t = (P[k] - x) * flat.x + (P[k + 1] - y) * flat.y + (P[k + 2] - z) * flat.z;
        // Round at both ends.
        const end = max(0, -t, t - 1) * long, on = MathUtils.clamp(t, 0, 1), size = (lerp(ra, rb, on) + .018) * share;
        if (end >= size) continue;
        const r = Math.sqrt(size * size - end * end), ax = x + t * a, ay = y + t * b, az = z + t * c, dx = P[k] - ax, dy = P[k + 1] - ay, dz = P[k + 2] - az;
        if (dx * g.x + dy * g.y + dz * g.z < 0) continue;
        const off = dx * way.x + dy * way.y + dz * way.z;
        if (abs(off) >= r) continue;
        const was = (before[k] - ax) * way.x + (before[k + 1] - ay) * way.y + (before[k + 2] - az) * way.z, s = (was < 0 ? -r : r) - off;
        P[k] += s * way.x; P[k + 1] += s * way.y; P[k + 2] += s * way.z;
      }
    };
    const clear = (P, k, before) => {
      near.clear(P, k, before);
      hangs(P, k, before);
      if (sat < .5) return;
      const [a, b] = lap, x = P[k] - (a[0] + b[0]) / 2, y = P[k + 1] - (a[1] + b[1]) / 2, z = P[k + 2] - (a[2] + b[2]) / 2, dx = (a[3] + b[3]) / 2, dy = (a[4] + b[4]) / 2, dz = (a[5] + b[5]) / 2;
      const t = (x * dx + y * dy + z * dz) / (dx * dx + dy * dy + dz * dz);
      if (t < 0 || t > 1) return;
      const half = .5 * abs((a[0] + t * a[3] - b[0] - t * b[3]) * side.x + (a[1] + t * a[4] - b[1] - t * b[4]) * side.y + (a[2] + t * a[5] - b[2] - t * b[5]) * side.z);
      if (abs((x - t * dx) * side.x + (y - t * dy) * side.y + (z - t * dz) * side.z) > half) return;
      const deep = (x - t * dx) * g.x + (y - t * dy) * g.y + (z - t * dz) * g.z + .55 * rounds.rods[thighs[0]].rb;
      if (deep > 0) { P[k] -= deep * g.x; P[k + 1] -= deep * g.y; P[k + 2] -= deep * g.z; }
    };
    near.begin(P);
    sheet.settle(g, { clear, between: near.between, often: 3, steps: 12, sweeps: 3, fall: .026 });
  }
  const hung = yield* hungCloth({ figure, own, material, drafts, settle, touch: (P, level) => { const at = next[level]; for (let n = 0; n < at.length; n++) if (sheet.free[at[n]]) near.touch(P, 3 * n, at[n]); } });
  for (const { userData } of hung.meshes) Object.assign(userData, { contact: false, overArms: true });
  return hung;
}

const piece = {
  slots: ['outerwear'], options: ['color', 'trim'],
  install: Object.assign(function* ({ figure, options, own }) {
    adultsOnly(figure, 'A wheelchair cape');
    const material = yield* textileInSteps('sleeves', own, !figure.atLeast('cloth', 'woven'), cloth.weave);
    const hung = yield* drape({ figure, own, material, main: new Color(options.color ?? cloth.color), trim: new Color(options.trim ?? cloth.trim) });
    return { sleeves: { * hang(level) { yield; hung.hang(level); }, release: hung.release } };
  }, { dye: cloth.color }),
};
namePattern(piece.install, 'wheelchair_cape');

export const cape = { wheelchair_cape: piece };

const registered = new WeakSet();

/** Add the wheelchair cape to the built-in wardrobe or one of your own. */
export function registerWheelchairCape(library = standard) {
  if (registered.has(library)) return library;
  for (const [id, part] of Object.entries(cape)) library.wardrobe.register(id, part);
  registered.add(library);
  return library;
}
