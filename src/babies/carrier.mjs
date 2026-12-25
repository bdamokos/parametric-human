// MIT code · CC0 1.0 procedural geometry. A soft baby carrier on the clothes
// of an adult, and the baby in it: face to face, high enough to kiss, with the
// knees above the bottom. Metres, seconds and degrees.
import { Bone, CatmullRomCurve3, Float32BufferAttribute, MathUtils, Matrix4, Skeleton, SkinnedMesh, Uint16BufferAttribute } from 'three';
import { addGrain } from '../props/aid-grain.mjs';
import { DETAIL, builder, dress, outline } from '../props/parts.mjs';
import { createBodyEnvelope } from '../shared/body-envelope.mjs';
import { expectNames } from '../shared/pose-names.mjs';
import { V, at, bothSides, checkFigure, checkSeed, checkTime, cloudOf, deg, drift, into, keepPose, limb, near, outOf, posed, putDown, gaps } from './body.mjs';
import { basis, bent, bringIn, carryBaby, clothedPoints, layHand, measure, reachRound, surface, touch } from './hold.mjs';

export const CARRIER_STYLES = Object.freeze(['structured', 'wrap']);
const HANDS = ['free', 'support', 'left', 'right'], parts = ['fabric', 'lining', 'webbing', 'plastic'], { clamp, smoothstep, lerp } = MathUtils;
// Crown of the baby below the chin, cloth above the clothes and its thickness.
const KISS = .10, LIFT = .006, PANEL = .012, TURNED = 37;

const posture = (splay, turned) => {
  const [hip, knee] = limb([Math.sin(splay * deg) * .995, .09, Math.cos(splay * deg) * .995], [.16, -1, -.20], true), [shoulder, elbow] = limb([.34, -.92, .16], [-.05, .95, .28]);
  return { pelvis: { lean: -6 }, spine: { lean: 5 }, head: { pitch: 4, yaw: turned }, ...bothSides({ hip, knee, ankle: { flex: 10 }, shoulder, elbow, wrist: { flex: 8 } }) };
};

// The point of the chin, in the frame of the chest.
function chinOf(adult, chest) {
  const joint = into(chest, at(adult.bones.head)), points = posed(cloudOf(adult, .008, (kind, side, material) => kind === 'head' && material === 'Human_skin')).map(p => into(chest, p)).filter(p => p.z > joint.z + .045);
  return points.length ? points.reduce((low, p) => p.y < low.y ? p : low) : joint;
}

// Fits a baby to the front of an adult once, in the pose that the adult stands
// in. Both keep their pose. Hands are 'free', or 'left', 'right' or both
// ('support') rest on the back of the baby.
export function planBabySling(adult, baby, options = {}) {
  checkFigure(adult, false);
  checkFigure(baby, true);
  expectNames(options, ['style', 'hands', 'colors', 'level', 'seed'], 'the options of planBabySling');
  const { style = 'structured', hands = 'free', colors = {}, level = 'live', seed = 0 } = options;
  if (!CARRIER_STYLES.includes(style)) throw new RangeError('Unknown style ' + style + '. Expected ' + CARRIER_STYLES.join(', '));
  checkHands(hands);
  if (!Object.hasOwn(DETAIL, level)) throw new RangeError('Unknown level ' + level + '. Expected ' + Object.keys(DETAIL).join(', '));
  expectNames(colors, parts, 'the colours of a carrier');
  for (const [part, value] of Object.entries(colors)) if (!/^#[0-9a-f]{6}$/i.test(value)) throw new TypeError('Expected the colour of ' + part + ' as #rrggbb');
  checkSeed(seed);
  if (baby.outfit === 'swaddle') throw new RangeError('Swaddled legs do not go round a waist. Expected a sleepsuit or a snowsuit in a carrier');
  adult.root.updateMatrixWorld(true);
  const restore = [keepPose(adult), keepPose(baby)], turned = drift(0, seed, 3, 0) < 0 ? -TURNED : TURNED;
  try {
    let best = null, chin;
    const cloud = clothedPoints(baby);
    // The thighs open as far as the adult is wide, from 40 degrees each. The
    // trunk leans the way that brings it closest.
    for (const splay of [40, 47, 54, 61]) for (const tip of [-4, 3, 10]) {
      const kit = measure(adult, baby, 'left', posture(splay, turned), cloud), { chest, own, pose, points } = kit, a = tip * deg;
      chin ??= chinOf(adult, chest);
      const facing = basis(V(0, Math.cos(a), -Math.sin(a)), V(0, -Math.sin(a), -Math.cos(a))), up = V(0, 1, 0).applyQuaternion(chest.quaternion);
      const crown = pose(own(facing)).reduce((most, p, i) => points[i].kind === 'head' ? Math.max(most, p.dot(up)) : most, -Infinity);
      const placed = bringIn(kit, facing, V(0, chin.y - KISS - crown, 0)), belly = into(chest, placed.position).z, depth = belly + .5 * into(chest, at(baby.bones.neck_01).add(placed.position)).z;
      const cost = depth + .0012 * (splay - 40);
      if (!best || cost < best.cost) best = { cost, kit, placed, splay };
    }
    const { kit, placed, splay } = best, { body, read, chest, entry, points, shoulder } = kit, frame = { position: placed.position, quaternion: placed.quaternion };
    const close = gaps(body, read, placed.list), plan = { style, hands, colors: { ...colors }, level, seed, splay, entry, place: { position: into(chest, placed.position), quaternion: chest.quaternion.clone().invert().multiply(placed.quaternion) },
      near: close.slice(0, 140).map(({ index }) => points[index]), clearance: close[0].gap };
    const cloth = panelOf(adult, baby, plan);
    putDown(baby, entry, placed.position, placed.quaternion);
    // Hands lie on the cloth, and on the baby where there is none.
    const skin = touch(baby), panel = near(cloth, () => Infinity, .009, true), gapOf = p => Math.min(panel(p), skin(p));
    const neck = at(baby.bones.neck_01), hip = at(baby.bones.pelvis), world = (x, y, z) => V(x, y, z).applyQuaternion(chest.quaternion).normalize(), way = d => d.clone().applyQuaternion(frame.quaternion.clone().invert());
    // A hand flat on the middle of the back, at one of the heights `ups`. Below
    // the bottom it comes a little from below.
    const lay = (side, ups, under = 0) => {
      const s = side === 'left' ? 1 : -1, ways = [];
      for (const aside of [0, .4]) for (const rise of [0, .4]) for (const up of ups) for (const wide of [null, .1, .25]) for (const bend of [0, 25]) {
        const out = world(s * aside, .1 - under, 1), along = world(-s, rise, 0);
        along.addScaledVector(out, -along.dot(out)).normalize();
        const { fingers, back } = bent(along, out, bend), p = surface(gapOf, hip.clone().lerp(neck, up), out, .024).addScaledVector(fingers, -.085 * chest.scale);
        ways.push({ position: into(frame, p), palmNormal: way(back.negate()), fingerDir: way(fingers), strain: .3 * aside, ...wide !== null && { pole: shoulder[side].clone().add(V(s * wide, -.27, .06)) } });
      }
      return layHand(adult, side, ways, frame, chest, gapOf, body.radii).target;
    };
    return { ...plan, high: { left: lay('left', [.35, .55]), right: lay('right', [.35, .55]) }, both: { left: lay('left', [-.05, .08], .3), right: lay('right', [.62, .76]) } };
  } finally {
    for (const back of restore) back();
  }
}

// The cloth on the back of a planned baby as places with the way out.
function panelOf(adult, baby, plan) {
  const { sheets, frame } = createCarrier(adult, baby, plan, { level: 'preview', sheetsOnly: true }), axis = [baby.bones.pelvis, baby.bones.neck_01].map(bone => into(frame, at(bone))), long = axis[1].clone().sub(axis[0]), list = [], fine = 3;
  for (const sheet of sheets) for (let i = 0; i + 1 < sheet.length; i++) for (let j = 0; j + 1 < sheet[i].length; j++) {
    const [a, b, c, d] = [sheet[i][j], sheet[i][j + 1], sheet[i + 1][j], sheet[i + 1][j + 1]], way = d.clone().sub(a).cross(c.clone().sub(b)).normalize();
    for (let u = 0; u <= fine; u++) for (let v = 0; v <= fine; v++) {
      const p = a.clone().lerp(b, u / fine).lerp(c.clone().lerp(d, u / fine), v / fine), t = clamp(p.clone().sub(axis[0]).dot(long) / long.lengthSq(), 0, 1), out = p.clone().sub(axis[0]).addScaledVector(long, -t);
      list.push({ p: outOf(frame, p), way: way.clone().multiplyScalar(Math.sign(way.dot(out)) || 1).applyQuaternion(frame.quaternion) });
    }
  }
  return list;
}

function checkHands(hands) {
  if (!HANDS.includes(hands)) throw new RangeError('Unknown hands ' + hands + '. Expected ' + HANDS.join(', '));
}

const blend = (a, b, w) => {
  const sum = new Map(a.map(([bone, share]) => [bone, share * (1 - w)]));
  for (const [bone, share] of b) sum.set(bone, (sum.get(bone) ?? 0) + share * w);
  return [...sum];
};

// Clothes under the carrier: points with the bones that carry them, in the
// frame of the chest, sorted into cells to find neighbours.
function clothesOf(adult, chest) {
  const cloud = cloudOf(adult, .009, kind => kind === 'trunk' || kind === 'arm' || kind === 'leg'), cell = .04, cells = new Map(), key = (x, y, z) => x + ',' + y + ',' + z, place = p => p.toArray().map(x => Math.floor(x / cell));
  const list = posed(cloud).map((p, i) => ({ p: into(chest, p), kind: cloud[i].kind, bones: cloud[i].links.map(({ bone, w }) => [bone, w]) }));
  for (const q of list) {
    const k = key(...place(q.p));
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push(q);
  }
  const near = p => { const [x, y, z] = place(p), found = []; for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (let k = -1; k < 2; k++) found.push(...cells.get(key(x + i, y + j, z + k)) ?? []); return found; };
  // The bones that carry the cloth round a point, with its sleeves left out.
  // Webbing under the arm goes with the ribs alone.
  const bones = (p, ribs = false) => {
    let sum = [], total = 0;
    for (const q of near(p)) {
      if (ribs && q.kind === 'arm') continue;
      const w = Math.exp(-p.distanceToSquared(q.p) / .0006);
      if (w < 1e-4) continue;
      total += w;
      sum = blend(sum, q.bones, w / total);
    }
    sum = sum.filter(([bone]) => !(ribs ? /^(lowerarm|hand|upperarm)/ : /^(lowerarm|hand|upperarm_twist)/).test(bone.name));
    return sum.length ? sum : [[adult.bones.spine_03, 1]];
  };
  return { list, near, bones };
}

// Radius of the tight loop round points in a plane, by angle from ahead.
function loop(points, x0, z0) {
  const sorted = points.map(p => [p.x - x0, p.z - z0]).sort((a, b) => a[0] - b[0] || a[1] - b[1]), turn = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = list => list.reduce((hull, p) => { while (hull.length > 1 && turn(hull.at(-2), hull.at(-1), p) <= 0) hull.pop(); hull.push(p); return hull; }, []);
  const hull = [...half(sorted).slice(0, -1), ...half(sorted.toReversed()).slice(0, -1)];
  return angle => {
    const dx = Math.sin(angle), dz = Math.cos(angle);
    let far = 0;
    hull.forEach((a, i) => {
      const b = hull[(i + 1) % hull.length], ex = b[0] - a[0], ez = b[1] - a[1], den = dx * ez - dz * ex;
      if (Math.abs(den) < 1e-9) return;
      const t = (a[0] * ez - a[1] * ex) / den, u = (a[0] * dz - a[1] * dx) / den;
      if (t > 0 && u > -1e-6 && u < 1 + 1e-6) far = Math.max(far, t);
    });
    return far;
  };
}

// The carrier for both figures as they are now: a group in the frame of the
// chest of the adult, and in `places` the bones that carry each part of it. With
// `sheetsOnly` just the places of the cloth on the back of the baby.
export function createCarrier(adult, baby, plan, { level = plan.level, colors = plan.colors, sheetsOnly = false } = {}) {
  const detail = DETAIL[level], b = builder(detail), soft = plan.style === 'wrap', { chest } = carryBaby(adult, baby, plan, 0, false), anchor = anchorOf(adult), held = [[anchor, 1]];
  // Everything is drawn in the frame of the chest.
  const wearer = createBodyEnvelope(adult.skeleton), worn = wearer.read(), child = createBodyEnvelope(baby.skeleton), small = child.read(), q = V(), n = V(), home = chest.quaternion.clone().invert();
  const probe = (body, read) => (p, normal) => { const gap = body.distance(read, outWorld(p), n); normal.copy(n).applyQuaternion(home); return gap; }, outWorld = p => q.copy(p).applyQuaternion(chest.quaternion).add(chest.position);
  const body = probe(wearer, worn), kid = probe(child, small), skin = touch(baby), close = p => skin(outWorld(p)), normal = V(), other = V(), clothes = clothesOf(adult, chest), joint = (figure, name) => into(chest, at(figure.bones[name]));
  const hit = (gap, c, dir, room, from = .32) => {
    const d = dir.clone().normalize(), p = V();
    let s = from;
    for (let i = 0; i < 40; i++) { const step = gap(p.copy(c).addScaledVector(d, s), other) - room; s -= .9 * step; if (Math.abs(step) < 3e-4 || s < 0) break; }
    return c.clone().addScaledVector(d, Math.max(0, s));
  };
  // Keeps a point off both figures.
  const clear = (p, room, babyRoom = room) => {
    for (let i = 0; i < 3; i++) for (const [gap, need] of [[body, room], [kid, babyRoom]]) { const lack = need - gap(p, normal); if (lack > 0) p.addScaledVector(normal, lack); }
    return p;
  };
  // The outline of the body is smooth. Folds and seams of the clothes stand
  // out of it, and what goes over them lies on them.
  const over = (p, out, room, reach, list = clothes.near(p)) => {
    let lack = 0;
    for (const { p: c } of list) {
      const d = q.subVectors(p, c), high = d.dot(out);
      if (Math.abs(high) < .03 && d.addScaledVector(out, -high).length() < reach) lack = Math.max(lack, room - high);
    }
    return lack;
  };
  const places = [], keep = list => { places.push(...list, null); return list; };

  const shoulder = { 1: joint(adult, 'upperarm_l'), '-1': joint(adult, 'upperarm_r') }, pelvis = joint(adult, 'pelvis'), hip = joint(baby, 'pelvis'), nape = joint(baby, 'neck_01'), headJoint = joint(baby, 'head');
  const bottom = posed(cloudOf(baby, .02, kind => kind === 'trunk')).map(p => into(chest, p).y).reduce((a, c) => Math.min(a, c));

  // Belt: tight round whatever is worn at the waist.
  const tall = soft ? .022 : .036, beltY = clamp(bottom - tall - .012, pelvis.y + .005, pelvis.y + .14), band = clothes.list.filter(c => c.kind !== 'arm' && Math.abs(c.p.y - beltY) < tall + .013);
  const xs = band.map(c => c.p.x), zs = band.map(c => c.p.z), x0 = (Math.min(...xs) + Math.max(...xs)) / 2, z0 = (Math.min(...zs) + Math.max(...zs)) / 2, thick = soft ? .004 : .0058, ease = soft ? .001 : .003;
  // It follows the taper of the waist, so each height has a loop of its own.
  const steps = [-1, -.5, 0, .5, 1], loops = steps.map(s => loop(band.filter(c => Math.abs(c.p.y - beltY - .75 * s * tall) < Math.max(.3 * tall, .013)).map(c => c.p), x0, z0));
  const radius = (angle, up = 0) => { const s = clamp(2 * up / tall + 2, 0, 4), i = Math.min(3, Math.floor(s)); return lerp(loops[i](angle), loops[i + 1](angle), s - i); };
  const around = (angle, high = 0) => { const e = .02, r = radius(angle, high), slope = (radius(angle + e, high) - radius(angle - e, high)) / (2 * e), out = V(Math.sin(angle), 0, Math.cos(angle)), side = V(Math.cos(angle), 0, -Math.sin(angle)); return { p: V(x0, beltY + high, z0).addScaledVector(out, r + ease), n: out.addScaledVector(side, -slope / Math.max(.05, r)).normalize() }; };
  const count = detail.close ? 72 : 48, belt = keep(Array.from({ length: count + 1 }, (_, i) => { const { p, n } = around(2 * Math.PI * i / count); return { p, n, bones: clothes.bones(p) }; }));
  b.loft('fabric', belt.map(({ n }, i) => {
    // Padded in front and at the sides, webbing over the spine.
    const back = soft ? 0 : smoothstep(-Math.cos(2 * Math.PI * i / count), .90, .97), high = lerp(tall, .017, back), deep = lerp(thick, .0022, back);
    return outline(12, high, deep, 3.4, (y, z) => around(2 * Math.PI * i / count, -y).p.addScaledVector(n, deep + z));
  }));
  // A flat piece of cloth or webbing along places with a way out.
  const strip = (material, list, half, deep, round = false, taper = 1) => {
    const last = list.length - 1;
    b.loft(material, list.map(({ p, n }, i) => {
      const along = list[Math.min(last, i + 1)].p.clone().sub(list[Math.max(0, i - 1)].p).normalize(), across = along.clone().cross(n).normalize(), up = across.clone().cross(along).normalize(), t = i / last;
      const end = round ? Math.max(.05, Math.sqrt(Math.max(0, 1 - Math.abs(2 * t - 1) ** 9))) : i && i < last ? 1 : .9;
      return outline(12, half * end * lerp(taper, 1, smoothstep(t, 0, .3)), deep * (round ? Math.sqrt(end) : 1), round ? 2.8 : 6, (x, y) => p.clone().addScaledVector(across, x).addScaledVector(up, deep + y));
    }));
  };
  const buckle = ({ p, n }, along, size = 1, up = .003) => {
    const a = along.clone().addScaledVector(n, -along.dot(n)).normalize(), side = a.clone().cross(n).normalize();
    const plate = (w, l, from, high, shift = 0) => b.loft('plastic', [[0, .03], [0, .94], [.3, 1], [.75, .97], [1, .86], [1, .03]].map(([h, k]) => outline(16, w * k * size, l * k * size, 3.4, (x, y) => p.clone().addScaledVector(side, x).addScaledVector(a, y + shift * size).addScaledVector(n, from + h * high))));
    plate(.0185, .0165, up, .0070, .008);
    plate(.0165, .0140, up, .0056, -.018);
    if (detail.close) plate(.0095, .0150, up + .0068, .0014, .008);
  };
  if (!soft) buckle({ ...around(Math.PI), p: around(Math.PI).p }, V(1, 0, 0), 1.15, .0045);

  // The panel: its two sides run from the belt out to the knees, back in at
  // the ribs and up to the shoulders of the baby.
  const wide = .115, rows = detail.close ? 18 : 14, columns = detail.close ? 20 : 14, sideOf = k => {
    // With its back to us, the right leg of the baby is on the left of the adult.
    const s = k > 0 ? '_r' : '_l', thigh = joint(baby, 'thigh' + s), knee = joint(baby, 'calf' + s), pit = thigh.clone().lerp(knee, .84), trunk = t => hip.clone().lerp(nape, t);
    const start = around(wide * k / .15, tall * .5).p.add(V(0, 0, 2 * thick));
    const line = new CatmullRomCurve3([start, hit(kid, pit, V(k * .25, -1, .45), PANEL * .5), hit(kid, pit, V(k * .5, -.1, 1), PANEL * .5), hit(kid, thigh.clone().lerp(knee, .32).add(V(0, .05, 0)), V(k * .9, .35, .6), PANEL * .5), hit(kid, trunk(.55), V(k, 0, .22), PANEL * .5), hit(kid, trunk(.86), V(k * .92, .15, .5), PANEL * .5)], false, 'centripetal');
    return Array.from({ length: rows + 1 }, (_, i) => clear(line.getPoint(i / rows), i ? LIFT : LIFT + thick, PANEL * .45));
  }, edge = { 1: sideOf(1), '-1': sideOf(-1) };
  const grid = Array.from({ length: rows + 1 }, (_, i) => Array.from({ length: columns + 1 }, (_, j) => {
    const u = j / columns, v = i / rows, a = edge[1][i], c = edge[-1][i];
    if (!j || j === columns) return (j ? c : a).clone();
    if (!i) { return around(lerp(wide, -wide, u) / .15, tall * .5).p.add(V(0, 0, 2 * thick)); }
    const p = a.clone().lerp(c, u), bulge = Math.sin(Math.PI * u), axis = hip.clone().lerp(nape, clamp(1.12 * v - .12, 0, .97));
    p.add(V(0, i === rows ? .012 * bulge : 0, .12 * bulge * Math.min(1, 3 * v)));
    const out = p.clone().sub(axis).setY(v < .3 ? -.05 * (1 - v / .3) : 0);
    return v < .2 ? p.lerp(hit(kid, axis, out, PANEL * .5), 5 * v) : hit(kid, axis, out, PANEL * .5).setY(p.y);
  }));
  // Cloth pulled tight: every point goes to the middle of its neighbours and
  // comes back to the clothes that it would go into.
  for (let pass = 0; pass < 50; pass++) for (let i = 1; i <= rows; i++) for (let j = 1; j < columns; j++) {
    const p = grid[i][j], sum = grid[i][j - 1].clone().add(grid[i][j + 1]);
    if (i < rows) sum.add(grid[i - 1][j]).add(grid[i + 1][j]).divideScalar(4); else sum.divideScalar(2).lerp(p, .5);
    p.lerp(sum, .8);
    clear(p, LIFT, PANEL * .45);
  }
  const suit = posed(cloudOf(baby, .009, kind => kind === 'trunk' || kind === 'leg')).map(p => ({ p: into(chest, p) }));
  const folds = grid.map((row, i) => row.map(p => {
    kid(p, normal);
    const out = normal.clone();
    return { out, by: i ? over(p, out, PANEL * .5, .026, suit.filter(c => c.p.distanceToSquared(p) < .0022)) : 0 };
  }));
  grid.forEach((row, i) => row.forEach((p, j) => {
    const near = [-1, 0, 1].flatMap(a => [-1, 0, 1].map(c => folds[i + a]?.[j + c]?.by ?? 0));
    if (i) p.addScaledVector(folds[i][j].out, Math.max(...near));
  }));
  b.loft('fabric', grid, { close: false, both: true });
  const low = i => clothesBlend(i / rows), clothesBlend = v => blend(clothes.bones(V(0, beltY, z0 + radius(0))), held, smoothstep(v, 0, .16));
  grid.forEach((row, i) => keep(row.map(p => ({ p, n: V(0, 0, 1), bones: low(i) }))));
  const border = [...grid[0].map(p => p), ...grid.slice(1).map(row => row.at(-1)), ...grid.at(-1).toReversed().slice(1), ...grid.slice(1, -1).toReversed().map(row => row[0])];
  b.cord(soft ? 'fabric' : 'lining', border, .0038, { closed: true });
  // Two seams shape the seat.
  if (!soft) for (const j of [Math.round(columns * .27), Math.round(columns * .73)]) b.cord('lining', grid.slice(2, -1).map(row => row[j].clone()), .0016);

  // A soft flap holds the nape and the lower back of the head. It leaves the
  // cheeks and the cap in sight.
  const crown = headJoint.clone().add(headJoint.clone().sub(nape).normalize().multiplyScalar(.014 * baby.root.scale.x)), flapRows = 6, flapColumns = 10;
  const flap = Array.from({ length: flapRows + 1 }, (_, i) => Array.from({ length: flapColumns + 1 }, (_, j) => {
    const v = i / flapRows, u = 2 * j / flapColumns - 1, c = nape.clone().add(V(0, -.035, 0)).lerp(crown, v), a = -u * lerp(58, 46, v) * deg;
    c.y -= .014 * v * u * u;
    return hit(close, c, V(Math.sin(a), 0, Math.cos(a)), .0065);
  }));
  // Soft cloth spans the hollow of the nape.
  for (let pass = 0; pass < 6; pass++) for (let i = 1; i < flapRows; i++) for (let j = 1; j < flapColumns; j++) flap[i][j].lerp(flap[i - 1][j].clone().add(flap[i + 1][j]).add(flap[i][j - 1]).add(flap[i][j + 1]).multiplyScalar(.25), .5);
  // It lies on the panel where they meet and off both people everywhere.
  for (const row of flap) for (const p of row) { for (let pass = 0; pass < 3; pass++) p.z += Math.max(0, .006 - close(p)); clear(p, LIFT, 0); }
  b.loft('fabric', flap, { close: false, both: true });
  b.cord(soft ? 'fabric' : 'lining', [...flap.slice(0, -1).map(row => row[0]), ...flap.at(-1), ...flap.slice(0, -1).toReversed().map(row => row.at(-1))], .0034);
  flap.forEach(row => keep(row.map(p => ({ p, n: V(0, 0, 1), bones: held }))));
  if (sheetsOnly) return { sheets: [grid, flap], frame: chest };

  // Straps: from beside the shoulder blades of the baby, where they leave its
  // face in sight, over the shoulder to the middle of the back, and as webbing
  // round the ribs to the side of the panel.
  const rope = (points, fixed, room, half, ribs = false) => {
    const line = new CatmullRomCurve3(points, false, 'centripetal'), size = detail.close ? 44 : 30, pins = new Set(fixed.map(k => Math.round(size * k / (points.length - 1)))), list = Array.from({ length: size + 1 }, (_, i) => line.getPoint(i / size));
    for (let pass = 0; pass < 60; pass++) for (let i = 1; i < size; i++) {
      if (!pins.has(i)) list[i].lerp(list[i - 1].clone().add(list[i + 1]).multiplyScalar(.5), .7);
      clear(list[i], room, PANEL * .5);
    }
    const out = list.map(p => { const gap = body(p, normal), way = normal.clone(); if (kid(p, normal) < gap) way.lerp(normal, .5).normalize(); return way; });
    const smooth = out.map((n, i) => n.clone().add(out[Math.max(0, i - 1)]).add(out[Math.min(size, i + 1)]).normalize());
    // It is stiff across, so it lies on the highest fold below its width.
    const lack = list.map((p, i) => i && i < size ? over(p, smooth[i], room - .001, half, clothes.near(p).filter(c => !ribs || c.kind !== 'arm')) : 0), raised = lack.map((_, i) => { let sum = 0, total = 0; for (let j = -3; j <= 3; j++) { const w = 4 - Math.abs(j); sum += w * Math.max(...[-2, -1, 0, 1, 2].map(m => lack[clamp(i + j + m, 0, size)])); total += w; } return sum / total * Math.min(1, i / 3, (size - i) / 3); });
    return list.map((p, i) => ({ p: p.addScaledVector(smooth[i], raised[i]), n: smooth[i], bones: clothes.bones(p, ribs) }));
  };
  const cross = {};
  for (const k of [1, -1]) {
    const top = shoulder[k], on = (x, y, dir, z = top.z) => hit(body, V(k * x * Math.abs(top.x), top.y + y, z), dir, LIFT);
    const corner = grid[Math.round(rows * .86)][k > 0 ? 0 : columns].clone(), front = on(.68, -.08, V(0, .35, 1)), peak = on(.56, -.07, V(0, 1, .02)), blade = on(.56, -.09, V(0, .3, -1)), middle = on(.44, -.17, V(0, 0, -1));
    const long = rope([corner, front, peak, blade, middle], [2], LIFT, .028);
    const eased = long.map((c, i) => ({ ...c, bones: blend(held, c.bones, smoothstep(i / (long.length - 1), 0, .28)) }));
    keep(eased);
    strip('fabric', eased, soft ? .036 : .030, soft ? .0028 : .0062, !soft, .62);
    const seat = grid[Math.round(rows * .74)][k > 0 ? 0 : columns].clone(), ribs = on(0, -.27, V(k, 0, -.12)), rear = on(.62, -.24, V(0, 0, -1));
    const under = rope([middle.clone(), rear, ribs, seat], [], LIFT * 1.3, .013, true).map((c, i, all) => ({ ...c, bones: blend(c.bones, held, smoothstep(i / (all.length - 1), .72, 1)) }));
    keep(under);
    strip(soft ? 'fabric' : 'webbing', under, soft ? .026 : .0125, soft ? .002 : .001);
    cross[k] = eased.at(-4);
    if (!soft) { const m = Math.round(under.length * .84), here = under[m]; buckle(here, under[m - 1].p.clone().sub(here.p), .85); }
  }
  // The strap across the back holds both on the shoulders.
  const bridge = keep(rope([cross[1].p.clone(), hit(body, V(0, cross[1].p.y, shoulder[1].z), V(0, 0, -1), LIFT), cross[-1].p.clone()], [], LIFT, .013));
  strip(soft ? 'fabric' : 'webbing', bridge, soft ? .03 : .0125, soft ? .002 : .001);
  if (!soft) buckle(bridge[bridge.length >> 1], V(1, 0, 0), .85);

  const materials = dress({ fabric: soft ? '#a9998a' : '#4d5a63', lining: soft ? '#a9998a' : '#8f9aa0', ...colors }), group = b.group(materials, 'carrier'), grain = detail.close ? addGrain(materials) : [];
  group.userData = { materials, places, level, style: plan.style, frame: chest, dispose() {
    group.traverse(o => o.geometry?.dispose());
    for (const o of [...grain, ...Object.values(materials)]) o.dispose();
  } };
  return group;
}

// The bone that carries the baby on the chest. evaluateBabySling moves it when
// the baby gets more room, so the panel goes along.
const anchors = new WeakMap();
function anchorOf(adult) {
  if (!anchors.has(adult.skeleton)) {
    const bone = new Bone();
    bone.name = 'carried_baby';
    adult.bones.spine_03.add(bone);
    bone.updateMatrixWorld(true);
    anchors.set(adult.skeleton, bone);
  }
  return anchors.get(adult.skeleton);
}
function moveAnchor(adult, plan, { chest, position }) {
  const bone = anchorOf(adult), { spine_03 } = adult.bones, from = outOf(chest, plan.place.position);
  spine_03.updateWorldMatrix(true, false);
  bone.position.copy(spine_03.worldToLocal(at(spine_03).add(position).sub(from)));
  bone.updateMatrixWorld(true);
}

// Bones of every point of a mesh, from the nearest places.
function hang(geometry, places, number) {
  const { position } = geometry.attributes, index = new Uint16Array(4 * position.count), weight = new Float32Array(4 * position.count), p = V(), d = V(), e = V(), cache = new Map();
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i);
    const key = p.toArray().map(x => Math.round(x * 1e5)).join();
    let list = cache.get(key);
    if (!list) {
      let near = Infinity, found;
      for (let j = 0; j < places.length; j++) {
        const a = places[j], b = places[j + 1] ?? a;
        if (!a) continue;
        const long = e.subVectors(b.p, a.p).lengthSq(), share = long ? clamp(d.subVectors(p, a.p).dot(e) / long, 0, 1) : 0, far = d.copy(a.p).addScaledVector(e, share).distanceToSquared(p);
        if (far < near) { near = far; found = [a, b, share]; }
      }
      const most = blend(found[0].bones, found[1].bones, found[2]).sort((a, b) => b[1] - a[1]).slice(0, 4), sum = most.reduce((s, [, share]) => s + share, 0);
      cache.set(key, list = most.map(([bone, share]) => [number(bone), share / sum]));
    }
    list.forEach(([bone, share], j) => { index[4 * i + j] = bone; weight[4 * i + j] = share; });
  }
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute(index, 4)).setAttribute('skinWeight', new Float32BufferAttribute(weight, 4));
}

// Puts the carrier on an adult with a planned baby, over the clothes and as the
// adult stands now. It follows the adult's joints from then on. Returns the
// group, which `userData.dispose()` takes off again.
export function wearCarrier(adult, baby, plan) {
  checkFigure(adult, false);
  checkFigure(baby, true);
  if (!plan?.high) throw new TypeError('Expected a plan from planBabySling');
  const back = keepPose(baby);
  let group;
  try {
    moveAnchor(adult, plan, carryBaby(adult, baby, plan, 0, false));
    group = createCarrier(adult, baby, plan);
  } finally { back(); }
  const { places, frame, dispose } = group.userData, bones = ['pelvis', 'spine_01', 'spine_02', 'spine_03'].map(name => adult.bones[name]), number = bone => { let i = bones.indexOf(bone); if (i < 0) i = bones.push(bone) - 1; return i; };
  const meshes = [...group.children].map(({ geometry, material, name }) => Object.assign(new SkinnedMesh(geometry, material), { name, castShadow: true, receiveShadow: true, frustumCulled: false }));
  for (const mesh of meshes) hang(mesh.geometry, places, number);
  group.clear().add(...meshes);
  adult.root.add(group);
  group.updateMatrixWorld(true);
  for (const bone of bones) bone.updateWorldMatrix(true, false);
  const skeleton = new Skeleton(bones, bones.map(bone => new Matrix4().copy(bone.matrixWorld).invert())), bind = new Matrix4().compose(frame.position, frame.quaternion, V(1, 1, 1));
  for (const mesh of meshes) mesh.bind(skeleton, bind);
  delete group.userData.places;
  delete group.userData.frame;
  group.userData.dispose = () => {
    dispose();
    skeleton.dispose();
    group.removeFromParent();
  };
  return group;
}

// The baby in its carrier at time t. Call it after whatever poses the adult and
// before `createHelperDriver`. With free hands the arms stay as they are.
export function evaluateBabySling(adult, baby, plan, t = 0, options = {}) {
  checkTime(t);
  expectNames(options, ['hands'], 'the options of evaluateBabySling');
  if (!plan?.high) throw new TypeError('Expected a plan from planBabySling');
  const { hands = plan.hands } = options;
  checkHands(hands);
  const carried = carryBaby(adult, baby, plan, t, true), { chest, position, quaternion, clearance } = carried;
  moveAnchor(adult, plan, carried);
  const targets = { free: null, support: plan.both, left: { left: plan.high.left }, right: { right: plan.high.right } }[hands];
  const reached = targets ? reachRound(adult, { position, quaternion }, chest, targets) : {};
  adult.root.updateMatrixWorld(true);
  return { baby: { position: position.clone(), quaternion: quaternion.clone() }, hands: reached, clearance };
}
