// A pleated surgical mask and a folded respirator. Both are stretched over the
// face as it is, so they give way to an open mouth, and end below a pair of glasses.
import { Color, Matrix4 } from 'three';
import { earOf } from './ear.mjs';
import { Field, clamp, gather, lerp, pose, smooth, vec } from './field.mjs';
import { fabrics } from './fabrics.mjs';
import { choose, colour, orthosis } from './part.mjs';
import { Work } from './work.mjs';

const { abs, atan2, hypot, max, min, sin, cos, PI, sqrt, exp } = Math;
const degree = PI / 180, cell = 1.5 * degree, side = 105 * degree, top = 48 * degree, foot = -80 * degree;
const faceKinds = ({ material: { name = '' } }) => {
  if (name === 'Human_skin') return 'skin';
  if (/^(Beard|Moustache|Stubble|FacialHair|Facial)/i.test(name)) return 'beard';
  return /^Accessory_\w*?(glasses|round_wire|acetate|cat_eye|aviator|browline|rimless)\w*_(frame|hardware|lenses|rims|metal|pads)/.test(name) ? 'glasses' : null;
};

// The face as distances from a point behind the mouth, by the angle to the left and up.
class Face {
  constructor(figure) {
    this.figure = figure;
    figure.root.updateMatrixWorld(true);
    const { head } = figure.bones, at = name => vec().setFromMatrixPosition(figure.socket(name).matrixWorld), ears = [at('ear_l'), at('ear_r')];
    const eye = vec().setFromMatrixPosition(figure.bones.eye_l.matrixWorld);
    this.size = eye.distanceTo(ears[0]) / .073;
    const left = ears[0].clone().sub(ears[1]).normalize(), up = vec(0, 1, 0).transformDirection(figure.socket('head').matrixWorld);
    up.addScaledVector(left, -up.dot(left)).normalize();
    const front = left.clone().cross(up), centre = ears[0].clone().add(ears[1]).multiplyScalar(.5).addScaledVector(up, -.030).addScaledVector(front, .014);
    this.frame = head.matrixWorld.clone().invert().multiply(new Matrix4().makeBasis(left, up, front).setPosition(centre));
    this.field = new Field(Math.round(2 * side / cell) + 1, Math.round((top - foot) / cell) + 1, false);
    this.pieces = gather(figure, { centre: centre.clone().addScaledVector(front, .06), radius: .125, kind: faceKinds,
      joints: name => /^(head|jaw|eye)/.test(name) });
    this.world = new Matrix4();
    this.back = new Matrix4();
    this.eye = eye.applyMatrix4(new Matrix4().copy(head.matrixWorld).multiply(this.frame).invert());
    this.locate = this.locate.bind(this);
  }
  pose() {
    this.world.multiplyMatrices(this.figure.bones.head.matrixWorld, this.frame);
    this.back.copy(this.world).invert();
    pose(this.pieces);
    return this;
  }
  locate(x, y, z, out) {
    const { elements: e } = this.back, a = e[0] * x + e[4] * y + e[8] * z + e[12], b = e[1] * x + e[5] * y + e[9] * z + e[13], c = e[2] * x + e[6] * y + e[10] * z + e[14];
    const r = hypot(a, b, c), across = atan2(a, c), up = atan2(b, hypot(a, c));
    if (abs(across) > side + .1 || up > top + .1 || up < foot - .1) return false;
    out[0] = (across + side) / cell;
    out[1] = (top - up) / cell;
    out[2] = r;
    return true;
  }
  draw(kind, least) { return this.field.draw(this.pieces.filter(({ what }) => what === kind), this.locate, this.field.map(least ? 9 : 0), least); }
  read(map, across, up) { return this.field.at(map, (across + side) / cell, (top - up) / cell); }
  local(across, up, r, out) { return out.set(r * sin(across) * cos(up), r * sin(up), r * cos(across) * cos(up)); }
  place(across, up, r, out) { return this.local(across, up, r, out).applyMatrix4(this.world); }
}

// Where the edges of a mask lie on this face: angles up, by the angle across.
function outline(face, skin, glasses, { wide, brow, chin }) {
  const rows = 61, line = Array.from({ length: rows }, (_, i) => { const up = lerp(30 * degree, -78 * degree, i / (rows - 1)); return { up, p: face.local(0, up, face.read(skin, 0, up), vec()) }; });
  const nose = line.filter(({ up }) => up > -22 * degree).reduce((a, b) => (b.p.z > a.p.z ? b : a)), below = line.filter(({ up }) => up < nose.up - 26 * degree), tip = below.reduce((a, b) => (b.p.z > a.p.z ? b : a));
  const under = line.find(({ up, p }) => up < tip.up && p.z < tip.p.z - chin * face.size) ?? line.at(-1);
  const eye = atan2(face.eye.y, face.eye.z), bridge = line.reduce((a, b) => (abs(b.p.y - lerp(nose.p.y, face.eye.y, brow)) < abs(a.p.y - lerp(nose.p.y, face.eye.y, brow)) && b.up > nose.up ? b : a), line[0]).up;
  // The upper edge falls from the bridge of the nose to the cheek and runs level to the ear.
  const upper = across => { const x = abs(across) / wide; return lerp(bridge, eye - 21 * degree, smooth(x, .06, .5)) - 1.5 * degree * smooth(x, .5, 1); };
  const lower = across => { const x = abs(across) / wide; return lerp(under.up, -39 * degree, smooth(x, .1, 1) * .55 + .45 * x * x); };
  // Below everything that rests on the nose or the cheeks.
  const n = 81, edge = Array.from({ length: n }, (_, i) => upper(lerp(-wide, wide, i / (n - 1))));
  if (glasses) {
    const floorOf = edge.map((_, i) => {
      const across = lerp(-wide, wide, i / (n - 1));
      let low = Infinity;
      for (let up = 40 * degree; up > -5 * degree; up -= .75 * degree) { const g = face.read(glasses, across, up); if (g < 8 && g - face.read(skin, across, up) < .0042) low = up - 1.6 * degree; }
      return low;
    });
    const wall = floorOf.map((_, i) => min(...floorOf.slice(max(0, i - 2), i + 3)));
    for (let i = 0; i < n; i++) edge[i] = min(edge[i], wall[i]);
    for (let pass = 0; pass < 10; pass++) for (let i = 1; i < n - 1; i++) edge[i] = min(edge[i], .5 * edge[i] + .25 * (edge[i - 1] + edge[i + 1]));
  }
  return { nose, tip, under, upper: across => { const f = clamp((across + wide) / (2 * wide)) * (n - 1), k = min(n - 2, Math.floor(f)); return lerp(edge[k], edge[k + 1], f - k); }, lower };
}

const makes = {
  surgical_mask: { wide: 60 * degree, brow: .52, chin: .020, color: '#8db7d6', gap: .0014 },
  respirator: { wide: 58 * degree, brow: .60, chin: .022, color: '#eef0ef', gap: .0016 },
};

const mask = id => function* ({ figure, options, own, addMesh, socket }) {
  const make = makes[id], folded = id === 'respirator', { wide } = make, work = new Work(figure, id, { own, addMesh, socket });
  const cloth = colour(options.color, make.color), loops = colour(options.trim, folded ? '#d8dbdd' : '#f4f6f7'), pale = new Color('#f2f5f6'), welded = cloth.clone().multiplyScalar(.74);
  const style = folded ? choose(options.clip ?? 'outside', ['outside', 'inside'], 'clip') : null;
  work.finish('body', { color: '#ffffff', roughness: .92, tile: .021, kind: 'fabric', bumpMap: fabrics.nonwoven(), bumpScale: folded ? .55 : .7 });
  work.finish('loops', { color: loops, roughness: .9, tile: .004, kind: 'fabric', bumpMap: fabrics.webbing(), bumpScale: .5 });
  if (folded && style === 'outside') work.finish('clip', { color: '#c3c8cd', roughness: .33, metalness: .85, kind: undefined });
  const nu = 88, folds = [.27, .45, .63];
  // Rows gather at the pleats, where the cloth turns back on itself.
  const rows = [...new Set([...Array.from({ length: 53 }, (_, i) => i / 52), ...(folded ? [] : folds.flatMap(at => [at - .008, at - .002, at + .004, at + .008, at + .012]))])].sort((a, b) => a - b), nv = rows.length - 1;
  const w = nu + 1, tone = k => {
    const at = k % (w * (nv + 1)), t = rows[Math.min(nv, Math.floor(at / w))], inner = k >= w * (nv + 1);
    if (folded) {
      // The layers are welded in dashes round the edge and down the fold.
      const column = at % w, row = Math.floor(at / w), s = column / nu, border = (s > .04 && s < .96 && (abs(t - .06) < .012 || abs(t - .94) < .012)) && column % 3 > 0, sides = (abs(s - .034) < .008 || abs(s - .966) < .008) && row % 3 > 0;
      return !inner && (border || sides) ? welded : cloth;
    }
    if (inner) return pale;
    return min(t, 1 - t) < .034 ? cloth.clone().lerp(pale, .35) : cloth;
  };
  const body = work.sheet('body', nu, nv, { thick: folded ? .0016 : .0011, size: [.19, .16], color: tone, rim: folded ? cloth : pale });
  const binding = folded ? [] : [0, 1].map(() => work.sheet('body', 5, 30, { thick: .0016, size: [.008, .09], color: pale }));
  const count = 72, radius = folded ? .0013 : .0015, flat = folded ? .55 : .45, cords = [0, 1].map(() => work.cord('loops', count, { radius: t => radius * (1 - .42 * smooth(min(t, 1 - t), .16, .34)), flat, sides: 10, length: .2 }));
  const tabs = [0, 1, 2, 3].map(() => work.sheet('body', 5, 5, { thick: .0008, size: [.007, .006], color: folded ? cloth : pale }));
  const clip = work.finishes.has('clip') ? work.sheet('clip', 40, 4, { thick: .0009, size: [.085, .005] }) : null;
  let face, ears;
  return () => {
    // Everything that is worn has gone on by the first fitting.
    face ??= new Face(figure);
    ears ??= [1, -1].map(way => earOf(figure, way, radius, radius * flat));
    face.pose();
    const { field, size } = face, skin = field.fill(face.draw('skin')), beard = face.draw('beard'), hasGlasses = face.pieces.some(({ what }) => what === 'glasses'), glasses = hasGlasses ? face.draw('glasses', true) : null;
    const { nose, tip, under, upper, lower } = outline(face, skin, glasses, make), ground = new Float32Array(skin);
    // A mask presses a beard flat, down to a centimetre.
    for (let k = 0; k < ground.length; k++) ground[k] = max(ground[k], min(beard[k], ground[k] + .008)) + make.gap;
    const angles = (s, t) => { const across = (2 * s - 1) * wide * (1 - .035 * (1 - (2 * t - 1) ** 2)); return [across, lerp(upper(across), lower(across), t)]; };
    const share = (across, up) => [.5 + across / wide / 2, clamp((upper(across) - up) / (upper(across) - lower(across)))];
    // What the cloth must clear, inside its edges.
    const wall = new Float32Array(ground);
    if (folded) stretch(face, wall, angles, ground, { nose, tip, under, size });
    // Stretch it from edge to edge.
    const inside = [], { columns: many, rows: high } = field;
    for (let v = 1; v < high - 1; v++) for (let u = 1; u < many - 1; u++) {
      const across = u * cell - side, up = top - v * cell;
      if (abs(across) < wide + .02 && up < upper(across) + .03 && up > lower(across) - .03) inside.push([v * many + u, 1 / max(.3, cos(up)) ** 2]);
    }
    const sheet = new Float32Array(wall);
    for (let pass = 0; pass < (folded ? 14 : 70); pass++) for (let n = 0; n < inside.length; n++) {
      const [k, a] = inside[pass % 2 ? inside.length - 1 - n : n], mean = (a * (sheet[k - 1] + sheet[k + 1]) + sheet[k - many] + sheet[k + many]) / (2 * a + 2);
      sheet[k] = max(wall[k], folded ? mean : sheet[k] + 1.5 * (mean - sheet[k]));
    }
    const calm = field.blur(field.widest(sheet), .6, .6), close = field.blur(field.widest(field.taut(ground, 6)), .5, .5);
    const at = (across, up) => {
      const [s, t] = share(across, up), rim = min(t / .10, (1 - t) / .12, s / .07, (1 - s) / .07);
      return max(lerp(face.read(close, across, up), face.read(calm, across, up), smooth(rim)), face.read(ground, across, up));
    };
    const relief = (s, t) => {
      const x = abs(2 * s - 1), y = min(t, 1 - t), edge = min(y * 105, min(s, 1 - s) * 190);
      if (folded) {
        // A pressed seam down the middle and a welded border.
        const seam = .0016 * (1 - smooth(x, .010, .026)) + .0005 * exp(-((x - .05) ** 2) / .0006), weld = .0007 * smooth(edge, 3.2, 5.2) + .00035 * (1 - smooth(edge, .6, 1.4));
        return seam * smooth(edge, 1, 5) + weld;
      }
      let lift = 0;
      for (const fold of folds) lift += .0030 * smooth(t, fold - .17, fold - .004) * (1 - smooth(t, fold, fold + .012));
      // The pleats are sewn shut at the sides. A wire lies in the upper hem.
      return lift * (.35 + .65 * (1 - smooth(x, .72, 1))) + .0009 * exp(-(((t - .035) / .013) ** 2)) * (1 - smooth(x, .5, .56)) - .0004 * (1 - smooth(abs(t - .075), .004, .009));
    };
    const over = glasses ? (across, up, r, thick) => { const g = face.read(glasses, across, up); return g < 1 ? min(r, max(g - .0012, face.read(skin, across, up) + thick * .6)) : r; } : (across, up, r) => r;
    const joints = [face.figure.skeleton.bones.indexOf(figure.bones.head), face.figure.skeleton.bones.indexOf(figure.bones.head), 0], skinOf = () => joints, thick = folded ? .0016 : .0011;
    const height = (across, up, lift) => over(across, up, at(across, up) + lift, thick);
    body.lay((s, t, p) => { const down = rows[Math.round(t * nv)], [across, up] = angles(s, down); face.place(across, up, height(across, up, thick + relief(s, down)), p); }, skinOf);
    binding.forEach((strip, i) => strip.lay((s, t, p) => {
      const [across, up] = angles(i ? 1 - .034 + .04 * s : -.006 + .04 * s, lerp(-.004, 1.004, t));
      face.place(across, up, height(across, up, thick + .0012), p);
    }, skinOf));
    clip?.lay((s, t, p) => {
      const across = (2 * s - 1) * .40 * wide, end = min(s, 1 - s) * 34, half = .017 * (end < 1 ? sqrt(max(.05, 1 - (1 - end) ** 2)) : 1), [, up] = angles(.5 + across / wide / 2, .082 + (2 * t - 1) * half);
      // Over the fold in the middle it bends in a small bow.
      face.place(across, up, height(across, up, thick + .0019 + .0016 * exp(-((across / .07) ** 2))), p);
    }, skinOf);
    const { head } = figure.bones, inverse = head.matrixWorld.clone().invert();
    [1, -1].forEach((way, i) => {
      const corner = down => { const [across, up] = angles(.5 + way * (folded ? .478 : .482), down); return face.place(across, up, height(across, up, thick + radius * flat + .0008), vec()); };
      const downs = folded ? [.10, .87] : [.045, .955], [from, to] = downs.map(corner), points = ears[i](from.clone().applyMatrix4(inverse), to.clone().applyMatrix4(inverse), count).map(p => p.applyMatrix4(head.matrixWorld));
      // On the cheek, the jaw and the neck, the loop lies on the skin as it is now.
      const where = [0, 0, 0], centre = vec().setFromMatrixPosition(face.world), p = vec(), first = count >> 1;
      const rise = points.map(point => {
        if (!face.locate(point.x, point.y, point.z, where)) return 0;
        p.copy(point).applyMatrix4(face.back);
        return abs(where[0] * cell - side) < 76 * degree || p.y < .012 * size ? max(0, field.at(skin, where[0], where[1]) + radius * flat + .0004 - where[2]) : 0;
      });
      for (let pass = 0; pass < 30; pass++) for (let k = 1; k < count - 1; k++) if (k < 14 || k > first) rise[k] = max(rise[k], .49 * (rise[k - 1] + rise[k + 1]));
      points.forEach((point, k) => { if (rise[k]) point.addScaledVector(p.copy(point).sub(centre).normalize(), rise[k]); });
      // It lies flat on the cheek and on the bone behind the ear.
      const lateral = vec().setFromMatrixColumn(face.world, 0).multiplyScalar(way).normalize(), outwards = points.map((point, k) => point.clone().sub(centre).normalize().lerp(lateral, smooth(min(k, count - 1 - k), 4, 16)));
      cords[i].lay(points, skinOf, k => outwards[k]);
      downs.forEach((down, j) => tabs[2 * i + j].lay((s, t, p) => {
        const [across, up] = angles(.5 + way * (folded ? .478 : .478) + .034 * (s - .5), down + .055 * (t - .5));
        face.place(across, up, height(across, up, thick + .0011 + 2 * radius * flat * (1 - (2 * t - 1) ** 2)), p);
      }, skinOf));
    });
    work.finishUp();
  };
};

// The two stiff panels of a folded mask: straight from a ridge before the nose,
// the lips and the chin to its edges at the cheeks.
function stretch(face, wall, angles, ground, { nose, tip, under, size }) {
  const { field } = face, edge = (s, t) => { const [across, up] = angles(s, t); return face.local(across, up, face.read(ground, across, up), vec()); };
  const start = edge(.5, 0), end = edge(.5, 1), out = .013 * size;
  const ridge = [start, vec(0, lerp(nose.p.y, start.y, .28), nose.p.z + .75 * out), vec(0, nose.p.y - .012 * size, nose.p.z + 1.05 * out), vec(0, lerp(nose.p.y, tip.p.y, .62), max(tip.p.z, lerp(tip.p.z, nose.p.z, .55)) + out), vec(0, tip.p.y + .001, tip.p.z + .7 * out), vec(0, lerp(tip.p.y, under.p.y, .8) - .003 * size, lerp(tip.p.z, end.z, .35) + .2 * out), end];
  const nu = 60, nv = 60, points = new Float32Array(3 * (nu + 1) * (nv + 1)), triangles = [], p = vec();
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const s = i / nu, t = j / nv, f = t * (ridge.length - 1), k = min(ridge.length - 2, Math.floor(f)), mid = ridge[k].clone().lerp(ridge[k + 1], f - k), x = abs(2 * s - 1), rim = edge(s < .5 ? 0 : 1, t);
    // The panels bow a little, and at the top and foot the border hugs the face.
    p.lerpVectors(mid, rim, x);
    p.z += .007 * size * sin(PI * x) * sin(PI * t);
    p.x += (s < .5 ? -1 : 1) * .006 * size * sin(PI * x) * sin(PI * t);
    p.lerp(edge(s, t), 1 - smooth(min(t, 1 - t), 0, .16));
    p.applyMatrix4(face.world).toArray(points, 3 * (j * (nu + 1) + i));
    if (i && j) { const d = j * (nu + 1) + i, c = d - 1, b = d - nu - 1, a = b - 1; triangles.push(a, c, b, b, c, d); }
  }
  const drawn = field.draw([{ points, places: new Float32Array(points.length), triangles }], face.locate, field.map());
  for (let k = 0; k < wall.length; k++) wall[k] = max(wall[k], drawn[k]);
}

export const maskParts = {
  surgical_mask: orthosis(mask('surgical_mask'), ['trim'], ['head']),
  respirator: orthosis(mask('respirator'), ['trim', 'clip'], ['head']),
};
