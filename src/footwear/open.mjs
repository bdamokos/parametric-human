import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { X, Y, rigFor, rotation, sides } from '../shared/limb-rig.mjs';
import { motionStates } from '../shared/cloth.mjs';
import { setHeels } from '../shared/heels.mjs';
import { footbeds, footMotion } from '../shared/sole-profile.mjs';
import { acceptsFigureObject, faces } from '../shared/own-geometry.mjs';
import { isAdult } from '../shared/grown.mjs';
import { createBucklePose } from './open-buckle-pose.mjs';
import { bendOf } from './open-bend.mjs';
import { buildOpenShoe } from './open-geometry.mjs';
import { flat, groundOf } from './open-ground.mjs';
import { shortHemSkin } from './open-hem.mjs';
import { contours, measureLast, sampleSkin, skinFit, unit } from './open-last.mjs';
import { baseline, coupling, entering, profile, seated, solveLegs, stepIn, headingOf, openShoes } from './open-motion.mjs';
import { bentBack, mostOf, readStance, setShoe, shoeOn } from './open-stance.mjs';
import { knees, placeTransferLegs } from './open-transfer-posture.mjs';
import { buckleChecks, handBuckle, transferClock } from './open-transfer.mjs';

export { openShoes };

const { smoothstep, lerp } = MathUtils;
const v = () => new Vector3();
const vec = (point, name) => {
  const value = point?.isVector3 ? point.clone() : v().fromArray(point ?? []);
  if (!Number.isFinite(value.lengthSq())) throw new TypeError('Expected a finite ' + name);
  return value;
};
const finite = (value, min, max, name) => {
  if (!Number.isFinite(value) || value < min || value > max) throw new RangeError(name + ' must be in [' + min + ', ' + max + ']');
  return value;
};
const floorAt = value => finite(value, -Infinity, Infinity, 'floorY');
const originOf = (last, leg) => last.ankle.clone().negate().applyQuaternion(leg.foot).add(leg.ankle);
const flatShoe = new Quaternion();
const world = { position: v(), quaternion: new Quaternion(), scale: v() };

// Place a rigid shoe in world metres even when its owner lives in a scaled
// scene. Floor props do not inherit movement of the person between samples.
function place(root, position, quaternion) {
  const parent = root.parent;
  if (parent) {
    parent.updateWorldMatrix(true, false);
    parent.matrixWorld.decompose(world.position, world.quaternion, world.scale);
    root.position.copy(position);
    parent.worldToLocal(root.position);
    root.quaternion.copy(world.quaternion.invert()).multiply(quaternion);
    root.scale.set(1 / world.scale.x, 1 / world.scale.y, 1 / world.scale.z);
  } else {
    root.position.copy(position);
    root.quaternion.copy(quaternion);
    root.scale.setScalar(1);
  }
  root.updateMatrixWorld(true);
}

function footprint(last, q, up) {
  const normal = up.clone().applyQuaternion(q.clone().invert());
  return Math.min(...last.outline.map(p => p.x * normal.x + p.z * normal.z));
}

function supportOf(model, q, entire, up = Y) {
  let low = Infinity;
  const point = v(), local = new Matrix4(), normal = up.clone().applyQuaternion(q.clone().invert());
  model.root.updateMatrixWorld(true);
  const inverse = model.root.matrixWorld.clone().invert();
  model.root.traverse(object => {
    if (!object.isMesh || !entire && !/sole|heel|tread|toplift/i.test(object.name)) return;
    const pos = object.geometry.attributes.position;
    local.multiplyMatrices(inverse, object.matrixWorld);
    for (let i = 0; i < pos.count; i++) {
      point.fromBufferAttribute(pos, i).applyMatrix4(local);
      low = Math.min(low, point.dot(normal));
    }
  });
  return low;
}

function render(shoe, points, { fasten, worn, ankleY, tip = 0, entry = 0, buckle, gravity, bend, cover }) {
  const drawn = shoe.drawn;
  if (!points && drawn && !drawn.live && drawn.fasten === fasten && drawn.worn === worn && drawn.entry === entry &&
      drawn.bed === shoe.bed && drawn.flex === bend?.angle && drawn.buckle === buckle && drawn.gravity.equals(gravity)) return;
  const { model, last, bed, soleHeight, heelHeight } = shoe, { seat } = bed;
  if (shoe.rest?.bed !== bed) {
    const points = last.points.map(p => p.clone().sub(last.joint)
      .applyAxisAngle(X, bed.angle * (1 - smoothstep(p.z, last.ball - .017, last.ball + .016)))
      .add(last.joint).addScaledVector(Y, soleHeight + shoe.restClearance));
    const ankleTop = last.ankle.clone().sub(last.joint).applyAxisAngle(X, bed.angle).y + last.joint.y + soleHeight + .019;
    shoe.rest = { bed, points, ankleTop, fit: contours(points, last, bed.seat, ankleTop) };
  }
  const on = smoothstep(worn, .63, .99);
  const live = points && on ? points.map((p, i) => shoe.rest.points[i].clone().lerp(p, on)) : null;
  const ankleTop = lerp(shoe.rest.ankleTop, (ankleY ?? shoe.rest.ankleTop) + .019, on);
  // During entry let the extra thickness grow from inside the last.
  // An approaching ankle must not pull the empty shoe out of shape.
  if (cover && on < 1) for (const p of cover) p.lerp(shoe.rest.points[last.webIndex], 1 - on);
  const fit = live ? contours(live, last, seat, ankleTop, cover) : shoe.rest.fit;
  const section = fit.section;
  // Open rear straps move around their shoe anchors as the foot approaches.
  // Guide them onto the live heel only as it enters and the strap closes.
  const blendRear = name => (y, width) => {
    const next = fit[name](y, width);
    const slack = entry * (1 - smoothstep(fasten, 0, .13));
    if (!slack || !live) return next;
    const rest = shoe.rest.fit[name](y, width);
    return { ...next, contour: u => next.contour(u).lerp(rest.contour(u), slack) };
  };
  const rear = blendRear('rear'), ankle = blendRear('ankle');
  // During entry the thong must also clear the arriving forefoot before
  // the fitted contour has finished blending into the live one.
  const arriving = shoe.style === 'flip_flop' && entry && points
    ? contours(points, last, seat, (ankleY ?? shoe.rest.ankleTop) + .019)
    : null;
  const clearance = arriving?.section;
  const { toeSlot, toePath } = points ? arriving ?? fit : {};
  const toe = live?.[last.webIndex];
  const web = toe ? {
    x: last.toePost.x + toe.x - last.points[last.webIndex].x,
    z: last.toePost.z + toe.z - last.points[last.webIndex].z,
  } : undefined;
  const toeEnd = live ? Math.max(...live.filter(p => p.y < soleHeight + .039 * last.scale).map(p => p.z)) : last.length;
  model.update({ soleHeight, heelHeight, seat, bend, section, clearance, rear, ankle, web, webHeight: fit.webHeight, toeSlot, toePath, fasten, worn, tip, toeEnd, entry, buckle, gravity });
  shoe.drawn = { live: Boolean(points), fasten, worn, bed, entry, flex: bend?.angle, buckle, gravity };
}

function renderFitted(frame, points, ankle, gravity) {
  const { shoe, origin, q, fasten, contact, bend } = frame, inverse = q.clone().invert();
  // Uppers are fitted to the foot as it would be in a straight shoe.
  const straight = (points, fore) => points.map((point, i) => {
    const p = point.clone().sub(origin).applyQuaternion(inverse);
    return bend && fore[i] ? bend.off(p) : p;
  });
  const worn = frame.conformity ?? contact;
  const local = worn > .63 ? straight(points, shoe.last.fore) : null;
  const cover = local && shoe.last.cover && straight(sampleSkin(shoe.last.cover), shoe.last.cover.fore);
  const ankleY = ankle.clone().sub(origin).applyQuaternion(inverse).y;
  render(shoe, local, { fasten, worn, ankleY, cover, tip: frame.tip, entry: frame.entry,
    buckle: frame.prop?.buckle, bend, gravity });
}

const down = new Vector3(0, -1, 0);
function worldContact(root, contact) {
  return {
    point: root.localToWorld(contact.point.clone()),
    normal: contact.normal.clone().transformDirection(root.matrixWorld),
    along: contact.along.clone().transformDirection(root.matrixWorld),
    width: contact.width,
  };
}
function blendContact(from, to, weight) {
  return {
    point: from.point.clone().lerp(to.point, weight),
    normal: from.normal.clone().lerp(to.normal, weight).normalize(),
    along: from.along.clone().lerp(to.along, weight).normalize(),
    width: lerp(from.width, to.width, weight),
  };
}

// Bend the sole at the ball by an angle, and hand the bend on for everything above it.
function bendSole({ last, bed: { seat }, model, soleHeight, heelHeight }, angle) {
  const bend = bendOf(last, seat, angle);
  model.updateSole({ seat, bend, soleHeight, heelHeight });
  return bend;
}

const toeGap = .00035;
// How far straight up a point of the skin has to go, or may come down if that is negative, to lie on the insole. The
// insole slopes with the shoe behind the bend and less and less from there on.
function climb({ shoe: { bed: { seat } }, origin, q, bend }, inside) {
  const toShoe = q.clone().invert(), p = v(), up = Y.clone().applyQuaternion(q).y, ahead = v().set(0, 0, 1).applyQuaternion(q).y;
  return skin => {
    p.copy(skin).sub(origin).applyQuaternion(toShoe);
    bend?.off(p);
    if (inside && !inside(p.x, p.z)) return -Infinity;
    const turn = bend?.turn(p.z) ?? 0;
    return (toeGap + seat(p.z) - p.y) / Math.max(.3, up * Math.cos(turn) - ahead * Math.sin(turn));
  };
}
function bedHeight({ shoe: { bed: { seat } }, origin, q, bend }) {
  const toShoe = q.clone().invert(), p = v();
  return skin => {
    p.copy(skin).sub(origin).applyQuaternion(toShoe);
    bend?.off(p);
    return p.y - seat(p.z);
  };
}
function supportedBed({ shoe, origin, q, bend }, previous) {
  const { seat } = shoe.bed, flex = bend?.angle;
  if (previous?.profile === shoe.bed && previous.flex === flex && previous.origin.equals(origin) && previous.q.equals(q)) return previous;
  const { cut, start, end } = shoe.model.plan;
  const inverse = q.clone().invert(), up = Y.clone().applyQuaternion(inverse), local = v(), spot = v();
  const lowest = seat(shoe.last.ball) + toeGap, tip = v().set(0, seat(end), end);
  bend?.on(tip);
  const highest = Math.max(seat(start), tip.y) + toeGap;
  function inside(x, z) {
    if (z < start || z > end) return false;
    const { x: centre, r } = cut(z);
    return Math.abs(x - centre) <= r;
  }
  return {
    profile: shoe.bed, origin, q, flex,
    // Available travel at the tips in millimetres. A thong holds the
    // web close to the sole, and the toes slide up on either side of it.
    toeRoom: { flip_flop: 22, slipper: 7, mule: 4, mary_jane: 4, slingback: 4 }[shoe.style],
    height(x, z) {
      if (up.y < .3) return -Infinity;
      local.set(x - origin.x, 0, z - origin.z).applyQuaternion(inverse);
      // Intersect a world vertical with the shoe's sloping or bent bed.
      let rise = (seat(local.z) + toeGap - local.y) / up.y;
      const at = rise => {
        spot.copy(local).addScaledVector(up, rise);
        return bend?.off(spot) ?? spot;
      };
      if (bend || Math.abs(up.z) > 1e-6) {
        let low = (lowest - local.y) / up.y, high = (highest - local.y) / up.y;
        for (let i = 0; i < 14; i++) {
          rise = (low + high) / 2;
          const { y, z } = at(rise);
          if (y < seat(MathUtils.clamp(z, start, end)) + toeGap) low = rise;
          else high = rise;
        }
      }
      const { x: aside, z: ahead } = at(rise);
      return inside(aside, ahead) ? origin.y + rise : -Infinity;
    },
    climb: climb({ shoe, origin, q, bend }, inside),
  };
}
function heelGap(shoe, position, q, skin) {
  const p = v(), inverse = q.clone().invert();
  let gap = Infinity;
  for (const point of skin) {
    p.copy(point).sub(position).applyQuaternion(inverse);
    if (p.z < shoe.last.length * .22) gap = Math.min(gap, p.y - shoe.bed.seat(p.z));
  }
  return Number.isFinite(gap) ? gap : 0;
}

// A deterministic controller. Each sample starts from the caller's current
// base pose, even for repeated and out-of-order animation samples.
export function createFootwear(figure, { parent = figure?.root?.parent ?? figure?.root, floorY = 0 } = {}) {
  if (!figure?.skeleton || !isAdult(figure) || figure.disposed) throw new TypeError('Footwear needs an assembled adult');
  floorAt(floorY);
  if (!parent?.isObject3D) throw new TypeError('Expected a footwear parent Object3D');
  if (!acceptsFigureObject(figure, parent)) throw new RangeError('Footwear cannot be attached to another figure');
  figure.root.updateWorldMatrix(true, true);
  const rig = rigFor(figure.skeleton), owned = new Map(), worn = {}, landed = {};
  const lasts = Object.fromEntries(sides.map(side => [side, measureLast(figure, side, rig.scale)]));
  const skin = skinFit(figure, lasts), transfers = new WeakMap();
  const downWorld = (figure.gravity ?? down).clone().normalize();
  const gravityIn = q => downWorld.clone().applyQuaternion(q.clone().invert());
  const joints = [rig.pelvis.b, ...sides.flatMap(side => ['hip', 'knee', 'foot', 'toe'].flatMap(link => {
    const { b, half } = rig[side][link];
    return half ? [b, half] : [b];
  }))];
  const cloth = figure.atLeast('cloth', 'woven') && motionStates.get(figure);
  let original, applied, operator, hems, settledSeat, clothMoved, barefoot, disposed = false;

  function ready() {
    if (disposed || figure.disposed) throw new Error('Footwear is disposed');
  }
  function restore() {
    if (applied && joints.every((b, i) => b.position.equals(applied[i][0]) && b.quaternion.equals(applied[i][1]))) {
      joints.forEach((b, i) => {
        b.position.copy(original[i][0]);
        b.quaternion.copy(original[i][1]);
      });
    }
    applied = undefined;
    figure.root.updateWorldMatrix(true, true);
  }
  const snapshot = () => joints.map(b => [b.position.clone(), b.quaternion.clone()]);
  function forgetBed(side) {
    const beds = footbeds.get(figure);
    if (beds?.owner !== owned) return;
    if (side) footbeds.set(figure, { ...beds, [side]: undefined });
    else footbeds.delete(figure);
  }
  // A walk that is planned from here on follows the shoes on the feet.
  function tellHeels() {
    barefoot?.();
    const [left, right] = sides.map(side => worn[side]?.heelHeight ?? 0);
    barefoot = left || right ? setHeels(figure.skeleton, { left, right }) : undefined;
  }
  function get(handle) {
    ready();
    const shoe = owned.get(handle);
    if (!shoe) throw new RangeError('This shoe belongs to another controller or has been removed');
    return shoe;
  }

  function height(shoe, { soleHeight = shoe.soleHeight, heelHeight = shoe.heelHeight } = {}) {
    finite(soleHeight, .002, .070, 'soleHeight');
    finite(heelHeight, 0, Math.min(.10, .58 * (shoe.last.ball - shoe.last.heelContact)), 'heelHeight');
    if (shoe.bed && shoe.soleHeight === soleHeight && shoe.heelHeight === heelHeight) return;
    Object.assign(shoe, { soleHeight, heelHeight, bed: profile(shoe.last, { soleHeight, heelHeight }) });
    const target = seated(shoe.last, shoe.bed, v(), flatShoe, 0, 0, 1);
    // The rest shape reserves the same space as the live forefoot. Imported
    // feet with some toe spring may settle on the ball before the toes.
    const delta = target.ankle.clone().sub(shoe.last.ankle.clone().applyQuaternion(target.foot));
    shoe.restClearance = Math.max(0, ...shoe.last.points.filter(p => p.y < .038).map(p => {
      const q = p.clone().applyQuaternion(target.foot).add(delta);
      return shoe.bed.seat(q.z) - q.y;
    })) * .36;
  }

  function makeShoe(style, side, { colors, soleHeight, heelHeight, upperOpacity = 1 } = {}) {
    ready();
    if (!acceptsFigureObject(figure, parent)) throw new RangeError('Footwear cannot be attached to another figure');
    if (!Object.hasOwn(openShoes, style)) throw new RangeError('Unknown open footwear style ' + style);
    if (!sides.includes(side)) throw new RangeError('Expected left or right');
    finite(upperOpacity, .12, 1, 'upperOpacity');
    const last = lasts[side], pattern = openShoes[style];
    const dimensions = { soleHeight: soleHeight ?? pattern.soleHeight, heelHeight: heelHeight ?? pattern.heelHeight };
    const shoe = { last, pattern, style, fasten: 1 };
    height(shoe, dimensions);
    shoe.model = buildOpenShoe(style, last, colors);
    if (upperOpacity < 1) shoe.model.root.traverse(object => {
      if (object.material?.name !== 'Upper') return;
      object.material.opacity = upperOpacity;
      object.material.transparent = true;
      object.material.depthWrite = false;
    });
    const handle = Object.freeze({ style, side, root: shoe.model.root });
    owned.set(handle, shoe);
    try {
      parent.add(handle.root);
      setDown(handle);
      return handle;
    } catch (error) {
      remove(handle);
      throw error;
    }
  }

  function setDown(handle, { position, yaw, rotation: turn, floorY: floor = floorY, fasten = 0 } = {}) {
    const shoe = get(handle), { side } = shoe.last;
    floorAt(floor);
    finite(fasten, 0, 1, 'fasten');
    if (turn != null && (!turn.isQuaternion || !Number.isFinite(turn.lengthSq()) || turn.lengthSq() < 1e-10))
      throw new TypeError('rotation must be a nonzero Quaternion');
    if (yaw != null) finite(yaw, -Infinity, Infinity, 'yaw');
    const leg = baseline(rig).legs[side];
    const at = position == null ? originOf(shoe.last, leg) : vec(position, 'shoe position');
    const flat = yaw == null ? leg.heading : rotation(Y, yaw);
    const q = turn ? turn.clone().normalize() : flat.clone();
    if (worn[side] === shoe) {
      delete worn[side];
      delete landed[side];
      forgetBed(side);
      tellHeels();
    }
    shoe.prop = { at, q, flat, floor, fasten };
    drawProp(shoe, shoe.prop);
    return handle;
  }

  function drawProp(shoe, { at, q, floor, fasten, entry = 0, buckle }) {
    render(shoe, null, { fasten, worn: 0, entry, buckle, gravity: gravityIn(q) });
    const low = supportOf(shoe.model, q, false);
    const tipped = Y.clone().applyQuaternion(q).y < .9999;
    const whole = tipped ? supportOf(shoe.model, q, true) : low;
    const position = at.clone();
    position.y = floor - (Number.isFinite(whole) ? whole : footprint(shoe.last, q, Y));
    place(shoe.model.root, position, q);
    return position;
  }

  function wear(handle, { fasten = 1 } = {}) {
    const shoe = get(handle);
    finite(fasten, 0, 1, 'fasten');
    const previous = worn[handle.side];
    if (previous && previous !== shoe) throw new Error('Set the current shoe down before wearing another shoe');
    delete landed[handle.side];
    worn[handle.side] = shoe;
    shoe.fasten = fasten;
    tellHeels();
    return handle;
  }
  function adjust(handle, { soleHeight, heelHeight, fasten } = {}) {
    const shoe = get(handle);
    if (fasten != null) finite(fasten, 0, 1, 'fasten');
    const bed = shoe.bed;
    height(shoe, { soleHeight, heelHeight });
    if (bed !== shoe.bed && worn[handle.side] === shoe) {
      forgetBed(handle.side);
      tellHeels();
    }
    if (fasten != null) {
      shoe.fasten = fasten;
      shoe.prop.fasten = fasten;
    }
    if (worn[handle.side] !== shoe) drawProp(shoe, shoe.prop);
  }

  function planTransfer(handle, { action = 'don', duration = handBuckle(handle?.style) ? 6.4 : 2.8, seatHeight } = {}) {
    const shoe = get(handle), { last, prop } = shoe, { side } = handle;
    finite(duration, .25, 30, 'duration');
    if (action !== 'don' && action !== 'doff') throw new RangeError('Expected don or doff');
    if (seatHeight !== undefined) {
      if (!handBuckle(shoe.style)) throw new RangeError('seatHeight is available for buckled styles');
      const [low, high] = [.20, .74].map(share => share * rig.legLength);
      if (!(seatHeight >= low && seatHeight <= high)) throw new RangeError(`Choose a seatHeight from ${Math.ceil(100 * low) / 100} to ${Math.floor(100 * high) / 100} m for this person, or leave it out to put the shoe on kneeling`);
    }
    const on = worn[side];
    if (action === 'don' && on) throw new Error('Set down the shoe before starting to don');
    if (action === 'doff' && on !== shoe) throw new Error('Wear the shoe before starting to doff');
    if (action === 'doff') update();
    const stepOff = action === 'doff' && {
      at: handle.root.getWorldPosition(v()),
      flat: headingOf(handle.root.getWorldQuaternion(new Quaternion())),
      floor: landed[side]?.floor ?? floorY, fasten: shoe.fasten,
    };
    restore();
    const target = stepOff ? { ...stepOff, q: stepOff.flat } : prop;
    const manual = handBuckle(shoe.style) && (action === 'don' || target.fasten > 0);
    const tipped = Y.clone().applyQuaternion(target.q).y < Math.cos(.09);
    if (manual && action === 'don' && (tipped || target.fasten > 0)) throw new Error('Set the buckled shoe down upright with the strap open before putting it on');
    if ((manual || seatHeight !== undefined) && !operator) {
      operator = createBucklePose(figure);
      joints.push(...operator.joints.filter(joint => !joints.includes(joint)));
    }
    if ((manual || seatHeight !== undefined) && hems === undefined) hems = shortHemSkin(figure);
    const source = baseline(rig).legs[side];
    const landing = landed[side];
    if (action === 'don' && landing?.ankle && landing.entry === figure.entry) source.ankle.copy(landing.ankle);
    const plan = Object.freeze({ action, side, duration, ...(seatHeight !== undefined && { seatHeight }) });
    const right = tipped && action === 'don' ? .34 : 0;
    const flat = tipped ? target.flat : headingOf(target.q);
    const outward = side === 'left' ? 1 : -1;
    const away = X.clone().applyQuaternion(flat).multiplyScalar(outward);
    const at = target.at.clone(), nudge = away.clone().multiplyScalar(.034 * last.scale);
    const clearBehind = shoe.style === 'sandal' ? 1.27 : 1.08;
    const end = stepOff && last.ankle.clone().add(new Vector3(0, 0, -clearBehind * last.length)).applyQuaternion(flat).add(at);
    const rim = last.outline.filter(p => Math.abs(p.z - .23 * last.length) < .029 * last.scale);
    const edge = Math.min(...rim.map(p => outward * p.x));
    const touch = new Vector3(Number.isFinite(edge) ? edge * outward - .005 * outward : 0, shoe.bed.seat(.23 * last.length) * .54, .23 * last.length);
    const seatAnchor = last.ankle.clone().applyQuaternion(flat).add(at);
    const posture = { foot: side, style: shoe.style, floorY: target.floor, seatHeight, seatAnchor };
    transfers.set(plan, { shoe, plan, source, at, nudge, touch, end, right, manual, posture, q: target.q, flat,
      floor: target.floor, fasten: target.fasten });
    return plan;
  }

  function transferAt(data, time) {
    const { shoe, source, at, nudge, touch, end, right, manual, plan, q, flat, floor, fasten } = data;
    const on = plan.action === 'don', length = shoe.last.length;
    const { travel: u, fasten: strap, buckle } = transferClock(unit(time / plan.duration), on, manual, fasten, shoe.style);
    const press = right ? smoothstep(u, .10, .28) : 0;
    const position = at.clone().addScaledVector(nudge, press);
    const turn = q.clone().slerp(flat, press);
    const progress = unit(on ? (u - right) / (1 - right) : 1 - u);
    const step = stepIn(progress, length, shoe.style);
    const entry = smoothstep(progress, .04, .27) * (1 - smoothstep(progress, .74, .94));
    const prop = { at: position, q: turn, floor, fasten: strap, entry, buckle: buckle?.controls };
    const origin = drawProp(shoe, prop);
    const tgt = entering(shoe.last, shoe.bed, origin, flat, step);
    const start = smoothstep(u, 0, on && right ? .10 : .23);
    let phase = on ? step.phase : ({ seated: 'seated', 'lower-heel': 'raise-heel', thread: 'withdraw', point: 'clear-vamp', lift: 'step-away', approach: 'barefoot' })[step.phase];
    if (right && u < right) {
      const contactPoint = touch.clone().applyQuaternion(turn).add(origin);
      const turnTowardShoe = rotation(Y, shoe.last.side === 'left' ? .61 : -.61);
      const point = flat.clone().multiply(turnTowardShoe).multiply(rotation(X, .14));
      const toeOffset = shoe.last.toeTip.clone().sub(shoe.last.ankle).applyQuaternion(point);
      const pressIn = smoothstep(u, 0, .10), pullBack = smoothstep(u, .28, right);
      const weight = pressIn * (1 - pullBack);
      tgt.ankle.copy(source.ankle).lerp(contactPoint.sub(toeOffset), weight);
      tgt.foot.copy(source.foot).slerp(point, weight);
      tgt.toe.copy(source.toe).slerp(point, weight);
      tgt.heading.copy(source.heading).slerp(flat, weight);
      tgt.support = 1 - weight;
      tgt.plantarflexion = tgt.mtp = .14 * weight;
      phase = u < .10 ? 'reach-shoe' : 'right-shoe';
    } else if (on) {
      const approach = right ? smoothstep(u, right, right + .18) : start;
      tgt.ankle.lerp(source.ankle, 1 - approach);
      tgt.foot.slerp(source.foot, 1 - approach);
      tgt.toe.slerp(source.toe, 1 - approach);
      tgt.heading.slerp(source.heading, 1 - approach);
      tgt.support = lerp(1, tgt.support, approach);
      tgt.plantarflexion *= approach;
      tgt.mtp *= approach;
    } else {
      const landing = smoothstep(u, .80, 1);
      tgt.ankle.lerp(end, landing);
      tgt.foot.slerp(source.foot, landing);
      tgt.toe.slerp(source.toe, landing);
      tgt.heading.slerp(source.heading, landing);
      tgt.support = lerp(tgt.support, 1, landing);
      tgt.plantarflexion *= 1 - landing;
      tgt.mtp *= 1 - landing;
    }
    const contact = on ? smoothstep(u, right + .54 * (1 - right), right + .82 * (1 - right)) : 1 - smoothstep(u, .16, .46);
    const thong = shoe.style === 'flip_flop';
    const conformity = thong ? contact : Math.max(contact, smoothstep(progress, .40, .65));
    const operation = buckle?.phase === 'stand-up' && plan.seatHeight !== undefined ? 'retract-hands' : buckle?.phase;
    return { tgt, prop, contact, conformity, entry, phase: operation ?? phase, buckle, shoe, origin, q: turn };
  }

  function finishTransfer(plan) {
    const data = transfers.get(plan);
    if (!data) throw new RangeError('Expected a transfer planned by this controller');
    const handle = [...owned].find(([, shoe]) => shoe === data.shoe)?.[0];
    if (!handle) throw new Error('The transfer shoe was removed');
    const state = update({ transfer: plan, time: plan.duration });
    const end = { entry: figure.entry, floor: data.floor };
    if (plan.action === 'don') {
      end.at = handle.root.getWorldPosition(v());
      end.q = handle.root.getWorldQuaternion(new Quaternion());
      wear(handle);
    } else {
      end.ankle = state.feet[plan.side].ankle.clone();
      setDown(handle, { position: data.at, rotation: data.flat, floorY: data.floor });
    }
    landed[plan.side] = end;
    settledSeat = plan.seatHeight === undefined ? undefined : { entry: figure.entry, posture: data.posture };
    return state;
  }

  function update({ walk, transfer, time = 0, floorY: floor = floorY, coupling: tracking = 1 } = {}) {
    ready();
    floorAt(floor);
    finite(tracking, 0, 1, 'coupling');
    finite(time, -Infinity, Infinity, 'time');
    const data = transfer && transfers.get(transfer);
    if (transfer && (!data || ![...owned.values()].includes(data.shoe) || walk)) throw new RangeError('Expected an active transfer and a standing pose');
    if (walk || settledSeat?.entry !== figure.entry) settledSeat = undefined;
    const input = { walk, time, floor, tracking };
    if (data?.manual) checkBuckle(data, input);
    const state = sample(input, data);
    if (state.buckle?.gripping && !state.buckle.reached) refuseBuckle(input, data, state.buckle);
    followClothes(Boolean(state.buckle || state.seat));
    return state;
  }

  function followClothes(active) {
    if (!cloth || (!active && !clothMoved)) return;
    cloth.quietly(() => cloth.follow(cloth.level()));
    // The cloth solver also drives joint helpers. Include them in the
    // applied pose so an out-of-order sample can restore the same base.
    if (applied) applied = snapshot();
    clothMoved = active;
  }

  function refuseBuckle(input, { source, posture, plan }, buckle) {
    const state = sample(input);
    followClothes(Boolean(state.seat));
    const ahead = posture.seatAnchor.clone().sub(source.ankle).setY(0).length();
    const miss = buckle && ` They stop ${Math.ceil(100 * Math.max(buckle.stabilizeError, buckle.pinchError))} cm short.`;
    const far = plan.action === 'don' && (!miss || ahead >= .35 * rig.legLength);
    throw new RangeError('Both hands need to reach the buckle and strap.' + (miss ?? '') + (far ? ` Set the shoe down closer to the foot: it is ${Math.round(100 * ahead)} cm away`
      : posture.seatHeight === undefined ? ' Give a seatHeight, to sit down for it' : ' Use a lower seatHeight'));
  }

  function checkBuckle(data, input) {
    const { entry, root } = figure, { bed } = data.shoe;
    const rear = worn[data.plan.side === 'left' ? 'right' : 'left'];
    root.updateWorldMatrix(true, false);
    const checked = data.checked;
    if (checked && checked.entry === entry && checked.bed === bed && checked.rear === rear &&
        checked.rearBed === rear?.bed && checked.floor === input.floor &&
        checked.world.equals(root.matrixWorld)) return;
    const run = data.posture.seatAnchor.clone().sub(data.source.ankle).setY(0).length();
    if (run > .65 * rig.legLength) refuseBuckle(input, data);
    for (const time of buckleChecks(data.plan)) {
      const { buckle } = sample({ ...input, time }, data);
      if (!buckle?.reached) refuseBuckle(input, data, buckle);
    }
    data.checked = { entry, bed, rear, rearBed: rear?.bed, floor: input.floor, world: root.matrixWorld.clone() };
  }

  function sample({ walk, time, floor, tracking }, data) {
    restore();
    const posture = data ? data.posture : settledSeat?.posture;
    // Measure the seat against the base clothes. A wrinkle from a previously
    // sampled frame must not change the height of the sitter.
    if (posture?.seatHeight !== undefined) followClothes(false);
    original = snapshot();
    const base = baseline(rig), targets = {}, frames = {}, fits = {}, grounds = {};
    const shift = v(), active = data && transferAt(data, time);
    for (const side of sides) if (walk || landed[side]?.entry !== figure.entry) delete landed[side];
    // Walks and transfers know what their feet do. Any other pose is read.
    const stance = !walk && !data && !posture && !landed.left && !landed.right ? readStance(rig, base, lasts, floor, figure.entry?.seat) : undefined;
    if (stance) {
      base.still = stance.still;
      for (const side of sides) base.legs[side].bent = stance[side].bent;
    }
    for (const side of sides) {
      const last = lasts[side], leg = base.legs[side], gait = walk?.feet?.[side], planted = gait?.planted ?? true;
      const landing = landed[side];
      const moving = active?.shoe.last.side === side, shoe = moving ? active.shoe : worn[side];
      const ground = grounds[side] = (!moving && groundOf(gait, leg.ankle, rig[side].sole)) || flat(moving ? active.prop.floor : landing?.floor ?? floor, planted);
      const own = stance?.[side], support = own?.planted ?? Number(planted);
      let target = { ...leg, support, plantarflexion: 0, mtp: 0 }, frame;
      if (moving) {
        target = active.tgt;
        frame = { ...active, fasten: active.prop.fasten };
        const other = base.legs[side === 'left' ? 'right' : 'left'];
        shift.copy(other.ankle).sub(leg.ankle).multiplyScalar(.34 * (1 - target.support));
        shift.y = -.035 * last.scale * (1 - target.support);
      } else if (shoe) {
        const { tip, slide } = coupling(shoe.pattern, gait, shoe.fasten, tracking);
        const { q, flex } = own ? shoeOn(leg, own, shoe)
          : { q: landing?.q?.clone() ?? leg.foot.clone().multiply(rotation(X, -tip)), flex: landing ? 0 : MathUtils.clamp(bentBack(leg) - tip, 0, mostOf(shoe)) };
        // Track the metatarsal head. The shoe can lift off at the heel
        // without walking out from under the ball or dragging its toe.
        const origin = landing?.at?.clone() ?? originOf(last, leg);
        const pivot = last.joint.clone();
        if (!landing?.at) origin.add(pivot.clone().applyQuaternion(leg.foot)).sub(pivot.applyQuaternion(q));
        // The sole bends at the ball as far as the toes do, and stays flat on the floor in front of it. As the heel goes
        // up the ball rolls over the thickness of the sole, not over the skin.
        const bend = bendSole(shoe, flex);
        origin.addScaledVector(v().set(0, 0, 1).applyQuaternion(leg.heading), -shoe.bed.seat(last.ball) * Math.sin(flex));
        const low = supportOf(shoe.model, q, own?.planted < 1, ground.up), bottom = Number.isFinite(low) ? low : footprint(last, q, ground.up);
        origin.y -= ground.down(origin, bottom);
        if (own) {
          setShoe(origin, seated(last, shoe.bed, origin, q, 0, 0, 1, flex).ankle, leg, own, rig[side].b);
          origin.y -= ground.down(origin, bottom, 0);
        }
        target = seated(last, shoe.bed, origin, q, tip, slide, support, flex);
        frame = { shoe, origin, q, contact: 1, fasten: shoe.fasten, tip, bend };
      } else if (landing?.ankle) target.ankle = landing.ankle.clone();
      targets[side] = target;
      frames[side] = frame;
      fits[side] = (frame?.contact ?? 0) * (shoe?.pattern.grip ?? 0);
    }
    const manual = active?.buckle;
    let seat;
    if (manual?.weight || posture?.seatHeight !== undefined) {
      const { foot } = posture, rear = foot === 'left' ? 'right' : 'left';
      if (frames[rear]) frames[rear].transferPosture = true;
      const result = placeTransferLegs(rig, { ...posture, base, targets, shift, weight: manual?.weight ?? 0,
        rearLast: lasts[rear], rearFrame: frames[rear], supportOf, bendSole });
      seat = result?.seat;
    }
    const tension = Object.fromEntries(sides.map(side => [
      side, unit((targets[side].plantarflexion + Math.max(0, -(walk?.feet?.[side]?.pitch ?? 0)) * .39) / .70),
    ]));
    // Feet that give way bend their own skin.
    skin.apply(fits, tension, Object.fromEntries(sides.map(side => [side, footMotion.has(figure) ? 0 : frames[side]?.bend?.angle ?? 0])));
    solveLegs(rig, base, targets, shift);
    const previousBeds = footbeds.get(figure);
    const beds = { owner: owned, entry: figure.entry };
    for (const side of sides) {
      const frame = frames[side];
      if (frame?.contact === 1 && !frame.phase) beds[side] = supportedBed(frame, previousBeds?.[side]);
    }
    const refit = footMotion.get(figure);
    let refitted;
    if (beds.left || beds.right) {
      const current = previousBeds?.owner === owned && previousBeds.entry === beds.entry &&
        previousBeds.left === beds.left && previousBeds.right === beds.right ? previousBeds : beds;
      // Toe updates can happen between footwear samples. Refit the uppers to the
      // live skin without moving the shoe, heel or leg again.
      current.follow = supports => {
        for (const side of sides) {
          const frame = frames[side];
          if (!supports[side] || frame.shoe !== worn[side]) continue;
          renderFitted(frame, sampleSkin(lasts[side]), rig[side].foot.b.getWorldPosition(v()), gravityIn(frame.q));
        }
      };
      footbeds.set(figure, current);
      refitted = refit?.();
    } else if (footbeds.get(figure)?.owner === owned) {
      footbeds.delete(figure);
      refit?.();
    }
    // Align the skin on the insole using the skinned surface, including the
    // calf-weighted part of the heel. The same check keeps bare toes clear.
    for (let pass = 0; pass < 3; pass++) {
      let moved = false;
      for (const side of sides) {
        const target = targets[side], frame = frames[side], last = lasts[side];
        const points = sampleSkin(last);
        const least = Math.min(...points.map(grounds[side].over));
        if (frame?.transferPosture) {
          const height = bedHeight(frame);
          const gap = Math.min(...points.map(height));
          const up = Y.clone().applyQuaternion(frame.q);
          const correction = up.multiplyScalar((toeGap - gap) * frame.contact);
          correction.y = Math.max(correction.y, -least);
          if (correction.lengthSq() > .00003 ** 2) {
            target.ankle.add(correction);
            moved = true;
          }
          continue;
        }
        let lift = Math.max(0, -least) - (frame ? 0 : Math.max(0, least) * target.support);
        // A shoe on a foot that carries nobody hangs from the foot, and one under a knee is where the shin takes it.
        if (frame?.contact > 0 && !(stance?.[side].planted < 1)) {
          const need = Math.max(...points.map(refitted && beds[side] ? beds[side].climb : climb(frame)));
          lift = Math.max(lift, need * frame.contact);
          if (!frame.phase && need < 0 && least > -need) lift = need;
        }
        if (Math.abs(lift) > .00003) {
          target.ankle.y += lift;
          moved = true;
        }
      }
      if (!moved) break;
      solveLegs(rig, base, targets, shift);
      if (refitted) refit();
    }
    if (seat) operator.sit();
    if (!manual?.weight) figure.followJoints?.();
    const feet = {};
    const present = new Set();
    let buckle;
    for (const side of sides) {
      const target = targets[side], frame = frames[side], last = lasts[side];
      const points = sampleSkin(last);
      let gap = 0;
      if (frame) {
        const { shoe, origin, q } = frame;
        renderFitted(frame, points, target.ankle, gravityIn(q));
        place(shoe.model.root, origin, q);
        if (frame.buckle?.weight) {
          const { stabilize, pinch, pin } = shoe.model.contact();
          const grasp = frame.buckle.latch ? blendContact(pinch, pin, frame.buckle.latch) : pinch;
          const pose = operator.reach({
            stabilize: worldContact(shoe.model.root, stabilize),
            pinch: worldContact(shoe.model.root, grasp),
            style: shoe.style, foot: side, weight: frame.buckle.weight, grip: frame.buckle.grip, floorY: frame.prop.floor,
            seated: Boolean(seat), chair: seat ? posture.seatHeight / rig.legLength : 0, depart: frame.buckle.depart, lift: frame.buckle.lift, pin: frame.buckle.controls.pin,
          });
          buckle = { ...pose, gripping: frame.buckle.grip === 1 };
        }
        gap = heelGap(shoe, origin, q, points);
        present.add(shoe);
      }
      feet[side] = { ankle: target.ankle, knee: target.knee, plantarflexion: target.plantarflexion, mtp: target.mtp,
        achillesTension: tension[side], heelGap: gap, load: target.support,
        shoeFloor: frame ? frame.origin.y + supportOf(frame.shoe.model, frame.q, !!frame.phase && Y.clone().applyQuaternion(frame.q).y < .9999) : null,
        skinFloor: Math.min(...points.map(p => p.y)) };
    }
    for (const shoe of owned.values()) if (!present.has(shoe)) drawProp(shoe, shoe.prop);
    if (manual?.weight) figure.followJoints?.();
    // On a chair the thighs slope down, and the hems stay over the skin that the clothes keep.
    hems?.(seat ? knees(posture.seatHeight / rig.legLength) < .5 : (manual?.weight ?? 0) > .05);
    applied = snapshot();
    return { feet, phase: active?.phase, pelvis: rig.pelvis.b.getWorldPosition(v()), ...(buckle && { buckle }), ...(seat && { seat }) };
  }

  function remove(handle) {
    const shoe = get(handle);
    if (worn[handle.side] === shoe) {
      delete worn[handle.side];
      delete landed[handle.side];
      forgetBed(handle.side);
      tellHeels();
    }
    shoe.model.root.removeFromParent();
    shoe.model.dispose();
    owned.delete(handle);
  }
  function dispose() {
    if (disposed) return;
    if (!figure.disposed) {
      restore();
      hems?.(false);
      followClothes(false);
    }
    forgetBed();
    barefoot?.();
    skin.dispose();
    if (!figure.disposed) faces.get(figure)?.();
    for (const { model } of owned.values()) {
      model.root.removeFromParent();
      model.dispose();
    }
    owned.clear();
    disposed = true;
  }
  return { makeShoe, wear, setDown, adjust, planTransfer, finishTransfer, update, remove, dispose };
}
