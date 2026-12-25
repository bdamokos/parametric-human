// MIT code · CC0 1.0 procedural geometry. A soft baby carrier on the clothes
// of an adult, and the baby in it: face to face, high enough to kiss, with the
// knees above the bottom. Metres, seconds and degrees.
import { Bone, CatmullRomCurve3, Float32BufferAttribute, MathUtils, Matrix4, Skeleton, SkinnedMesh, Uint16BufferAttribute } from 'three';
import { addGrain } from '../props/aid-grain.mjs';
import { DETAIL, builder, dress, outline } from '../props/parts.mjs';
import { createBodyEnvelope } from '../shared/body-envelope.mjs';
import { expectNames } from '../shared/pose-names.mjs';
import { V, at, bothSides, checkFigure, checkSeed, checkTime, cloudOf, deg, drift, into, keepPose, limb, near, outOf, posed, putDown, gaps, surfaceOf } from './body.mjs';
import { basis, bent, bringIn, carryBaby, clothedPoints, layHand, measure, reachRound, surface, touch } from './hold.mjs';

export const CARRIER_STYLES = Object.freeze(['structured', 'wrap']);
const HANDS = ['free', 'support', 'left', 'right'], parts = ['fabric', 'lining', 'webbing', 'plastic'], { clamp, smoothstep, lerp } = MathUtils;
// Crown of the baby below the chin, the panel off the clothes of both, straps
// and belt off those of the adult, and the way the head turns.
const KISS = .045, LIFT = .006, SNUG = .0035, WORN = .002, TURNED = 37;

const posture = (splay, turned) => {
  const [hip, knee] = limb([Math.sin(splay * deg), .34, Math.cos(splay * deg)], [.12, -1, -.10], true), [shoulder, elbow] = limb([.34, -.92, .16], [-.05, .95, .28]);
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
    const skin = touch(baby), panel = near(cloth, () => Infinity, .009, true), gapOf = Object.assign(p => Math.min(panel(p), skin(p)), { wide: p => Math.min(panel(p), skin.wide(p)) });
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

// Clothes under the carrier: points with the way out and the bones that carry
// them, in the frame of the chest, sorted into cells to find neighbours.
function clothesOf(adult, chest) {
  const back = chest.quaternion.clone().invert(), cell = .04, cells = new Map(), key = (x, y, z) => x + ',' + y + ',' + z, place = p => p.toArray().map(x => Math.floor(x / cell));
  const list = surfaceOf(adult, .009, (kind, side, material) => kind === 'trunk' || kind === 'arm' || kind === 'leg' || kind === 'head' && /^Garment_/.test(material)).map(({ p, way, kind, links }) => ({ p: into(chest, p), way: way.applyQuaternion(back), kind, bones: links.map(({ bone, w }) => [bone, w]) }));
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
  // The way out of the clothes round a point, and how high it is above the
  // highest fold within `reach` beside it. Null where there are none.
  const under = (p, reach, ribs = false, given = null) => {
    const list = near(p).filter(q => !ribs || q.kind !== 'arm'), n = given?.clone() ?? V(0, 0, 0), d = V();
    if (!given) {
      for (const q of list) n.addScaledVector(q.way, Math.exp(-p.distanceToSquared(q.p) / .0005));
      if (n.length() < 1e-6) return null;
      n.normalize();
    }
    let gap = Infinity, level = 0, total = 0;
    for (const q of list) {
      const high = d.subVectors(p, q.p).dot(n);
      if (q.way.dot(n) < .2) continue;
      if (d.lengthSq() - high * high < reach * reach) gap = Math.min(gap, high);
      // Between places far apart the cloth goes on level with them.
      const w = Math.exp(-d.lengthSq() / .0003);
      total += w;
      level += w * d.dot(q.way);
    }
    if (total > 1e-6) gap = Math.min(gap, level / total);
    return gap < Infinity ? { n, gap } : null;
  };
  // The surface that a line from `c` along `d` comes out of last.
  const seek = (c, d, ribs = false) => {
    const own = list.filter(q => !ribs || q.kind !== 'arm');
    return c.clone().addScaledVector(d, [.012, .02, .035].reduce((far, reach) => far ?? outermost(own, c, d, reach), null) ?? 0);
  };
  return { list, near, bones, under, seek };
}

// How far out along `d` from `c` the furthest point within `reach` beside that
// line lies.
function outermost(list, c, d, reach) {
  let far = null;
  const x = V();
  for (const { p } of list) {
    const along = x.subVectors(p, c).dot(d);
    if (along > (far ?? 0) && x.lengthSq() - along * along < reach * reach) far = along;
  }
  return far;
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
  const probe = figure => {
    const body = createBodyEnvelope(figure.skeleton), read = body.read(), q = V(), n = V(), home = chest.quaternion.clone().invert();
    return (p, normal) => { const gap = body.distance(read, q.copy(p).applyQuaternion(chest.quaternion).add(chest.position), n); normal.copy(n).applyQuaternion(home); return gap; };
  };
  const body = probe(adult), kid = probe(baby), normal = V(), clothes = clothesOf(adult, chest), joint = (figure, name) => into(chest, at(figure.bones[name]));
  // Keeps a point off a figure.
  const clear = (p, gap, room) => {
    for (let i = 0; i < 3; i++) { const lack = room - gap(p, normal); if (lack > 0) p.addScaledVector(normal, lack); }
    return p;
  };
  const places = [], keep = list => { places.push(...list, null); return list; };

  const shoulder = { 1: joint(adult, 'upperarm_l'), '-1': joint(adult, 'upperarm_r') }, pelvis = joint(adult, 'pelvis'), hip = joint(baby, 'pelvis'), nape = joint(baby, 'neck_01');
  const bottom = posed(cloudOf(baby, .02, kind => kind === 'trunk')).map(p => into(chest, p).y).reduce((a, c) => Math.min(a, c));

  // Belt: tight round whatever is worn at the waist.
  const tall = soft ? .022 : .050, beltY = clamp(bottom - tall - .012, pelvis.y + .005, pelvis.y + .14), band = clothes.list.filter(c => c.kind !== 'arm' && Math.abs(c.p.y - beltY) < tall + .013);
  const xs = band.map(c => c.p.x), zs = band.map(c => c.p.z), x0 = (Math.min(...xs) + Math.max(...xs)) / 2, z0 = (Math.min(...zs) + Math.max(...zs)) / 2, thick = soft ? .004 : .0048, ease = .0015;
  // It follows the taper of the waist, so each height has a loop of its own,
  // pressed into the hollows that a tight string would bridge.
  const steps = [-1, -.5, 0, .5, 1], round = 72, loops = steps.map(s => {
    const slab = band.filter(c => Math.abs(c.p.y - beltY - s * tall) < Math.max(.3 * tall, .013)), string = loop(slab.map(c => c.p), x0, z0), polar = slab.map(({ p }) => [Math.atan2(p.x - x0, p.z - z0), Math.hypot(p.x - x0, p.z - z0)]);
    let ring = Array.from({ length: round }, (_, i) => {
      const angle = 2 * Math.PI * i / round, own = polar.reduce((most, [a, r]) => Math.abs(Math.atan2(Math.sin(a - angle), Math.cos(a - angle))) < .11 ? Math.max(most, r) : most, 0), tight = string(angle);
      return own ? Math.max(own, tight - .02) : tight;
    });
    for (let pass = 0; pass < 3; pass++) ring = ring.map((r, i) => .5 * r + .25 * (ring[(i + 1) % round] + ring[(i + round - 1) % round]));
    return ring;
  });
  const ringAt = (ring, angle) => { const a = (angle / (2 * Math.PI) % 1 + 1) % 1 * round, i = Math.floor(a); return lerp(ring[i % round], ring[(i + 1) % round], a - i); };
  const radius = (angle, up = 0) => { const s = clamp(2 * up / tall + 2, 0, 4), i = Math.min(3, Math.floor(s)); return lerp(ringAt(loops[i], angle), ringAt(loops[i + 1], angle), s - i); };
  const around = (angle, high = 0) => { const e = .09, r = radius(angle, high), slope = (radius(angle + e, high) - radius(angle - e, high)) / (2 * e), out = V(Math.sin(angle), 0, Math.cos(angle)), side = V(Math.cos(angle), 0, -Math.sin(angle)); return { p: V(x0, beltY + high, z0).addScaledVector(out, r + ease), n: out.addScaledVector(side, -slope / Math.max(.05, r)).normalize() }; };
  const count = detail.close ? 72 : 48, belt = keep(Array.from({ length: count + 1 }, (_, i) => { const { p, n } = around(2 * Math.PI * i / count); return { p, n, bones: clothes.bones(p) }; }));
  b.loft('fabric', belt.map(({ n }, i) => {
    // Padded in front and at the sides, webbing over the spine.
    const back = soft ? 0 : smoothstep(-Math.cos(2 * Math.PI * i / count), .55, .985), high = lerp(tall, .017, back), deep = lerp(thick, .0022, back);
    return outline(12, high, deep, 3.4, (y, z) => around(2 * Math.PI * i / count, -y).p.addScaledVector(n, deep + z));
  }));
  // A flat piece of cloth or webbing along places with a way out. Where a place
  // knows the `shape` below it from edge to edge, the piece bends with it.
  const strip = (material, list, half, deep, round = false, taper = 1) => {
    const last = list.length - 1;
    b.loft(material, list.map(({ p, n, shape }, i) => {
      const along = list[Math.min(last, i + 1)].p.clone().sub(list[Math.max(0, i - 1)].p).normalize(), across = along.clone().cross(n).normalize(), up = across.clone().cross(along).normalize(), t = i / last;
      const end = round ? Math.max(.05, Math.sqrt(Math.max(0, 1 - Math.abs(2 * t - 1) ** 9))) : i && i < last ? 1 : .9;
      return outline(12, half * end * lerp(taper, 1, smoothstep(t, 0, .3)), deep * (round ? Math.sqrt(end) : 1), round ? 2.8 : 6, (x, y) => p.clone().addScaledVector(across, x).addScaledVector(up, deep + y + (shape ? bend(shape, x / half) : 0)));
    }));
  };
  const bend = (shape, x) => { const a = clamp(2 * x + 2, 0, 4), i = Math.min(3, Math.floor(a)); return lerp(shape[i], shape[i + 1], a - i); };
  const buckle = ({ p, n }, along, size = 1, up = .003) => {
    const a = along.clone().addScaledVector(n, -along.dot(n)).normalize(), side = a.clone().cross(n).normalize();
    const plate = (w, l, from, high, shift = 0) => b.loft('plastic', [[0, .03], [0, .94], [.3, 1], [.75, .97], [1, .86], [1, .03]].map(([h, k]) => outline(16, w * k * size, l * k * size, 3.4, (x, y) => p.clone().addScaledVector(side, x).addScaledVector(a, y + shift * size).addScaledVector(n, from + h * high))));
    plate(.0185, .0165, up, .0070, .008);
    plate(.0165, .0140, up, .0056, -.018);
    if (detail.close) plate(.0095, .0150, up + .0068, .0014, .008);
  };
  if (!soft) buckle({ ...around(Math.PI), p: around(Math.PI).p }, V(1, 0, 0), 1.15, .0045);

  // The panel is pulled tight round the baby. Every point of it lies on a line
  // that comes out of the baby: under the thighs from knee to knee, round the
  // bottom and up the back to the shoulders.
  const rows = detail.close ? 20 : 15, columns = detail.close ? 22 : 16, spine = (t, x = 0) => hip.clone().lerp(nape, t).add(V(x, 0, 0));
  // With its back to us, the right leg of the baby is on the left of the adult.
  const legs = [['_r', .82], ['_r', 0], ['_l', 0], ['_l', .82]].map(([s, t]) => joint(baby, 'thigh' + s).lerp(joint(baby, 'calf' + s), t));
  const seat = new CatmullRomCurve3([legs[0], legs[1], hip, legs[2], legs[3]], false, 'centripetal'), rays = Array.from({ length: rows + 1 }, (_, i) => Array.from({ length: columns + 1 }, (_, j) => {
    const u = 1 - 2 * j / columns, v = i / rows, climb = clamp((v - .26) / .74, 0, 1), rise = -78 * deg * (1 - smoothstep(v, 0, .46)), fan = u * lerp(42, 74, climb) * deg;
    const c = spine(.97 * climb, .03 * u * climb).add(seat.getPointAt((1 - u) / 2).sub(hip).multiplyScalar((1 - climb) ** 2.2));
    return { c, d: V(Math.sin(fan) * Math.cos(rise), Math.sin(rise), Math.cos(fan) * Math.cos(rise)) };
  }));
  const suit = surfaceOf(baby, .009, kind => !/^(hand|thumb|index|middle|ring|pinky)/.test(kind)).filter(({ links }) => /^(thigh|pelvis|spine|clavicle|scapula|neck)/.test(links.reduce((a, c) => a.w > c.w ? a : c).bone.name)).map(({ p }) => ({ p: into(chest, p) }));
  const beside = (table, i, j) => [-1, 0, 1].flatMap(a => [-1, 0, 1].map(c => table[i + a]?.[j + c])).filter(x => x != null);
  // The least that each line needs, evened out over its neighbours, so that no
  // fold or button shows through.
  const bare = rays.map(row => row.map(({ c, d }) => outermost(suit, c, d, .012))), wide = bare.map((row, i) => row.map((r, j) => r === null ? null : Math.max(...beside(bare, i, j).filter(x => x < r + .012))));
  const least = wide.map((row, i) => row.map((r, j) => { if (r === null) return null; const all = beside(wide, i, j); return SNUG + Math.max(bare[i][j], all.reduce((sum, x) => sum + x, 0) / all.length); }));
  const grid = rays.map((row, i) => row.map(({ c, d }, j) => i ? c.clone().addScaledVector(d, least[i][j] ?? .06) : null)), hem = u => { const { p, n } = around(.86 * u, .3 * tall); return p.addScaledVector(n, 2 * thick); };
  grid[0] = rays[0].map((_, j) => hem(1 - 2 * j / columns));
  const pull = V();
  for (let pass = 0; pass < 160; pass++) for (let i = 1; i <= rows; i++) for (let j = 0; j <= columns; j++) {
    const { c, d } = rays[i][j], side = !j || j === columns;
    if (side && i === rows) continue;
    if (side) pull.copy(grid[i - 1][j]).add(grid[i + 1][j]).multiplyScalar(.5);
    else if (i === rows) pull.copy(grid[i][j - 1]).add(grid[i][j + 1]).multiplyScalar(.5);
    else pull.copy(grid[i][j - 1]).add(grid[i][j + 1]).add(grid[i - 1][j]).add(grid[i + 1][j]).multiplyScalar(.25);
    grid[i][j].copy(c).addScaledVector(d, Math.max(least[i][j] ?? .01, pull.sub(c).dot(d)));
  }
  for (const row of grid.slice(1)) for (const p of row) clear(p, body, LIFT);
  b.loft('fabric', grid, { close: false, both: true });
  const low = i => clothesBlend(i / rows), clothesBlend = v => blend(clothes.bones(V(0, beltY, z0 + radius(0))), held, smoothstep(v, 0, .16));
  grid.forEach((row, i) => keep(row.map(p => ({ p, n: V(0, 0, 1), bones: low(i) }))));
  b.cord(soft ? 'fabric' : 'lining', [...grid.toReversed().map(row => row[0]), ...grid[0].slice(1, -1), ...grid.map(row => row.at(-1))].map(p => p.clone()), .0034);
  // A padded collar ends it below the nape.
  strip('fabric', grid.at(-1).map((p, j) => ({ p: p.clone().addScaledVector(rays[rows][j].d, -.002), n: rays[rows][j].d })), .0125, .0062, true);
  // Two seams shape the seat.
  if (!soft) for (const j of [Math.round(columns * .27), Math.round(columns * .73)]) b.cord('lining', grid.slice(2, -1).map(row => row[j].clone()), .0016);

  if (sheetsOnly) return { sheets: [grid], frame: chest };

  // Straps: from the upper corners of the panel over the shoulders to the
  // middle of the back, and as webbing round the ribs to the side of the panel.
  // They lie on the clothes in between, from the share `from` of their length
  // to the share `to`, and `straight` ones cannot slip off the shoulder.
  const rope = (points, half, { from = 0, to = 1, ribs = false, straight = false, loose = null } = {}) => {
    const size = detail.close ? 48 : 32, line = new CatmullRomCurve3(points, false, 'centripetal'), list = Array.from({ length: size + 1 }, (_, i) => line.getPoint(i / size)), rail = list.map(p => p.x), reach = Math.min(.013, half);
    const hold = list.map((_, i) => (from ? smoothstep(i / size, .3 * from, from) : 1) * (to < 1 ? 1 - smoothstep(i / size, to, to + .7 * (1 - to)) : 1));
    const lie = (p, i) => {
      const found = clothes.under(p, reach, ribs), lack = found && WORN - found.gap;
      if (found) p.addScaledVector(found.n, lack > 0 ? lack : lack * hold[i]);
      if (hold[i] < 1) clear(p, kid, LIFT);
    };
    for (let pass = 0; pass < 60; pass++) for (let i = 1; i < size + (to === 1); i++) {
      if (i < size && !(straight && i === size / 2)) list[i].lerp(list[i - 1].clone().add(list[i + 1]).multiplyScalar(.5), .6);
      if (straight) list[i].x = lerp(list[i].x, rail[i], .5);
      if (!straight || i !== size / 2) lie(list[i], i);
    }
    let ways = list.map((p, i) => {
      const way = clothes.under(p, reach, ribs)?.n ?? V(0, 0, 0);
      if (hold[i] < 1 || !way.lengthSq()) { if (loose) normal.copy(loose); else kid(p, normal); way.multiplyScalar(hold[i]).addScaledVector(normal, 1.001 - hold[i]); }
      return way.normalize();
    });
    for (let pass = 0; pass < 6; pass++) ways = ways.map((n, i) => n.clone().add(ways[Math.max(0, i - 1)]).add(ways[Math.min(size, i + 1)]).normalize());
    // From edge to edge it bends down onto the clothes.
    const shapes = list.map((p, i) => {
      const across = list[Math.min(size, i + 1)].clone().sub(list[Math.max(0, i - 1)]).cross(ways[i]).normalize();
      return [-1, -.5, 0, .5, 1].map(e => { const found = clothes.under(p.clone().addScaledVector(across, e * half), .009, ribs, ways[i]); return found ? clamp(WORN - found.gap, -.022, .012) * Math.max(hold[i], found.gap < WORN ? 1 : 0) : 0; });
    });
    const even = shapes.map((row, i) => row.map((_, j) => { let sum = 0, total = 0; for (let m = -4; m <= 4; m++) { const w = 5 - Math.abs(m); sum += w * Math.max(...[-1, 0, 1].map(o => shapes[clamp(i + m + o, 0, size)][j])); total += w; } return sum / total; }));
    return list.map((p, i) => ({ p, n: ways[i], shape: even[i], bones: clothes.bones(p, ribs) }));
  };
  const cross = {};
  for (const k of [1, -1]) {
    const top = shoulder[k], on = (x, y, dir, ribs) => clothes.seek(V(k * x * Math.abs(top.x), top.y + y, top.z), V(...dir).normalize(), ribs);
    const edge = i => grid[Math.round(rows * i)][k > 0 ? 0 : columns].clone(), wide = soft ? .036 : .030;
    const long = rope([edge(.9), on(.62, -.06, [0, 0, 1]), on(.58, -.08, [0, 1, 0]), on(.56, -.07, [0, 0, -1]), on(.46, -.17, [0, 0, -1])], wide, { from: .25, straight: true });
    const eased = long.map((c, i) => ({ ...c, bones: blend(held, c.bones, smoothstep(i / (long.length - 1), 0, .28)) }));
    keep(eased);
    strip('fabric', eased, wide, soft ? .0024 : .0052, !soft, .62);
    const under = rope([long.at(-1).p.clone(), on(.66, -.23, [0, 0, -1], true), on(0, -.27, [k, 0, -.12], true), edge(.70)], .0125, { to: .7, ribs: true, loose: V(k, 0, 0) }).map((c, i, all) => ({ ...c, bones: blend(c.bones, held, smoothstep(i / (all.length - 1), .72, 1)) }));
    keep(under);
    strip(soft ? 'fabric' : 'webbing', under, soft ? .026 : .0125, soft ? .002 : .001);
    cross[k] = eased.at(-4);
    if (!soft) { const m = Math.round(under.length * .84), here = under[m]; buckle(here, under[m - 1].p.clone().sub(here.p), .85); }
  }
  // The strap across the back holds both on the shoulders.
  const bridge = keep(rope([cross[1].p.clone(), clothes.seek(V(0, cross[1].p.y, shoulder[1].z), V(0, 0, -1), true), cross[-1].p.clone()], .0125));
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
