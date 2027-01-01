// A transfer is timed in seconds from the back to the side and then the edge.
// Entry runs that path the other way, with its own descent to the seat.
import { Box3, Matrix4, Quaternion, Vector3 } from 'three';
import { drapes } from '../shared/cloth.mjs';
import { adultsOnly } from '../shared/grown.mjs';
import { handModel } from '../shared/hand-model.mjs';
import { bodyCapsules } from './body-capsules.mjs';
import { clamp, other, sign } from './footstep-plan.mjs';
import { armChain, solveHandChain } from './hand-ik.mjs';
import { planLying } from './lying.mjs';
import { eachWornPoint, flocks, partOf, quickPoser } from './lying-body.mjs';
import { bed as bedding, bedSurface } from './lying-dent.mjs';
import { rigFor, sides } from './locomotion-rig.mjs';
import { checkObjectOptions } from './object-options.mjs';
import { evaluateSitToStandPose, planSitToStand } from './sit-to-stand.mjs';

// How far the neck bends down to the pillow on the side, in degrees, and the
// share of its height that the pillow keeps there. On the back it gives more.
const TILT = 34, KEEP = .75;
const lateral = 2.15, seated = 4.45, rise = 4.75;
const mix = (a, b, t) => a + t * (b - a);
function ramp(t, a, b) {
  const x = clamp((t - a) / (b - a));
  return x ** 3 * (10 + x * (6 * x - 15));
}
const at = bone => bone.getWorldPosition(new Vector3());

function read(options) {
  checkObjectOptions(options, ['motion', 'stand', 'posture', 'from', 'bed']);
  const { motion = 'bed_exit', stand = true, posture = 'supine', from = 'supine', bed = {} } = options;
  checkObjectOptions(bed, ['height', 'length', 'width', 'softness', 'edgeSide']);
  const { height = .5, length = 2.1, width = 1, softness = 0, edgeSide = 'left' } = bed;
  if (!['bed_exit', 'bed_entry', 'roll_over'].includes(motion)) throw RangeError('Expected bed_exit, bed_entry or roll_over');
  if (typeof stand !== 'boolean') throw TypeError('Expected a boolean stand');
  if (!sides.includes(edgeSide)) throw RangeError('Expected edgeSide left or right');
  if (![from, posture].every(p => ['supine', 'lateral'].includes(p))) throw RangeError('Expected supine or lateral');
  if (motion === 'roll_over' ? options.stand !== undefined || options.posture !== undefined : options.from !== undefined)
    throw RangeError('Use from for roll_over, stand and posture for bed_exit and bed_entry');
  if (![height, length, width, softness].every(Number.isFinite) || height <= 0 || length <= 0 || width <= 0 || softness < 0 || softness > .12)
    throw RangeError('Expected positive bed dimensions and softness from 0 to .12 metres');
  return { motion, stand: stand && motion !== 'roll_over', posture, from, bed: { height, length, width, softness, edgeSide } };
}

// Retain the indices, not a snapshot of the fabric. The skin and the hem can
// exchange which one is lowest as the hips turn. Only the points of the part that
// is asked for are placed, and sideways only those that are lower than all before.
// Points that lie together are passed over where their joints hold all of them up.
// `bare` is the skin of the body alone.
const GROUPS = ['body', 'bare', 'hand_l', 'hand_r', 'forearm_l', 'forearm_r', 'all'];
const NEAR = .03, SPARE = .002;
// The clothes under the seat are at most so thick once somebody sits on them.
const FLAT = .025;
function surfaces(human, { width, length }) {
  const joint = new Matrix4(), rest = new Matrix4(), patches = [];
  for (const mesh of human.lod[0]) {
    if (!mesh.isSkinnedMesh || mesh.bindMode !== 'attached' || !/^(Human_skin$|Garment_)/.test(mesh.material.name)) continue;
    const parts = mesh.skeleton.bones.map(b => partOf(b.name));
    const { skinIndex, skinWeight } = mesh.geometry.attributes, { count } = skinIndex;
    const joints = new Uint16Array(4 * count), weights = new Float64Array(4 * count);
    const groups = Object.fromEntries(GROUPS.map(name => [name, []]));
    for (let i = 0; i < count; i++) {
      let k = 0;
      for (let j = 0; j < 4; j++) {
        joints[4 * i + j] = skinIndex.getComponent(i, j);
        weights[4 * i + j] = skinWeight.getComponent(i, j);
        if (weights[4 * i + j] > weights[4 * i + k]) k = j;
      }
      const part = parts[joints[4 * i + k]];
      if (!part) continue;
      groups.all.push(i);
      if (/^(hand|fingers)/.test(part)) groups['hand_' + part.at(-1)].push(i);
      else if (/^forearm/.test(part)) groups[part].push(i);
      else if (!/^upperarm/.test(part)) { groups.body.push(i); if (mesh.material.name === 'Human_skin') groups.bare.push(i); }
    }
    for (const name of GROUPS) {
      const used = new Set();
      for (const i of groups[name]) for (let k = 4 * i; k < 4 * i + 4; k++) if (weights[k]) used.add(joints[k]);
      const { order, starts } = flocks(Float64Array.from(groups[name].flatMap(i => [mesh.geometry.attributes.position.getX(i), mesh.geometry.attributes.position.getY(i), mesh.geometry.attributes.position.getZ(i)])), groups[name].length, 12, 3);
      const points = Uint32Array.from(order, n => groups[name][n]);
      const held = Array.from({ length: starts.length - 1 }, (_, f) => [...new Set(Array.from(points.subarray(starts[f], starts[f + 1]), i => [0, 1, 2, 3].flatMap(k => weights[4 * i + k] ? joints[4 * i + k] : [])).flat())]);
      groups[name] = { points, starts, held, used: [...used], boxes: new Float64Array(6 * held.length), low: new Float64Array(held.length), stood: '' };
    }
    patches.push({ mesh, groups, joints, weights, rows: new Float64Array(12 * parts.length) });
  }
  const own = new Float64Array(3);
  // `keep` also lists the points of the lot that end up near the lowest one, for
  // `near`, which asks those alone after a small move. `inset` leaves out a strip along the edges.
  return (name = 'all', keep = false, quick = false, inset = 0) => {
    let bed = Infinity, floor = Infinity;
    for (const patch of patches) {
      const { mesh, groups, joints, weights, rows } = patch, group = groups[name], { points, starts, held, used, boxes, low } = group, heights = keep && [], { skeleton, geometry, morphTargetInfluences: shares = [] } = mesh;
      if (!points.length) continue;
      for (const b of used) {
        const e = joint.copy(skeleton.bones[b].matrixWorld).multiply(rest.multiplyMatrices(skeleton.boneInverses[b], mesh.bindMatrix)).elements;
        for (let k = 0; k < 3; k++) for (let c = 0; c < 4; c++) rows[12 * b + 4 * k + c] = e[4 * c + k];
      }
      const { position } = geometry.attributes, { array } = position, plain = position.itemSize === 3 && array.length === 3 * position.count;
      const shapes = [], amounts = [];
      (geometry.morphAttributes.position ?? []).forEach((target, t) => { if (shares[t]) { shapes.push(target.array); amounts.push(shares[t]); } });
      const read = i => {
        for (let k = 0; k < 3; k++) {
          let v = plain ? array[3 * i + k] : position.getComponent(i, k);
          if (quick) v += patch.more[3 * i + k];
          else for (let t = 0; t < shapes.length; t++) v += amounts[t] * shapes[t][3 * i + k];
          own[k] = v;
        }
      };
      const blocks = held ? held.length : 1, turn = held && Array.from({ length: blocks }, (_, f) => f);
      if (held) {
        // Boxes in the pose of the bind, for as long as the cloth keeps its shape.
        const shape = shares.join(), stands = position.version + ' ' + shape;
        if (patch.shape !== shape) {
          const more = patch.more = new Float64Array(3 * position.count);
          shapes.forEach((from, t) => { for (let i = 0; i < more.length; i++) more[i] += amounts[t] * from[i]; });
          patch.shape = shape;
        }
        if (group.stood !== stands) for (let f = 0; f < blocks; f++) bound(boxes, 6 * f, points, starts[f], starts[f + 1], plain ? array : null, position, patch.more);
        group.stood = stands;
        for (let f = 0; f < blocks; f++) {
          low[f] = Infinity;
          for (const b of held[f]) {
            let y = rows[12 * b + 7];
            for (let k = 0; k < 3; k++) { const v = rows[12 * b + 4 + k]; y += v * boxes[6 * f + (v < 0 ? 3 : 0) + k]; }
            if (y < low[f]) low[f] = y;
          }
        }
        turn.sort((f, g) => low[f] - low[g]);
      }
      const spare = SPARE + (keep ? NEAR : 0);
      for (let t = 0; t < blocks; t++) {
        const f = held ? turn[t] : 0;
        if (held && low[f] > bed + spare) break;
        for (let n = held ? starts[f] : 0, last = held ? starts[f + 1] : points.length; n < last; n++) {
          const i = points[n];
          read(i);
          const y = placed(rows, joints, weights, i, 4, own);
          if (y < floor) floor = y;
          if (keep && y < bed + NEAR) heights.push(i, y);
          if (y < bed && Math.abs(placed(rows, joints, weights, i, 0, own)) <= width / 2 - inset && Math.abs(placed(rows, joints, weights, i, 8, own)) <= length / 2) bed = y;
        }
      }
      if (keep) patch.heights = heights;
    }
    if (keep) for (const { groups, heights } of patches) groups.near = { used: groups.all.used, points: heights.filter((_, n) => n % 2 === 0 && heights[n + 1] < bed + NEAR) };
    return { bed, floor };
  };
}
// Bounds of the points from `n` to `last` before their joints turn them.
function bound(boxes, o, points, n, last, array, position, more) {
  for (let k = 0; k < 3; k++) {
    let low = Infinity, high = -Infinity;
    for (let m = n; m < last; m++) {
      const i = points[m], v = (array ? array[3 * i + k] : position.getComponent(i, k)) + more[3 * i + k];
      if (v < low) low = v;
      if (v > high) high = v;
    }
    boxes[o + k] = low; boxes[o + 3 + k] = high;
  }
}
// One coordinate of a skinned point.
function placed(rows, joints, weights, i, row, p) {
  let sum = 0;
  for (let j = 4 * i; j < 4 * i + 4; j++) {
    const w = weights[j];
    if (w === 0) continue;
    const r = 12 * joints[j] + row;
    sum += w * (rows[r] * p[0] + rows[r + 1] * p[1] + rows[r + 2] * p[2] + rows[r + 3]);
  }
  return sum;
}

function snapshot(bones) {
  const turns = bones.map(b => b.quaternion.clone());
  return weight => bones.forEach((b, i) => b.quaternion.slerp(turns[i], weight));
}

function handShape(flat) {
  const finger = (bend, spread) => ({ mcp: mix(bend, -4, flat), pip: mix(1.5 * bend, 3, flat), dip: mix(.6 * bend, 1, flat), spread: flat * spread });
  return { thumb: { abduct: -30, flex: -12, roll: 0, mcp: 0, ip: 2 },
    index: finger(15, 6), middle: finger(18, 0), ring: finger(21, -4), pinky: finger(24, -10) };
}

// The support passes from the shoulder to the arm to the thighs, and the cloth
// under a thigh folds in steps. Followed exactly, the hips would stop dead, hop
// and shake. Fill the short dips in the measured heights, then lay the smoothest
// curve over them that stays close.
const EVERY = 1 / 30, FILL = 4, STIFF = 30;
function settleHeights(low) {
  const n = low.length, last = n - 1, pick = (a, i) => a[clamp(i, 0, last)];
  const around = (a, f) => a.map((_, i) => f(...Array.from({ length: 2 * FILL + 1 }, (_, k) => pick(a, i + k - FILL))));
  // A step up can fall anywhere before the next sample.
  const early = low.map((h, i) => Math.max(h, pick(low, i + 1)));
  early[0] = low[0];
  const floor = around(around(early, Math.max), Math.min), y = floor.slice();
  y[0] = low[0]; y[last] = low[last];
  // Both ends hold still, so that the poses at rest keep their exact height.
  for (let pass = 0; pass < 4000; pass++) for (let i = 1; i < last; i++) {
    const near = pick(y, i - 1) + pick(y, i + 1), far = pick(y, i - 2) + pick(y, i + 2);
    y[i] = Math.max(floor[i], (floor[i] + STIFF * (4 * near - far)) / (1 + 6 * STIFF));
  }
  const curve = smoothCurve(y);
  return t => curve(clamp((t - lateral) / (seated - lateral)) * last);
}
// A uniform cubic spline through the neighbourhood has no corners.
function smoothCurve(y) {
  const last = y.length - 1, at = k => k < 0 ? 2 * y[0] - y[1] : k > last ? 2 * y[last] - y[last - 1] : y[k];
  return u => {
    const i = Math.min(last - 1, Math.floor(u)), f = u - i, g = 1 - f;
    return (g ** 3 * at(i - 1) + (3 * f ** 3 - 6 * f * f + 4) * at(i) + (3 * g ** 3 - 6 * g * g + 4) * at(i + 1) + f ** 3 * at(i + 2)) / 6;
  };
}

export function planBedTransfer(human, options = {}) {
  const { motion, bed, stand, posture, from } = read(options);
  adultsOnly(human, 'Bed transfers', [], 18);
  const { skeleton, bones, root } = human, { edgeSide: lower, width, length } = bed;
  const upper = other(lower), dir = sign(lower), edge = width / 2, surface = bed.height - bed.softness;
  const roll = motion === 'roll_over', back = motion === 'bed_entry' || roll && from === 'lateral';
  human.setPose({ surfaceY: 0 });
  const rig = rigFor(skeleton), L = rig.legLength;
  // Nobody has to get up from a squat, or to climb.
  const [low, high] = [.38, .92].map(share => share * L);
  if (surface < low || surface > high)
    throw RangeError(`Choose a bed height from ${Math.ceil(100 * (low + bed.softness)) / 100} to ${Math.floor(100 * (high + bed.softness)) / 100} m for this person`);
  if (width < L || length < 2 * L)
    throw RangeError(`Choose a bed at least ${Math.ceil(100 * L) / 100} m wide and ${Math.ceil(200 * L) / 100} m long for this person`);
  const radius = bodyCapsules(human).find(p => p.part === 'pelvis').radius;
  const placedAt = surfaces(human, bed), bottom = (name, keep) => placedAt(name, keep, passes > 1);
  let start = null;
  const point = (inset, y, z) => new Vector3(dir * (edge - inset * L), surface + y * L, z * L);
  const hip = () => at(bones.thigh_l).lerp(at(bones.thigh_r), .5);
  const move = delta => {
    const { pelvis } = bones;
    pelvis.position.copy(pelvis.parent.worldToLocal(at(pelvis).add(delta)));
    pelvis.updateWorldMatrix(false, true);
  };
  const settle = () => {
    root.updateMatrixWorld(true);
    drapes.get(skeleton)?.lay();
    drapes.get(skeleton)?.sleeves();
    root.updateMatrixWorld(true);
  };
  const arms = {}, hands = {};
  for (const side of sides) {
    const s = side[0];
    arms[side] = ['clavicle', 'scapula', 'upperarm', 'lowerarm', 'hand'].map(name => bones[name + '_' + s]);
    hands[side] = skeleton.bones.filter(b => b.name.endsWith('_' + s) && /^(thumb|index|middle|ring|pinky)/.test(b.name));
  }

  // The chair solver uses a seat patch .48 leg lengths deep. Put its
  // front rim exactly on the mattress edge. The feet reach the floor from
  // a step above a normal chair. From a higher bed they hang.
  const above = Math.max(0, surface - .72 * L), hang = ramp(above / L, .04, .08);
  const step = above + .16 * L * hang, stretch = above * (1 - hang), sink = step - stretch;
  let chair = !roll && planSitToStand({ skeleton, direction: back ? 'sit' : 'rise', yaw: -dir * Math.PI / 2,
    seatHeight: surface - step, position: { x: dir * (edge + .21 * L), y: step } });
  if (chair) {
    chair.seat.x = dir * (edge - .24 * L);
    // The mattress gives way, so flesh and hands stay as they come to lie.
    chair.soft = true;
    for (const ankle of Object.values(chair.ankles)) ankle.y -= stretch;
  }
  function standAt(time) {
    human.setPose({ root: { roll: dir * 90 } });
    const state = evaluateSitToStandPose(skeleton, chair, time);
    root.updateMatrixWorld(true);
    return state;
  }
  // The hips slide off the edge, and the feet come down as far as the edge lets them.
  if (sink > 0) chair = { ...chair, dip: slide() };
  function slide() {
    const count = 24, dips = Array(count + 1).fill(0);
    // The hem of a skirt or a coat hangs down beside the bed and lies flat under who sits on it.
    // Whose seat is still over the edge when the feet stand presses that much of the edge in.
    const over = inset => {
      const { bed } = placedAt('bare', false, false, inset);
      return Math.max(bed - FLAT, placedAt('body', false, false, inset).bed) - surface;
    };
    let room = sink, inset = 0;
    for (let i = count; i >= 0 && room > 0; i--) {
      standAt((back ? 1 - i / count : i / count) * chair.duration);
      if (i === count) while (inset < .2 && over(inset) < sink) inset += .01;
      else room = clamp(over(inset), 0, room);
      dips[i] = room;
    }
    const low = smoothCurve(dips);
    return t => low(count * (back ? 1 - t : t));
  }
  let sit, lap, sitting;
  if (!roll) {
    standAt(back ? chair.duration : 0);
    sitting = hip();
    sit = snapshot(skeleton.bones.filter(b => !sides.some(side => arms[side].includes(b) || hands[side].includes(b))));
    // A hand comes down into the lap from above, so that it clears the thigh.
    lap = Object.fromEntries(sides.map(side => {
      const s = side[0], hand = bones['hand_' + s], palm = handModel(skeleton, side).palm;
      const down = arms[side].map(b => b.quaternion.clone()), fingers = snapshot(hands[side]);
      solveHandChain(skeleton, side, { position: at(hand).add(new Vector3(-.1 * dir, .38, 0).multiplyScalar(L)),
        palmNormal: palm.normal.clone().transformDirection(hand.matrixWorld), fingerDir: palm.along.clone().transformDirection(hand.matrixWorld) }, { spine: false });
      const over = arms[side].map(b => b.quaternion.clone()), q = new Quaternion();
      return [side, w => {
        arms[side].forEach((b, i) => b.quaternion.slerp(over[i], w).slerp(q.copy(over[i]).slerp(down[i], w * w), w));
        fingers(w);
      }];
    }));
  }

  // The elbow moves on a circle about the line from shoulder to wrist.
  // Choose its height above the mattress first. Of the two points at that
  // height take the one towards the foot of the bed.
  const rests = {}, leaving = {}, chain = armChain.rig(skeleton);
  function plant(side, t, up) {
    const near = side === lower, s = side[0], over = ramp(t, 2.65, 3.05);
    const wrist = near ? point(.07, .05, -.7) : point(.14, .035, -.28);
    const target = { position: wrist, palmNormal: new Vector3(0, -1, 0), fingerDir: new Vector3(dir, 0, near ? -.65 : .9) };
    // Both hands end flat, with the elbow out in front of the chest or behind the lower
    // shoulder. The lower one gets there from its first pose while the trunk comes up.
    function lean(first) {
      target.elbowFixed = true;
      // The lower elbow stays up until the trunk has passed over the forearm.
      target.elbowPole = near ? point(.55, .45 - .15 * ramp(t, 3.05, 3.4), -.1) : point(.14, .48, -.3);
      if (near) target.fingerDir.set(dir * .8, 0, -1).normalize();
      if (first) {
        target.elbowPole.lerpVectors(first.elbow, target.elbowPole, over);
        target.fingerDir.lerpVectors(first.fingers, target.fingerDir, over);
        target.palmNormal.lerpVectors(first.palm, target.palmNormal, over);
      }
      for (let i = 0; i < 2; i++) {
        solveHandChain(skeleton, side, target, { spine: false });
        wrist.y += surface - bottom('hand_' + s).bed;
        // Whatever forearm still presses into the mattress turns up with the elbow.
        target.elbowPole.y += 15 * Math.max(0, surface - bottom('forearm_' + s).bed);
      }
      solveHandChain(skeleton, side, target, { spine: false });
      return target;
    }
    if (!near || over === 1) return lean();
    const g = armChain.request(chain[s], target);
    armChain.setup(chain, [g], false);
    g.radius = .073 * g.length;
    const axes = armChain.bodyAxes(chain);
    function elbow() {
      const c = armChain.circle(g, g.position, axes);
      const { centre, p, tangent, radius } = c;
      const span = Math.hypot(p.y, tangent.y);
      const high = Math.atan2(tangent.y, p.y);
      const height = surface + L * (.062 + .3 * ramp(up, .035, .68));
      const angle = Math.acos(clamp((height - centre.y) / Math.max(1e-8, radius * span), -.985, .985));
      const bend = armChain.bender(g, c, axes);
      const swivel = high + dir * angle;
      const arm = bend(swivel);
      const { f, h } = arm;
      // First the little-finger edge of the hand, then the heel of the palm.
      const normal = h.clone().multiplyScalar(dir);
      const along = f.clone().setY(0).normalize();
      const roll = normal.angleTo(new Vector3(0, -1, 0).projectOnPlane(f).normalize());
      g.dir.copy(along);
      g.normal.copy(normal.applyAxisAngle(f, dir * Math.min(1.56, roll))).projectOnPlane(along).normalize();
      bend(swivel);
      return { ...arm, angle: swivel, elbowFlex: c.elbowFlex };
    }
    armChain.collar(g, axes);
    for (let i = 0; i < 3; i++) armChain.collar(g, axes, elbow());
    const place = () => armChain.place(g, elbow(), []);
    place();
    for (let i = 0; i < 2; i++) {
      g.position.y += surface - bottom('hand_' + s).bed;
      place();
    }
    if (over) {
      const hand = bones['hand_' + s], { palm } = handModel(skeleton, side);
      wrist.copy(at(hand));
      return lean({ elbow: at(bones['lowerarm_' + s]), palm: palm.normal.clone().transformDirection(hand.matrixWorld),
        fingers: palm.along.clone().transformDirection(hand.matrixWorld) });
    }
  }

  const loose = human.lod[0].some(mesh => mesh.userData.hangs || mesh.material.name === 'Garment_outerwear');
  let track = null, passes = 1, pose = entry => human.setPose(entry);
  const stop = { [lower]: 3.4, [upper]: 2.72 };

  // The farther knee comes up before the pelvis turns. The shoulder girdle
  // follows the pelvis, with the lower arm already clear of the rolling hip.
  function transfer(t, fitting = false) {
    const turn = ramp(t, .55, lateral), pelvis = ramp(t, .42, lateral - .14);
    const draw = ramp(t, .06, 1.28);
    const lift = ramp(t, lateral + .33, 4), lapTime = ramp(t, 3.35, seated);
    const advance = ramp(t, lateral, 3.83), load = ramp(t, .98, lateral);
    const rollAngle = 90 * turn, initial = start?.joints ?? {};
    const rootPitch = mix(start?.root.pitch ?? -90, -90, turn) + 90 * lift;
    const rootRoll = mix(start?.root.roll ?? 0, dir * 90, turn);
    const joints = {}, fingers = {};
    const blend = (name, to, w) => {
      const first = initial[name] ?? {};
      joints[name] = Object.fromEntries(Object.keys({ ...first, ...to }).map(k => [k, mix(first[k] ?? 0, to[k] ?? 0, w)]));
    };
    blend('spine', { lean: 6 + 8 * Math.sin(lift * Math.PI), twist: dir * 18 * (1 - lift), side: -dir * (1 - lift) }, turn);
    joints.pelvis = { twist: dir * (90 * pelvis - rollAngle) };
    blend('neck', {}, draw);
    blend('head', { pitch: 12, yaw: dir * (16 * (1 - turn) + 5 * turn * (1 - lift)), tilt: dir * (TILT * (1 - lift) - 16 * Math.sin(lift * Math.PI)) }, draw);
    for (const side of sides) {
      const s = side[0], near = side === lower;
      const sweep = ramp(t, lateral + (near ? 0 : .08), 2.92);
      const bend = near ? turn : draw;
      blend('hip_' + s, { raise: mix(near ? 20 : 62, 86, sweep), abduct: mix(near ? 3.6 : -23, 0, near ? sweep : ramp(t, lateral, 2.6)), twist: 0 }, bend);
      blend('knee_' + s, { flex: mix(near ? 32 : 72, 69 + 17 * lift, sweep) }, bend);
      blend('ankle_' + s, { flex: mix(near ? 37 : 27, 8, sweep) }, bend);
      // The near arm leads. Each hand rises beside the hip before it crosses.
      const first = near ? .08 : .3, reach = ramp(t, first, first + 1.28), cross = ramp(t, first + .4, first + 1.5);
      const { raise = 0, abduct = 0, twist = 0 } = initial['shoulder_' + s] ?? {};
      joints['shoulder_' + s] = { raise: mix(raise, near ? 56 : 37, reach), twist: mix(twist, near ? 8 : -36, cross),
        abduct: mix(abduct, near ? -12 : -19, cross) + 15 * reach * (1 - cross) };
      blend('elbow_' + s, { flex: near ? 43 : 69 }, reach);
      blend('wrist_' + s, {}, reach);
      fingers[side] = handShape(reach);
    }
    pose({ root: { pitch: rootPitch, roll: rootRoll }, joints, fingers });
    if (lapTime) sit(lapTime);
    const pos = point(mix(Math.min(.67, edge / L + .1), .54, pelvis), radius / L, -.085);
    if (advance) pos.lerp(point(.17, 0, 0).lerp(sitting, ramp(t, 3, 3.83)), advance);
    move(pos.sub(hip()));
    if (lapTime) settle();
    const body = bottom('body');
    // Keep weight on the mattress until the soles can take it. Allow the
    // seated fit its own contact clearance at the very end.
    const contact = (surface - body.bed) * (1 - ramp(t, 4.2, seated));
    move(new Vector3(0, Math.max(contact, -body.floor), 0));
    const settled = track && t >= lateral && t < seated;

    // The wrists are fixed in the room while loaded. As the shoulder
    // passes the hand, carry the last reachable arm pose along with it.
    function brace() {
      for (const side of sides) {
        const near = side === lower, off = stop[side];
        const release = ramp(t, off - .05, seated);
        if (t >= lateral && t < off + .16) {
          const hand = plant(side, t, lift);
          if (fitting && t === lateral) rests[side] = snapshot(arms[side]);
          if (fitting && t === off) {
            // The upper hand lifts as it lets go, or the turning trunk would push it down.
            if (!near) {
              hand.position.y += .06 * L;
              solveHandChain(skeleton, side, hand, { spine: false });
            }
            leaving[side] = snapshot(arms[side]);
          }
          // Start carrying the hand only after unloading. Blending towards
          // a later pose too soon would push it down through the mattress.
          if (t > off) leaving[side](ramp(t, off, off + .16));
        } else if (load && t < lateral) rests[side](load);
        else if (t > off) leaving[side](1);
        if (release) lap[side](release);
      }
    }
    brace();
    if (settled) {
      move(new Vector3(0, track(t) - hip().y, 0));
      if (t < stop[lower] + .16) brace();
    }
    settle();
    // The smoothed height may press under a millimetre into the mattress.
    const give = settled ? .0008 * ramp(t, lateral, lateral + .3) * (1 - ramp(t, seated - .3, seated)) : 0;
    const clearance = (name, keep) => bottom(name, keep).bed - surface + give;
    let gap = clearance('all', true), turned = 0;
    // Turning an arm also moves its shoulder cap. Settle again under load,
    // until raising the shoulder no longer lifts the palm with it.
    while (turned < passes && t >= lateral && t < stop[lower] && gap < -.00001) {
      move(new Vector3(0, -gap, 0));
      brace();
      // The first fit sets the pillow, so there the clothes follow each step.
      if (passes === 1) settle();
      gap = clearance(passes === 1 ? 'all' : 'near');
      turned++;
    }
    if (turned && passes > 1) {
      settle();
      gap = clearance('near');
    }
    if (gap < 0) move(new Vector3(0, -gap, 0));
    // Who sits up on a coat or a skirt sinks through its folds, as deep as the chair pose sits.
    const flat = loose && sitting ? ramp(t, stop[lower] + .16, seated) : 0;
    if (flat) move(new Vector3(0, flat * Math.min(0, sitting.y - hip().y), 0));
  }
  transfer(lateral, true);
  // One pillow for the back and the side. It is as high as the side needs.
  const ground = bedding({ angle: 0 }), head = new Box3(), middle = new Vector3();
  eachWornPoint(human, (part, x, y, z) => { if (part === 'head') head.expandByPoint(middle.set(x, y, z)); });
  head.getCenter(middle);
  const pillow = ground.pillow = { x: middle.x - dir * .1, z: middle.z - .042,
    height: clamp((head.min.y - surface) / KEEP, .05, .25), length: .46, width: .7 };
  if (posture === 'supine') {
    const { height, length, width } = pillow;
    start = planLying(human, { arms: 'sides', eyesClosed: false, pillow: { height, length, width }, softness: 0 }).pose;
  }
  // The pose on the back follows from the pillow, and a hair's breadth of
  // height can tip it into another one. So plant the hands fully only now.
  passes = 5;
  transfer(lateral, true);
  if (roll) {
    const { y } = hip();
    track = () => y;
  } else {
    transfer(stop[upper], true);
    transfer(stop[lower], true);
    // The height needs where the body and its clothes are, not the face.
    pose = quickPoser(human);
    const count = Math.round((seated - lateral) / EVERY);
    track = settleHeights(Array.from({ length: count + 1 }, (_, i) => {
      transfer(mix(lateral, seated, i / count));
      return hip().y;
    }));
  }
  pose = entry => human.setPose(entry);
  // On the side the arms rest as they do at the height of the push.
  transfer(lateral, true);
  const a = posture === 'lateral' ? lateral : 0, b = roll ? lateral : stand ? rise + chair.duration : seated;
  const duration = b - a;
  const when = t => back ? b - t : t - a;
  const times = { side: when(lateral), ...!roll && { seat: when(seated) }, ...stand && { chair: when(rise) } };
  // World height of the bed with its pillow, as the last evaluated moment presses it.
  let cover;
  function pressed(x, z) {
    if (!cover) {
      const points = [], box = [Infinity, Infinity, -Infinity, -Infinity];
      eachWornPoint(human, (part, X, Y, Z) => {
        if (Y - surface > ground.loft(X, Z)) return;
        points.push([X, Y - surface, Z]);
        box[0] = Math.min(box[0], X); box[1] = Math.min(box[1], Z);
        box[2] = Math.max(box[2], X); box[3] = Math.max(box[3], Z);
      });
      cover = bedSurface(ground, visit => points.forEach(p => visit(...p, true)), box).pressed;
    }
    return surface + cover(x, z);
  }
  function evaluate(seconds) {
    if (!Number.isFinite(seconds)) throw TypeError('Expected finite seconds');
    const time = clamp(seconds, 0, duration);
    // Subtracting a reverse seek from the duration can miss a named
    // instant by one floating-point step and pick the adjacent phase.
    const t = time === times.side ? lateral : time === times.seat ? seated : time === times.chair ? rise : back ? b - time : a + time;
    let phase;
    cover = null;
    if (t >= rise) {
      const state = standAt(back ? b - t : t - rise);
      phase = state.phase;
    } else {
      transfer(t);
      phase = t >= seated ? 'seated' : t > lateral ? back ? 'lower' : 'push' : t === lateral ? 'lateral' : t > .55 ? 'roll' : 'prepare';
    }
    return { time, phase, pelvis: hip() };
  }
  return { motion, bed, surface, pillow: { ...pillow }, duration, times, evaluate, pressed };
}
