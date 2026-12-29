// MIT code · CC0 1.0 procedural geometry. Light models of what adults have on
// wheels, drawn from its record, with wheels and forks that turn. Metres.
import { BufferGeometry, CatmullRomCurve3, Float32BufferAttribute, Group, LatheGeometry, MathUtils, Vector2 } from 'three';
import { bolt, fork, forkSocket, pivot, turned } from './aid-joints.mjs';
import { bodies, controls, slab } from './aids-seated.mjs';
import { builder, dress, hole, mouldedGrip, outline, smoothNormals, v } from './parts.mjs';

// A tyre from the rim up to its crown: [part of half the width, depth below the
// crown as a part of the width]. Close by it has a bead, ribs and cut blocks, or
// two shallow grooves if it is `plain`, as on small hard wheels.
function tyre(b, r, width, line, plain) {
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
    wall.push([w * x + ring, r - y * width - (plain ? .0012 * Math.exp(-(((x - .45) / .06) ** 2)) : t > 1.6 ? cut * Math.min(1, (t - 1.6) / .3) : 0)]);
  }
  b.lathe('tyre', [...wall.map(([x, q]) => [-x, q]), ...wall.slice().reverse()]);
  if (plain) return;
  // Two rows of blocks on each side, each half a block after the next.
  const count = Math.round(2 * Math.PI * r / Math.max(.010, .32 * width)), step = 2 * Math.PI / count, points = [];
  const top = x => { const edge = line.at(-1)[0], [a, c] = line.at(-2); return x < edge ? 0 : c * width * ((x - edge) / (a - edge)) ** 2; };
  for (let i = 0; i < count; i++) for (const s of [-1, 1]) for (const [from, to, late, lean] of [[.05, .40, 0, .3], [.50, .86, .5, .2]]) {
    const ring = (inset, sunk) => [[from, 0], [to, lean], [to, lean + .72], [from, .72]].map(([x, a], k) => {
      const u = x + (k === 0 || k === 3 ? inset : -inset) / w, angle = (i + late + a + (s > 0 ? .5 : 0)) * step + (k < 2 ? inset : -inset) / r, q = r - top(u) - sunk;
      return [s * u * w, q * Math.cos(angle), q * Math.sin(angle)];
    });
    const rings = [ring(-.0011, cut * 1.15), ring(-.0003, cut * .8), ring(0, cut * .45), ring(.0002, .0004), ring(.0008, 0)], quad = (...c) => { for (const k of s < 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]) points.push(...c[k]); };
    for (let n = 1; n < rings.length; n++) for (let k = 0; k < 4; k++) quad(rings[n - 1][k], rings[n - 1][(k + 1) % 4], rings[n][(k + 1) % 4], rings[n][k]);
    quad(...rings.at(-1));
  }
  const g = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(points, 3));
  smoothNormals(g);
  b.put('tyre', g);
}

function wheel(detail, r, width, materials, name, plain) {
  const b = builder(detail), w = width / 2, hub = Math.min(.028, .2 * r);
  tyre(b, r, width, [[.7, .9], [1, .5], [.8, .14], [.3, 0]], plain);
  b.lathe('plastic', [[w * .7, r - .9 * width], [w * .75, r - 1.3 * width], [-w * .75, r - 1.3 * width], [-w * .7, r - .9 * width]]);
  b.lathe('plastic', [[-w * 1.15, 0], [-w * 1.15, hub * .8], [-w * .9, hub], [w * .9, hub], [w * 1.15, hub * .8], [w * 1.15, 0]]);
  const arms = detail.spokes ? 5 : 3, rim = r - 1.2 * width;
  if (detail.close) {
    // Moulded spokes: broad at the hub, slim in the middle, running out into the rim.
    for (let i = 0; i < arms; i++) {
      const a = 2 * Math.PI * i / arms, c = Math.cos(a), s = Math.sin(a), from = hub * .6, to = r - 1.27 * width;
      b.loft('plastic', Array.from({ length: 7 }, (_, j) => {
        const t = j / 6, q = from + (to - from) * t, wide = hub * (.40 + .26 * (1 - t) ** 3 + .42 * t ** 6), thick = w * (.44 + .3 * (1 - t) ** 2 + .16 * t ** 5);
        return outline(14, thick, wide, 3.2, (x, y) => v(x, q * c - y * s, q * s + y * c));
      }));
    }
    // The rim ends in a lip on each side.
    const lip = [[.62, .92], [.80, .90], [.86, .98], [.80, 1.10], [.72, 1.28]].map(([x, d]) => [w * x, r - d * width]);
    b.lathe('plastic', lip);
    b.lathe('plastic', lip.map(([x, q]) => [-x, q]).reverse());
  } else for (let i = 0; i < arms; i++) {
    const a = 2 * Math.PI * i / arms, u = .16;
    for (const s of detail.spokes ? [-1, 1] : [0]) {
      const p = [0, hub * .7 * Math.cos(a), hub * .7 * Math.sin(a)], q = [0, rim * Math.cos(a + s * u), rim * Math.sin(a + s * u)];
      b.rod('plastic', p, q, .3 * width, .24 * width);
    }
  }
  if (detail.close) {
    // The head of the axle, in a recess of the hub.
    b.lathe('metal', [[-w * 1.17, 0], [-w * 1.45, hub * .1], [-w * 1.45, hub * .34], [-w * 1.17, hub * .42]]);
    b.lathe('metal', [[w * 1.17, hub * .42], [w * 1.45, hub * .34], [w * 1.45, hub * .1], [w * 1.17, 0]]);
  } else if (detail.spokes) b.lathe('mark', [[-w * 1.17, 0], [-w * 1.17, hub * .45], [w * 1.17, hub * .45], [w * 1.17, 0]]);
  return b.group(materials, name);
}

function rollatorFrame(b, thing) {
  const { handles, contacts, wheels: { fixed, casters } } = thing, y = contacts.seat[1], post = [.0, handles.z + .075];
  for (const k of [-1, 1]) {
    const x = k * (handles.x + .0), rear = k * (fixed.x - .03), front = k * (casters.x);
    // Side frame: the post runs down to the front fork, a rear leg to the axle.
    b.tube('frame', [[x, handles.y - .10, post[1] + .015], [x, .56, post[1] + .05], [front, casters.r * 2 + .06, casters.z]], .016);
    const knee = v(rear, .34, fixed.z + .05), foot = v(rear, fixed.r + .01, fixed.z);
    let leg = v(x, .60, post[1] + .045);
    if (b.detail.close) {
      const low = v(x, .56, post[1] + .05), up = v(x, handles.y - .10, post[1] + .015).sub(low).normalize(), c = low.clone().addScaledVector(up, (MathUtils.clamp(handles.y - .195, .60, .645) - low.y) / up.y);
      const out = knee.clone().sub(c);
      leg = pivot(b, c, up, out.addScaledVector(up, -out.dot(up)).normalize(), .016, .016);
      const end = v(front, casters.r * 2 + .06, casters.z);
      forkSocket(b, end, low.sub(end).normalize(), .016);
    }
    b.tube('frame', [leg, knee, foot], .016);
    b.tube('metal', [[x, handles.y - .16, post[1] + .024], [x, handles.y, post[1]], [x, handles.y, handles.z - .045]], .0125, { fillet: .04 });
    b.rod('plastic', [x, handles.y - .15, post[1] + .022], [x, handles.y - .09, post[1] + .013], .0205);
    b.ball('plastic', v(x + k * .024, handles.y - .12, post[1] + .018), .014);
    // Grip, thicker under the palm, and the brake lever below it.
    const g = [[0, .012], [.004, .0165], [.03, .0155], [.07, .0172], [.105, .0165], [.112, .012], [.114, 0]];
    const grip = new LatheGeometry(g.map(([d, r]) => new Vector2(r, d)), 2 * b.detail.tube).rotateX(-Math.PI / 2);
    if (b.detail.close) {
      mouldedGrip(b, 'plastic', [x, handles.y, handles.z + .003], .0168, .116);
      // The post slides in its socket and has a hole for every height.
      const [low, high] = [v(x, handles.y - .16, post[1] + .024), v(x, handles.y, post[1])], along = high.clone().sub(low).normalize();
      for (let i = 0; i < 3; i++) hole(b, low.clone().addScaledVector(along, .083 + .021 * i), along, v(k, 0, 0), .0125, .0032);
    } else b.put('plastic', grip.translate(x, handles.y, handles.z + .06));
    if (!b.detail.close) b.tube('tyre', [[x, handles.y - .02, handles.z + .09], [x + k * .012, handles.y - .10, post[1] + .05], [rear + k * .018, .34, fixed.z + .06], [rear + k * .012, .235, fixed.z + .034]], .003, { fillet: .06 });
    if (b.detail.close) {
      // A brake shoe over each rear wheel, where the cable ends.
      const wheel = k * fixed.x, high = 2 * fixed.r + .013;
      const leaning = knee.clone().sub(foot).normalize();
      turned(b, 'plastic', foot.clone().addScaledVector(leaning, .094), leaning, [[0, .0155], [0, .0182], [.0012, .0195], [.0468, .0195], [.048, .0182], [.048, .0155]]);
      b.tube('metal', [[rear, .228, fixed.z + .03], [wheel, high + .012, fixed.z + .02], [wheel, high, fixed.z + .008]], .006, { fillet: .01 });
      slab(b, 'plastic', [wheel, high - .006, fixed.z + .006], [.013, .005, .016]);
      // One cable in a free loop from the lever, down the outside of the leg to
      // a screw on the socket. Its wire pulls the arm of the shoe.
      const beside = (y, far) => { const [p, q] = y > knee.y ? [knee, leg] : [foot, knee], at = p.clone().lerp(q, (y - p.y) / (q.y - p.y)); return at.setX(at.x + k * far); };
      const y0 = handles.y, z0 = handles.z, line = [[.000, -.020, .090], [.003, -.021, .108], [.022, -.036, .134], [.039, -.085, .132], [.044, -.145, .104]].map(([a, h, d]) => v(x + k * a, y0 + h, z0 + d));
      line.push(beside(leg.y + .015, .042), beside(leg.y - .075, .024), ...[.50, .43, .37, .33, .292].map(y => beside(y, .0212)));
      b.cord('tyre', new CatmullRomCurve3(line, false, 'centripetal').getSpacedPoints(60), .0027);
      turned(b, 'metal', line[0], v(0, -.05, 1).normalize(), [[0, .0044], [.014, .0044], [.016, .0034], [.016, 0]]);
      for (const y of [.50, .39]) {
        const p = beside(y, 0), way = beside(y + .01, 0).sub(p).normalize();
        turned(b, 'plastic', p.clone().addScaledVector(way, -.006), way, [[0, .0155], [0, .0178], [.012, .0178], [.012, .0155]]);
        turned(b, 'plastic', beside(y, .0212).addScaledVector(way, -.006), way, [[0, .0026], [0, .0050], [.012, .0050], [.012, .0026]]);
      }
      const stop = beside(.292, .0212), arm = v(rear + k * .0225, .227, fixed.z + .0215), down = arm.clone().sub(stop).normalize();
      b.rod('plastic', beside(.278, .004).toArray(), beside(.278, .0225).toArray(), .0072);
      turned(b, 'metal', stop.clone().addScaledVector(down, -.004), down, [[0, 0], [0, .0042], [.010, .0042], [.0105, .0030], [.024, .0030], [.024, 0]]);
      b.rod('metal', stop.toArray(), arm.toArray(), .0009);
      bolt(b, arm, v(0, 1, 0), .0040);
      // Hinges and struts of the folding seat.
      b.rod('frame', [x, y - .03, .045], [k * (x * k + .001), .445, .042], .008);
      b.rod('frame', [x, y - .03, .19], [front, .33, .165], .008);
      for (const [hy, hz] of [[y - .03, .045], [y - .03, .19], [.452, .042], [.335, .166]]) b.rod('plastic', [x - k * .014, hy, hz], [x + k * .02, hy, hz], .0135);
    }
    b.rod('plastic', [rear - k * .008, fixed.r, fixed.z], [rear + k * .02, fixed.r, fixed.z], .017);
    b.rod('frame', [x, y - .03, .02], [x, y - .03, .2], .010);
  }
  for (const z of [.02, .2]) b.rod('frame', [-handles.x, y - .03, z], [handles.x, y - .03, z], .010);
  if (b.detail.close) for (const k of [-1, 1]) for (const z of [.02, .2]) b.ball('frame', v(k * handles.x, y - .03, z), .0112);
  b.tube('frame', [[-handles.x, .46, post[1] + .12], [0, .40, post[1] + .15], [handles.x, .46, post[1] + .12]], .0125, { fillet: .2 });
  const n = 32, pad = [];
  for (const [dy, k] of [[-.02, .9], [-.012, 1], [.004, 1], [.012, .94], [.015, .7], [.014, .02]]) pad.push(outline(n, .195 * k, .115 * k, 4, (x, z) => v(x, y + dy, z + .11)));
  b.loft('plastic', pad);
  // Back strap and a bag in front of the seat.
  const band = [[-handles.x, handles.y - .13, post[1] + .02], [-handles.x * .86, handles.y - .1, .22], [0, handles.y - .08, contacts.back[2] + .014], [handles.x * .86, handles.y - .1, .22], [handles.x, handles.y - .13, post[1] + .02]];
  const bag = [];
  if (b.detail.close) {
    // A padded band, sewn along its edges.
    const path = new CatmullRomCurve3(band.map(p => v(...p)), false, 'centripetal'), at = (t, up, out) => {
      const p = path.getPointAt(t), d = path.getTangentAt(t), side = v(-d.z, 0, d.x).normalize();
      return p.addScaledVector(side, out).add(v(0, up, 0));
    }, along = Array.from({ length: 25 }, (_, i) => MathUtils.lerp(.05, .95, i / 24));
    b.loft('fabric', along.map(t => outline(16, .026, .007, 3, (up, out) => at(t, -up, out))));
    for (const up of [-.020, .020]) b.cord('fabric', along.map(t => at(t, up, -.0068)), .0016);
    // Each end is clamped in a moulded holder with two screws.
    for (const e of [0, 1]) {
      const go = d => e ? 1 - d : d, turn = e ? 1 : -1;
      b.loft('plastic', [[0, .012, .0100], [.022, .013, .0105], [.030, .026, .0112], [.034, .0305, .0118], [.078, .0305, .0118], [.080, .0290, .0104], [.0801, .001, .001]].map(([d, h, w]) => outline(20, h, w, 4.5, (up, out) => at(go(d), turn * up, out))));
      for (const s of [-1, 1]) for (const up of [-.015, .015]) {
        const p = at(go(.058), up, s * .0114), way = p.clone().sub(at(go(.058), up, 0)).normalize();
        bolt(b, p, way, .0036);
      }
    }
    // The bag closes with a zip under a flap and hangs from the seat by loops.
    for (const [yy, k, l] of [[.507, .02, .02], [.506, .6, .5], [.50, .93, .9], [.487, 1, 1], [.42, 1, 1.05], [.33, 1.01, 1.12], [.262, .98, 1.12], [.238, .9, .95], [.232, .5, .5], [.231, .05, .05]]) bag.push(outline(n, .16 * k, .052 * l, 4.5, (x, z) => v(x, yy, z + .2)));
    b.loft('fabric', bag.toReversed(), { slack: .003 });
    for (const i of [3, 6]) b.cord('fabric', bag[i], .0026, { closed: true, slack: .003 });
    const front = .2 + .0585;
    slab(b, 'fabric', [0, .352, front - .003], [.108, .008, .076], { tilt: Math.PI / 2 - .03, power: 7 });
    b.rod('plastic', [-.098, .436, front + .002], [.098, .436, front + .002], .0028);
    b.rod('metal', [.085, .437, front + .004], [.085, .418, front + .0125], .0024);
    for (const k of [-1, 1]) {
      const over = Array.from({ length: 9 }, (_, i) => [y - .03 + .0122 * Math.sin(Math.PI * i / 8), .0122 * Math.cos(Math.PI * i / 8)]);
      b.strap('plastic', [[.445, .0585], [.465, .0575], [.487, .0555], [.503, .042], [.508, .02], ...over, [.508, -.02], [.503, -.042], [.487, -.0555], [.465, -.0575], [.445, -.0585]].map(([h, out]) => v(k * .115, h, .2 + out)), v(.011, 0, 0));
    }
  } else {
    b.tube('fabric', band, .014, { fillet: .12 });
    for (const [yy, k] of [[.50, .9], [.49, 1], [.36, 1.02], [.26, .95], [.235, .8], [.23, .05]]) bag.push(outline(n, .16 * k, .055 * k, 3.5, (x, z) => v(x, yy, z + .2)));
    b.loft('fabric', bag, { both: true });
  }
}

// One brake lever, about its pivot under the front of the grip.
function brakeLever(detail, materials, name) {
  const b = builder(detail);
  const line = [[0, 0, 0], [0, -.027, -.035], [0, -.042, -.115], [0, -.036, -.14]];
  if (detail.close) {
    // Moulded, flat to the fingers, with its housing round the pivot.
    const path = new CatmullRomCurve3(line.map(p => v(...p)), false, 'centripetal'), long = path.getLength();
    b.loft('plastic', Array.from({ length: 33 }, (_, i) => {
      const u = .5 - .5 * Math.cos(Math.PI * i / 32), p = path.getPointAt(u), end = Math.max(.02, Math.sqrt(1 - Math.max(0, 1 - long * Math.min(u, 1 - u) / .007) ** 2));
      return outline(12, .0085 * end, .0042 * end, 3, (x, y) => v(p.x + x, p.y - y, p.z));
    }));
    b.rod('plastic', [-.013, 0, 0], [.013, 0, 0], .011);
  } else {
    b.tube('metal', line, .0045, { fillet: .02 });
    b.ball('plastic', v(0, 0, 0), .009);
  }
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

function swivelFork(detail, r, trail, width, materials, name) {
  const b = builder(detail), top = 2 * r + .03, x = width / 2 + .009;
  if (detail.close) {
    fork(b, r, trail, width);
    return b.group(materials, name);
  }
  for (const s of [-1, 1]) b.tube('plastic', [[s * x / 2, top, 0], [s * x, top - .02, -.006], [s * x, r, -trail]], .008, { fillet: .02 });
  b.rod('plastic', [0, top - .012, 0], [0, top + .05, 0], .017);
  return b.group(materials, name);
}

// Builds a model on wheels: its `tyres` are as wide as this for the wheels that
// carry it and the ones that swivel, and the latter have no blocks if they are
// `hard`. `frame` draws what stands on them, and `more` adds parts that move.
// Pass the record of a plan, so that the handles stand at the height set for its user.
export const onWheels = ({ tyres, hard = false, frame, more }) => (thing, { detail, colors }) => {
  const name = thing.model, materials = dress(colors, { paint: { color: thing.tiller ? '#a5202c' : '#305d7a', roughness: .32, metalness: .35 } });
  const b = builder(detail), [wide, narrow] = tyres.map(w => thing.wheels.steered?.x === 0 ? w * .75 : w);
  frame(b, thing);
  const root = b.group(materials, name), { fixed, casters, rear, steered } = thing.wheels;
  const sides = (x, add) => x ? [['_left', 1], ['_right', -1]].forEach(([side, k]) => add(side, k)) : add('', 0);
  sides(fixed.x, (side, k) => {
    const w = thing.rims ? spokedWheel(detail, fixed.r, k, thing, materials, 'fixed' + side) : wheel(detail, fixed.r, wide, materials, 'fixed' + side, name === 'rollator');
    w.position.set(k * fixed.x, fixed.r, fixed.z);
    root.add(w);
  });
  for (const [key, at, width] of [['caster', casters, narrow], ['rear', rear, narrow], ['steered', steered, wide]]) if (at) sides(at.x, (side, k) => {
    const part = key + side, w = wheel(detail, at.r, width, materials, part, hard), trail = at.trail ?? 0;
    const swivel = trail ? swivelFork(detail, at.r, trail, width, materials, part + '_fork') : new Group();
    swivel.name = part + '_fork';
    w.position.set(0, at.r, -trail);
    swivel.add(w);
    swivel.position.set(k * at.x, 0, at.z);
    root.add(swivel);
  });
  more?.(root, thing, detail, materials);
  if (thing.brake) for (const [side, k] of [['left', 1], ['right', -1]]) {
    const lever = brakeLever(detail, materials, 'brake_' + side);
    lever.position.set(k * thing.handles.x, thing.handles.y - .02, thing.handles.z + .085);
    root.add(lever);
  }
  const parts = controls(thing, detail, materials);
  if (parts.length) root.add(...parts);
  root.userData.materials = materials;
  return root;
};

export const wheeled = {
  rollator: onWheels({ tyres: [.026, .026], hard: true, frame: rollatorFrame }),
  wheelchair: onWheels({ tyres: [.036, .03], hard: true, frame: bodies.wheelchair }),
  power_chair: onWheels({ tyres: [.072, .044], hard: true, frame: bodies.power_chair }),
  scooter: onWheels({ tyres: [.09, .08], frame: bodies.scooter }),
};
