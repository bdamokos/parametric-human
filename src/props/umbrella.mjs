// MIT code · CC0 1.0 procedural geometry. A stick umbrella and a compact one
// that folds in three, each with a crook or a straight grip. Metres.
import { BufferGeometry, Color, DataTexture, DoubleSide, Float32BufferAttribute, Group, LinearFilter, LinearMipmapLinearFilter, MathUtils,
  Mesh, MeshPhysicalMaterial, MeshStandardMaterial, RepeatWrapping, SRGBColorSpace, TubeGeometry, CatmullRomCurve3 } from 'three';
import { expectOptions } from '../shared/options.mjs';
import { DETAIL, builder, v } from './parts.mjs';

const { degToRad, lerp, clamp, smoothstep } = MathUtils, { PI, sin, cos, sqrt, abs, max, min, hypot } = Math;
const RIBS = 8, WEDGE = PI / RIBS, TILE = .064;

/**
 * The measures of both types. The origin of the model is the middle of the grip
 * and +Y runs up the shaft. `rib` is the length of a rib along its curve, which
 * slopes by `slope` degrees at the crown and at the hem. `crown` is the height
 * of the crown closed and open.
 */
export const umbrellas = Object.freeze({
  stick: Object.freeze({ rib: .6, slope: [5, 48], crown: [.72, .72], folds: 1, brace: { at: .27, length: .3 }, shaft: .0055, tip: .062, roll: .00042 }),
  compact: Object.freeze({ rib: .53, slope: [6, 44], crown: [.245, .58], folds: 3, brace: { at: .1, length: .118 }, shaft: .0058, tip: .009, roll: .00034 }),
});
const HANDLES = ['crook', 'straight'];

// How the ribs run at an opening: the distance from the shaft, the height below
// the crown and the slope at `count` + 1 places along a rib.
function meridian({ rib, slope: [first, last], folds }, open, count) {
  const unfold = folds > 1 ? smoothstep(open, .12, 1) : open, middle = degToRad((first + last) / 2), bend = degToRad(last - first) * smoothstep(open, .7, 1);
  const rows = [], step = rib / count;
  let r = .0068, y = 0;
  for (let i = 0; i <= count; i++) {
    const s = i / count, angle = part => {
      const fold = min(folds - 1, Math.floor(part * folds)), closed = (fold % 2 ? -1 : 1) * PI / 2;
      return lerp(closed, middle, unfold) + (part - .5) * bend;
    };
    if (i) {
      const a = angle(s - .5 / count);
      r += cos(a) * step;
      y -= sin(a) * step;
    }
    // A folded section lies outside the one before it.
    rows.push({ s: s * rib, r: r + s * folds * (folds > 1 ? .0055 : 0) * (1 - unfold), y, a: angle(min(s, .9999)) });
  }
  return rows;
}

const pick = (rows, s, rib) => {
  const x = clamp(s / rib, 0, 1) * (rows.length - 1), i = min(rows.length - 2, Math.floor(x)), t = x - i, a = rows[i], b = rows[i + 1];
  return { r: lerp(a.r, b.r, t), y: lerp(a.y, b.y, t), a: lerp(a.a, b.a, t) };
};

// Most columns of rolled cloth go to the outer turn, the one in sight.
const along = x => 1 - (1 - x) ** 2.4;

// How far cloth of half a panel's width winds round the closed ribs: the
// distance from the shaft and the turn at `count` + 1 places. Rolled, the layers
// of all panels lie on one another; loose, a flap stands straight out.
function winding(from, half, thick, loose, count) {
  const list = [[from, 0]];
  let r = from, turn = 0;
  for (let i = 1; i <= 6 * count; i++) {
    const step = half * (along(i / (6 * count)) - along((i - 1) / (6 * count)));
    const out = min(1, loose + (1 - loose) * RIBS * thick / (PI * r));
    r += out * step;
    turn += sqrt(1 - out * out) * step / r;
    if (i % 6 === 0) list.push([r, turn]);
  }
  return list;
}

// Streaks of dark and light along a varnished cane.
function cane() {
  const w = 64, h = 256, pixels = new Uint8Array(4 * w * h);
  let state = 7;
  const next = () => (state = Math.imul(state, 48271) >>> 0) / 2 ** 32, streaks = Array.from({ length: 22 }, () => [next() * w, .6 + 2.6 * next() ** 2, next() * 7, .4 + next()]);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let tone = .82 + .05 * next();
    for (const [at, wide, phase, deep] of streaks) {
      const d = abs((x - at - 2.2 * sin(2 * PI * y / h + phase) + 1.5 * w) % w - w / 2);
      tone -= .16 * deep * Math.exp(-((d / wide) ** 2)) * (.7 + .3 * sin(4 * PI * y / h + 3 * phase));
    }
    pixels.set([255 * tone, 255 * tone ** 1.25, 255 * tone ** 1.6, 255].map(c => clamp(c, 0, 255)), 4 * (y * w + x));
  }
  const map = new DataTexture(pixels, w, h);
  map.wrapS = map.wrapT = RepeatWrapping;
  map.colorSpace = SRGBColorSpace;
  map.magFilter = LinearFilter;
  map.minFilter = LinearMipmapLinearFilter;
  map.generateMipmaps = map.needsUpdate = true;
  return map;
}

const looks = {
  canopy: { color: '#26354a', roughness: .8 }, ribs: { color: '#3a3d42', roughness: .34, metalness: .85 }, shaft: { color: '#c3c7cb', roughness: .24, metalness: .95 },
  metal: { color: '#b9bdc2', roughness: .28, metalness: .9 }, plastic: { color: '#1d1f22', roughness: .5 }, wood: { color: '#9a5a30', roughness: .42 }, rubber: { color: '#25272a', roughness: .74 },
};

/**
 * An umbrella with its origin in the middle of the grip and +Y up the shaft. A
 * crook opens towards -Z. `open` goes from 0, rolled up and strapped, to 1.
 * `userData.setOpen(open)` moves the ribs, runner and cloth.
 */
export function createUmbrella(options = {}) {
  expectOptions(options, ['type', 'handle', 'open', 'level', 'colors', 'size'], 'option for an umbrella');
  const { type = 'stick', handle = type === 'stick' ? 'crook' : 'straight', open = 1, level = 'live', colors = {}, size = 1 } = options, detail = DETAIL[level], base = umbrellas[type];
  if (!detail) throw RangeError('Unknown level ' + level);
  if (!base) throw RangeError('Unknown umbrella ' + type);
  if (!HANDLES.includes(handle)) throw RangeError('Unknown handle ' + handle);
  if (!(size >= .7 && size <= 1.4)) throw RangeError('The size of an umbrella must be from .7 to 1.4');
  expectOptions(colors, Object.keys(looks), 'colour of an umbrella');
  const record = { ...base, rib: base.rib * size, crown: base.crown.map(y => y + (base.rib * (size - 1)) * (base.folds > 1 ? .34 : 1)), brace: { at: base.brace.at * size, length: base.brace.length * size } };
  const root = new Group(), materials = {}, fine = Boolean(detail.close), rough = !detail.spokes;
  root.name = 'umbrella';
  for (const [key, look] of Object.entries(looks)) {
    const Look = key === 'wood' ? MeshPhysicalMaterial : MeshStandardMaterial;
    materials[key] = new Look({ ...look, color: new Color(colors[key] ?? look.color) });
    materials[key].name = 'Thing_' + key;
  }
  Object.assign(materials.wood, { clearcoat: .7, clearcoatRoughness: .16 });
  materials.canopy.side = DoubleSide;
  // Both sides of the cloth write the shadow, so it does not depend on its winding.
  materials.canopy.shadowSide = DoubleSide;
  const grain = fine && handle === 'crook' ? cane() : null;
  if (grain) materials.wood.map = grain;
  else materials.wood.color.multiplyScalar(.62);

  // The grip and what does not move.
  const reach = grips(builder(detail), handle, record, materials, root, detail);
  // What slides: the crown with the ferrule, the runner, and the shaft of a compact one.
  const crown = part(b => {
    if (type === 'stick') {
      turnedUp(b, 'metal', [[0, .0085], [.004, .0085], [.009, .0062], [.014, .0052], [record.tip - .012, .0044], [record.tip - .003, .0036], [record.tip, .0018], [record.tip, 0]]);
      turnedUp(b, 'canopy', [[-.004, .021], [-.0008, .017], [.0022, .0105], [.0045, .0085]]);
    } else turnedUp(b, 'plastic', [[-.006, .0165], [.001, .0172], [.0045, .0165], [.0075, .013], [record.tip, .006], [record.tip, 0]]);
    turnedUp(b, 'plastic', [[-.016, .0072], [-.016, .0098], [-.003, .0098], [-.003, .0072]]);
  }, 'crown');
  const runner = part(b => {
    const long = type === 'stick' ? .058 : .03, r = record.shaft + .0016;
    turnedUp(b, 'plastic', [[-long, r], [-long, r + .0026], [-.012, r + .0026], [-.01, r + .0052], [0, r + .0052], [.001, r]]);
  }, 'runner');
  const shafts = type === 'stick' ? [] : [record.shaft, record.shaft - .0009, record.shaft - .0018];
  const slides = shafts.map((r, i) => part(b => b.rod('shaft', [0, 0, 0], [0, .19 * size, 0], r), 'shaft_' + i));
  if (type === 'stick') part(b => b.rod('shaft', [0, reach - .01, 0], [0, record.crown[1] + .004, 0], record.shaft), 'shaft');

  const cloth = surface('canopy'), wires = surface('ribs'), strap = surface('strap', materials.canopy);
  const flat = meridian(record, 1, 48);
  const state = { open: NaN, crown: 0, radius: 0, depth: 0, runner: 0, rows: flat };

  function surface(name, material = materials[name]) {
    const mesh = new Mesh(new BufferGeometry(), material);
    mesh.name = 'umbrella_' + name;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.userData.kind = '';
    root.add(mesh);
    return mesh;
  }
  function part(build, name) {
    const b = builder({ ...detail, close: false });
    build(b);
    const group = b.group(materials, 'umbrella_' + name);
    root.add(group);
    return group;
  }
  // Puts points into a mesh and keeps its buffers while the layout stays the same.
  function write(mesh, kind, points, uv, faces) {
    let { geometry } = mesh;
    if (mesh.userData.kind !== kind) {
      geometry.dispose();
      geometry = mesh.geometry = new BufferGeometry().setIndex(faces());
      geometry.setAttribute('position', new Float32BufferAttribute(points, 3)).setAttribute('uv', new Float32BufferAttribute(uv, 2));
      mesh.userData.kind = kind;
    } else {
      geometry.attributes.position.array.set(points);
      geometry.attributes.position.needsUpdate = true;
    }
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    geometry.computeBoundingBox();
    return geometry;
  }

  // The cloth. A panel spans two ribs. Where the ribs come closer than it is
  // wide it folds outwards, and rolled up it winds round the ribs.
  function drape(rows, open) {
    const loose = smoothstep(open, .0, .22), wound = open < .22, taut = smoothstep(open, .6, .95), { rib } = record;
    const n = wound ? fine ? 34 : rough ? 7 : 16 : fine ? 26 : rough ? 5 : 12, half = wound ? fine ? 26 : rough ? 5 : 12 : fine ? 9 : rough ? 1 : 4, columns = 2 * half + 1;
    const points = [], uv = [];
    for (let j = 0; j < RIBS; j++) for (let i = 0; i <= n; i++) {
      const share = i / n, s0 = share * rib, coils = wound && winding(pick(rows, s0, rib).r + .0016, max(1e-4, pick(flat, s0, rib).r * sin(WEDGE)), record.roll * (1 + 4 * loose), loose, half);
      for (let k = 0; k < columns; k++) {
        const even = k / half - 1, u = wound ? Math.sign(even) * (1 - along(1 - abs(even))) : even, arch = 1 - u * u, s = s0 * (1 - (wound ? .012 + .038 * loose : .05) * arch * share ** 3), at = pick(rows, s, rib), wide = pick(flat, s, rib).r * sin(WEDGE), chord = min(wide, at.r * sin(WEDGE));
        const middle = 2 * WEDGE * j + WEDGE;
        let x, y, turn;
        if (wound) {
          const [r, wind] = coils[half - abs(k - half)], side = Math.sign(u), l = 1 - abs(u);
          // The tip of the fold stands off a little, and cloth that is rolled by hand is never quite round.
          x = r + .0004 * side + (1 - loose) * (.0011 * l ** 12 + .0009 * share * sin(9 * share + 2.4 * j) * l);
          turn = middle + side * WEDGE * (1 - l) ** 2 + wind;
          y = at.y;
        } else {
          // Slack cloth hangs in folds between the ribs.
          const slack = sqrt(max(0, wide * wide - chord * chord));
          const deep = slack * (1 - abs(u) ** 1.5) * (1 - 2 * smoothstep(open, .42, .72)) * (1 - .45 * smoothstep(open, .22, .4)) + slack * .13 * (1 - taut) * smoothstep(open, .22, .34) * (sin(2 * PI * u + 1.9 * sin(3 * j)) + .5 * sin(4.4 * PI * u + 5 * sin(2 * j))) * (1 - u ** 4) - .016 * taut * chord * 2 * arch * sin(PI * min(1, share * 1.05));
          const out = at.r * cos(WEDGE) + deep * sin(at.a), side = u * chord;
          x = hypot(out, side);
          turn = middle + Math.atan2(side, out);
          y = at.y + deep * cos(at.a) + .0024;
          x += .0024 * sin(at.a);
        }
        points.push(x * sin(turn), y + state.crown, x * cos(turn));
        uv.push((j * 2 + 1 + u) * wide / TILE, s / TILE);
      }
    }
    write(cloth, `${wound}`, points, uv, () => {
      const index = [];
      for (let j = 0; j < RIBS; j++) for (let i = 0; i < n; i++) for (let k = 0; k < columns - 1; k++) {
        const a = j * (n + 1) * columns + i * columns + k, b = a + 1, c = a + columns, d = c + 1;
        index.push(a, c, b, b, c, d);
      }
      return index;
    });
    // The strap that keeps it closed.
    strap.visible = open < .02;
    if (strap.visible) {
      const s = (record.folds > 1 ? .8 : .7) * rib, at = pick(rows, s, rib), r = winding(at.r + .0016, pick(flat, s, rib).r * sin(WEDGE), record.roll, 0, 12).at(-1)[0] + .0024, round = rough ? 10 : 40, ring = [], ruv = [];
      for (const [h, d] of [[-.0065, -.002], [-.0065, 0], [.0065, 0], [.0065, -.002]]) for (let i = 0; i <= round; i++) {
        const a = 2 * PI * i / round + .4, q = r + d + (i > round * .86 ? .0011 : 0);
        ring.push(q * sin(a), state.crown + at.y + h, q * cos(a));
        ruv.push(a * r / TILE, h / TILE);
      }
      write(strap, 'strap', ring, ruv, () => {
        const index = [];
        for (let m = 0; m < 3; m++) for (let i = 0; i < round; i++) { const a = m * (round + 1) + i; index.push(a, a + 1, a + round + 1, a + 1, a + round + 2, a + round + 1); }
        return index;
      });
    }
  }

  // Ribs under the cloth, and the braces that the runner pushes them up with.
  function frame(rows) {
    const { rib, brace } = record, sides = fine ? 7 : rough ? 3 : 5, n = fine ? 26 : rough ? 5 : 12, points = [], uv = [], lines = [];
    const joint = pick(rows, brace.at, rib), gap = record.shaft + .006, drop = sqrt(max(0, brace.length ** 2 - (joint.r - gap) ** 2));
    state.runner = max(joint.y - drop, reach + .034 - state.crown);
    for (let j = 0; j < RIBS; j++) {
      const a = 2 * WEDGE * j, put = (r, y) => v(r * sin(a), y + state.crown, r * cos(a)), side = v(cos(a), 0, -sin(a));
      const under = (at, d) => put(at.r - d * sin(at.a), at.y - d * cos(at.a));
      lines.push([Array.from({ length: n + 1 }, (_, i) => under(pick(rows, rib * i / n, rib), .0008)), side, .0017]);
      const end = pick(rows, rib, rib);
      // A small cap keeps the corner of the cloth on the rib.
      if (!rough) lines.push([Array.from({ length: n + 1 }, (_, i) => put(end.r + cos(end.a) * (.009 * i / n - .006), end.y - sin(end.a) * (.009 * i / n - .006))), side, .0025]);
      const foot = put(gap, state.runner - .005), head = under(joint, .004), split = .0022;
      for (const k of rough ? [0] : [-1, 1]) lines.push([Array.from({ length: n + 1 }, (_, i) => foot.clone().lerp(head, i / n).addScaledVector(side, k * split)), side, rough ? .0016 : .0011]);
      // The thin link that folds the next section of a compact rib.
      if (record.folds > 1 && !rough) lines.push([Array.from({ length: n + 1 }, (_, i) => under(pick(rows, rib * lerp(.13, .42, i / n), rib), .0075 * (.25 + .75 * state.open) * sin(PI * min(1, .15 + i / n)) + .001)), side, .0007]);
    }
    const p = v(), way = v(), out = v();
    for (const [line, side, r] of lines) line.forEach((q, i) => {
      way.subVectors(line[min(n, i + 1)], line[max(0, i - 1)]).normalize();
      out.crossVectors(way, side).normalize();
      for (let k = 0; k <= sides; k++) {
        const t = 2 * PI * k / sides;
        p.copy(q).addScaledVector(side, r * cos(t)).addScaledVector(out, r * sin(t));
        points.push(p.x, p.y, p.z);
        uv.push(k / sides, i / n);
      }
    });
    write(wires, 'wires', points, uv, () => {
      const index = [];
      lines.forEach((_, l) => {
        for (let i = 0; i < n; i++) for (let k = 0; k < sides; k++) { const a = (l * (n + 1) + i) * (sides + 1) + k, b = a + sides + 1; index.push(a, a + 1, b, a + 1, b + 1, b); }
      });
      return index;
    });
  }

  function setOpen(value) {
    if (!(value >= 0 && value <= 1)) throw RangeError('An umbrella opens from 0 to 1');
    if (value === state.open) return root;
    const rows = meridian(record, value, 48), last = rows.at(-1);
    Object.assign(state, { open: value, rows, crown: lerp(...record.crown, record.folds > 1 ? smoothstep(value, 0, .3) : 1), radius: last.r, depth: -min(...rows.map(row => row.y)) });
    drape(rows, value);
    frame(rows);
    crown.position.y = state.crown;
    runner.position.y = state.crown + state.runner;
    slides.forEach((slide, i) => { slide.position.y = lerp(reach - .012, state.crown - .186 * size, i / 2); });
    return root;
  }
  setOpen(open);
  const grip = Object.freeze({ radius: handle === 'crook' ? .0115 : type === 'stick' ? .0135 : .0148, half: .045 });
  Object.assign(root.userData, {
    type, handle, record, materials, grip, state, setOpen,
    // The lowest part of the open umbrella at a distance from the shaft, above the grip.
    under(distance) {
      const { rows, crown } = state, { rib, brace } = record, joint = pick(rows, brace.at, rib), out = distance / cos(WEDGE);
      let row = rows.findIndex(({ r }) => r >= out);
      if (row < 0) row = rows.length - 1;
      const canopy = crown + rows[row].y - .01;
      return distance < joint.r ? min(canopy, crown + lerp(state.runner - .006, joint.y - .006, clamp(distance / joint.r, 0, 1))) : canopy;
    },
    dispose() {
      root.traverse(o => o.geometry?.dispose());
      Object.values(materials).forEach(m => m.dispose());
      grain?.dispose();
    },
  });
  return root;
}

// Turned about the shaft: [height, radius] pairs from the bottom up.
function turnedUp(b, material, profile, y = 0) {
  const round = b.detail.round;
  b.loft(material, profile.map(([h, r]) => Array.from({ length: round }, (_, i) => { const a = 2 * PI * i / round; return v(max(r, 1e-6) * sin(a), y + h, max(r, 1e-6) * cos(a)); })));
}

// Returns the height at which the grip ends and the shaft begins.
function grips(b, handle, record, materials, root, detail) {
  const compact = record.folds > 1, top = compact ? .05 : .066, tube = (material, points, r) => {
    const curve = new CatmullRomCurve3(points, false, 'centripetal');
    b.put(material, new TubeGeometry(curve, points.length * (detail.close ? 3 : 1), r, detail.close ? 20 : detail.tube));
  };
  if (handle === 'crook') {
    // Straight in the hand, then half a turn and a short end.
    const r = .0115, bend = compact ? .026 : .034, low = -.047, steps = detail.spokes ? 16 : 7, line = [v(0, top - .006, 0), v(0, .02, 0), v(0, -.015, 0), v(0, low, 0)];
    for (let i = 1; i <= steps; i++) { const a = PI * 1.04 * i / steps; line.push(v(0, low - bend * sin(a), -bend + bend * cos(a))); }
    line.push(line.at(-1).clone().add(v(0, .016, .0016)));
    tube('wood', line, r);
    b.ball('wood', line.at(-1), r);
    turnedUp(b, 'metal', [[top - .011, r], [top - .011, r + .0011], [top - .002, r + .0009], [top, record.shaft + .001], [top, record.shaft]]);
  } else {
    // Widest in the palm, with a cap for the wrist loop below and a button on a compact one.
    const r = compact ? .0148 : .0135, low = -.05;
    turnedUp(b, 'rubber', [[low, 0], [low, r * .7], [low + .002, r * .93], [low + .006, r * .99], [-.025, r * 1.04], [0, r * 1.05], [.025, r], [top - .012, r * .95], [top - .008, r * .93]]);
    if (detail.spokes) for (let k = -4; k <= 4; k++) turnedUp(b, 'rubber', [[k * .0085 - .0016, r * 1.0], [k * .0085, r * 1.085], [k * .0085 + .0016, r * 1.0]]);
    turnedUp(b, 'metal', [[top - .009, r * .95], [top - .008, r * .99], [top - .003, r * .95], [top, record.shaft + .002], [top, record.shaft]]);
    if (compact) b.rod('metal', [0, top - .019, r * .9], [0, top - .019, r + .0022], .0045);
    if (detail.spokes) {
      // It turns about its knot, so that it can hang whichever way the grip points.
      const loop = builder(detail), round = Array.from({ length: 25 }, (_, i) => { const t = i / 24, a = 2 * PI * t; return v(.017 * sin(a) * sin(PI * t) ** .5 * (1 - .35 * cos(a)), -.068 * (1 - cos(a)), .002 * sin(PI * t)); });
      loop.cord('plastic', round, .0013);
      const hangs = loop.group(materials, 'umbrella_loop');
      hangs.position.y = low + .002;
      root.add(hangs);
    }
  }
  root.add(b.group(materials, 'umbrella_grip'));
  return top;
}
