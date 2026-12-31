// Floor in metres. +Z is forward, +X is anatomical left. The two feet keep
// their places throughout the descent, including a lunge from a split stance.
import { Vector3 } from 'three';
import { drapes, motionPanels } from '../shared/cloth.mjs';
import { pregnancyAmounts, pregnancyOf } from '../shared/pregnancy.mjs';
import { X, Y, Z, sides, rotation, face, setWorld, poseLeg } from './locomotion-rig.mjs';
import { sign, degree } from './footstep-plan.mjs';

const mix = (a, b, t) => a + (b - a) * t;

// What makes room for a belly at term: feet further apart and turned out, knees
// over the toes, and a trunk that comes less far down. `out` and `near` are for
// the front foot of somebody who kneels, `lean` is a share. See docs/walking.md#pregnancy.
const ROOM = {
  crouch: { spread: .145, turnout: 25, lean: .83 },
  stoop: { spread: .135, turnout: 26, lean: .8 },
  kneel: { spread: 0, turnout: 37, lean: .78, out: .25, near: .14 },
};

// Use the actual underside of the bent knee, including the trouser panel.
// Exclude the rear shoe and the other leg, which already touch the floor.
function kneeSurface(human, knee, length) {
  const p = new Vector3();
  let bottom = Infinity;
  for (const mesh of human.lod[0]) {
    if (!mesh.isSkinnedMesh || !/^(Human_skin|Garment_bottom)/.test(mesh.material.name)) continue;
    const { index, attributes } = mesh.geometry;
    const used = new Uint8Array(attributes.position.count);
    if (index) for (const i of index.array) used[i] = 1;
    for (let i = 0; i < used.length; i++) {
      if (index && !used[i]) continue;
      mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
      if (p.distanceToSquared(knee) < (.21 * length) ** 2) bottom = Math.min(bottom, p.y);
    }
  }
  return bottom;
}

export function floorStance(human, rig, { stance, side, heels, yaw, origin, pickup }) {
  const { skeleton } = human, { legLength: L } = rig;
  const kneel = stance === 'kneel', stoop = stance === 'stoop', raised = heels === 'raised';
  const facing = face(yaw), hand = sign(side);
  const local = (x, y, z) => new Vector3(x, y, z).applyQuaternion(facing).add(origin);
  // A continuous hem limits how far the knees can fan apart. Narrow the
  // stance at the start, so both heels stay planted as the thighs rise.
  const hem = motionPanels(human).some(panel => panel.kind === 'skirt'), skirt = hem && stance === 'crouch';
  // The thighs meet a belly long before it is at its largest.
  const belly = Math.sqrt(pregnancyAmounts(pregnancyOf(skeleton))?.belly ?? 0), room = ROOM[stance], open = belly * (skirt ? 0 : hem ? .35 : 1);
  const spread = (kneel ? .064 : stoop ? .045 : skirt ? .015 : .095) + open * room.spread;
  const turnout = (kneel ? 9 : stoop ? 8 : skirt ? 4 : 20) + open * room.turnout;
  const stanceWidth = Math.abs(rig.left.offset.x - rig.right.offset.x) / 2 + L * spread;
  const pelvis = rig.pelvis.b;
  const back = kneel ? -.016 : stoop ? -.225 : raised ? -.052 : -.163;
  let low = kneel ? rig[side].a + .085 * L : (stoop ? .82 : raised ? .503 : .475) * L;

  function plant(name, amount) {
    const k = sign(name), leg = rig[name], rear = kneel && side === name;
    const lift = (rear ? mix(16, 81, amount) : raised ? 18 * amount : 0) * degree;
    const footYaw = yaw - k * (rear ? 0 : turnout) * degree;
    const { height, forward, bend: toeBend } = leg.sole.resting(lift), pitch = -lift;
    const front = kneel && !rear ? open : 0, z = kneel ? rear ? -.61 : .444 - front * room.near : 0;
    const ankle = local(k * (stanceWidth + (front && front * room.out * L)), height, z * L)
      .addScaledVector(Z.clone().applyQuaternion(face(footYaw)), forward);
    return { ankle, pitch, toeBend, yaw: footYaw, planted: true, patch: lift ? 'ball' : 'flat' };
  }

  // With the feet apart, a fully straight upright leg would draw at least one
  // shoe off the floor. Start a few degrees short of the shorter leg's limit.
  const high = Math.min(...sides.map(name => {
    const { ankle } = plant(name, 0), leg = rig[name];
    const d = ankle.sub(local(leg.offset.x, 0, 0));
    return d.y + Math.sqrt((leg.a + leg.b) ** 2 - d.x ** 2 - d.z ** 2) - .004 * L;
  }));
  function pose(amount, lean, attention) {
    const hipTurn = facing.clone().multiply(rotation(X, .53 * lean));
    const chest = facing.clone().multiply(rotation(Z, -hand * 7 * degree * attention))
      .multiply(rotation(Y, -hand * 9 * degree * attention)).multiply(rotation(X, 1.17 * lean));
    const feet = {}, hips = local(hand * L * .024 * attention, mix(high, low, amount), back * L * amount);
    const offset = rig.left.offset.clone().lerp(rig.right.offset, .5).applyQuaternion(hipTurn);
    const center = hips.clone().sub(offset);
    pelvis.position.copy(pelvis.parent.worldToLocal(center.clone()));
    setWorld(rig.pelvis, hipTurn);
    for (const name of sides) {
      const leg = rig[name], foot = feet[name] = plant(name, amount);
      foot.hip = leg.offset.clone().applyQuaternion(hipTurn).add(center);
      poseLeg(leg, foot, mix(yaw, foot.yaw, open));
    }
    rig.spine.forEach((link, i) => setWorld(link, hipTurn.clone().slerp(chest, (i + 1) / rig.spine.length)));
    const nod = facing.clone().multiply(rotation(Y, -hand * 16 * degree * attention))
      .multiply(rotation(X, .58 * lean + 26 * degree * attention));
    setWorld(rig.neck, chest.clone().slerp(nod, .55));
    setWorld(rig.head, nod);
    pelvis.updateWorldMatrix(true, true);
    return { hips, pelvis: center, feet, lean };
  }

  const bend = (stoop ? 94 : kneel ? pickup ? 62 : 14 : pickup ? 53 : 39) * degree * mix(1, room.lean, belly);
  if (kneel) {
    for (let i = 0; i < 5; i++) {
      const { feet } = pose(1, bend, pickup ? 1 : 0);
      drapes.get(skeleton)?.lay(0);
      const gap = kneeSurface(human, feet[side].knee, L) - origin.y;
      if (!Number.isFinite(gap)) throw RangeError('Kneeling needs a fitted knee surface');
      if (Math.abs(gap) < .00025) break;
      low -= gap;
    }
  }
  return { local, pose, bend, facing, open };
}
