// A sleeveless safety vest: fluorescent knit with silver tapes round the body
// and over both shoulders, bound edges and a zip or hook-and-loop front.
import { Color, MeshStandardMaterial } from 'three';
import { textileInSteps } from '../wardrobe/textiles.mjs';
import { clothOn, clamp, columns, hang, lerp, smooth, step, tau, vec, wrap } from './form.mjs';
import { along, curve, place } from './sew.mjs';
import { zipper } from './notions.mjs';
import { evenly, spread } from './spread.mjs';

const { abs, sin, cos, max, min, PI } = Math;
const quarter = columns / 4, half = columns / 2;

// How far an upper arm points up along the trunk: 0 up to a little above level, 1 overhead.
const lifted = ({ at, body }, s) => smooth(vec().subVectors(at['lowerarm_' + s], at['upperarm_' + s]).normalize().dot(body.up), .1, .7);

// The edges of one half of the vest, on the side `way`, as places on the tube.
function outline(form, cloth, way, turn) {
  const { body } = form, s = way > 0 ? 'l' : 'r', tip = form.local(form.at['upperarm_' + s]), out = [0, 0, 0], p = vec();
  const locate = (x, y, z) => { form.world(x, y, z, p); body.locate(p.x, p.y, p.z, false, out); return [out[0], out[1]]; };
  // The neck is off the middle when the trunk leans over one hip. A raised arm comes in towards it,
  // and the shoulder of the vest keeps the width of its tape.
  const overhead = lifted(form, s), x = way * tip.x, inner = .092 + way * form.neck.x, outer = max(lerp(inner, x, .74), inner + .055 * overhead);
  // Armhole: an oval round the joint, from under the arm to the shoulder seam. A
  // raised arm does not take the seam up beside the head.
  const low = tip.y - .152, high = lerp(tip.y + .048, min(tip.y + .048, form.neck.y - .045), overhead);
  const halves = [false, true].map(back => curve(Array.from({ length: 9 }, (_, i) => {
    const a = i / 8 * PI, z = sin(a) * (back ? -.082 : .074);
    return [way * (lerp(x - .012, outer, smooth(i / 8, .1, .9)) - .012 * sin(a)), lerp(low, high, (1 - cos(a)) / 2), tip.z * (1 - i / 8) + z];
  }), 24).map(([x, y, z], i, all) => {
    // A ray to the seam can land well out on a padded sleeve. Walk back
    // over the cloth to the cut width, keeping the armhole on its surface.
    const start = locate(x, y, z);
    let spot = start;
    for (let pass = 0; pass < 6 && overhead < 1; pass++) {
      const q = form.local(cloth.point(...spot, p));
      if (way * (q.x - x) < .001) break;
      spot = locate(x, q.y, q.z);
    }
    // Where the trunk itself is wider than the cut, as beneath a shoulder that
    // rolls forward, the walk slides round to the chest or the back. Stay
    // there, and at the place under the arm that both halves share.
    const slid = smooth(cloth.point(...spot, p).distanceTo(cloth.point(...start)), .06, .09), shared = 1 - smooth(i / (all.length - 1), 0, .25);
    return spot.map((a, k) => lerp(a, start[k], max(overhead, slid, shared)));
  }));
  // From there they only climb, or the cloth would fold over.
  for (const edge of halves) for (let i = edge.length - 2; i > 0; i--) edge[i][1] = max(edge[i][1], edge[i + 1][1]);
  // Even steps along the cloth, then round all the way, over the shoulder and under the arm.
  const [front, back] = halves.map(edge => pace(cloth, edge.map(([u, v]) => [turn(u), v]))), last = front.length - 1;
  const loop = [...front, ...back.slice(1, -1).reverse()], n = loop.length;
  for (let pass = 0; pass < 9; pass++) for (const k of [0, 1]) loop.map((_, i) => .25 * loop[(i + n - 1) % n][k] + .5 * loop[i][k] + .25 * loop[(i + 1) % n][k]).forEach((x, i) => { loop[i][k] = x; });
  return { locate, armhole: back => (back ? [loop[0], ...loop.slice(last).reverse()] : loop.slice(0, last + 1)), inner, overhead };
}

export function* vest({ figure, form, work, options, own }) {
  const simple = !figure.atLeast('cloth', 'woven'), color = new Color(options.color ?? '#d4f51d'), trim = new Color(options.trim ?? '#c3c8ca');
  const cloth = work.finish('shell', yield* textileInSteps('shell', own, simple, 'knit'));
  // Fluorescent dye gives back more light than falls on it.
  const glow = work.finishes.get(cloth).material;
  glow.emissive.copy(color);
  glow.emissiveIntensity = .22;
  const tape = work.finish('tape', new MeshStandardMaterial({ roughness: .36, metalness: .42, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }), { kind: 'fabric' });
  const edge = work.finish('binding', new MeshStandardMaterial({ roughness: .85, metalness: 0 }), { kind: 'fabric' });
  const nu = 16, nv = 44, halves = [];
  // The edges are bound in a darker shade.
  const bound = color.clone().multiplyScalar(.62);
  for (const way of [1, -1]) for (const back of [false, true]) {
    halves.push({ way, back, panel: work.panel(cloth, nu, nv, { color, size: [.26, .62], thick: .0016, edges: [0, 0, 1, 0] }),
      armhole: work.tape(edge, 40, { color: bound, thick: .0016, spans: 2, length: .5 }), neck: work.tape(edge, 40, { color: bound, thick: .0016, spans: 2, length: .5 }),
      hem: work.tape(edge, 24, { color: bound, thick: .0014, spans: 2, length: .3 }),
      brace: back ? null : work.tape(tape, 111, { color: trim, thick: .0005, spans: 4, length: 1.2 }), bands: [0, 1].map(() => work.tape(tape, 30, { color: trim, thick: .0005, spans: 4, length: .3 })) });
  }
  if (![undefined, 'zip', 'velcro'].includes(options.closure)) throw new RangeError('Expected closure zip or velcro');
  // With hook and loop tape the left front lies over the right one.
  const lapped = options.closure === 'velcro', close = lapped ? null : zipper(work, { color: '#22262a' }), rim = lapped && work.tape(edge, 40, { color: bound, thick: .0016, spans: 2, length: .5 });
  yield;
  let long;
  return function* fit() {
    const { body, hip, flexed } = form, seated = smooth(flexed, .6, 1.2), waist = body.level(-form.local(form.at.spine_01).y);
    long ??= hip + .045 + form.local(form.at.spine_01).y;
    // Beside the arms it closes in below the shoulder.
    const pit = body.level(-min(form.local(form.at.upperarm_l).y, form.local(form.at.upperarm_r).y) + .12), beside = (u, v) => lerp(.09, .8, smooth(abs(sin(u / columns * tau)), .6, .92) * (1 - smooth(v, pit, pit + 9)));
    // A raised arm stands in the armhole. The vest lies on the trunk beside it, not on its sleeve.
    const aloft = ['l', 'r'].map(s => lifted(form, s)), under = aloft.some(Boolean) ? Float32Array.from(body.chest) : body.map;
    if (under !== body.map) {
      yield* form.bridge({ rows: body.rows, top: body.top, map: under });
      for (let k = 0; k < under.length; k++) under[k] = lerp(body.map[k], min(body.map[k], under[k] + .02), aloft[+(k % columns > half)]);
    }
    const map = yield* hang(body, { map: under, ease: .006, fall: beside, soft: 10 + 10 * seated, cinch: form.belted, lift: (u, v) => {
      // Soft vertical folds below the chest.
      const a = u / columns * tau, low = smooth(v, body.top + 14, waist + 6);
      return low * (.0022 + .0022 * sin(7 * a + 1.3) + .0016 * sin(13 * a + .05 * v));
    } });
    // Let the bound shoulder rest on the sleeve without using up the
    // clearance for its folds.
    for (let v = 0; v < pit; v++) for (let u = 0; u < columns; u++) {
      const k = v * columns + u, cap = smooth(abs(sin(u / columns * tau)), .6, .92) * smooth(pit - v, 4, 12);
      map[k] -= cap * clamp(map[k] - under[k] - .006, 0, .005);
    }
    // At the inside of a bend the rows converge on the pivot. The short
    // front hangs straight down to the lap, instead of turning along it.
    const bend = Math.floor(body.row(body.spans[0].length)), stop = body.row(hip - .05);
    const straight = u => smooth(cos(u / columns * tau), .15, .75);
    const skin = yield* clothOn(body, map, points => {
      if (!seated) return;
      const p = vec(), q = vec();
      for (let u = 0; u < columns; u++) {
        const w = seated * straight(u);
        if (!w) continue;
        p.fromArray(points, 3 * (bend * columns + u));
        for (let v = bend + 1; v < body.rows; v++) {
          const i = 3 * (v * columns + u);
          p.addScaledVector(body.up, -step);
          q.fromArray(points, i).lerp(p, w).toArray(points, i);
        }
      }
    });
    const fold = form.fold - 3;
    // It comes to rest where the clothes beneath turn out onto the lap. Further down it
    // would hang through them. The hem of a jacket there is no lap: it goes on over that.
    const lies = (a, b) => body.map[clamp(Math.round(b), 0, body.rows - 1) * columns + Math.round(a) % columns];
    const rest = new Float32Array(columns).fill(body.rows);
    if (seated) for (let u = 0; u < columns; u++) if (straight(u)) for (let v = bend - 4; v < body.rows; v++) {
      const p = skin.point(u, v), [a, b, far] = body.locate(p.x, p.y, p.z, false, [0, 0, 0]);
      if (far > min(lies(a, b), lies(a, b + 6)) + .002) continue;
      rest[u] = v - 1;
      break;
    }
    // An even hem over the highest places, which comes down slowly towards the sides.
    const even = Float32Array.from(rest, (_, u) => min(...Array.from({ length: 9 }, (_, k) => rest[wrap(u + k - 4)])));
    for (let k = 0; k < 4 * columns; k++) { const u = k < 2 * columns ? k : 4 * columns - k; even[wrap(u)] = min(even[wrap(u)], even[wrap(u + (k < 2 * columns ? -1 : 1))] + .9); }
    // A tool belt holds it down, so that it always comes out below the webbing.
    const held = form.belted === undefined ? 0 : form.belted + .04 / step;
    const laid = u => max(held, lerp(even[wrap(Math.floor(u))], even[wrap(Math.floor(u) + 1)], u - Math.floor(u)));
    const ends = past => u => {
      const free = skin.below(u, waist, long), lap = min(lerp(fold, stop, straight(u)), laid(u));
      return lerp(free, min(free, lap + past), seated * smooth(cos(u / columns * tau), -.6, .1));
    };
    const hem = ends(0), level = ends(7);
    const gap = skin.beside(0, waist, .006), lap = -skin.beside(0, waist, .032), high = .0036;
    let front, sewn;
    for (const { way, back, panel, armhole, neck, hem: low, bands } of halves) {
      const over = lapped && !back && way > 0, middle = back ? way * half : way * gap, side = way * quarter, up = s => (over ? high * (1 - smooth(s, .12, .4)) : 0);
      const turn = u => u - columns * Math.round((u - side) / columns), cut = back ? sewn : sewn = outline(form, skin, way, turn), edgeArm = cut.armhole(back), under = edgeArm[0];
      // The neckline: a V in front, a shallow scoop behind.
      const neckY = form.neck.y, deep = back ? neckY - .035 : neckY - .2, shoulder = skinPoint(form, skin, way * cut.inner, [12, cut.overhead]);
      const line = Array.from({ length: 24 }, (_, i) => {
        const t = i / 23, x = way * lerp(back ? 0 : .008, way * shoulder.x, back ? sin(t * PI / 2) : t), y = lerp(deep, shoulder.y, back ? 1 - cos(t * PI / 2) : t), z = lerp(back ? -.1 : .12, shoulder.z, t ** (back ? 2 : 1));
        const [u, v] = cut.locate(x, y, z);
        return [i ? turn(u) : middle, v];
      });
      // Both edges as functions of the share up from the hem. The neckline starts on a row of
      // the panel. Between two rows the halves of the back would not meet below it.
      const vee = line[0][1], knee = 23 / nv;
      const read = (list, t) => { const x = clamp(t, 0, 1) * (list.length - 1), i = min(list.length - 2, Math.floor(x)); return [0, 1].map(k => lerp(list[i][k], list[i + 1][k], x - i)); };
      const inner = t => (t < knee ? [middle, lerp(hem(middle), vee, t / knee)] : read(line, (t - knee) / (1 - knee)));
      const outer = t => (t < knee ? [side + (under[0] - side) * smooth(t, .2, knee), lerp(hem(side), under[1], t / knee)] : read(edgeArm, (t - knee) / (1 - knee)));
      const rows = (s, t) => {
        const a = inner(t), b = outer(t), u = lerp(a[0], b[0], s) + (over && t < knee ? (lap - middle) * (1 - smooth(s, 0, .35)) : 0), v = lerp(a[1], b[1], s);
        // The hem follows its own line between the edges.
        return t < .12 ? [u, v + (hem(u) - lerp(hem(middle), hem(side), s)) * (1 - t / .12)] : [u, v];
      }, flow = back ? spread(rows, nu, nv, 30) : rows, at = back ? evenly(flow, nu, nv, 30, line => pace(skin, line)) : rows;
      panel.lay((s, t, p, n) => { place(skin, ...at(s, 1 - t), .0016 + up(s), p, n); });
      const run = (list, h, lift) => along(skin, list, h, lift), sample = (n, f) => Array.from({ length: n }, (_, i) => f(i / (n - 1)));
      armhole.lay(run(sample(40, t => at(1, lerp(knee, 1, t))), .0065, .0016));
      neck.lay(run(sample(40, t => at(0, lerp(knee, 1, t))), .0065, .0016 + up(0)));
      if (over) rim.lay(run(sample(40, t => at(0, lerp(.004, knee, t))), .0065, .0016 + up(0)));
      low.lay(run(sample(24, s => at(s, .012)), .0065, s => .0016 + up(s)));
      // One tape runs over the shoulder from hem to hem.
      const strip = sample(56, t => flow(lerp(.46, .5, t), lerp(.02, 1, t)));
      const wide = sample(56, t => min(.025, .5 * skin.point(...at(0, lerp(.02, 1, t))).distanceTo(skin.point(...at(1, lerp(.02, 1, t)))) - .009));
      if (back) halves.find(half => half.way === way && !half.back).brace.lay(along(skin, [...front.strip, ...strip.toReversed().slice(1)], s => read([...front.wide, ...wide.toReversed().slice(1)].map(w => [w, 0]), s)[0], s => .0027 + .0015 * cut.overhead * smooth(abs(s - .5), .3, .1) + .0005 * smooth(s, .5, .6) * smooth(s, .85, .75)));
      else front = { strip, wide };
      bands.forEach((band, k) => band.lay(run(sample(30, s => {
        const u = lerp(over ? lap : middle, side, s), base = skin.below(u, (k ? level : hem)(u), -.055 - .13 * k);
        return [u, base];
      }), .025, s => .0033 + .0001 * k + up(s))));
      yield;
    }
    close?.lay(skin, t => [0, lerp(hem(0) - .5, outlineTop(form, skin), t)], .006);
    // The bands and the lapped edge are part of the thickness.
    form.cover({ map }, (u, v) => v < hem(u) + 1, u => .0036 + (lapped ? high * (1 - smooth(abs(columns / 2 - (u + columns / 2) % columns) / quarter, .12, .4)) : 0));
  };
}
const outlineTop = (form, cloth) => { const p = form.world(0, form.neck.y - .2, .12), out = [0, 0, 0]; form.body.locate(p.x, p.y, p.z, false, out); return out[1]; };

// The places of a line in even steps along the cloth.
function pace(cloth, from) {
  const line = from.slice(), points = from.map(([u, v]) => cloth.point(u, v)), run = [0];
  for (let i = 1; i < points.length; i++) run.push(run[i - 1] + points[i].distanceTo(points[i - 1]));
  for (let i = 1, k = 1; i < line.length - 1; i++) {
    const goal = run.at(-1) * i / (line.length - 1);
    while (run[k] < goal) k++;
    line[i] = [0, 1].map(a => lerp(from[k - 1][a], from[k][a], (goal - run[k - 1]) / (run[k] - run[k - 1])));
  }
  return line;
}

// The place on the shoulder line over a distance from the middle. Beside a raised
// arm it is as far out as `least`, where the shoulder ends and the arm goes up.
function skinPoint(form, cloth, x, least) {
  const way = Math.sign(x), column = x > 0 ? quarter : 3 * quarter, spot = v => form.local(cloth.point(column, v));
  let v = 0, last = 0;
  for (; v < form.body.top + 6; v += .5) {
    const next = way * spot(v).x;
    if (next >= way * x) { v = max(0, v - .5 * (next - way * x) / (next - last || 1)); break; }
    last = next;
  }
  return spot(max(v, lerp(v, ...least)));
}
