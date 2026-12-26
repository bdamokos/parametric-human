// A sleeveless safety vest: fluorescent knit with silver tapes round the body
// and over both shoulders, bound edges and a zip or hook-and-loop front.
import { Color, MeshStandardMaterial } from 'three';
import { textileInSteps } from '../wardrobe/textiles.mjs';
import { Cloth, clamp, columns, hang, lerp, smooth, tau, vec } from './form.mjs';
import { along, curve, place } from './sew.mjs';
import { zipper } from './notions.mjs';

const { abs, sin, cos, min, PI } = Math;
const quarter = columns / 4, half = columns / 2;

// The edges of one half of the vest, on the side `way`, as places on the tube.
function outline(form, cloth, way, hem) {
  const { body, neck } = form, s = way > 0 ? 'l' : 'r', tip = form.local(form.at['upperarm_' + s]), out = [0, 0, 0], p = vec();
  const locate = (x, y, z) => { form.world(x, y, z, p); body.locate(p.x, p.y, p.z, false, out); return [out[0], out[1]]; };
  const near = u => (way > 0 ? u : u > quarter / 2 ? u - columns : u);
  const x = abs(tip.x), inner = .092, outer = lerp(inner, x, .74);
  // Armhole: an oval round the joint, from under the arm to the shoulder seam.
  const armhole = back => curve(Array.from({ length: 9 }, (_, i) => {
    const a = i / 8 * PI, z = sin(a) * (back ? -.082 : .074);
    return [way * (lerp(x - .012, outer, smooth(i / 8, .1, .9)) - .012 * sin(a)), tip.y - .052 - .1 * cos(a), tip.z * (1 - i / 8) + z];
  }), 24).map(q => locate(...q));
  return { locate, near, armhole, inner, outer, tip };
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
  return function fit() {
    const { body, hip, flexed } = form, seated = smooth(flexed, .6, 1.2), waist = body.level(-form.local(form.at.spine_01).y);
    long ??= hip + .045 + form.local(form.at.spine_01).y;
    // Beside the arms it closes in below the shoulder.
    const pit = body.level(-min(form.local(form.at.upperarm_l).y, form.local(form.at.upperarm_r).y) + .12), beside = (u, v) => lerp(.09, .8, smooth(abs(sin(u / columns * tau)), .6, .92) * (1 - smooth(v, pit, pit + 9)));
    const map = hang(body, { ease: .006, fall: beside, soft: 10 + 10 * seated, cinch: form.belted, lift: (u, v) => {
      // Soft vertical folds below the chest.
      const a = u / columns * tau, low = smooth(v, body.top + 14, waist + 6);
      return low * (.0022 + .0022 * sin(7 * a + 1.3) + .0016 * sin(13 * a + .05 * v));
    } });
    const skin = new Cloth(body, map);
    // On a seated wearer the front ends at the lap.
    const ends = past => u => {
      const free = skin.below(u, waist, long), ahead = .5 + .5 * cos(u / columns * tau);
      return lerp(free, min(free, form.fold + past), seated * smooth(ahead, .2, .55));
    };
    const hem = ends(-3), level = ends(4);
    const gap = skin.beside(0, waist, .006), lap = -skin.beside(0, waist, .032), high = .0036;
    let front;
    for (const { way, back, panel, armhole, neck, hem: low, bands } of halves) {
      const cut = outline(form, skin, way, hem), over = lapped && !back && way > 0, middle = back ? way * half : way * gap, side = way * quarter, up = s => (over ? high * (1 - smooth(s, .12, .4)) : 0);
      const turn = u => { u -= columns * Math.round((u - side) / columns); return u; };
      const edgeArm = cut.armhole(back).map(([u, v]) => [turn(u), v]), under = edgeArm[0];
      for (let pass = 0; pass < 8; pass++) for (let i = 1; i < edgeArm.length - 1; i++) for (const k of [0, 1]) edgeArm[i][k] = .25 * edgeArm[i - 1][k] + .5 * edgeArm[i][k] + .25 * edgeArm[i + 1][k];
      // The neckline: a V in front, a shallow scoop behind.
      const neckY = form.neck.y, deep = back ? neckY - .035 : neckY - .2, shoulder = skinPoint(form, skin, way * cut.inner);
      const line = Array.from({ length: 24 }, (_, i) => {
        const t = i / 23, x = way * lerp(back ? 0 : .008, cut.inner, back ? sin(t * PI / 2) : t), y = lerp(deep, shoulder.y, back ? 1 - cos(t * PI / 2) : t), z = lerp(back ? -.1 : .12, shoulder.z, t ** (back ? 2 : 1));
        const [u, v] = cut.locate(x, y, z);
        return [i ? turn(u) : middle, v];
      });
      // Both edges as functions of the share up from the hem.
      const vee = line[0][1], knee = .52;
      const read = (list, t) => { const x = clamp(t, 0, 1) * (list.length - 1), i = min(list.length - 2, Math.floor(x)); return [0, 1].map(k => lerp(list[i][k], list[i + 1][k], x - i)); };
      const inner = t => (t < knee ? [middle, lerp(hem(middle), vee, t / knee)] : read(line, (t - knee) / (1 - knee)));
      const outer = t => (t < knee ? [side + (under[0] - side) * smooth(t, .2, knee), lerp(hem(side), under[1], t / knee)] : read(edgeArm, (t - knee) / (1 - knee)));
      const at = (s, t) => {
        const a = inner(t), b = outer(t), u = lerp(a[0], b[0], s) + (over && t < knee ? (lap - middle) * (1 - smooth(s, 0, .35)) : 0), v = lerp(a[1], b[1], s);
        // The hem follows its own line between the edges.
        return t < .12 ? [u, v + (hem(u) - lerp(hem(middle), hem(side), s)) * (1 - t / .12)] : [u, v];
      };
      panel.lay((s, t, p, n) => { place(skin, ...at(s, 1 - t), .0016 + up(s), p, n); });
      const run = (list, h, lift) => along(skin, list, h, lift), sample = (n, f) => Array.from({ length: n }, (_, i) => f(i / (n - 1)));
      armhole.lay(run(sample(40, t => at(1, lerp(knee, 1, t))), .0065, .0016));
      neck.lay(run(sample(40, t => at(0, lerp(knee, 1, t))), .0065, .0016 + up(0)));
      if (over) rim.lay(run(sample(40, t => at(0, lerp(.004, knee, t))), .0065, .0016 + up(0)));
      low.lay(run(sample(24, s => at(s, .012)), .0065, s => .0016 + up(s)));
// One tape runs over the shoulder from hem to hem.
      const strip = sample(56, t => at(lerp(.46, .5, t), lerp(.02, 1, t)));
      if (back) halves.find(half => half.way === way && !half.back).brace.lay(along(skin, [...front, ...strip.toReversed().slice(1)], .025, t => .0027 + .0022 * smooth(1 - 2 * abs(t - .5), .75, .92)));
      else front = strip;
      bands.forEach((band, k) => band.lay(run(sample(30, s => {
        const u = lerp(over ? lap : middle, side, s), base = skin.below(u, (k ? level : hem)(u), -.055 - .13 * k);
        return [u, base];
      }), .025, s => .0033 + .0001 * k + up(s))));
    }
    close?.lay(skin, t => [0, lerp(hem(0) - .5, outlineTop(form, skin), t)], .0046);
    // The bands and the lapped edge are part of the thickness.
    form.cover({ map }, (u, v) => v < hem(u) + 1, u => .0036 + (lapped ? high * (1 - smooth(abs(columns / 2 - (u + columns / 2) % columns) / quarter, .12, .4)) : 0));
  };
}
const outlineTop = (form, cloth) => { const p = form.world(0, form.neck.y - .2, .12), out = [0, 0, 0]; form.body.locate(p.x, p.y, p.z, false, out); return out[1]; };

// The place on the shoulder line over a distance from the middle.
function skinPoint(form, cloth, x) {
  const p = vec();
  let best = null, gap = 9;
  for (let v = 0; v < form.body.top + 6; v += .5) {
    cloth.point(x > 0 ? quarter : 3 * quarter, v, p);
    const q = form.local(p), d = abs(q.x - x);
    if (d < gap) { gap = d; best = q; }
  }
  return best;
}
