// The kimono, with its sash. It is cut from one narrow bolt in straight lengths and
// closed left over right, on everybody who wears one. What differs is the sleeve,
// the tuck at the hip and the sash: docs/world-dress.md tells which is which.
import { Color, MathUtils, Vector3 } from 'three';
import { clothedPositions } from '../garment.mjs';
import { library as standard } from '../library/default.mjs';
import { adultsOnly } from '../shared/grown.mjs';
import { shade } from './coat-details.mjs';
import { girdle, outside } from './lie-on.mjs';
import { sew } from './notions.mjs';
import { armTest, includePatterns } from './patterns.mjs';
import { skirt } from './skirt.mjs';
import { textileInSteps } from './textiles.mjs';
import { wideSleeves } from './wide-sleeve.mjs';

const { abs, cos, exp, max, min, PI, sign, sin } = Math;
const { clamp, lerp, smoothstep } = MathUtils;
const bell = x => exp(-x * x), white = new Color('#ece7dc');
const styles = ['women', 'men'];
const styleOf = (figure, options = {}) => {
  const style = options.style ?? (figure.meta.family === 'male' ? 'men' : 'women');
  if (!styles.includes(style)) throw new RangeError("Expected 'women' or 'men' as the style of a kimono");
  return style;
};

// ---- Below the sash

// The left front crosses to the right hip and the right one lies under it, nearly as
// far to the left. Both free edges fall straight, and the hem draws in a little.
const lapOver = -1.02, lapUnder = 1.10;
function lower(pattern, fit, level, main, trim) {
  const { band, tuck, lining } = pattern, { length, width, front, back, leg, clearance } = fit;
  const count = level ? 36 : 72, columns = [];
  for (let i = -count; i < count; i++) {
    if (!i) columns.push({ grain: 0 });
    columns.push({ grain: PI * i / count, split: !i });
  }
  for (const s of [-1, 1]) for (const a of [.006, .02, .05]) columns.push({ grain: s * a });
  columns.sort((a, b) => a.grain - b.grain);
  const rows = [], add = (d, lift = 0, tone = 1) => rows.push({ d, lift, tone });
  add(.001, .001); add(.012, .002); add(band, .002);
  const fold = tuck ? .118 : 0;
  if (tuck) {
    // The cloth that is too long hangs over the cord in a fold, a hand wide.
    for (const [d, lift] of [[.030, .007], [.060, .0085], [.090, .0085], [.108, .0078], [.115, .0060], [.118, .0030, .62], [.1195, .0004, .58], [.124, 0, .74], [.132, 0]]) add(d, lift, d < fold ? 1 : undefined ?? 1);
    rows.at(-2).tone = .74; rows.at(-3).tone = .58; rows.at(-4).tone = .66;
  }
  const from = rows.at(-1).d, n = level ? 20 : 46;
  for (let i = 1; i < n; i++) add(lerp(from, length - .008, i / n));
  add(length - .008); add(length - .003, .0008); add(length, .0006, .9); add(length + .0012, -.0016, 0); add(length - .010, -.0034, 0);
  function point({ grain, split, a: own }, row) {
    const t = clamp((row.d - band) / (length - band), 0, 1), outer = split || grain > 0, detail = grain == null;
    let a = own, lift = row.lift, d = row.d;
    if (!detail) {
      const away = min(1, row.d / .05), turn = outer ? lapOver - .10 * t : lapUnder + .06 * t;
      a = grain + away * turn * cos(.5 * grain) ** 4;
      const edge = abs(grain);
      lift += (outer ? .0065 * (1 - smoothstep(a, .6, 1.7)) : -.0035 * smoothstep(a, -1.9, -.9) - .001) * smoothstep(row.d, .01, .08);
      // The lower corner in front is carried a little higher.
      d -= smoothstep(t, .5, 1) * (outer ? .022 : .034) * exp(-edge * 1.5);
    }
    const side = sin(a), face = cos(a), free = smoothstep(row.d, .1, .3);
    const pressed = smoothstep(abs(side), .66, .96) * (1 - smoothstep(row.d, .32, .46));
    // Two or three long, shallow folds fall from the hips, and one down the front.
    lift += free * (.0045 * bell((a + .52 + .10 * t) / .17) - .004 * bell((a + .20 + .16 * t) / .16) + .0035 * sin(4 * a + 1.1 * t + .6) * smoothstep(abs(a), .9, 1.8) + .002 * sin(9 * a - t) * t);
    const taper = clamp(width - leg - .004, 0, .024) * smoothstep(t, .25, .95), radius = width - taper;
    const x = side * (radius + lift - pressed * max(0, radius - clearance));
    const z = face * (1 + .38 * side ** 2) * ((face > 0 ? front : back) + lift - .016 * smoothstep(t, .1, .9));
    const color = row.tone === 0 ? lining : shade(main, (row.tone ?? 1) * (!detail && !grain && t ? .86 : 1));
    return { a, d, x, z, flare: 0, color, lift };
  }
  return { rows, columns, point, edge: shade(main, .8), details() {} };
}

// ---- The collar, the sash and what ties it

// A curve through some points, at even steps of its parameter.
function through(points) {
  return t => {
    const u = clamp(t, 0, 1) * (points.length - 1), i = min(points.length - 2, Math.floor(u)), f = u - i, at = k => points[clamp(k, 0, points.length - 1)];
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)], f2 = f * f, f3 = f2 * f;
    const mix = e => .5 * (2 * b[e] + (c[e] - a[e]) * f + (2 * a[e] - 5 * b[e] + 4 * c[e] - d[e]) * f2 + (3 * b[e] - a[e] - 3 * c[e] + d[e]) * f3);
    return new Vector3(mix('x'), mix('y'), mix('z'));
  };
}

// A band folded in half along its length runs from the nape down both fronts. The
// white collar of the robe beneath shows inside it.
function collar(ctx, lie, style) {
  const { grid, neck, belt, shoulder, main, level, simple, front } = ctx, fine = !level && !simple, women = style === 'women';
  const cross = neck.y - (women ? .066 : .060), top = belt + (women ? .138 : .02), sx = shoulder.x / .18;
  // Women wear it a fist away from the nape, men close to it.
  const gap = women ? .040 : .012;
  for (const [side, over] of [[1, 1], [-1, 0]]) {
    const across = y => -side * .138 * sx * max(0, (cross - y) / (cross - top)) ** .85;
    const at = (x, y) => { const p = front(x, y, 0, true); return p?.z > neck.z + .02 ? p : lie(new Vector3(x, y, neck.z + .07), 0); };
    const nape = new Vector3(0, neck.y + (women ? .018 : .030), neck.z - .062 - gap), beside = new Vector3(side * .066 * sx, neck.y + (women ? .022 : .028), neck.z - .014);
    const line = through([nape, new Vector3(side * .046 * sx, nape.y + .001, neck.z - .048 - .72 * gap), beside, new Vector3(side * .058 * sx, neck.y + .002, neck.z + .036),
      ...[.45, .8, 1.2].map(t => at(side * .058 * sx * (1 - t), lerp(neck.y + .002, cross, t))), ...[.25, .5, .75, 1].map(t => { const y = lerp(lerp(neck.y + .002, cross, 1.2), top - .01, t); return at(across(y), y); })]);
    const cols = fine ? 84 : 30, wide = women ? .054 : .050, base = over ? .0105 : .0050, q = new Vector3(), n = new Vector3(), stations = [];
    for (let i = 0; i <= cols; i++) {
      const t = i / cols, p = line(t), foot = lie(p, 0, n);
      q.copy(line(min(1, t + .01))).sub(line(max(0, t - .01))).normalize();
      const way = new Vector3().crossVectors(q, n).multiplyScalar(-side).normalize();
      // It stands round the neck and lies down flat on the chest.
      const lies = smoothstep(t, .22, .5);
      stations.push({ p: p.lerp(foot, lies), n: n.clone(), foot, way, lies });
    }
    // The other half goes on past the middle of the back as the mirror image of this one.
    const before = (i, key) => { const v = stations[i ? i - 1 : 1][key].clone(); return i ? v : v.setX(-v.x); };
    const even = (key, passes) => { for (let k = 0; k < passes; k++) stations.map(({ [key]: v }, i) => (i === cols ? v.clone().multiplyScalar(4) : v.clone().multiplyScalar(2).add(before(i, key)).add(stations[i + 1][key])).multiplyScalar(.25)).forEach((v, i) => { stations[i][key] = v; if (!i) v.setX(0); }); };
    even('p', fine ? 5 : 1); even('n', fine ? 8 : 2); even('way', fine ? 8 : 2);
    for (const s of stations) { s.way.normalize(); s.seam = lie(s.foot.clone().addScaledVector(s.way, wide * lerp(.62, 1, s.lies)), 0); }
    even('seam', fine ? 10 : 2);
    // `w` runs over the band, from the fold at the neck to the seam, `h` stands off.
    const point = (i, w, h) => {
      const { p, n, seam } = stations[i], q = p.clone().lerp(seam, w).addScaledVector(n, h + base * clamp(w + stations[i].lies, 0, 1) + .004 * (1 - stations[i].lies) * sin(PI * clamp(w, 0, 1)));
      const m = new Vector3(), off = lie(q, 0, m).sub(q).multiplyScalar(-1).dot(m);
      return q.addScaledVector(m, clamp(base + h - off, 0, .02) * smoothstep(m.dot(n), .2, .7) * max(stations[i].lies, clamp(2 * w, 0, 1)));
    };
    const section = [[0, -.0022], [-.012, -.0004], [-.014, .0014], [.004, .0030], [.05, .0034], [.5, .0030], [.93, .0026], [.985, .0014], [1, -.0012]];
    grid(cols, section.length - 1, (u, v) => { const [w, h] = section[Math.round(v * (section.length - 1))]; return point(Math.round(u * cols), w, h); }, (u, v) => shade(main, v === 1 ? .7 : v === 0 ? .8 : 1.03));
    // The inner collar, a finger wide.
    const inner = [[.10, -.0030], [-.20, -.0026], [-.30, -.0018], [-.315, -.0002], [-.29, .0006], [.02, .0002]];
    grid(cols, inner.length - 1, (u, v) => {
      const i = Math.round(u * cols), [w, h] = inner[Math.round(v * (inner.length - 1))], run = 1 - .6 * smoothstep(i / cols, .55, .95);
      return point(i, w > 0 ? w : w * run, h);
    }, women ? white : shade(ctx.under, 1));
  }
}

const turned = [[0, 0], [.004, .75], [.016, 1], [.984, 1], [.996, .75], [1, 0]];
function sash(ctx, { low, high, dye, tilt = 0, thick = .0055 }) {
  const { grid, figure, body, belt, geometry, level, simple } = ctx, arm = armTest(figure, body), skin = clothedPositions(body), points = [], q = geometry.attributes.position;
  for (let i = 0; i < q.count; i++) if (abs(q.getX(i)) < ctx.shoulder.x * 1.02) points.push(new Vector3().fromBufferAttribute(q, i));
  for (let i = 0; i < skin.length / 3; i++) if (!arm(i)) {
    const p = new Vector3().fromArray(skin, 3 * i);
    points.push(p.setX(p.x + .012 * sign(p.x)).setZ(p.z + .012 * sign(p.z)));
  }
  const middle = new Vector3(0, 0, ctx.shoulder.z), cut = (y0, y1) => girdle(points, middle, belt + y0, belt + y1);
  const parts = [cut(low - .01 - abs(tilt), lerp(low, high, .4)), cut(lerp(low, high, .3), lerp(low, high, .7)), cut(lerp(low, high, .6), high + .004)];
  // Tied tight, it is nearly as wide above as below.
  const radius = (a, v) => { const all = parts.map(r => r(a)), most = max(...all); return lerp(most, v < .5 ? lerp(all[0], all[1], 2 * v) : lerp(all[1], all[2], 2 * v - 1), .55) + .007; };
  const at = (a, v, h) => { const r = radius(a, clamp(v, 0, 1)) + h; return new Vector3(r * sin(a), belt + lerp(low, high, v) - tilt * cos(a), middle.z + r * cos(a)); };
  const cols = simple || level ? 44 : 96, crease = (a, v) => .0009 * sin(9 * v + 2 * sin(a * 2)) * sin(PI * v);
  grid(cols, turned.length + 7, (u, k) => {
    const list = [...turned.slice(0, 3), ...Array.from({ length: 8 }, (_, i) => [lerp(.016, .984, (i + 1) / 9), 1]), ...turned.slice(3)], [v, h] = list[Math.min(list.length - 1, Math.round(k * (turned.length + 7)))];
    const a = 2 * PI * u - PI;
    return at(a, v, thick * h - .0015 + crease(a, v));
  }, (u, v) => shade(dye, v === 0 || v === 1 ? .7 : 1));
  // The outer end lies over the turn below it, with its edge at the back.
  return at;
}

// The drum of a woman's sash: a square loop of it at the back, over a small cushion,
// with the end of the sash showing below and a short end on either side.
function drum(ctx, at, dye) {
  const { grid, level, simple } = ctx, fine = !level && !simple, half = .142, cols = fine ? 20 : 8;
  const back = v => at(PI, v, 0).z, y = v => at(PI, v, 0).y, high = y(1), low = y(0), tall = .29;
  const profile = [[.012, .004], [.022, .020], [.024, .040], [.012, .060], [-.03, .072], [-.09, .076], [-.15, .074], [-.21, .068], [-.248, .058], [-.264, .044], [-.262, .028], [-.244, .018], [-.20, .014], [-.12, .012]];
  const line = through(profile.map(([dy, out]) => new Vector3(0, high + dy, back(clamp(1 + dy / (high - low), 0, 1)) - out)));
  const rows = fine ? 40 : 18;
  // Its face is flat from side to side; the body behind it is round.
  const face = (u, v, h) => { const p = line(v), s = 2 * u - 1; return new Vector3(s * half * (1 - .02 * bell((v - .1) / .1)), p.y, p.z + .010 * s * s - h); };
  grid(cols, rows, (u, v) => face(u, v, 0), (u, v) => shade(dye, .93 + .1 * smoothstep(v, 0, .3) - .25 * smoothstep(v, .82, 1)));
  // Its sides show the folded cloth inside.
  for (const s of [0, 1]) grid(3, rows, (u, v) => { const p = face(s, v * .72, 0); return p.set(p.x + (s ? -1 : 1) * .012 * min(1, 3 * u), p.y - .004 * min(1, 3 * u), lerp(p.z + .002, back(.4) + .01, max(0, u - .33) * 1.5)); }, (u, v) => shade(dye, .72 - .2 * u));
  // The end hangs out a hand below it.
  grid(cols, 6, (u, v) => { const s = 2 * u - 1; return new Vector3(s * half * .99, high - tall + .055 - .075 * v, back(0) - .030 - .010 * sin(PI * v) + .010 * s * s); }, (u, v) => shade(dye, v > .95 ? .75 : .97));
  for (const s of [-1, 1]) grid(fine ? 8 : 4, 6, (u, v) => new Vector3(s * lerp(half - .02, half + .026, u), high - .135 - .075 * v + .006 * u, back(.4) - .030 - .004 * sin(PI * v) + .012 * u), (u, v) => shade(dye, u === 1 ? .75 : .92));
}

// What goes round it: a cord over the middle, and a soft scarf along the upper edge.
function cords(ctx, at, cord, scarf) {
  const { grid, level, simple } = ctx, fine = !level && !simple;
  // The cord goes round over the sash and through the drum, which it holds up.
  const steps = fine ? 80 : 40;
  ctx.band(Array.from({ length: steps + 1 }, (_, i) => at(2 * PI * i / steps - PI, .47, .0085)), .0042, cord);
  const knot = at(0, .47, .010);
  for (const [dx, dy, r] of [[-.006, .001, .0062], [.006, -.001, .0062]]) ctx.band(Array.from({ length: 7 }, (_, i) => { const t = i / 6; return knot.clone().add(new Vector3(dx + .009 * (t - .5), dy + .014 * (t - .5), .002 + .004 * sin(PI * t))); }), r, cord);
  for (const s of [-1, 1]) ctx.band(Array.from({ length: 12 }, (_, i) => { const t = i / 11, a = s * (.05 + .46 * t); return at(a, .47 + .055 * sin(PI * min(1, t * 1.1)) * (s > 0 ? 1 : .8) + .02 * t, .0135); }), .0038, cord);
  // A soft scarf over the cushion shows along the upper edge, tucked in at the front.
  grid(fine ? 72 : 32, 5, (u, v) => {
    const a = (2 * u - 1) * (PI - .35), f = 1 - smoothstep(abs(a), .2, 2.6), p = at(a, 1, 0), puff = (.010 + .009 * f) * (1 + .12 * sin(23 * a) * f);
    return p.add(new Vector3(0, -.006 + puff * 1.25 * sin(PI * .5 * min(1, 1.4 * v)), 0)).addScaledVector(new Vector3(sin(a), 0, cos(a)), .006 * cos(PI * v) + .003);
  }, (u, v) => shade(scarf, .86 + .16 * sin(PI * v)));
}

// A man's sash is a hand wide and tied flat at the back, in the shell's mouth knot:
// one end points up, the other to the side.
function shell(ctx, at, dye) {
  const { grid, level, simple } = ctx, fine = !level && !simple, cols = fine ? 10 : 5;
  const c = at(PI - .16, .5, .006), leaf = (points, h, tone) => {
    const [a, b, d, e] = points;
    grid(cols, cols, (u, v) => {
      const x = lerp(lerp(a[0], b[0], u), lerp(e[0], d[0], u), v), y = lerp(lerp(a[1], b[1], u), lerp(e[1], d[1], u), v);
      return new Vector3(c.x + x, c.y + y, c.z - h - .005 * sin(PI * u) * sin(PI * v) + .9 * x * x);
    }, (u, v) => shade(dye, tone * (min(u, v, 1 - u, 1 - v) < .02 ? .72 : 1)));
  };
  leaf([[-.052, -.030], [.050, -.044], [.054, .030], [-.048, .042]], .006, .95);
  leaf([[-.012, -.004], [.040, .034], [.020, .092], [-.040, .052]], .013, 1.03);
  leaf([[-.020, -.040], [.030, -.010], [-.030, .044], [-.066, .010]], .018, 1.0);
  leaf([[-.074, -.052], [-.030, -.066], [.002, -.014], [-.044, .004]], .011, .9);
}

// ---- The whole garment

// What is tied keeps its shape: all of the knot goes with one place at the back.
const knots = new WeakMap();
function* tied(figure, material) {
  for (const { ctx, work } of knots.get(figure) ?? []) {
    const { position, skinIndex, skinWeight } = ctx.geometry.attributes, spot = new Vector3(0, ctx.belt + .05, ctx.shoulder.z - .15), p = new Vector3();
    let best = 0, least = Infinity;
    for (let i = 0; i < position.count; i++) { const d = p.fromBufferAttribute(position, i).distanceToSquared(spot); if (d < least) { least = d; best = i; } }
    const mesh = yield* sew(ctx, work), own = mesh.geometry.attributes;
    for (let i = 0; i < own.position.count; i++) for (let j = 0; j < 4; j++) {
      own.skinIndex.setComponent(i, j, skinIndex.getComponent(best, j));
      own.skinWeight.setComponent(i, j, skinWeight.getComponent(best, j));
    }
    mesh.material = material;
    mesh.userData.sewn = true;
    delete mesh.userData.coatInsert;
  }
  knots.delete(figure);
}

const cloth = { color: '#5d6f86', weave: 'crepe', lining: '#d9cbb0' };
const bodice = {
  sleeve: .36, ease: .015, neck: -.010, vee: .052, veeWidth: .062, collared: true, whole: true, reach: .4,
  decorate(ctx) {
    const style = styleOf(ctx.figure, ctx.options), women = style === 'women', lie = outside([ctx.mesh]);
    const dye = new Color(ctx.options.obi ?? (women ? '#b8964f' : '#2b2f38'));
    ctx.under = shade(ctx.main, .55);
    collar(ctx, lie, style);
    const later = (at, knot) => knots.set(ctx.figure, [...knots.get(ctx.figure) ?? [], { ctx, work: c => knot(c, at, dye) }]);
    if (women) {
      const at = sash(ctx, { low: -.035, high: .118, dye });
      cords(ctx, at, new Color('#8c3b3a'), new Color('#e2c9bd'));
      later(at, drum);
    } else later(sash(ctx, { low: -.072, high: .016, dye, tilt: .022, thick: .0045 }), shell);
  },
};
const cuts = Object.fromEntries(styles.map(style => [style, skirt({
  ...cloth, cut: 'wrap', length: 1.955, flare: 0, band: .016, tuck: style === 'women', lining: new Color(cloth.lining), draft: lower, bodice, loose: true,
})]));

// The sleeve is as deep as custom has it: a third of the height for women, open to the
// body below the arm, where the wide sash needs the room. For men it is sewn shut there.
const sleeveCut = (figure, style) => {
  const tall = figure.nativeHeight ?? 1.7, h = tall / 1.65;
  return style === 'women' ? { seam: .075, reach: .97, depth: .49 * h, hole: .225 * h, mouth: .23 * h }
    : { seam: .080, reach: .97, depth: .47 * h, hole: .24 * h, mouth: .26 * h, closed: true };
};

const kimonoPiece = {
  ...cuts.women, options: ['color', 'style', 'obi', 'wear'],
  install: Object.assign(function* (context) {
    const { figure, options, own } = context;
    adultsOnly(figure, 'A kimono');
    const style = styleOf(figure, options), first = figure.lod.map(level => level.length);
    const body = yield* cuts[style].install({ ...context, options: { cut: 'straight', ...options, trim: options.color ?? cloth.color } });
    const made = figure.lod.map((level, n) => level.slice(first[n]).filter(m => /^Garment_(top|bottom)$/.test(m.material.name)));
    const dye = new Color(options.color ?? cloth.color), material = yield* textileInSteps('sleeves', own, !figure.atLeast('cloth', 'woven'), cloth.weave);
    yield* tied(figure, material);
    const wide = yield* wideSleeves({ figure, own, shells: made[0].filter(m => m.material.name === 'Garment_top'), under: made[0], material, dye, lining: new Color(cloth.lining), cut: sleeveCut(figure, style) });
    const { sleeves } = body;
    return { ...body, sleeves: {
      * hang(level) { yield* sleeves?.hang(level) ?? []; yield; wide.hang(level); },
      release(level) { wide.release(level); sleeves?.release(level); },
      * ahead(level) { yield* sleeves?.ahead?.(level) ?? []; },
    } };
  }, { dye: cloth.color }),
};

export const kimono = includePatterns({ kimono: kimonoPiece });

const registered = new WeakSet();

/** Add the kimono to the built-in wardrobe or one of your own. */
export function registerKimono(library = standard) {
  if (registered.has(library)) return library;
  for (const [id, piece] of Object.entries(kimono)) library.wardrobe.register(id, piece);
  registered.add(library);
  return library;
}
