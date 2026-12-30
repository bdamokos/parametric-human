// The room a body takes on the floor, as capsules seen from above, each with
// the heights between which it lies. Measured once on the finished figure, then
// placed from a walking plan without posing anything. Metres, yaws in radians
// to the right, facing +Z, left is +X.
import { Vector3 } from 'three';

const sides = ['left', 'right'];
const between = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

const regions = [
  ['arm', /^(upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_/],
  ['foot', /^(foot|ball|toe)/],
  ['leg', /^(thigh|calf|skirt)/],
  ['head', /^(head|neck|jaw|eye|tongue)/],
];
const regionOf = name => regions.find(([, test]) => test.test(name))?.[0] ?? 'trunk';

// Half length of the capsule of radius r along x that holds every point.
const reach = (points, r, middle) => points.reduce((most, [x, , z]) =>
  Math.max(most, Math.abs(x) - Math.sqrt(Math.max(0, r * r - (z - middle) ** 2))), 0);

// Read the visible surface of a figure that stands upright at the origin.
export function measureOutline(human) {
  const at = name => human.bones[name].getWorldPosition(new Vector3());
  human.root.updateMatrixWorld(true);
  const found = { arm: [], foot: [], leg: [], head: [], trunk: [] }, p = new Vector3();
  const middle = at('pelvis'), hip = at('thigh_l').sub(middle), shoulder = at('upperarm_l').sub(middle), elbow = at('lowerarm_l').sub(middle), hand = at('hand_l').sub(middle), knee = at('calf_l').sub(middle), ankle = at('foot_l').sub(middle);
  for (const mesh of human.lod[0]) {
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
    const names = mesh.skeleton?.bones.map(b => regionOf(b.name));
    for (let i = 0; i < position.count; i++) {
      let region = 'head';
      if (names && skinIndex) {
        const share = {};
        for (let j = 0; j < 4; j++) {
          const w = skinWeight.getComponent(i, j), name = names[skinIndex.getComponent(i, j)];
          share[name] = (share[name] ?? 0) + w;
        }
        region = Object.entries(share).sort((a, b) => b[1] - a[1])[0][0];
      } else {
        let bone = mesh.parent;
        while (bone && !bone.isBone) bone = bone.parent;
        if (bone) region = regionOf(bone.name);
      }
      mesh.getVertexPosition(i, p);
      mesh.localToWorld(p).sub(middle);
      // The seat of the trousers goes with the trunk.
      if (region === 'leg' && p.y > .5 * knee.y) region = 'trunk';
      found[region].push([p.x, p.y + middle.y, p.z]);
    }
  }
  const range = (points, axis) => points.reduce(([lo, hi], v) => [Math.min(lo, v[axis]), Math.max(hi, v[axis])], [Infinity, -Infinity]);
  const capsule = points => {
    const [back, front] = range(points, 2), r = (front - back) / 2, z = (front + back) / 2;
    return { r, z, half: reach(points, r, z), low: range(points, 1)[0], high: range(points, 1)[1] };
  };
  // The chest turns against the hips, from the waist up.
  const waist = hip.y + middle.y + .42 * (shoulder.y - hip.y), trunk = capsule(found.trunk.filter(v => v[1] > waist - .02)), hips = capsule(found.trunk.filter(v => v[1] < waist + .02));
  const beside = ([x, , z]) => Math.hypot(Math.max(0, Math.abs(x) - trunk.half), z - trunk.z) > trunk.r;
  // A limb is a line between two joints, as thick as what surrounds it.
  const round = (points, a, b) => points.filter(v => v[0] > 0).reduce((most, [x, , z]) => {
    const dx = b.x - a.x, dz = b.z - a.z, u = between(((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1), 0, 1);
    return Math.max(most, Math.hypot(x - a.x - u * dx, z - a.z - u * dz));
  }, 0);
  const soles = found.foot.filter(v => v[0] > 0), [inner, outer] = range(soles, 0), [heel, toe] = range(soles, 2);
  return {
    trunk, hips, head: capsule(found.head),
    arm: { x: shoulder.x, z: shoulder.z, out: elbow.x - shoulder.x, back: elbow.z - shoulder.z, upper: shoulder.y - elbow.y,
      r: round(found.arm.filter(v => beside(v) && v[1] > elbow.y + middle.y), shoulder, elbow), low: elbow.y + middle.y - .05, high: range(found.arm, 1)[1] },
    forearm: { out: hand.x - elbow.x, ahead: hand.z - elbow.z, lower: elbow.y - hand.y,
      r: round(found.arm.filter(v => v[1] < elbow.y + middle.y), elbow, hand), low: range(found.arm, 1)[0] },
    leg: { x: hip.x, z: hip.z, length: hip.y - ankle.y, r: round(found.leg.filter(v => v[1] > knee.y + middle.y), hip, ankle), shin: round(found.leg.filter(v => v[1] < knee.y + middle.y), hip, ankle), low: range(found.leg, 1)[0], knee: knee.y + middle.y, high: hip.y + middle.y },
    foot: { r: (outer - inner) / 2, heel: heel - ankle.z, toe: toe - ankle.z, high: range(soles, 1)[1] },
  };
}

// A box [[x, y, z], [x, y, z]] as capsules: one down its middle and one along
// each long side.
const lay = ([[x0, y0, z0], [x1, y1, z1]]) => {
  const x = (x0 + x1) / 2, z = (z0 + z1) / 2, w = (x1 - x0) / 2, d = (z1 - z0) / 2, r = Math.min(w, d), edge = Math.min(r, .02);
  const along = (at, r) => w > d ? [x - w + r, z + at, x + w - r, z + at, r, y0, y1] : [x + at, z - d + r, x + at, z + d - r, r, y0, y1];
  return r <= edge ? [along(0, r)] : [along(0, r), along(edge - r, edge), along(r - edge, edge)];
};
const extent = (boxes, axis) => boxes.reduce(([lo, hi], [a, b]) => [Math.min(lo, a[axis]), Math.max(hi, b[axis])], [Infinity, -Infinity]);

/**
 * An outline with what the person has with them. Each thing is { boxes }, with
 * boxes as in the `solid` of an aid, in the frame of the person: a pram or a
 * rollator before them, or a bag with `on: 'chest'` that turns with the
 * shoulders. With `trail`, metres from the hand to the wheels, it rolls behind
 * the hand at `hitch` [x, z], and its boxes start from the wheels. `grips`
 * [x, z] is where both hands hold on. A thing with `loose`, metres ahead of
 * the hips, is a bag that a track places.
 */
export function withThings(outline, ...things) {
  const { grips = outline.grips } = things.find(({ grips }) => grips) ?? {};
  return { ...outline, ...grips && { grips }, things: [...outline.things ?? [], ...things.map(({ boxes, on = 'hips', trail, loose, wide, hitch = [-.28, -.1] }) => ({ boxes, on, trail, loose, wide, hitch, bars: boxes.flatMap(lay) }))] };
}

// How far the elbows of somebody who pushes the rims stick out over the wheels.
const PUSHING = .115;

/**
 * Somebody who rides: a wheelchair, a power chair or a scooter by the boxes of
 * its `solid`, with the person in it up to `height`.
 */
export function riderOutline({ solid = [], size, rims, contacts: { seat = [0, .5, 0], feet } = {} }, { height = 1.5, elbows = rims ? .015 : .04 } = {}) {
  const wide = size[0] / 2, toe = feet ? feet.left[2] + .14 : seat[2] + .5;
  const boxes = [...solid, [[-wide - elbows, seat[1], seat[2] - .12], [wide + elbows, seat[1] + .5, seat[2] + .22]], [[-.23, seat[1], seat[2] - .36], [.23, height, seat[2] + .2]], [[-.22, 0, seat[2] + .1], [.22, seat[1] + .25, toe]]];
  // Arms that push the rims stick out further. They come in where it is tight.
  const reach = rims && { elbows: lay([[-wide - PUSHING, seat[1], -.3], [wide + PUSHING, seat[1] + .5, .14]]) };
  return { rides: true, head: { high: height }, ...reach, things: [{ boxes, on: 'hips', bars: boxes.flatMap(lay) }] };
}

/**
 * What `aid` adds to the outline of whoever pushes it, for a person whose hips
 * stay `ahead` metres behind its middle. With `rider`, somebody sits in it.
 */
export function pushedThing(aid, ahead, { rider = false } = {}) {
  const { size: [w, h, d], handles, wheels: { fixed, casters = fixed } } = aid, wide = Math.max(fixed.x, casters.x) + .035;
  // Nobody steps between the wheels.
  const under = [[-wide, 0, Math.min(fixed.z - fixed.r, casters.z - casters.r)], [wide, .5 * h, Math.max(fixed.z + fixed.r, casters.z + casters.r, .5 * d)]];
  const body = [[-.44 * w, .45 * h, handles.z], [.44 * w, h + .06, .5 * d]];
  const boxes = rider ? riderOutline(aid).things[0].boxes : [under, body];
  return { boxes: boxes.map(box => box.map(([x, y, z]) => [x, y, z + ahead])), grips: [handles.x + .02, handles.z + ahead - .06] };
}

// Whether the shoulders can turn to make room.
export const canTurn = ({ rides, things = [] }) => !rides && things.every(({ on, trail }) => on === 'chest' || trail);

// How far elbows stick out over the shoulder joints of hands that hold on.
const ELBOW = .03;

// From the middle to the outside of a hanging hand, an elbow or a wheel.
export const halfWidth = ({ rides, grips, arm, forearm, trunk, things = [] }) => things.reduce((most, { boxes, trail, wide }) => trail ? most : wide ? Math.max(most, wide) : Math.max(most, ...extent(boxes, 0).map(Math.abs)),
  rides ? 0 : Math.max(trunk.half + trunk.r, grips ? arm.x + ELBOW + arm.r : arm.x + arm.out + Math.max(arm.r, forearm.out + forearm.r)));

// How far somebody who stands reaches ahead of and behind their middle.
export function depth({ rides, trunk, hips, foot, things = [] }) {
  const body = rides ? { front: 0, behind: 0 } : { front: Math.max(trunk.z + trunk.r, hips.z + hips.r, foot.toe - .04), behind: Math.max(trunk.r - trunk.z, hips.r - hips.z) };
  return things.reduce(({ front, behind }, { boxes, trail = 0, loose = 0, hitch }) => {
    const [back, ahead] = extent(boxes, 2), by = trail ? hitch[1] - trail : loose;
    return { front: Math.max(front, ahead + by), behind: Math.max(behind, -back - by) };
  }, body);
}

// Bars of a thing, placed by a point and a turn.
export const placeBars = (bars, x, z, yaw, more = 0) => {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return bars.map(([ax, az, bx, bz, r, low, high]) => [x + ax * c - az * s, z + ax * s + az * c, x + bx * c - bz * s, z + bx * s + bz * c, r + more, low, high]);
};

// The parts of a person in one state of a track: [x, z, x, z, r, low, high],
// the body's own first.
export function placeOutline(o, state) {
  const { x, z, yaw, chest = yaw, trails } = state;
  const things = (o.things ?? []).flatMap(({ bars, on, trail, loose }, i) => trail || loose ? placeBars(bars, trails[i].x, trails[i].z, trails[i].yaw) : placeBars(bars, x, z, on === 'chest' ? chest : yaw));
  return o.rides ? things : [...placeBody(o, state), ...things];
}

// How far any of these parts reaches from a point.
export const farthest = (parts, x, z) => parts.reduce((most, [ax, az, bx, bz, r]) => Math.max(most, Math.hypot(ax - x, az - z) + r, Math.hypot(bx - x, bz - z) + r), 0);

// How much lower the hands get on the way, with straight arms and soft knees.
const HANG = .06;
function placeBody(o, { x, z, yaw, pelvis = yaw, chest = yaw, head = chest, feet, swing = {}, bend = {}, lean = 0, tilt = 0, hold = {} }) {
  const at = (angle, a, b, [ox, oz] = [x, z]) => [ox + a * Math.cos(angle) - b * Math.sin(angle), oz + a * Math.sin(angle) + b * Math.cos(angle)];
  const { trunk, hips, arm, forearm, leg, foot } = o, tip = height => (height - leg.high) * Math.sin(lean);
  // Out to the side, over the hips.
  const out = height => at(yaw, -(height - leg.high) * Math.sin(tilt), 0);
  const bar = (angle, { half, z: ahead, r, low, high }, by, from) => [...at(angle, -half, ahead + by, from), ...at(angle, half, ahead + by, from), r, low, high];
  // The neck comes forward out of the chest, wherever the face looks.
  const neck = .5 * o.head.z + tip(o.head.high);
  const parts = [bar(chest, trunk, .6 * tip(trunk.high), out(.8 * trunk.high)), bar(pelvis + .3 * (chest - pelvis), hips, .15 * tip(trunk.high)), bar(head, o.head, -.5 * o.head.z, at(chest, 0, neck, out(o.head.high)))], shoulders = tip(arm.high), top = out(arm.high);
  for (const side of sides) {
    const s = side === 'left' ? 1 : -1, sole = feet[side], a = swing[side] ?? 0, b = a + (bend[side] ?? 0);
    const elbow = arm.z + arm.back + arm.upper * Math.sin(a) + .7 * shoulders, hand = elbow + forearm.ahead + (forearm.lower + .1) * Math.sin(b);
    const joint = at(chest, s * (arm.x + arm.out), elbow + (hold[side] ? hold.weight * (hold.elbow ?? 0) : 0), top);
    if (o.grips) {
      const out = at(chest, s * (arm.x + ELBOW), arm.z + arm.back + .04 + shoulders);
      parts.push([...at(chest, s * arm.x, arm.z + shoulders), ...out, arm.r, arm.low, arm.high], [...out, ...at(yaw, s * o.grips[0], o.grips[1]), forearm.r, forearm.low, arm.low + .1]);
    } else parts.push([...at(chest, s * arm.x, arm.z + shoulders, top), ...joint, arm.r, arm.low, arm.high]);
    if (!o.grips) {
      // The hips stay behind when the shoulders turn, and the hand in front of
      // them goes round.
      const round = .15 * Math.max(0, s * (chest - pelvis) - .05);
      // A hand that swings forward comes in towards the middle.
      const [across, ahead] = hold[side] ?? [0, 0], w = hold[side] ? hold.weight : 0, x = s * (arm.x + arm.out + forearm.out + round - .3 * Math.max(0, hand - arm.z - .1));
      parts.push([...joint, ...at(chest, x + w * (across - x), hand + w * (ahead - hand), top), forearm.r, forearm.low - HANG, w && hold.high ? hold.high : arm.low + .1]);
    }
    // The knee of a leg bends as it trails and most early in its swing, but
    // hardly in a small step on the spot.
    const hip = at(pelvis, s * leg.x, leg.z), swung = sole.small ? 0 : sole.swing ?? 0, phase = Math.PI * swung, trail = (sole.x - hip[0]) * Math.sin(pelvis) - (sole.z - hip[1]) * Math.cos(pelvis);
    // The leg that stays behind in a turn bends towards its toes, and sooner.
    const aside = Math.atan2(Math.sin(sole.yaw - pelvis), Math.cos(sole.yaw - pelvis)), turned = Math.sign(aside) * Math.max(0, Math.abs(aside) - .25);
    const give = leg.length * (.06 * (1 - swung) + .24 * Math.sin(phase) + .08 * Math.sin(2 * phase)) + .6 * (1 - swung) * Math.max(0, trail - .32 + .9 * Math.abs(turned));
    const knee = at(pelvis + turned, 0, give, [(hip[0] + sole.x) / 2, (hip[1] + sole.z) / 2]);
    // A thigh is slimmer at the knee than at the hip.
    const span = Math.hypot(knee[0] - hip[0], knee[1] - hip[1]), short = Math.max(0, 1 - Math.max(0, leg.r - .08) / (span || 1));
    parts.push([...hip, hip[0] + short * (knee[0] - hip[0]), hip[1] + short * (knee[1] - hip[1]), leg.r, leg.knee - .05, leg.high], [...knee, sole.x, sole.z, leg.shin, leg.low, leg.knee + .05]);
    parts.push([...at(sole.yaw, 0, foot.heel + foot.r, [sole.x, sole.z]), ...at(sole.yaw, 0, foot.toe - foot.r, [sole.x, sole.z]), foot.r, 0, foot.high + .08]);
  }
  return parts;
}

// Shortest distance between two segments on the floor.
function apart(ax, az, bx, bz, cx, cz, dx, dz) {
  const ux = bx - ax, uz = bz - az, vx = dx - cx, vz = dz - cz, wx = ax - cx, wz = az - cz;
  const cross = ux * vz - uz * vx;
  if (Math.abs(cross) > 1e-12) {
    const s = (vx * wz - vz * wx) / cross, t = (ux * wz - uz * wx) / cross;
    if (s >= 0 && s <= 1 && t >= 0 && t <= 1) return 0;
  }
  const uu = ux * ux + uz * uz, vv = vx * vx + vz * vz;
  return Math.sqrt(Math.min(toBar(ax, az, cx, cz, vx, vz, vv), toBar(bx, bz, cx, cz, vx, vz, vv),
    toBar(cx, cz, ax, az, ux, uz, uu), toBar(dx, dz, ax, az, ux, uz, uu)));
}
// Square of the distance from a point to a segment that starts at q.
function toBar(px, pz, qx, qz, ex, ez, ee) {
  const x = px - qx, z = pz - qz, k = ee ? between((x * ex + z * ez) / ee, 0, 1) : 0, dx = x - k * ex, dz = z - k * ez;
  return dx * dx + dz * dz;
}

// The gap between two placed outlines in metres, negative where they overlap.
// Parts that pass above or below each other don't count, and gaps beyond
// `least` come back as that.
export function outlineGap(a, b, least = Infinity) {
  for (const p of a) for (const q of b) {
    if (p[5] > q[6] || q[5] > p[6]) continue;
    // Too far apart to be the closest, whichever way they lie.
    const near = 2 * (least + p[4] + q[4]);
    if (Math.abs(p[0] + p[2] - q[0] - q[2]) - Math.abs(p[2] - p[0]) - Math.abs(q[2] - q[0]) > near
      || Math.abs(p[1] + p[3] - q[1] - q[3]) - Math.abs(p[3] - p[1]) - Math.abs(q[3] - q[1]) > near) continue;
    const gap = apart(p[0], p[1], p[2], p[3], q[0], q[1], q[2], q[3]) - p[4] - q[4];
    if (gap < least) least = gap;
  }
  return least;
}
