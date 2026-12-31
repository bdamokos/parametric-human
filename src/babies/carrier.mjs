// MIT code · CC0 1.0 procedural geometry. A soft baby carrier on the clothes
// of an adult, and the baby in it: face to face, high enough to kiss, with the
// knees above the bottom. Metres, seconds and degrees.
import { Bone, BufferGeometry, CatmullRomCurve3, Float32BufferAttribute, MathUtils, Matrix4, Skeleton, SkinnedMesh, Uint16BufferAttribute } from 'three';
import { addGrain } from '../props/aid-grain.mjs';
import { DETAIL, builder, dress, outline, smoothNormals } from '../props/parts.mjs';
import { createBodyEnvelope } from '../shared/body-envelope.mjs';
import { expectNames } from '../shared/pose-names.mjs';
import { V, at, bothSides, chestFrame, checkFigure, checkSeed, checkTime, cloudOf, deg, drift, into, keepPose, limb, near, outOf, posed, putDown, gaps, surfaceOf } from './body.mjs';
import { basis, bent, bringIn, carryBaby, clothedPoints, layHand, measure, reachRound, surface, touch } from './hold.mjs';

export const CARRIER_STYLES = Object.freeze(['structured', 'wrap']);
// On the back everything is planned in the frame of a chest that looks behind.
const PLACES = { front: undefined, back: { turn: 180 } };
const HANDS = ['free', 'support', 'left', 'right'], parts = ['fabric', 'lining', 'webbing', 'plastic'], { clamp, smoothstep, lerp } = MathUtils;
// Crown of the baby below the chin, the panel off the clothes of both, straps
// and belt off those of the adult, and the way the head turns.
const KISS = .045, LIFT = .006, SNUG = .0035, WORN = .002, TURNED = 68;

const posture = (splay, turned) => {
  const [hip, knee] = limb([Math.sin(splay * deg), 1.08, Math.cos(splay * deg)], [.14, -1, -.15], true), [shoulder, elbow] = limb([.24, -.93, .20], [-.22, .92, .24]);
  // The pelvis tucks under, which lifts the knees further and rounds the back.
  return { pelvis: { lean: -20 }, spine: { lean: 21 }, neck: { yaw: .35 * turned }, head: { pitch: 4, yaw: .65 * turned }, ...bothSides({ hip, knee, ankle: { flex: 10 }, shoulder, elbow, wrist: { flex: 8 } }) };
};

// The point of the chin, in the frame of the chest.
function chinOf(adult, chest) {
  const joint = into(chest, at(adult.bones.head)), points = posed(cloudOf(adult, .008, (kind, side, material) => kind === 'head' && material === 'Human_skin')).map(p => into(chest, p)).filter(p => p.z > joint.z + .045);
  return points.length ? points.reduce((low, p) => p.y < low.y ? p : low) : joint;
}

// Fits a baby to the front or the back of an adult once, in the pose that the adult stands
// in. Both keep their pose. Hands are 'free', or 'left', 'right' or both
// ('support') rest on the back of the baby.
export function planBabySling(adult, baby, options = {}) {
  checkFigure(adult, false);
  checkFigure(baby, true);
  expectNames(options, ['style', 'place', 'hands', 'colors', 'level', 'seed'], 'the options of planBabySling');
  const { style = 'structured', place = 'front', hands = 'free', colors = {}, level = 'live', seed = 0 } = options;
  if (!CARRIER_STYLES.includes(style)) throw new RangeError('Unknown style ' + style + '. Expected ' + CARRIER_STYLES.join(', '));
  if (!Object.hasOwn(PLACES, place)) throw new RangeError('Unknown place ' + place + '. Expected ' + Object.keys(PLACES).join(', '));
  const seat = PLACES[place];
  checkHands(hands, seat);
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
    // The thighs open as far as the adult is wide, from 50 degrees each. The
    // trunk leans the way that brings it and the cheek closest.
    for (const splay of [50, 57, 64, 71]) for (const tip of [-2, 3, 8]) {
      const kit = measure(adult, baby, 'left', posture(splay, turned), cloud, seat), { chest, own, pose, points } = kit, a = tip * deg;
      chin ??= chinOf(adult, chestFrame(adult));
      const facing = basis(V(0, Math.cos(a), -Math.sin(a)), V(0, -Math.sin(a), -Math.cos(a))), up = V(0, 1, 0).applyQuaternion(chest.quaternion);
      const crown = pose(own(facing)).reduce((most, p, i) => points[i].kind === 'head' ? Math.max(most, p.dot(up)) : most, -Infinity);
      const placed = bringIn(kit, facing, V(0, chin.y - KISS - crown, 0)), belly = into(chest, placed.position).z, depth = belly + .5 * into(chest, at(baby.bones.neck_01).add(placed.position)).z;
      const cost = depth + .0008 * (splay - 50) + .7 * gaps(kit.body, kit.read, placed.list).find(({ index }) => points[index].kind === 'head').gap;
      if (!best || cost < best.cost) best = { cost, kit, placed, splay };
    }
    const { kit, placed, splay } = best, { body, read, chest, entry, points, shoulder } = kit, frame = { position: placed.position, quaternion: placed.quaternion };
    const close = gaps(body, read, placed.list), plan = { style, seat, hands, colors: { ...colors }, level, seed, splay, entry, place: { position: into(chest, placed.position), quaternion: chest.quaternion.clone().invert().multiply(placed.quaternion) },
      near: close.slice(0, 140).map(({ index }) => points[index]), clearance: close[0].gap };
    if (seat) return plan;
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
    return { ...plan, high: { left: lay('left', [.35, .55]), right: lay('right', [.35, .55]) }, both: { left: lay('left', [-.14, -.02], .75), right: lay('right', [.52, .64]) } };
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

function checkHands(hands, seat) {
  if (seat && hands !== 'free') throw new RangeError('Hands do not reach a baby on the back. Expected free');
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

// How high points stand above `p` along `n` within `reach` beside it, for
// those from 3 cm below it to 5 cm above it.
function above(list, p, n, reach) {
  let high = -.03;
  const x = V();
  for (const q of list) {
    const along = x.subVectors(q.p, p).dot(n);
    if (along > high && along < .05 && x.lengthSq() - along * along < reach * reach) high = along;
  }
  return high;
}

// Evens out a table along its first index over `m` places each way, and stays
// above each of its values.
const bridge = (table, m) => {
  const most = table.map((row, i) => row.map((_, j) => { let x = -Infinity; for (let k = -m; k <= m; k++) x = Math.max(x, table[clamp(i + k, 0, table.length - 1)][j]); return x; }));
  return most.map((row, i) => row.map((_, j) => { let x = 0; for (let k = -m; k <= m; k++) x += most[clamp(i + k, 0, table.length - 1)][j]; return x / (2 * m + 1); }));
};
const flip = table => table[0].map((_, j) => table.map(row => row[j]));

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

// A grid of points with `m` steps for each one, on smooth curves both ways.
function refine(grid, m) {
  const along = list => { const line = new CatmullRomCurve3(list), last = m * (list.length - 1); return Array.from({ length: last + 1 }, (_, i) => line.getPoint(i / last)); };
  const columns = grid[0].map((_, j) => along(grid.map(row => row[j])));
  return columns[0].map((_, i) => along(columns.map(column => column[i])));
}

// The way out at each point of a grid whose rows go up and whose columns go to
// the right of whoever looks at it.
function waysOf(grid) {
  const a = V(), b = V();
  return grid.map((row, i) => row.map((_, j) => a.copy(grid[Math.min(i + 1, grid.length - 1)][j]).sub(grid[Math.max(0, i - 1)][j]).cross(b.copy(row[Math.min(j + 1, row.length - 1)]).sub(row[Math.max(0, j - 1)])).normalize().clone()));
}

const solid = points => { const g = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(points.flatMap(p => [p.x, p.y, p.z]), 3)); smoothNormals(g); return g; };

// Cloth `thick` metres thick below a grid of points, with both sides and a rim.
function cloth(grid, thick) {
  const ways = waysOf(grid), below = grid.map((row, i) => row.map((p, j) => p.clone().addScaledVector(ways[i][j], -thick))), points = [], quad = (a, b, c, d) => points.push(a, b, c, a, c, d), rows = grid.length - 1, last = grid[0].length - 1;
  for (let i = 0; i < rows; i++) for (let j = 0; j < last; j++) {
    quad(grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]);
    quad(below[i][j], below[i][j + 1], below[i + 1][j + 1], below[i + 1][j]);
  }
  for (let i = 0; i < rows; i++) { quad(grid[i][0], below[i][0], below[i + 1][0], grid[i + 1][0]); quad(grid[i][last], grid[i + 1][last], below[i + 1][last], below[i][last]); }
  for (let j = 0; j < last; j++) { quad(grid[0][j], grid[0][j + 1], below[0][j + 1], below[0][j]); quad(grid[rows][j], below[rows][j], below[rows][j + 1], grid[rows][j + 1]); }
  return solid(points);
}

// How high the folds of a cloth stand at (x, y) on it. Each fold starts at a
// place, runs `long` metres at an angle, gets wider and dies out.
const height = (folds, x, y) => Math.cbrt(folds.reduce((sum, { x: x0, y: y0, angle, long, deep, wide, curve = 0 }) => {
  const dx = x - x0, dy = y - y0, c = Math.cos(angle), s = Math.sin(angle), along = dx * c + dy * s;
  if (along < -.008 || along > long) return sum;
  const off = (dy * c - dx * s - curve * along * (long - along)) / (wide * (1 + 7 * along)), high = off * off > 9 ? 0 : deep * Math.exp(-off * off) * smoothstep(along, -.008, .028) * (1 - smoothstep(along, .4 * long, long));
  return sum + high ** 3;
}, 0));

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
  const vary = channel => drift(0, plan.seed, channel, 0), places = [], keep = list => { places.push(...list, null); return list; };

  const shoulder = { 1: joint(adult, plan.seat ? 'upperarm_r' : 'upperarm_l'), '-1': joint(adult, plan.seat ? 'upperarm_l' : 'upperarm_r') }, pelvis = joint(adult, 'pelvis'), hip = joint(baby, 'pelvis'), nape = joint(baby, 'neck_01');
  const bottom = posed(cloudOf(baby, .02, kind => kind === 'trunk')).map(p => into(chest, p).y).reduce((a, c) => Math.min(a, c));

  // Belt: tight round whatever is worn at the waist.
  const tall = soft ? .022 : .050, beltY = clamp(bottom - (soft ? 1 : .55) * tall, pelvis.y + .005, pelvis.y + .14), band = clothes.list.filter(c => c.kind !== 'arm' && Math.abs(c.p.y - beltY) < tall + .013);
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
  const count = detail.close ? 72 : 48;
  keep(Array.from({ length: count + 1 }, (_, i) => { const { p, n } = around(2 * Math.PI * i / count); return { p, n, bones: clothes.bones(p) }; }));
  // A row of stitches along places on a cloth, and from afar one thin line.
  const stitch = list => {
    const line = new CatmullRomCurve3(list.map(({ p }) => p)), long = line.getLength(), pitch = detail.close ? .0046 : Math.min(.02, long / 3), size = Math.max(1, Math.round(long / pitch)), dash = detail.close ? .7 : 1, points = [], wide = detail.close ? .0006 : .0009;
    for (let i = 0; i < size; i++) {
      const a = line.getPointAt(i / size), c = line.getPointAt((i + dash) / size), { n } = list[Math.round((i + .5) / size * (list.length - 1))], side = c.clone().sub(a).cross(n).setLength(wide), [l, r, m, L, R, M] = [a, c].flatMap(p => [p.clone().sub(side), p.clone().add(side), p.clone().addScaledVector(n, wide)]);
      points.push(l, m, M, l, M, L, m, r, R, m, R, M);
    }
    b.put('lining', solid(points));
  };
  // A flat piece of cloth or webbing along places with a way out, `pad` metres
  // thicker away from its ends. Where a place knows the `shape` below it from
  // edge to edge, the piece bends with it. Returns places on top of it.
  const strip = (material, list, half, deep, { round = 0, pad = 0, power = 6, sides = detail.close ? 8 : 10 } = {}) => {
    const last = list.length - 1, far = list.reduce((sum, { p }, i) => (sum.push(i ? sum[i - 1] + p.distanceTo(list[i - 1].p) : 0), sum), []), frames = list.map(({ p, n, shape }, i) => {
      const along = list[Math.min(last, i + 1)].p.clone().sub(list[Math.max(0, i - 1)].p).normalize(), across = along.clone().cross(n).normalize(), up = across.clone().cross(along).normalize(), end = Math.min(far[i], far[last] - far[i]);
      const wide = round && end < round ? half - round * (1 - Math.sqrt(1 - (1 - end / round) ** 2)) : half, thick = deep + pad * smoothstep(end, .5 * round, .05);
      return { wide, thick, place: (x, y) => p.clone().addScaledVector(across, x).addScaledVector(up, thick + y + (shape ? bend(shape, x / half) : 0)), up };
    });
    const rings = frames.map(({ wide, thick, place }) => outline(sides, wide, thick, power, place)), cap = i => outline(sides, .02 * frames[i].wide, .02 * frames[i].thick, power, frames[i].place);
    b.loft(material, [cap(0), ...rings, cap(last)]);
    return x => frames.map(({ thick, place, up, wide }) => ({ p: place(x * wide, thick * (1 - Math.abs(x) ** power) ** (1 / power)), n: up }));
  };
  const bend = (shape, x) => { const a = clamp(2 * x + 2, 0, 4), i = Math.min(3, Math.floor(a)); return lerp(shape[i], shape[i + 1], a - i); };
  const buckle = ({ p: under, n, shape }, along, size = 1, up = .003) => {
    const p = under.clone().addScaledVector(n, shape?.[2] ?? 0), a = along.clone().addScaledVector(n, -along.dot(n)).normalize(), side = a.clone().cross(n).normalize();
    const plate = (w, l, from, high, shift = 0) => b.loft('plastic', [[0, .03], [0, .94], [.3, 1], [.75, .97], [1, .86], [1, .03]].map(([h, k]) => outline(16, w * k * size, l * k * size, 3.4, (x, y) => p.clone().addScaledVector(side, x).addScaledVector(a, y + shift * size).addScaledVector(n, from + h * high))));
    plate(.0185, .0165, up, .0070, .008);
    plate(.0165, .0140, up, .0056, -.018);
    if (detail.close) plate(.0095, .0150, up + .0068, .0014, .008);
  };
  // A sheet with pleats along places, as wide as `half` on each side of them.
  const drape = (list, half, { pleats = 5, layer = 0 } = {}) => {
    const columns = detail.close ? 40 : 10, last = list.length - 1, rows = list.map(({ p, n, shape }, i) => {
      const along = list[Math.min(last, i + 1)].p.clone().sub(list[Math.max(0, i - 1)].p).normalize(), across = along.clone().cross(n).normalize(), t = i / last;
      return Array.from({ length: columns + 1 }, (_, j) => { const x = 1 - 2 * j / columns; return p.clone().addScaledVector(across, x * half).addScaledVector(n, layer + (shape ? bend(shape, x) : 0) + pleat(x, t, pleats)); });
    });
    b.put('fabric', cloth(rows, .0011));
  };
  const pleat = (x, t, pleats) => { const w = (detail.close ? 1 : .5) * pleats * x + .5 * Math.sin(2 * Math.PI * t + vary(1)) + .35 * Math.sin(4 * Math.PI * t + 3 * x + vary(2)); return .0012 + (1 - x ** 6) * (.0026 * Math.abs(Math.cos(Math.PI * w / 2)) ** 1.6 + .0010 * Math.cos(5.3 * w + vary(3))); };
  const arc = (from, to, size, half = tall) => Array.from({ length: size + 1 }, (_, i) => { const angle = lerp(from, to, i / size) * deg, { p, n } = around(angle); return { p, n, shape: [-1, -.5, 0, .5, 1].map(e => around(angle, e * half).p.sub(p).dot(n)) }; });
  if (soft) drape(arc(180, -180, count), tall, { pleats: 4, layer: .0025 });
  else {
    // Padded round the front and the sides, webbing over the spine.
    const on = strip('fabric', arc(122, -122, count), tall, .0012, { round: .03, pad: thick - .0012, power: 3.4, sides: 12 });
    for (const x of [-.86, .86]) stitch(on(x));
    strip('webbing', arc(-119, -241, 24, .019), .019, .0008);
    const { p, n } = around(Math.PI);
    buckle({ p, n }, V(1, 0, 0), 1.15, .005);
  }

  // The panel is pulled tight round the baby. Every point of it lies on a line
  // that comes out of the baby: under the thighs from knee to knee, round the
  // bottom and up the back to the shoulders.
  const rows = detail.close ? 20 : 15, columns = detail.close ? 22 : 16, spine = (t, x = 0) => hip.clone().lerp(nape, t).add(V(x, 0, 0));
  // With its back to us, the right leg of the baby is on the left of the adult.
  const legs = [['_r', .90], ['_r', 0], ['_l', 0], ['_l', .90]].map(([s, t]) => joint(baby, 'thigh' + s).lerp(joint(baby, 'calf' + s), t));
  const thigh = { 1: legs[0].clone().sub(legs[1]).normalize(), '-1': legs[3].clone().sub(legs[2]).normalize() };
  const seat = new CatmullRomCurve3([legs[0], legs[1], hip, legs[2], legs[3]], false, 'centripetal'), rays = Array.from({ length: rows + 1 }, (_, i) => Array.from({ length: columns + 1 }, (_, j) => {
    const u = 1 - 2 * j / columns, v = i / rows, climb = clamp((v - .26) / .74, 0, 1), edge = smoothstep(Math.abs(u), .3, .9), rise = -lerp(122, 70, edge) * deg * (1 - smoothstep(v, 0, .46)), fan = u * lerp(42, 74, climb) * deg, tuck = lerp(.5, 1, smoothstep(v, 0, .24));
    const c = spine(.97 * climb - .055 * (1 - u * u) * climb ** 6, .03 * u * climb).add(seat.getPointAt((1 - u * tuck) / 2).sub(hip).multiplyScalar((1 - climb) ** 2.2));
    // Out to the knees the lines stand square on the thighs, so that the cloth
    // holds them as far as the hollows of the knees. Below them it runs in to
    // the belt, clear of the shins.
    const d = V(Math.sin(fan) * Math.cos(rise), Math.sin(rise), Math.cos(fan) * Math.cos(rise)), along = thigh[u < 0 ? -1 : 1];
    return { c, d: d.addScaledVector(along, -edge * (1 - climb) ** 2 * d.dot(along)).normalize() };
  }));
  const suit = surfaceOf(baby, .009, kind => !/^(hand|thumb|index|middle|ring|pinky)/.test(kind)).filter(({ links }) => /^(thigh|pelvis|spine|clavicle|scapula|neck)/.test(links.reduce((a, c) => a.w > c.w ? a : c).bone.name)).map(({ p }) => ({ p: into(chest, p) }));
  const beside = (table, i, j) => [-1, 0, 1].flatMap(a => [-1, 0, 1].map(c => table[i + a]?.[j + c])).filter(x => x != null);
  // The least that each line needs, evened out over its neighbours, so that no
  // fold or button shows through.
  const bare = rays.map(row => row.map(({ c, d }) => outermost(suit, c, d, .012))), wide = bare.map((row, i) => row.map((r, j) => r === null ? null : Math.max(...beside(bare, i, j).filter(x => x < r + .012))));
  const least = wide.map((row, i) => row.map((r, j) => { if (r === null) return null; const all = beside(wide, i, j); return SNUG + Math.max(bare[i][j], all.reduce((sum, x) => sum + x, 0) / all.length); }));
  const grid = rays.map((row, i) => row.map(({ c, d }, j) => i ? c.clone().addScaledVector(d, least[i][j] ?? .06) : null)), hem = u => { const { p, n } = around(.56 * u, .15 * tall); return p.addScaledVector(n, 2 * thick); };
  grid[0] = rays[0].map((_, j) => hem(1 - 2 * j / columns));
  const pull = V(), inside = Math.min(...['_r', '_l'].map(s => Math.min(Math.abs(joint(baby, 'calf' + s).x), Math.abs(joint(baby, 'foot' + s).x)))) - .042;
  for (let pass = 0; pass < 160; pass++) for (let i = 1; i <= rows; i++) for (let j = 0; j <= columns; j++) {
    const { c, d } = rays[i][j], side = !j || j === columns, loose = i < .24 * rows && Math.abs(1 - 2 * j / columns) > .5;
    if (side && i === rows) continue;
    if (side) pull.copy(grid[i - 1][j]).add(grid[i + 1][j]).multiplyScalar(.5);
    else if (i === rows) pull.copy(grid[i][j - 1]).add(grid[i][j + 1]).multiplyScalar(.5);
    else pull.copy(grid[i][j - 1]).add(grid[i][j + 1]).add(grid[i - 1][j]).add(grid[i + 1][j]).multiplyScalar(.25);
    // From the hollow of the knee to the belt it is stretched over nothing,
    // on the inside of the shin.
    if (loose) grid[i][j].copy(pull).setX(clamp(pull.x, -inside, inside));
    else grid[i][j].copy(c).addScaledVector(d, Math.max(least[i][j] ?? .01, pull.sub(c).dot(d)));
  }
  // The upper corners are round.
  for (const [j, next] of [[0, 1], [columns, columns - 1]]) grid[rows][j].lerp(grid[rows - 1][j].clone().lerp(grid[rows][next], .5), .7);
  for (const row of grid.slice(1)) for (const p of row) clear(p, body, LIFT);
  if (sheetsOnly) return { sheets: [soft ? grid.map((row, i) => row.map((p, j) => p.clone().addScaledVector(rays[i][j].d, .006))) : grid], frame: chest };
  const waist = clothes.bones(V(0, beltY, z0 + radius(0)));
  grid.forEach((row, i) => keep(row.map(p => ({ p, n: V(0, 0, 1), bones: blend(waist, held, smoothstep(i / rows, 0, .16)) }))));

  // The cloth as it is drawn, flattened out: metres across from its middle and
  // up from the belt.
  const fine = refine(grid, detail.close ? 5 : 2), out = waysOf(fine), lack = flip(bridge(flip(bridge(fine.map((row, i) => row.map((p, j) => Math.max(0, above(suit, p, out[i][j], .009) + .002))), 2)), 2));
  fine.forEach((row, i) => row.forEach((p, j) => p.addScaledVector(out[i][j], lack[i][j] * smoothstep(i / fine.length, 0, .03) * (1 - smoothstep(Math.abs(2 * j / (row.length - 1) - 1), .45, .8)))));
  const flat = waysOf(fine), top = fine.length - 1, side = fine[0].length - 1, mid = side / 2, up = [0], over = fine.map(row => { const x = [0]; for (let j = 1; j <= side; j++) x.push(x[j - 1] + row[j].distanceTo(row[j - 1])); return x.map(d => x[mid] - d); });
  for (let i = 1; i <= top; i++) up.push(up[i - 1] + fine[i][mid].distanceTo(fine[i - 1][mid]));
  const knee = over.reduce((most, row, i) => row[0] > over[most][0] ? i : most, 0), collar = over[top][0], tallest = up[top], folds = [];
  // Up each column of the cloth from the height of the knees.
  const rise = fine.map(row => row.map(() => up[knee]));
  for (let j = 0; j <= side; j++) {
    for (let i = knee + 1; i <= top; i++) rise[i][j] = rise[i - 1][j] + fine[i][j].distanceTo(fine[i - 1][j]);
    for (let i = knee - 1; i >= 0; i--) rise[i][j] = rise[i + 1][j] - fine[i][j].distanceTo(fine[i + 1][j]);
  }
  const fold = (x, y, angle, long, deep, wide = .0040, curve = 0) => { const n = 5 * folds.length + 7; folds.push({ x: x + .004 * vary(n), y: y + .004 * vary(n + 1), angle: (angle + 6 * vary(n + 2)) * deg, long: long * (1 + .3 * vary(n + 3)), deep: (soft || !detail.close ? .6 : 1) * deep * (1 + .35 * vary(n + 4)), wide, curve }); };
  // The load pulls a few broad drapes from the straps down towards the bottom
  // and from the knees in under the seat, no two alike. Below the bottom the
  // cloth is a little slack.
  for (const k of [1, -1]) {
    const from = collar - .040, crease = (x, y, angle, long, deep, wide) => { const n = 9 * folds.length + 41 + k, lean = angle + 9 * vary(n); fold(k * x, y + .010 * vary(n + 1), k > 0 ? 180 - lean : lean, long, deep, wide * (1 + .25 * vary(n + 2)), 1.6 * vary(n + 3)); };
    const strap = rise[top][over[top].findIndex(d => d <= from)] - .030, [out, high] = [over[knee][0] - .006, up[knee]];
    crease(from, strap, -40, .19, .0032, .012);
    crease(from + .006, strap - .016, -68, .23, .0028, .015);
    crease(out, high + .012, 9, .16, .0029, .014);
    crease(out, high - .016, -20, .14, .0032, .011);
  }
  fold(-.070, .18 * tallest, 3, .15, .0028, .0090, -2.6);
  fold(-.045, .25 * tallest, -5, .11, .0022, .0110, -3.2);
  const skin = fine.map((row, i) => row.map((p, j) => p.clone().addScaledVector(flat[i][j], height(folds, over[i][j], rise[i][j]))));
  b.put('fabric', cloth(skin, .0014));
  // A place on it at the share `u` from the middle to the left edge and `h` up.
  const spot = (u, h) => { const i = clamp((h > 1 ? 1 : h) * top, 0, top), j = clamp((1 - u) * mid, 0, side), a = Math.min(top - 1, Math.floor(i)), c = Math.min(side - 1, Math.floor(j)), mix = table => table[a][c].clone().lerp(table[a][c + 1], j - c).lerp(table[a + 1][c].clone().lerp(table[a + 1][c + 1], j - c), i - a); return { p: mix(skin), n: mix(flat).normalize() }; };
  // The share of the height that is `y` metres above the belt.
  const upTo = y => { const i = clamp(up.findIndex(d => d > y), 1, top); return y > tallest ? 1 : lerp(i - 1, i, (y - up[i - 1]) / (up[i] - up[i - 1])) / top; };
  // Half the width of the cloth at the share `h` of its height.
  const reach = h => { const i = clamp(h * top, 0, top), a = Math.min(top - 1, Math.floor(i)); return lerp(over[a][0], over[a + 1][0], i - a); };
  const rim = (inset, from = 0, to = 1) => [1, -1].map(k => Array.from({ length: top + 1 }, (_, i) => { const h = lerp(from, to, i / top); return spot(k * (1 - inset / reach(h)), h); }));
  // A thin binding on the sides and a slim roll below the nape.
  if (!soft) {
    for (const edge of rim(.0035, .03)) strip('fabric', edge.filter((_, i) => i % 4 === 0 || i === top), .0050, .0011, { sides: 6 });
    for (const edge of rim(.0125, .05, .97)) stitch(edge);
    for (const x of [-.52, .52]) stitch(Array.from({ length: top + 1 }, (_, i) => spot(x, lerp(.10, .94, i / top))));
    const hem = Array.from({ length: columns + 1 }, (_, j) => spot(1 - 2 * j / columns, upTo(tallest - .008)));
    strip('fabric', hem, .0085, .0030, { round: .006, power: 2.4 });
    stitch(Array.from({ length: side + 1 }, (_, j) => spot(1 - 2 * j / side, upTo(tallest - .021))));
  } else for (const [k, layer] of [[1, .0022], [-1, .0068]]) {
    // Two passes cross over the back, each from a shoulder to the other thigh.
    const size = detail.close ? 56 : 16, across = detail.close ? 40 : 10, low = [-k * over[knee][0], up[knee] - .005], high = [k * (collar - .02), tallest - .035], long = Math.hypot(high[0] - low[0], high[1] - low[1]), [dx, dy] = [(high[0] - low[0]) / long, (high[1] - low[1]) / long];
    b.put('fabric', cloth(Array.from({ length: size + 1 }, (_, i) => Array.from({ length: across + 1 }, (_, j) => {
      const t = i / size, e = 2 * j / across - 1, half = lerp(.030, .060, Math.sin(Math.PI * lerp(.15, .85, t))), sag = .014 * Math.sin(Math.PI * t);
      const h = upTo(clamp(lerp(low[1], high[1], t) - sag + e * half * dx, .01, tallest - .002)), { p, n } = spot(clamp((lerp(low[0], high[0], t) - e * half * dy) / reach(h), -1, 1), h);
      return p.addScaledVector(n, layer + pleat(e, .8 * t + .1, 6));
    })), .0011));
  }

  // Straps: sewn onto the upper corners of the panel, over the shoulders to the
  // middle of the back, and as webbing round the ribs to the side of the panel.
  // They lie on the clothes from the share `from` of their length to the share
  // `to`, on the panel at the places `start` and `end`, and `straight` ones
  // cannot slip off the shoulder. From the share `ribs` on they go under the
  // arms.
  const under = [...surfaceOf(baby, .009, kind => kind !== 'head').map(({ p }) => ({ p: into(chest, p) })), ...skin.flatMap((row, i) => i % 2 ? [] : row.filter((_, j) => j % 2 === 0)).map(p => ({ p }))];
  const rope = (points, half, { start = [], end = [], from = 0, to = 1, ribs = 2, straight = false, size = detail.close ? 48 : 32 } = {}) => {
    const ends = [...start.slice(-1).map(({ p }) => p), ...points, ...end.slice(0, 1).map(({ p }) => p)], line = new CatmullRomCurve3(ends, false, 'centripetal'), list = Array.from({ length: size + 1 }, (_, i) => line.getPoint(i / size)), rail = list.map(p => p.x), reach = Math.min(.013, half);
    const hold = list.map((_, i) => (from ? smoothstep(i / size, .3 * from, from) : 1) * (to < 1 ? 1 - smoothstep(i / size, to, to + .7 * (1 - to)) : 1));
    const lie = (p, i) => {
      const found = clothes.under(p, reach, i >= ribs * size), lack = found && WORN - found.gap;
      // It is tight, so it bridges the hollows between folds.
      if (found) p.addScaledVector(found.n, lack > 0 ? lack : .3 * lack * hold[i]);
      if (hold[i] < 1) clear(p, kid, LIFT);
    };
    for (let pass = 0; pass < 60; pass++) for (let i = 1; i < size + (to === 1 && !end.length); i++) {
      if (i < size && !(straight && i === size / 2)) list[i].lerp(list[i - 1].clone().add(list[i + 1]).multiplyScalar(.5), .6);
      if (straight) list[i].x = lerp(list[i].x, rail[i], .5);
      if (!straight || i !== size / 2) lie(list[i], i);
    }
    const own = [...start.slice(0, -1), ...list, ...end.slice(1)], first = Math.max(0, start.length - 1), last = own.length - 1, sewn = i => i < start.length ? start[i] : i > last - end.length ? end[i - last + end.length - 1] : null, share = i => hold[clamp(i - first, 0, size)];
    const all = own.map((q, i) => sewn(i)?.p ?? q);
    let ways = all.map((p, i) => {
      if (sewn(i)) return sewn(i).n.clone();
      const way = clothes.under(p, reach, i - first >= ribs * size)?.n.multiplyScalar(share(i)) ?? V(0, 0, 0), loose = i < last / 2 ? start.at(-1) : end[0];
      if (loose) way.addScaledVector(loose.n, 1.001 - share(i));
      return way.normalize();
    });
    for (let pass = 0; pass < 6; pass++) ways = ways.map((n, i) => sewn(i) ? n : n.clone().add(ways[Math.max(0, i - 1)]).add(ways[Math.min(last, i + 1)]).normalize());
    // From edge to edge it bends down onto the clothes, and over the panel and
    // the sleeves of the baby. Narrow webbing stays flat.
    const shapes = all.map((p, i) => {
      const across = all[Math.min(last, i + 1)].clone().sub(all[Math.max(0, i - 1)]).cross(ways[i]).normalize();
      return [-1, -.5, 0, .5, 1].map(e => {
        const q = p.clone().addScaledVector(across, e * half), found = clothes.under(q, .009, i - first >= ribs * size, ways[i]), worn = found ? clamp(WORN - found.gap, -.022, .012) * Math.max(share(i), found.gap < WORN ? 1 : 0) : 0;
        if (share(i) === 1) return worn;
        const high = above(under, q, ways[i], .007);
        return Math.max(worn, sewn(i) ? clamp(high, -.012, .006) : clamp(high + WORN, 0, .018));
      });
    });
    const even = bridge(half < .02 ? shapes.map(row => row.map(() => Math.max(...row))) : shapes, 3);
    return all.map((p, i) => ({ p, n: ways[i], shape: even[i], bones: blend(held, clothes.bones(p, i - first >= ribs * size), share(i)) }));
  };
  const cross = {};
  for (const k of [1, -1]) {
    const joint = shoulder[k], on = (x, y, dir, ribs) => clothes.seek(V(k * x * Math.abs(joint.x), joint.y + y, joint.z), V(...dir).normalize(), ribs);
    // Places on the panel from `inset` metres inside its edge to the edge.
    const sewnOn = (side, inset, y) => [1, .75, .5, .25, 0].map(s => { const h = upTo(y); return spot(side * (1 - s * inset / reach(h)), h); });
    if (soft) {
      // One long cloth: over the shoulder, across the back and round the other
      // side to the thigh.
      const whole = keep(rope([on(.62, -.06, [0, 0, 1]), on(.58, -.08, [0, 1, 0]), on(.56, -.07, [0, 0, -1]), on(-.10, -.25, [0, 0, -1], true), on(-.72, -.33, [0, 0, -1], true), on(0, -.30, [-k, 0, -.12], true)], .036, { start: sewnOn(k, .046, tallest - .038), end: sewnOn(-k, .030, .50 * tallest).toReversed(), from: .13, to: .84, ribs: .38, size: detail.close ? 96 : 48 }));
      drape(whole, .034, { layer: k > 0 ? 0 : .0035 });
      continue;
    }
    const wide = .030, long = keep(rope([on(.62, -.06, [0, 0, 1]), on(.58, -.08, [0, 1, 0]), on(.56, -.07, [0, 0, -1]), on(.46, -.17, [0, 0, -1])], wide, { start: sewnOn(k, .046, tallest - .032), from: .25, straight: true }));
    const webbing = keep(rope([long.at(-1).p.clone(), on(.66, -.23, [0, 0, -1], true), on(0, -.27, [k, 0, -.12], true)], .0125, { end: sewnOn(k, .024, .68 * tallest).toReversed(), to: .7, ribs: 0 }));
    const place = strip('fabric', long, wide, .0016, { round: .010, pad: .0034, power: 2.8, sides: 12 });
    for (const x of [-.80, .80]) stitch(place(x));
    // A stitched box holds the strap on the panel.
    const across = i => [-.8, -.4, 0, .4, .8].map(x => place(x)[i]);
    stitch(across(1)); stitch(across(4));
    const tab = strip('webbing', webbing, .0125, .0009);
    for (const i of [-3, -5]) stitch([-.75, 0, .75].map(x => tab(x).at(i)));
    cross[k] = long.at(-6);
    const m = Math.round(webbing.length * .74), here = webbing[m];
    buckle(here, webbing[m - 1].p.clone().sub(here.p), .85);
  }
  // The strap across the back holds both on the shoulders.
  if (!soft) {
    const tie = keep(rope([cross[1].p.clone(), clothes.seek(V(0, cross[1].p.y, shoulder[1].z), V(0, 0, -1), true), cross[-1].p.clone()], .0125));
    strip('webbing', tie, .0125, .001);
    buckle(tie[tie.length >> 1], V(1, 0, 0), .85);
  }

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
  if (!plan?.splay) throw new TypeError('Expected a plan from planBabySling');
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
  if (!plan?.splay) throw new TypeError('Expected a plan from planBabySling');
  const { hands = plan.hands } = options;
  checkHands(hands, plan.seat);
  const carried = carryBaby(adult, baby, plan, t, true), { chest, position, quaternion, clearance } = carried;
  moveAnchor(adult, plan, carried);
  const targets = hands === 'free' ? null : hands === 'support' ? plan.both : { [hands]: plan.high[hands] };
  const reached = targets ? reachRound(adult, { position, quaternion }, chest, targets) : {};
  adult.root.updateMatrixWorld(true);
  return { baby: { position: position.clone(), quaternion: quaternion.clone() }, hands: reached, clearance };
}
