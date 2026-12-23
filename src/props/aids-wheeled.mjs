// MIT code · CC0 1.0 procedural geometry. Light models of everything on wheels,
// drawn from its record, with wheels and forks that turn. Metres.
import { BufferGeometry, CatmullRomCurve3, Float32BufferAttribute, Group, LatheGeometry, MathUtils, Vector2 } from 'three';
import { bodies, controls } from './aids-seated.mjs';
import { builder, dress, outline, v } from './parts.mjs';

// A tyre from the rim up to its crown: [part of half the width, depth below the
// crown as a part of the width]. Close by it has a bead, ribs and cut blocks.
function tyre(b, r, width, line) {
  const w = width / 2, { close } = b.detail;
  if (!close) return b.lathe('tyre', [...line.map(([x, d]) => [-w * x, r - d * width]), ...line.map(([x, d]) => [w * x, r - d * width]).reverse()]);
  const cut = Math.min(.004, .055 * width), at = t => {
    const i = Math.min(line.length - 2, Math.floor(t)), k = t - i;
    return [0, 1].map(j => line[i][j] + k * (line[i + 1][j] - line[i][j]));
  };
  // Points along the wall, rounded, with thin raised rings.
  const last = line.length - 1, wall = [];
  for (let i = 0; i <= 40; i++) {
    const t = last * i / 40, soft = Math.min(.3, t, last - t), [a, c, d] = [at(t - soft), at(t), at(t + soft)], ring = [.12, .42, .52, 1.35, 1.45].some(q => Math.abs(t - q) < .03) ? .0006 : 0;
    const x = (a[0] + 2 * c[0] + d[0]) / 4, y = (a[1] + 2 * c[1] + d[1]) / 4;
    wall.push([w * x + ring, r - y * width - (t > 1.6 ? cut * Math.min(1, (t - 1.6) / .3) : 0)]);
  }
  b.lathe('tyre', [...wall.map(([x, q]) => [-x, q]), ...wall.slice().reverse()]);
  // Two rows of blocks on each side, each half a block after the next.
  const count = Math.round(2 * Math.PI * r / Math.max(.010, .32 * width)), step = 2 * Math.PI / count, points = [];
  const top = x => { const edge = line.at(-1)[0], [a, c] = line.at(-2); return x < edge ? 0 : c * width * ((x - edge) / (a - edge)) ** 2; };
  for (let i = 0; i < count; i++) for (const s of [-1, 1]) for (const [from, to, late, lean] of [[.05, .40, 0, .3], [.50, .86, .5, .2]]) {
    const ring = (inset, sunk) => [[from, 0], [to, lean], [to, lean + .72], [from, .72]].map(([x, a], k) => {
      const u = x + (k === 0 || k === 3 ? inset : -inset) / w, angle = (i + late + a + (s > 0 ? .5 : 0)) * step + (k < 2 ? inset : -inset) / r, q = r - top(u) - sunk;
      return [s * u * w, q * Math.cos(angle), q * Math.sin(angle)];
    });
    const rings = [ring(0, cut * 1.6), ring(0, .0004), ring(.0004, 0)], quad = (...c) => { for (const k of s < 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]) points.push(...c[k]); };
    for (let n = 1; n < 3; n++) for (let k = 0; k < 4; k++) quad(rings[n - 1][k], rings[n - 1][(k + 1) % 4], rings[n][(k + 1) % 4], rings[n][k]);
    quad(...rings[2]);
  }
  const g = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(points, 3));
  g.computeVertexNormals();
  b.put('tyre', g);
}

function wheel(detail, r, width, materials, name) {
  const b = builder(detail), w = width / 2, hub = Math.min(.028, .2 * r);
  tyre(b, r, width, [[.7, .9], [1, .5], [.8, .14], [.3, 0]]);
  b.lathe('plastic', [[w * .7, r - .9 * width], [w * .75, r - 1.3 * width], [-w * .75, r - 1.3 * width], [-w * .7, r - .9 * width]]);
  b.lathe('plastic', [[-w * 1.15, 0], [-w * 1.15, hub * .8], [-w * .9, hub], [w * .9, hub], [w * 1.15, hub * .8], [w * 1.15, 0]]);
  const arms = detail.spokes ? 5 : 3, rim = r - 1.2 * width;
  for (let i = 0; i < arms; i++) {
    const a = 2 * Math.PI * i / arms, u = .16;
    for (const s of detail.spokes ? [-1, 1] : [0]) {
      const p = [0, hub * .7 * Math.cos(a), hub * .7 * Math.sin(a)], q = [0, rim * Math.cos(a + s * u), rim * Math.sin(a + s * u)];
      b.rod('plastic', p, q, .3 * width, .24 * width);
    }
  }
  if (detail.spokes) b.lathe('mark', [[-w * 1.17, 0], [-w * 1.17, hub * .45], [w * 1.17, hub * .45], [w * 1.17, 0]]);
  return b.group(materials, name);
}

// The carrycot or seat sits on the same folding chassis.
function chassis(b, thing) {
  const { handles, wheels: { fixed, casters } } = thing, h = handles.half, bar = [handles.y, handles.z];
  const up = .16, pivot = [.60, -.06];
  for (const k of [-1, 1]) {
    const x = k * (casters.x - .005), rear = k * (fixed.x - .045);
    // Handle, long side tube and front leg in one line, rear leg crossing it.
    b.tube('frame', [[k * (h + .02), bar[0] - .06, bar[1] + .015], [x * 1.16, pivot[0], pivot[1]], [x, casters.r * 2 + .075, casters.z]], .0125);
    b.tube('frame', [[x * 1.13, pivot[0] - .06, pivot[1] + .055], [rear, fixed.r + .012, fixed.z]], .0125);
    b.ball('plastic', v(x * 1.16, pivot[0], pivot[1]), .032, [.55, 1, 1]);
    b.rod('plastic', [rear - k * .012, fixed.r, fixed.z], [rear + k * .03, fixed.r, fixed.z], .021);
    // Brake pedal side by side with the wheel.
    b.rod('plastic', [rear - k * .03, fixed.r + .02, fixed.z - .015], [rear - k * .03, fixed.r + .035, fixed.z - .075], .010, .008);
  }
  b.rod('frame', [-fixed.x + .05, fixed.r, fixed.z], [fixed.x - .05, fixed.r, fixed.z], .012);
  b.rod('frame', [-casters.x, .36, casters.z - .13], [casters.x, .36, casters.z - .13], .010);
  // Shopping basket: a sagging net of fabric.
  const n = 28, basket = [];
  for (const [y, a, l] of [[.36, .19, .21], [.30, .185, .2], [.24, .17, .185], [.215, .13, .15], [.21, .02, .03]])
    basket.push(outline(n, a, l, 4, (x, z) => v(x, y, z)));
  b.loft('fabric', basket, { both: true });
  // The bar: a wrapped grip with bare ends.
  const r = handles.radius;
  b.tube('frame', [[-(h + .02), bar[0] - .06, bar[1] + .015], [-(h + .015), bar[0], bar[1]], [h + .015, bar[0], bar[1]], [h + .02, bar[0] - .06, bar[1] + .015]], r * .82, { fillet: .045 });
  b.rod('grip', [-h + .03, bar[0], bar[1]], [h - .03, bar[0], bar[1]], r);
  return up;
}

function carrycot(b) {
  const n = 40, y0 = .63, l = .40, w = .185, mid = .02;
  const body = [];
  for (const [y, k] of [[0, .02], [0, .6], [.004, .8], [.02, .92], [.07, .97], [.15, 1], [.215, 1.02], [.225, 1], [.215, .965]])
    body.push(outline(n, w * k, l * (1 - .55 * (1 - k)), 3.2, (x, z) => v(x, y0 + y, z + mid)));
  b.loft('fabric', body);
  // Apron: domed over the foot end, buttoned under the hood.
  const apron = [];
  for (const [t, up] of [[1.005, .205], [.99, .232], [.9, .252], [.7, .272], [.4, .286], [.02, .29]])
    apron.push(outline(n, w * t, l * t, 3, (x, z) => v(x, y0 + up, z + mid)));
  b.loft('fabric', apron);
  // Hood over the far half: ribs that the cloth sinks between.
  const pivot = v(0, y0 + .2, mid + .06), ribs = 4, steps = 5, arch = 18, hood = [];
  for (let i = 0; i <= ribs * steps; i++) {
    const t = i / (ribs * steps), a = -.12 + t * 1.62, sink = 1 - .035 * Math.sin(Math.PI * (i % steps) / steps);
    hood.push(Array.from({ length: arch + 1 }, (_, j) => {
      const u = Math.PI * j / arch, r = .30 * sink * Math.sin(u) ** .55;
      return v((w + .006) * Math.cos(u) * (1 - .10 * Math.abs(Math.cos(a - .7)) * Math.sin(u)), pivot.y + r * Math.cos(a), pivot.z + r * Math.sin(a) * 1.12);
    }));
  }
  b.loft('fabric', hood, { close: false, both: true });
  for (const i of [0, 2, 4]) b.tube('lining', hood[i * steps].map(p => p.clone()), .004);
  for (const k of [-1, 1]) b.ball('plastic', v(k * (w + .008), pivot.y, pivot.z), .02, [.5, 1, 1]);
}

function childSeat(b, thing) {
  const [, y, z] = thing.contacts.seat, w = thing.seat.width / 2;
  // A padded shell: backrest, seat and leg rest in one sweep, as cloth in front
  // and a cover behind that meet at a piped edge.
  const { close } = b.detail, corners = [[.47, -.27], [.36, -.235], [.22, -.19], [.08, -.145], [.015, -.115], [-.005, -.04], [0, .06], [-.005, .13], [-.035, .18], [-.09, .217], [-.17, .24]];
  const sweep = new CatmullRomCurve3(corners.map(([dy, dz]) => v(0, y + dy, z + dz))), rows = close ? 24 : 10, across = close ? 24 : 12;
  // A point `u` across from -1 to 1 and `t` along from the top, `out` of the seat.
  const on = (u, t, out) => {
    const p = sweep.getPointAt(t), d = sweep.getTangentAt(t), end = Math.max(0, .06 - t, t - .94) / .06, narrow = .84 + .16 * Math.sqrt(Math.max(0, 1 - end * end));
    const wing = .05 * Math.abs(u) ** 4 * (1 - .8 * MathUtils.smoothstep(t, .55, .75));
    return v(-u * w * narrow, p.y + d.z * (out + wing), p.z - d.y * (out + wing));
  };
  const sheet = depth => Array.from({ length: rows + 1 }, (_, i) => Array.from({ length: across + 1 }, (_, j) => {
    const u = Math.sin(Math.PI * (j / across - .5)), t = i / rows;
    return on(u, t, depth(u, t) * Math.sqrt(Math.max(0, 1 - u ** 6)) * Math.sqrt(Math.min(1, 16 * t, 16 * (1 - t))));
  }));
  // Quilting: two seams along and one every 9 cm across.
  const seam = d => Math.exp(-((d / .006) ** 2)), long = sweep.getLength();
  b.loft('lining', sheet((u, t) => .012 - (close ? .006 * Math.max(seam((Math.abs(u) - .62) * w), seam(((t * long / .09 + .5) % 1 - .5) * .09)) : 0)), { close: false });
  b.loft('fabric', sheet(() => -.02).map(row => row.reverse()), { close: false });
  if (close) {
    const edge = Array.from({ length: 15 }, (_, i) => .5 - .5 * Math.cos(Math.PI * i / 14));
    b.tube('fabric', [...edge.map(t => on(1, t, 0)), ...edge.map(t => on(-1, 1 - t, 0)), on(1, 0, 0)], .0045);
    // A harness: straps over the shoulders, across the lap and between the legs, to one buckle.
    const strap = (from, to) => b.loft('plastic', Array.from({ length: 13 }, (_, i) => [-1, 1].map(k => {
      const f = i / 12, u = from[0] + (to[0] - from[0]) * f, t = from[1] + (to[1] - from[1]) * f, du = (to[0] - from[0]) * w, dt = (to[1] - from[1]) * long, l = Math.hypot(du, dt);
      return on(u + k * .011 * dt / l / w, t - k * .011 * du / l / long, .016 + .008 * Math.sin(Math.PI * f));
    })), { close: false, both: true });
    for (const k of [-1, 1]) { strap([k * .34, .10], [k * .06, .33]); strap([k * .8, .40], [k * .08, .34]); }
    strap([0, .52], [0, .35]);
    b.ball('plastic', on(0, .34, .026), .019, [1, 1, .55]);
  }
  b.tube('plastic', [[-w * .7, y - .14, z + .21], [-w * .7, y - .24, z + .24], [w * .7, y - .24, z + .24], [w * .7, y - .14, z + .21]], .012, { fillet: .03 });
  // Front rail and hood.
  b.tube('grip', [[-w - .01, y + .10, z - .08], [-w - .005, y + .2, z + .17], [w + .005, y + .2, z + .17], [w + .01, y + .10, z - .08]], .013, { fillet: .07 });
  // The hood folds about a joint on each side. Its cloth sinks between the ribs.
  const hood = [], arch = 16, ribs = 3, steps = 5, joint = v(w + .014, y + .33, z - .17);
  for (let i = 0; i <= ribs * steps; i++) {
    const t = i / (ribs * steps), a = -1.3 + 1.85 * t, r = (.19 + .08 * Math.sqrt(t)) * (1 - .035 * Math.sin(Math.PI * (i % steps) / steps));
    hood.push(Array.from({ length: arch + 1 }, (_, j) => {
      const u = Math.PI * j / arch, c = Math.cos(u), up = r * Math.sin(u) ** .6;
      return v(joint.x * Math.sign(c) * Math.abs(c) ** .6, joint.y + up * Math.cos(a), joint.z + up * Math.sin(a));
    }));
  }
  b.loft('fabric', hood, { close: false, both: true });
  if (close) for (const i of [1, 2, 3]) b.tube('fabric', hood[i * steps], .0035);
  for (const k of [-1, 1]) b.ball('plastic', v(k * joint.x, joint.y, joint.z), .02, [.5, 1, 1]);
}

function rollatorFrame(b, thing) {
  const { handles, contacts, wheels: { fixed, casters } } = thing, y = contacts.seat[1], post = [.0, handles.z + .075];
  for (const k of [-1, 1]) {
    const x = k * (handles.x + .0), rear = k * (fixed.x - .03), front = k * (casters.x);
    // Side frame: the post runs down to the front fork, a rear leg to the axle.
    b.tube('frame', [[x, handles.y - .10, post[1] + .015], [x, .56, post[1] + .05], [front, casters.r * 2 + .06, casters.z]], .016);
    b.tube('frame', [[x, .60, post[1] + .045], [rear, .34, fixed.z + .05], [rear, fixed.r + .01, fixed.z]], .016);
    b.tube('metal', [[x, handles.y - .16, post[1] + .024], [x, handles.y, post[1]], [x, handles.y, handles.z - .045]], .0125, { fillet: .04 });
    b.rod('plastic', [x, handles.y - .15, post[1] + .022], [x, handles.y - .09, post[1] + .013], .0205);
    b.ball('plastic', v(x + k * .024, handles.y - .12, post[1] + .018), .014);
    // Grip, thicker under the palm, and the brake lever below it.
    const g = [[0, .012], [.004, .0165], [.03, .0155], [.07, .0172], [.105, .0165], [.112, .012], [.114, 0]];
    const grip = new LatheGeometry(g.map(([d, r]) => new Vector2(r, d)), 2 * b.detail.tube).rotateX(-Math.PI / 2);
    b.put('plastic', grip.translate(x, handles.y, handles.z + .06));
    b.tube('tyre', [[x, handles.y - .02, handles.z + .09], [x + k * .012, handles.y - .10, post[1] + .05], [x + k * .012, .45, post[1] + .02], [rear + k * .01, .25, fixed.z + .03]], .003, { fillet: .06 });
    b.rod('plastic', [rear - k * .008, fixed.r, fixed.z], [rear + k * .02, fixed.r, fixed.z], .017);
    b.rod('frame', [x, y - .03, .02], [x, y - .03, .2], .010);
  }
  for (const z of [.02, .2]) b.rod('frame', [-handles.x, y - .03, z], [handles.x, y - .03, z], .010);
  b.tube('frame', [[-handles.x, .46, post[1] + .12], [0, .40, post[1] + .15], [handles.x, .46, post[1] + .12]], .0125, { fillet: .2 });
  const n = 32, pad = [];
  for (const [dy, k] of [[-.02, .9], [-.012, 1], [.004, 1], [.012, .94], [.015, .7], [.014, .02]]) pad.push(outline(n, .195 * k, .115 * k, 4, (x, z) => v(x, y + dy, z + .11)));
  b.loft('plastic', pad);
  // Back strap and a bag in front of the seat.
  b.tube('fabric', [[-handles.x, handles.y - .13, post[1] + .02], [-handles.x * .86, handles.y - .1, .22], [0, handles.y - .08, contacts.back[2] + .014], [handles.x * .86, handles.y - .1, .22], [handles.x, handles.y - .13, post[1] + .02]], .014, { fillet: .12 });
  const bag = [];
  for (const [yy, k] of [[.50, .9], [.49, 1], [.36, 1.02], [.26, .95], [.235, .8], [.23, .05]]) bag.push(outline(n, .16 * k, .055 * k, 3.5, (x, z) => v(x, yy, z + .2)));
  b.loft('fabric', bag, { both: true });
}

// One brake lever, about its pivot under the front of the grip.
function brakeLever(detail, materials, name) {
  const b = builder(detail);
  b.tube('metal', [[0, 0, 0], [0, -.027, -.035], [0, -.042, -.115], [0, -.036, -.14]], .0045, { fillet: .02 });
  b.ball('plastic', v(0, 0, 0), .009);
  return b.group(materials, name);
}

// A tall wheel on wire spokes, with a rim for the hand.
function spokedWheel(detail, r, side, thing, materials, name) {
  const b = builder(detail), { x, r: hand, tube } = thing.rims, out = side * (x - thing.wheels.fixed.x), wires = detail.spokes ? 24 : 8;
  tyre(b, r, .035, [[.69, .97], [1, .57], [.63, .14], [0, 0]]);
  b.lathe('metal', [[.012, r - .034], [.008, r - .05], [-.008, r - .05], [-.012, r - .034]]);
  b.lathe('plastic', [[-.028, 0], [-.028, .018], [-.02, .024], [.02, .024], [.028, .018], [.028, 0]]);
  for (let i = 0; i < wires; i++) {
    const a = 2 * Math.PI * i / wires, c = a + (i % 4 < 2 ? .7 : -.7), at = (d, q, u) => [d, q * Math.cos(u), q * Math.sin(u)];
    b.rod('metal', at(i % 2 ? .02 : -.02, .02, c), at(0, r - .048, a), detail.spokes ? .0013 : .003);
  }
  for (let i = 0; i < 6; i++) {
    const a = Math.PI * i / 3 + .09, c = Math.cos(a), q = Math.sin(a);
    b.rod('metal', [0, (r - .044) * c, (r - .044) * q], [out, hand * c, hand * q], .0045);
  }
  const ring = Array.from({ length: 9 }, (_, i) => [out + tube * Math.cos(i * Math.PI / 4), hand - tube * Math.sin(i * Math.PI / 4)]);
  b.lathe('metal', ring, [0, 0, 0], 3 * detail.round);
  return b.group(materials, name);
}

function fork(detail, r, trail, width, materials, name) {
  const b = builder(detail), top = 2 * r + .03, x = width / 2 + .009;
  for (const s of [-1, 1]) b.tube('plastic', [[s * x / 2, top, 0], [s * x, top - .02, -.006], [s * x, r, -trail]], .008, { fillet: .02 });
  b.rod('plastic', [0, top - .012, 0], [0, top + .05, 0], .017);
  return b.group(materials, name);
}

// Tyre widths by model, for the wheels that carry it and the ones that swivel.
const widths = { rollator: [.026, .026], pram: [.042, .032], pushchair: [.042, .032], wheelchair: [.036, .03], power_chair: [.072, .044], scooter: [.09, .08] };
const frames = { rollator: rollatorFrame, pram(b, thing) { chassis(b, thing); carrycot(b); }, pushchair(b, thing) { chassis(b, thing); childSeat(b, thing); }, ...bodies };

// Pass the record of a plan, so that the handles stand at the height set for its user.
export function createWheeledAid(thing, { detail, colors }) {
  const name = thing.model, materials = dress(colors, { paint: { color: thing.tiller ? '#a5202c' : '#305d7a', roughness: .32, metalness: .35 } });
  const b = builder(detail), [wide, narrow] = widths[name].map(w => thing.wheels.steered?.x === 0 ? w * .75 : w);
  frames[name](b, thing);
  const root = b.group(materials, name), { fixed, casters, rear, steered } = thing.wheels;
  const sides = (x, add) => x ? [['_left', 1], ['_right', -1]].forEach(([side, k]) => add(side, k)) : add('', 0);
  sides(fixed.x, (side, k) => {
    const w = thing.rims ? spokedWheel(detail, fixed.r, k, thing, materials, 'fixed' + side) : wheel(detail, fixed.r, wide, materials, 'fixed' + side);
    w.position.set(k * fixed.x, fixed.r, fixed.z);
    root.add(w);
  });
  for (const [key, at, width] of [['caster', casters, narrow], ['rear', rear, narrow], ['steered', steered, wide]]) if (at) sides(at.x, (side, k) => {
    const part = key + side, w = wheel(detail, at.r, width, materials, part), trail = at.trail ?? 0;
    const swivel = trail ? fork(detail, at.r, trail, width, materials, part + '_fork') : new Group();
    swivel.name = part + '_fork';
    w.position.set(0, at.r, -trail);
    swivel.add(w);
    swivel.position.set(k * at.x, 0, at.z);
    root.add(swivel);
  });
  if (thing.brake) for (const [side, k] of [['left', 1], ['right', -1]]) {
    const lever = brakeLever(detail, materials, 'brake_' + side);
    lever.position.set(k * thing.handles.x, thing.handles.y - .02, thing.handles.z + .085);
    root.add(lever);
  }
  const parts = controls(thing, detail, materials);
  if (parts.length) root.add(...parts);
  root.userData.materials = materials;
  return root;
}
