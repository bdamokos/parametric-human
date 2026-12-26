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
const plain = new Matrix4();

export function createFloorHands(body) {
  const { human, skeleton, rig, L, k, names, point } = body;
  const models = Object.fromEntries(Object.entries(names).map(([hand, name]) => [hand, handModel(skeleton, name[0])]));
  const relaxed = Object.fromEntries(Object.entries(models).map(([hand, model]) => [hand, restingHand(model)]));
  // What a hold moves with.
  const carriers = { floor: () => plain, near: () => rig[names.near].hip.b.matrixWorld, far: () => rig[names.far].hip.b.matrixWorld, chest: () => rig.spine.at(-1).b.matrixWorld };

  function read(hand, on) {
    const own = rig[names[hand]], model = models[hand], world = own.hand.b.getWorldQuaternion(new Quaternion());
    const inverse = carriers[on]().clone().invert(), turn = turnOf(model.palm.along.clone().applyQuaternion(world), model.palm.normal.clone().applyQuaternion(world));
    return { on, wrist: at(own.hand.b).applyMatrix4(inverse), elbow: at(own.forearm.b).applyMatrix4(inverse),
      turn: new Quaternion().setFromRotationMatrix(plain.clone().extractRotation(inverse)).multiply(turn), fingers: Array.from(model.measure()) };
  }
  function place({ on, wrist, elbow, turn, fingers }) {
    const by = carriers[on]();
    return { wrist: wrist.clone().applyMatrix4(by), elbow: elbow.clone().applyMatrix4(by), fingers,
      turn: new Quaternion().setFromRotationMatrix(new Matrix4().extractRotation(by)).multiply(turn).normalize() };
  }
  function set(hand, { wrist, elbow, turn, fingers }) {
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

  // Find the place of one hand in the stance that is posed now.
  function find(hand, want, stance, frames) {
    const name = names[hand], sign = body.legs[hand].sign, arm = rig[name];
    hang(hand, frames);
    if (!want || want.kind === 'hang') return read(hand, 'chest');
    if (want.kind === 'thigh') {
      const leg = want.leg ?? hand, feet = { ...frames.feet, [name]: frames.feet[names[leg]] }, chain = armChain(skeleton, name, frames);
      carryShoulder(chain, nearThigh(chain, feet[name], L, want.along ?? .75));
      restHand(skeleton, name, chain, clothedBody(skeleton, 0), { feet, length: L, along: want.along ?? .75, inward: (want.inward ?? 0) * L, turn: want.turn, out: want.out ?? .3, on: want.over && names[want.over] });
      return read(hand, leg);
    }
    const shoulder = body.local(at(arm.arm.b)), pole = shoulder.clone().add(V(sign * (want.out ?? .3), -.35, want.back ?? -.35));
    const turn = (want.turn ?? 0) * Math.PI / 180, room = v => V(k * v.x, v.y, v.z).applyQuaternion(body.facing);
    if (want.kind === 'floor') {
      const along = room(V(sign * Math.sin(turn), 0, Math.cos(turn)));
      let high = .05, lift = (want.tips ?? 0) * Math.PI / 180;
      const lay = () => {
        const to = V(want.at[0], high, want.at[1]);
        return solveHandChain(skeleton, name, { position: point(to), fingerDir: along.clone().multiplyScalar(Math.cos(lift)).addScaledVector(DOWN, Math.sin(lift)), palmNormal: DOWN.clone().multiplyScalar(Math.cos(lift)).addScaledVector(along, -Math.sin(lift)),
          elbowPole: point(pole), elbowFixed: true, grasp: 'flat_palm' }, { spine: false });
      };
      for (let pass = 0; pass < 8; pass++) {
        const { orientationError = 0 } = lay();
        arm.hand.b.updateWorldMatrix(true, true);
        // A wrist that bends back no further brings the heel of the hand up.
        if (orientationError > .02 && lift < .9) lift += Math.min(orientationError, .3);
        const gap = body.low('hand', hand);
        if (!Number.isFinite(gap) || Math.abs(gap) < 1e-5 && orientationError <= .02) break;
        high -= gap;
      }
      return read(hand, 'floor');
    }
    // At a point in front, in leg lengths of the plan.
    const along = room(V(...want.fingers)), palm = room(V(...want.palm));
    solveHandChain(skeleton, name, { position: point(V(...want.at)), fingerDir: along.normalize(), palmNormal: palm.projectOnPlane(along).normalize(), elbowPole: point(want.elbow ? V(...want.elbow) : pole), elbowFixed: Boolean(want.elbow), grasp: want.grasp }, { spine: false });
    if (!want.grasp) models[hand].apply(relaxed[hand]);
    arm.arm.b.updateWorldMatrix(true, true);
    return read(hand, want.on ?? 'floor');
  }

  // A hand on its way from one hold to the next, `u` from 0 to 1. It comes up
  // by `rise` in between.
  function go(hand, from, to, u, rise = .1) {
    if (from === to || u <= 0) return set(hand, place(from));
    if (u >= 1) return set(hand, place(to));
    const a = place(from), b = place(to), over = Math.sin(Math.PI * u) ** 2 * rise * L;
    return set(hand, { wrist: a.wrist.lerp(b.wrist, u).addScaledVector(DOWN, -over), elbow: a.elbow.lerp(b.elbow, u), turn: a.turn.slerp(b.turn, u), fingers: a.fingers.map((v, i) => mix(v, b.fingers[i], u)) });
  }
  return { find, go, set, place, human };
}
