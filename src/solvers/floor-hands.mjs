// Hands of somebody on the floor. In every stance a hand finds its place once:
// flat on the floor, on a thigh, or at a point in front. What it finds is kept
// in the space of what carries it, so a hand that stays never slides there.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { restingHand } from '../shared/hand-contact.mjs';
import { handModel } from '../shared/hand-model.mjs';
import { armChain, carryShoulder, freeHand, freeWrist, nearThigh, restHand } from '../shared/lap-hands.mjs';
import { clothedBody } from '../shared/seat-contact.mjs';
import { carryArm, setWorld } from './locomotion-rig.mjs';
import { solveHandChain } from './hand-ik.mjs';
import { V, mix } from './floor-body.mjs';

const at = b => new Vector3().setFromMatrixPosition(b.matrixWorld);
const DOWN = V(0, -1, 0), basis = new Matrix4();
// The turn of a hand by where its fingers point and its palm faces.
const turnOf = (along, normal) => {
  const y = along.clone().normalize(), z = normal.clone().projectOnPlane(y).normalize();
  return new Quaternion().setFromRotationMatrix(basis.makeBasis(V().crossVectors(y, z), y, z));
};
const fingersOf = turn => V(0, 1, 0).applyQuaternion(turn), palmOf = turn => V(0, 0, 1).applyQuaternion(turn);
const smooth = v => { const u = Math.min(1, Math.max(0, v)); return u * u * (3 - 2 * u); };
const floor = new Matrix4(), one = V(1, 1, 1);
// Half the width and the depth of a dressed trunk and the arm beside it, in leg lengths.
const WAIST = [.26, .2];

// `lap` knows about cloth that will have fallen by the time a hand lies on it: what
// a hand on a thigh feels for before that, and how far its skin has to go up then.
export function createFloorHands(body, lap = { feel: () => clothedBody(body.skeleton, 0) }) {
  const { skeleton, rig, L, k, names, point } = body;
  const models = Object.fromEntries(Object.entries(names).map(([hand, name]) => [hand, handModel(skeleton, name[0])]));
  const relaxed = Object.fromEntries(Object.entries(models).map(([hand, model]) => [hand, restingHand(model)]));
  // The arms as they hang clear of the clothes on somebody who stands.
  const stood = Object.fromEntries(Object.entries(names).map(([hand, name]) => [hand, skeleton.bones.filter(b => RegExp(`^(clavicle|scapula|upperarm|lowerarm|hand).*_${name[0]}$`).test(b.name)).map(bone => ({ bone, quaternion: bone.quaternion.clone(), position: bone.position.clone() }))]));
  // What a hold moves with.
  const carriers = { floor: () => floor.compose(body.origin, body.facing, one), near: () => rig[names.near].hip.b.matrixWorld, far: () => rig[names.far].hip.b.matrixWorld, chest: () => rig.spine.at(-1).b.matrixWorld };

  function read(hand, on) {
    const own = rig[names[hand]], model = models[hand], world = own.hand.b.getWorldQuaternion(new Quaternion());
    const inverse = carriers[on]().clone().invert(), turn = turnOf(model.palm.along.clone().applyQuaternion(world), model.palm.normal.clone().applyQuaternion(world));
    return { on, wrist: at(own.hand.b).applyMatrix4(inverse), elbow: at(own.forearm.b).applyMatrix4(inverse),
      turn: new Quaternion().setFromRotationMatrix(new Matrix4().extractRotation(inverse)).multiply(turn), fingers: Array.from(model.measure()) };
  }
  function place({ on, wrist, elbow, turn, fingers }) {
    const by = carriers[on]();
    return { wrist: wrist.clone().applyMatrix4(by), elbow: elbow.clone().applyMatrix4(by), fingers,
      turn: new Quaternion().setFromRotationMatrix(new Matrix4().extractRotation(by)).multiply(turn).normalize() };
  }
  // The shoulder as the chest carries it, before the collarbone moves. From
  // there an elbow hangs on one side of the arm: its angle round the line to
  // the wrist, from out and back of an arm that hangs down. An arm nearly straight has it
  // there, and so has one whose hold is out of its reach by now.
  const chest = rig.spine.at(-1).b, ownBind = b => skeleton.boneInverses[skeleton.bones.indexOf(b)], shoulders = Object.fromEntries(Object.entries(names).map(([hand, name]) =>
    [hand, new Vector3().setFromMatrixPosition(ownBind(rig[name].arm.b).clone().invert()).applyMatrix4(ownBind(chest))]));
  const aside = Object.fromEntries(Object.keys(names).map(hand => [hand, V(k * body.legs[hand].sign * .6, 0, -.8)]));
  const round = (hand, axis) => { const x = aside[hand].clone().applyQuaternion(body.facing).applyQuaternion(new Quaternion().setFromUnitVectors(DOWN, axis)); return [x, V().crossVectors(axis, x)]; };
  function reachOf(hand, hold) {
    const { wrist, elbow, turn, fingers } = place(hold), from = shoulders[hand].clone().applyMatrix4(chest.matrixWorld), way = wrist.clone().sub(from), far = way.length();
    const [x, y] = round(hand, way.divideScalar(far)), out = elbow.sub(from).projectOnPlane(way);
    out.multiplyScalar(smooth(8 * (1 - far / (arms[hand].a + arms[hand].b))));
    const bent = Math.min(1, out.length() / (.12 * L));
    out.addScaledVector(x, .1 * L * (1 - bent * bent * (3 - 2 * bent)));
    return { from, way, far, swivel: Math.atan2(out.dot(y), out.dot(x)), turn, fingers, wrist };
  }
  // The elbow bends beside the trunk or ahead of it, never into it. One that would
  // turns out round the arm.
  const trunk = new Matrix4(), arms = Object.fromEntries(Object.entries(names).map(([hand, name]) => {
    const [a, b, c] = ['arm', 'forearm', 'hand'].map(part => new Vector3().setFromMatrixPosition(ownBind(rig[name][part].b).clone().invert()));
    return [hand, { a: a.distanceTo(b), b: b.distanceTo(c), out: Math.abs(a.x), sign: Math.sign(a.x) }];
  }));
  function beside(hand, axis, far, x, y, swivel) {
    const { a, b, out, sign } = arms[hand], along = Math.min(a, (far * far + a * a - b * b) / (2 * far)), off = Math.sqrt(a * a - along * along);
    trunk.multiplyMatrices(chest.matrixWorld, ownBind(chest));
    const aside = V().setFromMatrixColumn(trunk, 0).multiplyScalar(sign), ahead = V().setFromMatrixColumn(trunk, 2), elbow = V();
    const room = angle => {
      elbow.copy(axis).multiplyScalar(along).addScaledVector(x, off * Math.cos(angle)).addScaledVector(y, off * Math.sin(angle));
      const deep = (elbow.dot(ahead) / L - .02) / WAIST[1];
      return out + elbow.dot(aside) - WAIST[0] * L * Math.sqrt(Math.max(0, 1 - deep * deep));
    };
    if (room(swivel) >= 0) return swivel;
    // It turns further the deeper it would be, and not at all on an arm that is straight.
    const most = Math.atan2(y.dot(aside), x.dot(aside)) - swivel, by = Math.min(1, off / (.08 * L)) * Math.atan2(Math.sin(most), Math.cos(most));
    let low = 0, high = 1;
    for (let pass = 0; pass < 12; pass++) {
      const share = (low + high) / 2;
      if (room(swivel + share * by) + .03 * L * share < 0) low = share; else high = share;
    }
    return swivel + high * by;
  }
  function set(hand, { from, way, far, swivel: wanted, turn, fingers, wrist = from.clone().addScaledVector(way, far) }) {
    const axis = wrist.clone().sub(from), long = axis.length(), [x, y] = round(hand, axis.divideScalar(long)), swivel = beside(hand, axis, long, x, y, wanted);
    const elbow = from.clone().lerp(wrist, .5).addScaledVector(x, Math.cos(swivel) * .4 * L).addScaledVector(y, Math.sin(swivel) * .4 * L);
    const solved = solveHandChain(skeleton, names[hand], { position: wrist, fingerDir: fingersOf(turn), palmNormal: palmOf(turn), elbowPole: elbow, elbowFixed: true }, { spine: false });
    models[hand].apply(fingers);
    models[hand].hand.updateWorldMatrix(false, true);
    return solved;
  }

  function hang(hand, frames) {
    const chain = armChain(skeleton, names[hand], frames), arm = rig[names[hand]];
    carryArm(skeleton, names[hand], arm.arm, chain.free);
    setWorld(arm.forearm, chain.forearm);
    setWorld(arm.hand, freeHand(chain));
    models[hand].apply(relaxed[hand]);
    arm.arm.b.updateWorldMatrix(true, true);
  }

  // The hold of a hand as it is posed now, out of the cloth on the legs.
  function clear(hand, on, along) {
    const up = lap.above?.(skinOf(hand), along);
    if (!(up?.length() > 1e-4)) return read(hand, on);
    const hold = read(hand, 'floor'), way = up.applyQuaternion(body.facing.clone().invert());
    hold.wrist.add(way); hold.elbow.add(way);
    go(hand, hold, hold, 1);
    return read(hand, on);
  }

  // Find the place of one hand in the stance that is posed now.
  function find(hand, want, stance, frames) {
    const name = names[hand], sign = body.legs[hand].sign, arm = rig[name];
    hang(hand, frames);
    if (want?.kind === 'stand') {
      for (const { bone, quaternion, position } of stood[hand]) { bone.quaternion.copy(quaternion); bone.position.copy(position); }
      arm.arm.b.parent.updateWorldMatrix(true, true);
    }
    if (!want || want.kind === 'hang') return clear(hand, 'chest', .75);
    if (want.kind === 'stand') return read(hand, 'chest');
    if (want.kind === 'thigh') {
      const leg = want.leg ?? hand, feet = { ...frames.feet, [name]: frames.feet[names[leg]] }, chain = armChain(skeleton, name, frames);
      carryShoulder(chain, nearThigh(chain, feet[name], L, want.along ?? .75));
      // A hand turns on the thigh with a wrist that goes no further to the side.
      for (let turn = want.turn, pass = 0; pass < 4; pass++) {
        restHand(skeleton, name, chain, lap.feel(want.along ?? .75), { feet, length: L, along: want.along ?? .75, inward: (want.inward ?? 0) * L, turn, out: want.out ?? .3, on: want.over && names[want.over] });
        const hold = read(hand, 'floor'), { orientationError = 0, wristDeviation } = set(hand, reachOf(hand, hold));
        if (orientationError < .02) break;
        turn = (turn ?? 0) - Math.sign(wristDeviation) * orientationError * 180 / Math.PI;
      }
      return { ...clear(hand, leg, want.along ?? .75), thigh: true };
    }
    const shoulder = body.local(at(arm.arm.b)), pole = shoulder.clone().add(V(sign * (want.out ?? .3), -.35, want.back ?? -.35));
    const turn = (want.turn ?? 0) * Math.PI / 180, room = v => V(k * v.x, v.y, v.z).applyQuaternion(body.facing);
    if (want.kind === 'floor') {
      const along = room(V(sign * Math.sin(turn), 0, Math.cos(turn)));
      const goal = V(want.at[0], .05, want.at[1]);
      let lift = (want.tips ?? 0) * Math.PI / 180, miss = 0;
      for (let pass = 0; pass < 18; pass++) {
        const { orientationError = 0, position } = solveHandChain(skeleton, name, { position: point(goal), fingerDir: along.clone().multiplyScalar(Math.cos(lift)).addScaledVector(DOWN, Math.sin(lift)), palmNormal: DOWN.clone().multiplyScalar(Math.cos(lift)).addScaledVector(along, -Math.sin(lift)),
          elbowPole: point(pole), elbowFixed: true, grasp: 'flat_palm' }, { spine: false });
        arm.hand.b.updateWorldMatrix(true, true);
        miss = position.distanceTo(point(goal)) / L;
        // A wrist that bends back no further brings the heel of the hand up.
        const stiff = orientationError > .02 && lift < .9, gap = body.low('hand', hand) + (goal.y - body.local(position).y);
        if (stiff) lift += Math.min(1.3 * orientationError, .3);
        goal.y -= gap;
        if (!stiff && Math.abs(gap) < 1e-5) break;
      }
      return { ...read(hand, 'floor'), rests: true, miss };
    }
    // At a point in front, in leg lengths of the plan.
    const along = room(V(...want.fingers)), palm = room(V(...want.palm));
    solveHandChain(skeleton, name, { position: point(V(...want.at)), fingerDir: along.normalize(), palmNormal: palm.projectOnPlane(along).normalize(), elbowPole: point(want.elbow ? V(...want.elbow) : pole), elbowFixed: Boolean(want.elbow), grasp: want.grasp }, { spine: false });
    if (!want.grasp) models[hand].apply(relaxed[hand]);
    arm.arm.b.updateWorldMatrix(true, true);
    return read(hand, want.on ?? 'floor');
  }

  // A hand on its way from one hold to the next, `u` from 0 to 1. It swings
  // round the shoulder, comes up by `up` leg lengths and stays `off` to a side. A hand that is `free`
  // of a thigh in motion heads for where the thigh was and where it will be.
  const swing = new Quaternion();
  function go(hand, from, to, u, up = 0, free = false, off = null) {
    const a = reachOf(hand, u >= 1 ? to : from);
    if (from === to || u <= 0 || u >= 1) return set(hand, a);
    const b = reachOf(hand, to);
    if (free) {
      const w = Math.min(1, 4 * u * (1 - u)), share = w * w * (3 - 2 * w);
      for (const [end, hold] of [[a, from], [b, to]]) {
        const still = reachOf(hand, hold.still);
        end.way.lerp(still.way, share).normalize();
        end.far = mix(end.far, still.far, share);
        end.swivel = mix(end.swivel, still.swivel, share);
        end.turn.slerp(still.turn, share);
      }
    }
    const way = a.way.clone().applyQuaternion(new Quaternion().slerp(swing.setFromUnitVectors(a.way, b.way), u));
    const wrist = a.from.clone().addScaledVector(way, mix(a.far, b.far, u)).addScaledVector(DOWN, -up * L);
    if (off) wrist.add(off);
    return set(hand, { from: a.from, wrist, swivel: mix(a.swivel, b.swivel, u), turn: a.turn.slerp(b.turn, u), fingers: a.fingers.map((v, i) => mix(v, b.fingers[i], u)) });
  }
  // The heel of a hand comes off the floor over fingertips that stay. `tipped`
  // is moved to where the fingertips of the flat hand are.
  const lengths = Object.fromEntries(Object.entries(names).map(([hand, name]) => {
    const [a, b, c, d] = ['hand_', 'middle_01_', 'middle_02_', 'middle_03_'].map(bone => at(skeleton.getBoneByName(bone + name[0])));
    return [hand, a.distanceTo(b) + b.distanceTo(c) + 1.4 * c.distanceTo(d)];
  }));
  const along = (hand, turn) => fingersOf(turn).multiplyScalar(lengths[hand]), tipsOf = (hand, { wrist, turn }) => along(hand, turn).add(wrist);
  function tip(hand, flat, tipped) {
    const by = tipsOf(hand, flat).sub(tipsOf(hand, tipped)).setY(0);
    for (const hold of [tipped, tipped.still]) { hold.wrist.add(by); hold.elbow.add(by); }
    return tipped;
  }
  function roll(hand, from, to, u, up = 0) {
    const a = reachOf(hand, from), b = reachOf(hand, to), turn = a.turn.clone().slerp(b.turn, u);
    const wrist = tipsOf(hand, a).lerp(tipsOf(hand, b), u).sub(along(hand, turn)).addScaledVector(DOWN, -up * L);
    return set(hand, { from: a.from, wrist, swivel: mix(a.swivel, b.swivel, u), turn, fingers: a.fingers.map((v, i) => mix(v, b.fingers[i], u)) });
  }
  // A hand that rests on the floor moves `way` there, up by the height of that. The
  // heel comes up again if the wrist bends back no further.
  function shift(hand, hold, way) {
    const { wrist, elbow, turn, fingers } = place(hold), across = V().crossVectors(fingersOf(turn), palmOf(turn)), pitch = new Quaternion();
    for (const p of [wrist, elbow]) p.add(way);
    for (let pass = 0, lift = 0; pass < 18; pass++) {
      const now = pitch.setFromAxisAngle(across, lift).clone().multiply(turn);
      const { orientationError = 0, position } = solveHandChain(skeleton, names[hand], { position: wrist, fingerDir: fingersOf(now), palmNormal: palmOf(now), elbowPole: elbow, elbowFixed: true }, { spine: false });
      models[hand].apply(fingers);
      models[hand].hand.updateWorldMatrix(false, true);
      const stiff = orientationError > .02 && lift < .9, gap = L * body.low('hand', hand) - way.y + wrist.y - position.y;
      if (stiff) lift += Math.min(1.3 * orientationError, .3);
      wrist.y -= gap;
      if (!stiff && Math.abs(gap) < 1e-5) break;
    }
    Object.assign(hold, read(hand, 'floor'));
    Object.assign(hold.still, read(hand, 'floor'));
  }
  // Whether a hand still reaches its hold with the wrist it has.
  function holds(hand, hold) {
    const goal = reachOf(hand, hold), { position, orientationError = 0 } = set(hand, goal);
    return position.distanceTo(goal.wrist) < .0008 && orientationError < .01;
  }
  // Some points all over the skin of a hand, as it is now.
  const skin = body.human.lod[0].find(mesh => mesh.isSkinnedMesh && mesh.material.name === 'Human_skin'), some = {};
  function skinOf(hand) {
    if (!skin) return [];
    const { index, attributes: { skinIndex } } = skin.geometry, own = RegExp(`^(hand|thumb|index|middle|ring|pinky)_.*${names[hand][0]}$`);
    const all = some[hand] ??= [...new Set(index?.array ?? [])].filter(i => own.test(skeleton.bones[skinIndex.getX(i)].name)), step = Math.max(1, Math.floor(all.length / 160)), list = [];
    for (let n = 0; n < all.length; n += step) list.push(skin.getVertexPosition(all[n], V()).applyMatrix4(skin.matrixWorld));
    return list;
  }
  // What `find` finds, with the same place in the room.
  const keep = (hand, ...rest) => ({ ...find(hand, ...rest), still: read(hand, 'floor') });
  return { find: keep, tip, roll, go, shift, holds, skinOf, low: hand => body.low('hand', hand) };
}
