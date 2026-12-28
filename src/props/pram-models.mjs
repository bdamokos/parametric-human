// MIT code · CC0 1.0 procedural geometry. Light models of a pram and a pushchair,
// drawn from their records, and the harness on a rider. Metres.
import { CatmullRomCurve3, Group, MathUtils } from 'three';
import { layOnSeat } from './aid-clothes.mjs';
import { harness, lying, wearHarness } from './aid-harness.mjs';
import { forkSocket, pivot } from './aid-joints.mjs';
import { slab } from './aids-seated.mjs';
import { DETAIL, builder, outline, v } from './parts.mjs';
import { onWheels } from './wheeled.mjs';

// The carrycot or seat sits on the same folding chassis.
function chassis(b, thing) {
  const { handles, wheels: { fixed, casters } } = thing, h = handles.half, bar = [handles.y, handles.z];
  const joint = [.60, -.06];
  for (const k of [-1, 1]) {
    const x = k * (casters.x - .005), rear = k * (fixed.x - .045);
    // Handle, long side tube and front leg in one line, rear leg crossing it.
    b.tube('frame', [[k * (h + .02), bar[0] - .06, bar[1] + .015], [x * 1.16, joint[0], joint[1]], [x, casters.r * 2 + .075, casters.z]], .0125);
    const foot = [rear, fixed.r + .012, fixed.z];
    let top = [x * 1.13, joint[0] - .06, joint[1] + .055];
    if (b.detail.close) {
      const end = v(x, casters.r * 2 + .075, casters.z), up = v(x * 1.16, ...joint).sub(end).normalize(), c = end.clone().addScaledVector(up, (joint[0] - .07 - end.y) / up.y);
      const out = v(...foot).sub(c);
      top = pivot(b, c, up, out.addScaledVector(up, -out.dot(up)).normalize(), .0125, .0125).toArray();
      forkSocket(b, end, up, .0125);
    }
    b.tube('frame', [top, foot], .0125);
    b.ball('plastic', v(x * 1.16, ...joint), .032, [.55, 1, 1]);
    b.rod('plastic', [rear - k * .012, fixed.r, fixed.z], [rear + k * .03, fixed.r, fixed.z], .021);
    // Brake pedal side by side with the wheel.
    if (!b.detail.close) b.rod('plastic', [rear - k * .03, fixed.r + .02, fixed.z - .015], [rear - k * .03, fixed.r + .035, fixed.z - .075], .010, .008);
  }
  b.rod('frame', [-fixed.x + .05, fixed.r, fixed.z], [fixed.x - .05, fixed.r, fixed.z], .012);
  if (b.detail.close) {
    // One pedal sets the brake of both rear wheels, by a rod along the axle.
    const { r, z } = fixed;
    for (const k of [-1, 1]) {
      const x = k * (fixed.x - .034);
      b.lathe('plastic', [[-.007, 0], [-.007, .028], [-.005, .032], [.005, .032], [.007, .028], [.007, 0]], [x, r, z]);
      b.rod('metal', [x, r + .021, z - .012], [k * .05, r + .021, z - .012], .0032);
      b.rod('plastic', [k * .034, r, z], [k * .058, r, z], .0185);
      b.tube('plastic', [[k * .046, r + .004, z - .004], [k * .046, r + .027, z - .030], [k * .046, r + .031, z - .062]], .0065, { fillet: .012 });
    }
    b.rod('plastic', [-.05, r, z], [.05, r, z], .0155);
    slab(b, 'plastic', [0, r + .034, z - .062], [.064, .0055, .021], { tilt: -.14, power: 5 });
    for (const d of [-.012, -.004, .004, .012]) b.rod('tyre', [-.05, r + .0395 + .14 * d, z - .062 + d], [.05, r + .0395 + .14 * d, z - .062 + d], .0014);
  }
  b.rod('frame', [-casters.x, .36, casters.z - .13], [casters.x, .36, casters.z - .13], .010);
  // Shopping basket: a bag of cloth on a wire, with loops round the frame.
  const n = 28, basket = [];
  for (const [y, a, l] of [[.36, .19, .21], [.30, .185, .2], [.24, .17, .185], [.215, .13, .15], [.21, .02, .03]])
    basket.push(outline(n, a, l, 4, (x, z) => v(x, y, z)));
  b.loft('fabric', basket, { both: true, slack: .004 });
  if (b.detail.close) {
    b.cord('fabric', basket[0], .0045, { closed: true, slack: .004 });
    const round = r => Array.from({ length: 13 }, (_, i) => [r * Math.cos(Math.PI * i / 6), r * Math.sin(Math.PI * i / 6)]);
    for (const k of [-1, 1]) {
      b.strap('fabric', round(.0122).map(([p, q]) => v(k * .09, .36 + p, casters.z - .13 + q)), v(.014, 0, 0));
      b.strap('fabric', round(.0152).map(([p, q]) => v(k * .2225 + p, .355, -.12 + q)), v(0, .013, 0));
      b.strap('fabric', [.21, .20, .185].map(x => v(k * x, .355, -.12)), v(0, .013, 0));
    }
  }
  // The bar: a wrapped grip with bare ends.
  const r = handles.radius;
  b.tube('frame', [[-(h + .02), bar[0] - .06, bar[1] + .015], [-(h + .015), bar[0], bar[1]], [h + .015, bar[0], bar[1]], [h + .02, bar[0] - .06, bar[1] + .015]], r * .82, { fillet: .045 });
  b.rod('grip', [-h + .03, bar[0], bar[1]], [h - .03, bar[0], bar[1]], r);
  // The adapter that carries the cot or the seat.
  if (b.detail.close) for (const k of [-1, 1]) {
    b.rod('plastic', [k * casters.x * 1.13, joint[0], joint[1]], [k * .176, joint[0] + .012, joint[1]], .021, .019);
    b.rod('plastic', [k * .183, joint[0] + .005, joint[1] - .004], thing.contacts ? [k * .172, joint[0] - .02, joint[1] - .082] : [k * .177, joint[0] + .10, joint[1] - .004], .0165, .012);
  }
}

// The bed of the carrycot, in the frame of the pram: the top of its mattress,
// half its width and length about `z`, the edge of the apron and the point that
// the carrycot rocks about. The head lies under the hood, at +z.
export const pramBed = Object.freeze({ y: .685, z: .02, halfWidth: .158, halfLength: .36, apron: .04, hinge: Object.freeze([0, .64, .02]) });

function carrycot(b) {
  const n = 40, y0 = .63, l = .40, w = .185, mid = pramBed.z;
  const body = [];
  for (const [y, k] of [[0, .02], [0, .6], [.004, .8], [.02, .92], [.07, .97], [.15, 1], [.215, 1.02], [.225, 1], [.215, .965]])
    body.push(outline(n, w * k, l * (1 - .55 * (1 - k)), 3.2, (x, z) => v(x, y0 + y, z + mid)));
  b.loft('fabric', body, { slack: .0008 });
  // Quilted walls inside, and a floor, in the cloth of the hood. Every fourth
  // point lies in a seam.
  const quilt = k => outline(n, w * k, l * (1 - .55 * (1 - k)), 3.2, (x, z) => [x, z]).map(([x, z], i) => i % 4 ? [x, z] : [x * 1.022, z * 1.011]);
  b.loft('fabric', [[.217, .962], [.212, .935], [.19, .922], [.13, .916], [.07, .912], [.030, .90], [.018, .80], [.016, .02]].map(([y, k]) => quilt(k).map(([x, z]) => v(x, y0 + y, z + mid))));
  // A flat mattress.
  const { halfWidth, halfLength } = pramBed, top = pramBed.y - y0;
  const pad = [[.018, .02], [.018, .94], [.024, .985], [.034, 1], [top - .009, 1], [top - .002, .985], [top, .955], [top, .5], [top, .02]].map(([y, k]) => outline(n, halfWidth * k, halfLength * (1 - .44 * (1 - k)), 3.6, (x, z) => v(x, y0 + y, z + mid)));
  b.loft('lining', pad);
  // Apron: domed over the foot end as far as the middle and buttoned to the
  // sides. It ends in a cuff that is folded back.
  const cut = pramBed.apron, dome = [[1.022, .165], [1.029, .186], [1.021, .204], [.982, .221], [.89, .237], [.7, .251], [.4, .260], [.02, .262]], half = 24;
  const apron = dome.map(([t, up]) => Array.from({ length: half + 1 }, (_, i) => {
    const a = Math.PI * i / half, c = Math.cos(a), s = Math.sin(a), e = 2 / 3.6;
    return v(w * t * Math.sign(c) * Math.abs(c) ** e, y0 + up, cut - (l + cut - mid) * t * Math.max(0, s) ** e);
  }));
  b.loft('fabric', apron, { close: false, both: true, slack: .0022 });
  const arch = [...dome, ...dome.slice(0, -1).reverse().map(([t, up]) => [-t, up])].map(([t, up]) => v(w * t, y0 + up, 0));
  b.loft('lining', [0, ...arch.keys(), arch.length - 1].map((k, i, all) => {
    const p = arch[k], along = arch[Math.min(arch.length - 1, k + 1)].clone().sub(arch[Math.max(0, k - 1)]).normalize(), out = v(along.y, -along.x, 0), end = i && i < all.length - 1 ? 1 : .04;
    return outline(12, .031 * end, .0065 * end, 3, (z, up) => p.clone().addScaledVector(out, .002 + up).setZ(cut - .024 - z));
  }));
  if (b.detail.close) {
    b.cord('lining', apron[0], .0032, { slack: .003 });
    b.cord('fabric', body[4], .0024, { closed: true, slack: .0008 });
    b.cord('lining', pad[5], .0024, { closed: true });
    for (const i of [2, 3, 5, 19, 21, 22]) b.ball('metal', apron[1][i], .0055);
  }
  // Hood over the far half: ribs that the cloth sinks between. Its front rib
  // stands behind the brow, so that light from ahead falls on the whole face.
  const pivot = v(0, y0 + .2, mid + .06), ribs = 4, steps = 5, bend = 18, hood = [];
  for (let i = 0; i <= ribs * steps; i++) {
    const t = i / (ribs * steps), a = .20 + t * 1.30, sink = 1 - .045 * Math.sin(Math.PI * (i % steps) / steps);
    hood.push(Array.from({ length: bend + 1 }, (_, j) => {
      const u = Math.PI * j / bend, r = .30 * sink * Math.sin(u) ** .55;
      return v((w + .006) * Math.cos(u) * (1 - .10 * Math.abs(Math.cos(a - .7)) * Math.sin(u)), pivot.y + r * Math.cos(a), pivot.z + r * Math.sin(a) * 1.12);
    }));
  }
  b.loft('fabric', hood, { close: false, both: true, slack: .0012 });
  if (b.detail.close) for (let i = 0; i < ribs; i++) b.cord(i % 2 ? 'fabric' : 'lining', hood[i * steps], .0035, { slack: .0012 });
  else for (const i of [0, 2, 4]) b.tube('lining', hood[i * steps].map(p => p.clone()), .004);
  for (const k of [-1, 1]) b.ball('plastic', v(k * (w + .008), pivot.y, pivot.z), .02, [.5, 1, 1]);
}

// The padded shell of a seat: its backrest, seat and leg rest in one sweep.
export function seatShell(thing, close = true) {
  const [, y, z] = thing.contacts.seat, w = thing.seat.width / 2;
  const corners = [[.47, -.27], [.36, -.235], [.22, -.19], [.08, -.145], [.015, -.115], [-.005, -.04], [0, .02], [-.005, .065], [-.035, .092], [-.09, .108], [-.17, .12]];
  const sweep = new CatmullRomCurve3(corners.map(([dy, dz]) => v(0, y + dy, z + dz)));
  // A point `u` across from -1 to 1 and `t` along from the top, `out` of the seat.
  const on = (u, t, out) => {
    const p = sweep.getPointAt(t), d = sweep.getTangentAt(t), end = Math.max(0, .06 - t, t - .94) / .06, narrow = .84 + .16 * Math.sqrt(Math.max(0, 1 - end * end));
    const wing = .05 * Math.abs(u) ** 4 * (1 - .8 * MathUtils.smoothstep(t, .6, .8));
    return v(-u * w * narrow, p.y + d.z * (out + wing), p.z - d.y * (out + wing));
  };
  // Quilting: two seams along and one every 9 cm across.
  const seam = d => Math.exp(-((d / .006) ** 2)), long = sweep.getLength();
  const full = (u, t) => Math.sqrt(Math.max(0, 1 - u ** 6)) * Math.sqrt(Math.min(1, 16 * t, 16 * (1 - t)));
  const lined = (u, t) => full(u, t) * (.012 - (close ? .006 * Math.max(seam((Math.abs(u) - .62) * w), seam(((t * long / .09 + .5) % 1 - .5) * .09)) : 0));
  return { on, full, lined, w, long, above: (u, t, up) => on(u, t, lined(u, t) + up) };
}

function childSeat(b, thing) {
  // Cloth in front and a cover behind that meet at a piped edge.
  const [, y, z] = thing.contacts.seat, { close } = b.detail, { on, full, lined, w } = seatShell(thing, close), rows = close ? 48 : 10, across = close ? 24 : 12;
  const sheet = depth => Array.from({ length: rows + 1 }, (_, i) => Array.from({ length: across + 1 }, (_, j) => {
    const u = Math.sin(Math.PI * (j / across - .5)), t = i / rows;
    return on(u, t, depth(u, t));
  }));
  b.loft('lining', sheet(lined), { close: false });
  b.loft('fabric', sheet((u, t) => -.02 * full(u, t)).map(row => row.reverse()), { close: false });
  if (close) {
    const edge = Array.from({ length: 49 }, (_, i) => .5 - .5 * Math.cos(Math.PI * i / 48));
    b.cord('fabric', [...edge.map(t => on(1.018, t, -.001)), ...edge.slice(1, -1).map(t => on(-1.018, 1 - t, -.001))], .0062, { closed: true });
    // The tube that the cloth is stretched on.
    for (const k of [-1, 1]) b.cord('frame', edge.map(t => on(k * 1.03, .17 + .81 * t, -.018)), .008);
  }
  b.tube('plastic', [[-w * .7, y - .14, z + .10], [-w * .7, y - .24, z + .23], [w * .7, y - .24, z + .23], [w * .7, y - .14, z + .10]], .012, { fillet: .03 });
  if (close) slab(b, 'plastic', [0, y - .236, z + .225], [w * .72, .007, .05], { tilt: -.12 });
  // Front rail and hood.
  b.tube('grip', [[-w - .01, y + .10, z - .08], [-w - .005, y + .2, z + .17], [w + .005, y + .2, z + .17], [w + .01, y + .10, z - .08]], .013, { fillet: .07 });
  // The hood folds about a joint on each side. Its cloth sinks between the ribs
  // and clears the curls of a child of two by 2 cm.
  const hood = [], arch = 16, ribs = 3, steps = 5, joint = v(w + .022, y + .39, z - .11);
  for (let i = 0; i <= ribs * steps; i++) {
    const t = i / (ribs * steps), a = -1.45 + 1.95 * t, r = (.255 + .025 * Math.sqrt(t)) * (1 - .035 * Math.sin(Math.PI * (i % steps) / steps));
    hood.push(Array.from({ length: arch + 1 }, (_, j) => {
      const u = Math.PI * j / arch, c = Math.cos(u), up = r * Math.sin(u) ** .6;
      return v(joint.x * Math.sign(c) * Math.abs(c) ** .6, joint.y + up * Math.cos(a), joint.z + up * Math.sin(a));
    }));
  }
  b.loft('fabric', hood, { close: false, both: true, slack: .0012 });
  if (close) for (const i of [0, 1, 2, 3]) b.cord('fabric', hood[i * steps], .0035, { slack: .0012 });
  for (const k of [-1, 1]) {
    b.ball('plastic', v(k * joint.x, joint.y, joint.z), .02, [.5, 1, 1]);
    b.rod('plastic', [k * joint.x, joint.y, joint.z], on(-k * .98, .2, -.012).toArray(), .009);
  }
}

// The harness lies on the empty seat.
function belts(root, thing, detail, materials) {
  if (!detail.close) return;
  const b = builder(detail), { above, w, long } = seatShell(thing);
  harness(b, lying({ on: above, w, long }));
  root.add(b.group(materials, 'harness'));
}

// The carrycot turns about the joints that hold it, so that `moveAid` can rock it.
function cot(root, thing, detail, materials) {
  const b = builder(detail);
  carrycot(b);
  const shell = b.group(materials, 'carrycot_shell'), hung = new Group();
  hung.name = 'carrycot';
  hung.position.set(...pramBed.hinge);
  shell.position.copy(hung.position).negate();
  root.add(hung.add(shell));
}

const tyres = [.042, .032];
export const prams = {
  pram: onWheels({ tyres, frame: chassis, more: cot }),
  pushchair: onWheels({ tyres, frame(b, thing) { chassis(b, thing); childSeat(b, thing); }, more: belts }),
};

const laid = new WeakMap();
// Straps a seated rider into a pushchair, over the clothes and as both are now:
// call it after the first `evaluateRide`. The harness then follows the rider by
// itself, and what the rider wears gives way to the seat. Without a rider it lies
// on the seat again.
export function strapIn(pushchair, rider) {
  const { aid, level, materials } = pushchair.userData, before = pushchair.getObjectByName('harness_worn'), lying = pushchair.getObjectByName('harness');
  if (aid?.model !== 'pushchair') throw RangeError((aid?.label ?? 'This model') + ' has no harness. Expected a pushchair from `createAid`');
  if (before) { before.traverse(o => { o.geometry?.dispose(); o.skeleton?.dispose(); }); before.removeFromParent(); }
  if (lying) lying.visible = !rider;
  laid.get(pushchair)?.();
  laid.delete(pushchair);
  if (!rider) return pushchair;
  const detail = DETAIL[level], { above, w, long } = seatShell(aid, Boolean(detail.close));
  laid.set(pushchair, layOnSeat(pushchair, { above, w }, rider));
  wearHarness(pushchair, { on: above, w, long }, rider, detail, materials);
  return pushchair;
}
