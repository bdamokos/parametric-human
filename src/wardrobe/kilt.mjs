// The kilt: one length of tartan with a flat apron at each end and knife pleats between
// them. It goes round the wearer's back, and the outer apron closes on the wearer's
// right. docs/world-dress.md tells where this comes from.
import { Color, DataTexture, LinearFilter, LinearMipmapLinearFilter, MathUtils, RepeatWrapping, SRGBColorSpace, Vector3 } from 'three';
import { library as standard } from '../library/default.mjs';
import { adultsOnly } from '../shared/grown.mjs';
import { clothDraft, hungCloth } from './hung-cloth.mjs';
import { includePatterns } from './patterns.mjs';
import { posedPatch } from './posed-patch.mjs';
import { skirt } from './skirt.mjs';
import { shade } from './coat-details.mjs';
import { textile } from './textiles.mjs';

const { abs, cos, exp, max, min, PI, round, sin } = Math;
const { clamp, lerp, smoothstep } = MathUtils;
const bell = x => exp(-x * x), pitch = .064, sett = .148;

// ---- The tartan

// Half of the pattern in threads. It is mirrored at both ends, the same in warp and
// weft. This is nobody's clan or regiment: the colours are free to choose.
const counts = [['line', 4], ['ground', 30], ['dark', 6], ['second', 8], ['dark', 6], ['second', 30], ['dark', 4], ['white', 3]];
function threads(dyes) {
  const half = counts.flatMap(([name, n]) => Array(n).fill(dyes[name]));
  return [...half, ...half.toReversed()];
}
// Where the two white lines cross: what is not of this cloth takes its colour from there.
const plain = .5 * sett / pitch;

function tartan(own, dyes) {
  const size = 512, list = threads(dyes), data = new Uint8Array(4 * size * size), c = new Color();
  const at = i => list[Math.floor((i + .5) / size * list.length) % list.length];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    // A two-and-two twill shows both threads as fine slanting lines.
    const warp = (x + y >> 1) % 2;
    c.copy(at(x)).lerp(at(y), warp ? .78 : .22).convertLinearToSRGB();
    data.set([255 * c.r, 255 * c.g, 255 * c.b, 255], 4 * (y * size + x));
  }
  const map = own(new DataTexture(data, size, size));
  Object.assign(map, { name: 'tartan', colorSpace: SRGBColorSpace, wrapS: RepeatWrapping, wrapT: RepeatWrapping, magFilter: LinearFilter, minFilter: LinearMipmapLinearFilter, anisotropy: 8, generateMipmaps: true, needsUpdate: true });
  map.repeat.setScalar(pitch / sett);
  return map;
}

// ---- The cut

const outerEdge = -.98, outerEnd = 1.02, innerEdge = .90, number = 25;
const leather = new Color('#2a211c'), metal = new Color('#c9ccd0');

// High on the hips, where a shirt may hang over it, it is no thicker than it has to be.
const apron = d => .0030 * smoothstep(d, 0, .02) + .0032 * smoothstep(d, .13, .25);

function draft(pattern, fit, level, main) {
  const { length, width, front, back, leg, clearance } = fit, columns = [], radius = .5 * (width + .5 * (front + back));
  // Along the cloth from the edge of the outer apron, once round, to that of the inner one.
  const flat = level ? 9 : 22, phases = level ? [0, .55, .9] : [0, .25, .55, .82, .94];
  for (let i = 0; i <= flat; i++) columns.push({ at: lerp(outerEdge, outerEnd, i / flat), split: !i, u: i / flat, rim: true });
  const from = outerEnd, to = 2 * PI + outerEdge, step = (to - from) / number;
  const pleats = [];
  for (let k = 0; k < number; k++) for (const q of phases) if (k || q) pleats.push({ at: from + (k + q) * step, k, q });
  // The inner apron lies under the outer one.
  const inner = [];
  for (let i = 0; i <= flat; i++) inner.push({ at: lerp(to, 2 * PI + innerEdge, i / flat), under: i / flat });
  const cloth = [...columns, ...pleats, ...inner];
  // The seam of the net is at the back.
  const turn = cloth.findIndex(c => c.at > PI), ordered = [...cloth.slice(turn).map(c => ({ ...c, a: c.at - 2 * PI })), ...cloth.slice(0, turn).map(c => ({ ...c, a: c.at }))];
  const rows = [], add = (d, lift = 0, tone = 1) => rows.push({ d, lift, tone });
  add(.001, .0014, .9); add(.004, .0026); add(.020, .0026); add(.024, .0014, .82); add(.026, .001);
  const n = level ? 14 : 36;
  for (let i = 1; i <= n; i++) add(lerp(.026, length - .004, i / n));
  add(length, 0, .92); add(length - .001, -.0016, .75); add(length - .012, -.0026, .75);
  const fell = .185;
  function point(column, row) {
    const t = clamp(row.d / length, 0, 1), free = smoothstep(row.d, fell - .03, length), detail = column.at === undefined;
    let { a } = column, lift = row.lift, tone = row.tone;
    if (column.k !== undefined) {
      // Each pleat laps over the next one. They are sewn down over the hips and swing below.
      const { q } = column, depth = lerp(.0022, .0175, free);
      lift += depth * (q > .82 ? lerp(1, .1, (q - .82) / .18) : q / .82) - .35 * depth;
      a -= step * .10 * free * (q === 0 ? 1 : 0);
      tone *= q === 0 ? lerp(.7, .45, free) : q > .9 ? .72 : 1;
    } else if (column.under !== undefined) lift -= .003 * smoothstep(row.d, 0, .02) + .002 * column.under * free;
    else if (!detail) {
      // The outer apron lies flat over the inner one, a little shaped at its free edge.
      lift += (apron(row.d) + .0015 * free * sin(2.6 * column.u + .5)) * (1 - smoothstep(column.u, .84, 1));
      if (!column.u) tone *= .6;
    }
    const side = sin(a), face = cos(a), pressed = smoothstep(abs(side), .66, .96) * (1 - smoothstep(row.d, .32, .46)), flare = pattern.flare * free * (face < .5 ? 1 : .45 + .55 * (1 - face));
    const r = width - clamp(width - leg - .008, 0, .008) * bell((t - .8) / .4) + flare;
    const x = side * (r + lift - pressed * max(0, r - clearance)), z = face * (1 + .38 * side ** 2) * ((face > 0 ? front : back) + lift + .6 * flare);
    // Pleated to the sett: the pattern goes on across the pleats as if the cloth were flat.
    const thread = detail ? [plain, plain] : [radius * column.at / pitch, (length - row.d) / pitch];
    return { a, d: row.d, x, z, flare, lift, thread, color: row.color ?? shade(main, tone) };
  }
  function details(grid) {
    const mm = 1 / (1000 * radius), over = .0075, dark = shade(leather, .6);
    // Leather straps with their buckles close it on the right, at the waist and on the hip.
    for (const d0 of [.030, .118]) {
      const a0 = outerEdge + 34 * mm, a1 = outerEdge - 74 * mm;
      grid(level ? 8 : 18, 4, (u, v) => {
        const a = lerp(a0, a1, u), rim = v === 0 || v === 1, tip = u > .9 ? 1 - .5 * (u - .9) / .1 : 1;
        return [a, d0 + .013 * tip * (v - .5) * 2 * .62, lerp(.0043, .0030, smoothstep(outerEdge - a, -.02, .03)) - (rim ? .0012 : 0), rim ? dark : leather];
      });
      // The frame stands on the pleats behind the apron.
      const middle = outerEdge - 40 * mm, corner = x => Math.sign(x) * abs(x) ** .45;
      grid(level ? 14 : 28, 3, (u, v) => {
        const w = 2 * PI * u, s = lerp(.72, 1, v);
        return [middle + 11 * mm * s * corner(cos(w)), d0 + .0135 * s * corner(sin(w)), .0034 + .0014 * sin(PI * v), metal];
      });
    }
    // A pin weighs down the free corner of the outer apron. It goes through that alone.
    const px = outerEdge + 52 * mm, top = length - .150, tall = .078;
    grid(level ? 6 : 10, level ? 8 : 16, (u, v) => {
      const w = 2 * PI * u, thin = .0024 * (1 - .35 * v) * (v === 0 || v === 1 ? .2 : 1);
      return [px + 1000 * mm * thin * cos(w), top + tall * v, over + .003 + thin * sin(w), metal];
    });
    grid(level ? 10 : 20, 2, (u, v) => { const w = 2 * PI * u, s = lerp(.35, 1, v); return [px + 8 * mm * s * cos(w), top + .010 + .008 * s * sin(w), over + .0062 - .002 * v, metal]; });
    if (pattern.sporran) chain(grid, { mm, level, over });
  }
  return { rows, columns: ordered, point, edge: shade(main, .85), details };
}

// The sporran: a leather pouch that hangs from a chain in front, a hand below the waist.
// Chain and strap run round the hips from its two upper corners.
const pouch = { top: .175, tall: .165, half: 74 };
function chain(grid, { mm, level, over }) {
  const { top, half } = pouch;
  for (const s of [-1, 1]) grid(level ? 10 : 26, 3, (u, v) => {
    const a = s * lerp(half * .72 * mm, PI, u), w = 2 * PI * v / 3;
    return [a, lerp(top + .006, .085, smoothstep(u, 0, .55)) + .0028 * cos(w), lerp(over, .0032, smoothstep(u, .12, .45)) + .0008 + .0016 * sin(w), u < .42 ? metal : leather];
  });
}

// The pouch itself, `[x, d, out]` in metres: across, down from its upper edge and off the kilt.
function pouched(grid, level) {
  const { tall, half } = pouch, mm = .001, hide = new Color('#3b2a20'), cols = level ? 12 : 26, rows = level ? 10 : 22;
  const wide = v => half * (.80 + .20 * sin(PI * clamp(.12 + .8 * v, 0, 1))) * (1 - .55 * smoothstep(v, .72, 1) ** 2.2);
  grid(cols, rows, (u, v) => {
    const s = 2 * u - 1, across = 1 - abs(s) ** 5, down = min(1, 7 * v) * min(1, 5 * (1 - v));
    return [s * wide(v) * mm, v * tall, .026 * across ** .6 * max(0, down) ** .5 - .004, shade(hide, u === 0 || u === 1 || v === 0 || v === 1 ? .6 : 1)];
  });
  // Its back, which shows where it stands off the lap.
  grid(cols, rows, (u, v) => [(1 - 2 * u) * wide(v) * mm, v * tall, -.004, shade(hide, .6)]);
  // The flap, with a stud in the middle.
  grid(cols, rows >> 1, (u, v) => {
    const s = 2 * u - 1, low = .088 * (1 - .32 * s * s), across = 1 - abs(s) ** 5;
    return [s * wide(v * low / tall) * 1.01 * mm, low * v - .001, .0265 * across ** .6 * min(1, 7 * v * low / tall + .08) ** .5 + (v === 1 ? -.001 : .0025), shade(hide, v === 1 || u === 0 || u === 1 ? .55 : 1.25)];
  });
  grid(12, 3, (u, v) => { const w = 2 * PI * u, r = 6 * (1 - v); return [r * mm * cos(w), .070 + .001 * r * sin(w), .0305 + .004 * sin(PI / 2 * v), metal]; });
  // Three tassels hang over it from fine chains.
  for (const x0 of [-34, 0, 34]) {
    const from = .078 + (x0 ? 0 : .012);
    grid(6, 8, (u, v) => { const w = 2 * PI * u, r = v < .2 ? 1.6 : lerp(4.5, 7, (v - .2) / .8); return [(x0 + r * cos(w)) * mm, from + .060 * v, .031 - .010 * v * (x0 ? 1.1 : .8) + .001 * r * sin(w) * .8, v < .3 && v > .1 ? metal : shade(hide, .7)]; });
  }
}

// Leather does not bend with the cloth: the pouch hangs from its upper edge, and lies as
// a whole on what the apron lies on, in a stride or on a lap.
function* sporran({ figure, own, skirts }) {
  const pelvis = figure.skeleton.bones.indexOf(figure.bones.pelvis), drafts = [], x = new Vector3(), y = new Vector3(), z = new Vector3(), at = new Vector3(), v = [0, 0, 0];
  const fronts = skirts.map(mesh => {
    const { position } = mesh.geometry.attributes, spots = [];
    let belt = -Infinity;
    for (let i = 0; i < position.count; i++) belt = max(belt, position.getY(i));
    for (let i = 0; i < position.count; i++) {
      const d = belt - position.getY(i) - pouch.top;
      if (position.getZ(i) > .02 && abs(position.getX(i)) < .001 * pouch.half && d > -.015 && d < pouch.tall) spots.push({ i, x: position.getX(i), d, p: new Vector3() });
    }
    // Three places to hold it by: the middle of the upper edge, and both sides below it.
    const beside = (a, b, c, d) => spots.filter(s => s.x >= a && s.x <= b && s.d >= c && s.d <= d);
    return { patch: posedPatch(mesh), spots, holds: [beside(-.045, .045, -.015, .02), beside(-.074, -.02, .06, .13), beside(.02, .074, .06, .13)] };
  });
  for (const level of [0, 1]) {
    const draft = clothDraft(), points = [];
    pouched((cols, rows, spot) => {
      const from = draft.count, n = cols + 1;
      for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
        const [px, d, out, color] = spot(i / cols, j / rows);
        draft.vertex(color, px / pitch, d / pitch, [[pelvis, 1]]);
        points.push([px, d, out]);
      }
      for (let j = 1; j <= rows; j++) for (let i = 1; i <= cols; i++) { const c = from + j * n + i; draft.index.push(c - n - 1, c - 1, c, c - n - 1, c, c - n); }
    }, level);
    draft.laid.push({ start: 0, lay(P) { points.forEach(([a, b, c], n) => { for (const [e, k] of ['x', 'y', 'z'].entries()) P[3 * n + e] = at[k] + a * x[k] + b * y[k] + c * z[k]; }); } });
    drafts.push(draft);
    yield;
  }
  const middle = (list, to) => { to.set(0, 0, 0); for (const s of list) to.add(s.p); return to.divideScalar(list.length || 1); }, right = new Vector3(), left = new Vector3();
  function settle(gravity, level = 0) {
    const { patch, spots, holds } = fronts[level];
    patch.refresh();
    for (const s of spots) { patch.read(s.i, v, 0); s.p.set(...v); }
    middle(holds[0], at); middle(holds[1], right); middle(holds[2], left);
    x.subVectors(left, right).normalize();
    y.addVectors(left, right).multiplyScalar(.5).sub(at);
    y.addScaledVector(x, -y.dot(x)).normalize();
    // Down, across and out: it lies on the outside of the apron.
    z.crossVectors(y, x);
    // Where the thighs stand out on both sides it rests on them, and the cloth gives a little.
    let most = 0, sum = 1;
    for (const s of spots) { const w = Math.exp(min(20, s.p.sub(at).dot(z) / .003)); sum += w; most += w * s.p.dot(z); }
    at.addScaledVector(z, max(0, most / sum) - .001);
  }
  const signs = level => { const { array } = skirts[level].geometry.attributes.position, { spots } = fronts[level]; return Array.from({ length: 40 }, (_, n) => array[3 * spots[Math.floor(n / 40 * spots.length)].i + n % 3]); };
  return yield* hungCloth({ figure, own, material: textile('sleeves', own, true, 'melton'), drafts, settle, signs });
}

// ---- The whole garment

const cloth = { color: '#274d3b', second: '#26304f', trim: '#b4362f' };
const cut = sporran => skirt({ color: '#ffffff', trim: '#ffffff', weave: 'wool', cut: 'wrap', length: .97, flare: .036, band: .001, draft, sporran });
const cuts = { true: cut(true), false: cut(false) };

const kiltPiece = {
  ...cuts.true, options: ['color', 'second', 'trim', 'sporran', 'wear'],
  install: Object.assign(function* (context) {
    const { figure, options: { color = cloth.color, second = cloth.second, trim = cloth.trim, sporran: worn = true, ...options }, own } = context;
    adultsOnly(figure, 'A kilt');
    if (typeof worn !== 'boolean') throw new TypeError('Expected true or false for the sporran of a kilt');
    const first = figure.lod.map(level => level.length), body = yield* cuts[worn].install({ ...context, options: { cut: 'straight', ...options } });
    const dyes = { ground: new Color(color), second: new Color(second), line: new Color(trim), dark: new Color('#15181c'), white: new Color('#ffffff') }, map = tartan(own, dyes);
    for (const [n, level] of figure.lod.entries()) for (const { material } of level.slice(first[n])) if (material.name === 'Garment_bottom') material.map = map;
    if (!worn) return body;
    const hung = yield* sporran({ figure, own, skirts: figure.lod.slice(0, 2).map((level, n) => level.slice(first[n]).find(m => m.material.name === 'Garment_bottom')) }), { sleeves } = body;
    return { ...body, sleeves: {
      * hang(level) { yield* sleeves?.hang(level) ?? []; yield; hung.hang(level); },
      over: level => hung.hang(level),
      release(level) { hung.release(level); sleeves?.release(level); },
      * ahead(level) { yield* sleeves?.ahead?.(level) ?? []; },
    } };
  }, { dye: cloth.color }),
};

export const kilt = includePatterns({ kilt: kiltPiece });

const registered = new WeakSet();

/** Add the kilt to the built-in wardrobe or one of your own. */
export function registerKilt(library = standard) {
  if (registered.has(library)) return library;
  for (const [id, piece] of Object.entries(kilt)) library.wardrobe.register(id, piece);
  registered.add(library);
  return library;
}
