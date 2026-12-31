// The body on the floor. A stance is a set of plain numbers in leg lengths and
// radians: where the hips are, how the trunk goes, and where each knee and
// ankle lie. +Z is forward, +Y up. Across, plus is the side that leans on a hand.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { drapes, motionPanels, wornLevels } from '../shared/cloth.mjs';
import { visitLowest } from '../shared/lowest.mjs';
import { unposed } from '../shared/own-geometry.mjs';
import { toesUnder } from '../shared/sole-profile.mjs';
import { X, Y, Z, rotation, face, rigFor, setWorld } from './locomotion-rig.mjs';

export const mix = (a, b, u) => a + (b - a) * u;
export const V = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);
const basis = new Matrix4();

// Trouser cloth between the skin and the floor, in metres.
const CLOTH = .003;
// How far skin is drawn in at a hem at most, in metres.
const TUCK = .015;
// How far a shin leans sideways over a planted sole, as a sine.
const ASIDE = Math.sin(10 * Math.PI / 180);
// What of the body can touch the floor, by the joint that leads a point.
const PARTS = { seat: /^(pelvis|spine_01|thigh(_half)?_[lr])$/, leg: /^(thigh|calf|calf_half)_/, foot: /^(foot|ball)_/, hand: /^(hand|thumb|index|middle|ring|pinky)_/ };
const leads = new WeakMap();
function leading({ geometry: { attributes: { skinIndex, skinWeight } } }) {
  if (!leads.has(skinIndex)) leads.set(skinIndex, Uint16Array.from({ length: skinIndex.count }, (_, i) => {
    let most = 0;
    for (let k = 1; k < 4; k++) if (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, most)) most = k;
    return skinIndex.getComponent(i, most);
  }));
  return leads.get(skinIndex);
}

export function createFloorBody(human, { origin: start, yaw, side }) {
  const { skeleton } = human, rig = rigFor(skeleton), L = rig.legLength, k = side === 'left' ? 1 : -1;
  const origin = start.clone(), facing = face(yaw).clone(), other = side === 'left' ? 'right' : 'left', names = { near: side, far: other };
  const pelvis = rig.pelvis.b, middle = rig.left.offset.clone().lerp(rig.right.offset, .5);
  // From the plan to the room and back.
  const point = p => V(k * p.x, p.y, p.z).multiplyScalar(L).applyQuaternion(facing).add(origin);
  const local = p => { const q = p.clone().sub(origin).applyQuaternion(facing.clone().invert()).divideScalar(L); q.x *= k; return q; };
  const heading = turn => facing.clone().multiply(rotation(Y, k * turn));
  const frame = ({ turn, roll, lean }) => heading(turn).multiply(rotation(Z, -k * roll)).multiply(rotation(X, lean));
  const legs = Object.fromEntries(Object.entries(names).map(([leg, name]) => [leg, { ...rig[name], name, s: name[0], sign: leg === 'near' ? 1 : -1, a: rig[name].a / L, b: rig[name].b / L }]));

  // Where the hips sit for a pelvis at `at`, the midpoint between them.
  function hipsOf(trunk) {
    const turn = frame(trunk), at = V(trunk.x, trunk.y, trunk.z);
    return Object.fromEntries(Object.entries(legs).map(([leg, { offset }]) => [leg, local(offset.clone().sub(middle).applyQuaternion(turn).add(point(at)))]));
  }

  // The knee of a leg between hip and ankle, on the side of `pole`.
  function kneeOf({ a, b }, hip, ankle, pole) {
    const axis = ankle.clone().sub(hip), far = axis.length(), d = Math.min(far, a + b - 1e-5);
    axis.divideScalar(far);
    const along = (d * d + a * a - b * b) / (2 * d), out = Math.sqrt(Math.max(0, a * a - along * along));
    return hip.clone().addScaledVector(axis, along).addScaledVector(pole.clone().projectOnPlane(axis).normalize(), out);
  }

  // How far a knee has to turn about the line from hip to ankle, from where it
  // stands `out` of it, to be over a sole that heads for `turn`. An ankle gives
  // little to the side.
  function overSole({ a, b }, hip, ankle, out, turn) {
    const axis = ankle.clone().sub(hip), far = Math.min(axis.length(), a + b - 1e-5), along = (far * far + a * a - b * b) / (2 * far), off = Math.sqrt(Math.max(0, a * a - along * along));
    const side = V(Math.cos(turn), 0, -Math.sin(turn)), base = (along - far) * axis.normalize().dot(side), x = off * out.dot(side), y = off * V().crossVectors(axis, out).dot(side), wide = Math.hypot(x, y) + 1e-9;
    const leans = base + x, most = b * ASIDE;
    if (Math.abs(leans) <= most) return 0;
    const round = Math.atan2(y, x), open = Math.acos(Math.min(1, Math.max(-1, (Math.sign(leans) * most - base) / wide)));
    const [one, two] = [round + open, round - open].map(angle => Math.atan2(Math.sin(angle), Math.cos(angle)));
    return Math.abs(one) < Math.abs(two) ? one : two;
  }

  // A sole on the floor: the ankle over a heel that has come up by `lift`. Below
  // zero the foot stands on its heel, with the toes up.
  function sole(leg, { x, z, turn, lift = 0 }) {
    const { sole: profile } = rig[names[leg]], bend = lift > 0 ? toesUnder(lift) : 0, { height, forward } = profile(-lift, bend);
    const ankle = V(x + Math.sin(turn) * forward / L, height / L, z + Math.cos(turn) * forward / L);
    return { ankle, foot: rotation(Y, k * turn).multiply(rotation(X, lift)), toe: -bend };
  }

  // A foot in its place in a stance, but only on its heel.
  const onHeel = (leg, { on, ...at }, up) => ({ ...at, ...sole(leg, { ...on, lift: -up }), on: { ...on, lift: -up } });

  // Limb frame from its own direction and the axis its knee turns about.
  function limb(from, to, hinge) {
    const y = from.clone().sub(to).normalize(), x = hinge.clone().projectOnPlane(y).normalize();
    return new Quaternion().setFromRotationMatrix(basis.makeBasis(x, y, V().crossVectors(x, y)));
  }

  // Axes of the plan as a turn, as seen by somebody who faces ahead.
  function frameOf({ x, y, z }) {
    const out = v => V(k * v.x, v.y, v.z);
    // Mirroring one side turns the hand of the axes over, and the knee's with it.
    return new Quaternion().setFromRotationMatrix(basis.makeBasis(out(x).multiplyScalar(k), out(y), out(z)));
  }

  // The axis of a knee. A straight leg has none, so there it follows the foot.
  function hingeOf(hip, knee, ankle, ahead) {
    const thigh = knee.clone().sub(hip).normalize(), shin = ankle.clone().sub(knee).normalize(), hinge = V().crossVectors(thigh, shin), bent = hinge.length();
    const plain = V().crossVectors(Y, ahead).normalize(), share = Math.min(1, bent / .3);
    return hinge.divideScalar(bent || 1).multiplyScalar(share * share * (3 - 2 * share)).addScaledVector(plain, 1 - share * share * (3 - 2 * share)).normalize();
  }

  function pose(stance) {
    const { trunk } = stance, turn = frame(trunk), at = point(V(trunk.x, trunk.y, trunk.z));
    pelvis.position.copy(pelvis.parent.worldToLocal(at.clone().sub(middle.clone().applyQuaternion(turn))));
    setWorld(rig.pelvis, turn);
    const chest = heading(trunk.turn + trunk.twist).multiply(rotation(Z, -k * trunk.side)).multiply(rotation(X, trunk.bend));
    rig.spine.forEach((link, i) => setWorld(link, turn.clone().slerp(chest, (i + 1) / rig.spine.length)));
    const head = heading(trunk.turn + trunk.look).multiply(rotation(Z, -k * trunk.tilt)).multiply(rotation(X, trunk.nod));
    if (rig.neck) setWorld(rig.neck, chest.clone().slerp(head, .5));
    if (rig.head) setWorld(rig.head, head);
    pelvis.updateWorldMatrix(true, true);
    const feet = {};
    for (const leg of ['near', 'far']) {
      const { ankle, knee, toe } = stance[leg], foot = facing.clone().multiply(stance[leg].foot), own = rig[names[leg]], [h, n, a] = [own.hip.b.getWorldPosition(V()), point(knee), point(ankle)];
      const hinge = hingeOf(h, n, a, Z.clone().applyQuaternion(foot)), calf = limb(n, a, hinge);
      setWorld(own.hip, limb(h, n, hinge));
      setWorld(own.knee, calf);
      setWorld(own.foot, foot);
      setWorld(own.toe, foot.clone().multiply(rotation(X, toe)));
      feet[names[leg]] = { hip: h, knee: n, ankle: a };
    }
    pelvis.updateWorldMatrix(true, true);
    // A folded knee swells, so it is measured as this pose folds it.
    human.followJoints?.();
    const flat = Z.clone().applyQuaternion(chest).setY(0).normalize();
    return { feet, forward: flat, facing: new Quaternion().setFromUnitVectors(Z, flat), chest };
  }

  // The lowest place of a part over the floor, in leg lengths. The skin under
  // the clothes counts with the cloth on it, and shoes as they are. Flesh that
  // bears weight gives way, in `give`, until the trousers over it lie on the floor.
  const give = { seat: 0, near: 0, far: 0 }, skirts = new Set(motionPanels(human).filter(({ kind }) => kind === 'skirt').map(({ mesh }) => mesh));
  const bones = skeleton.bones.map(b => b.name), flags = {};
  const p = V(), drawnIn = V();
  // Under a skirt the skin is drawn in at the hem. On the floor all of it shows,
  // down to the shoes, so there it counts as it was.
  const shod = skirts.size ? human.lod[0].filter(({ material }) => material.name === 'Garment_feet').reduce((top, { geometry: { attributes: { position } } }) => { for (let i = 0; i < position.count; i++) top = Math.max(top, position.getY(i)); return top; }, -Infinity) : Infinity;
  function place(mesh, i, full) {
    if (!full || full.getY(i) < shod + .004) return mesh.getVertexPosition(i, p);
    unposed(mesh, i, p).add(drawnIn.fromBufferAttribute(full, i)).sub(drawnIn.fromBufferAttribute(mesh.geometry.attributes.position, i));
    return mesh.applyBoneTransform(i, p);
  }
  function low(part, leg, near, drawn = false) {
    const s = leg && legs[leg].s, key = part + (s ?? ''), mine = flags[key] ??= Uint8Array.from(bones, name => PARTS[part].test(name) && (!s || name.endsWith('_' + s)));
    let least = Infinity;
    const from = near && point(near.at), within = near && (near.within * L) ** 2;
    wornLevels.get(skeleton).quietly(() => {
      for (const mesh of human.lod[0]) {
        const skin = mesh.material.name === 'Human_skin', shoe = mesh.material.name === 'Garment_feet';
        if (!mesh.isSkinnedMesh || !(skin || (drawn ? !shoe && /^Garment_/.test(mesh.material.name) && !skirts.has(mesh) : shoe && part === 'foot'))) continue;
        const full = skin && part !== 'foot' && part !== 'hand' && skirts.size ? mesh.geometry.userData.fullPosition : null;
        const lead = leading(mesh), over = skin && !drawn && part !== 'hand' ? CLOTH : 0;
        const visit = i => {
          if (!mine[lead[i]]) return;
          place(mesh, i, full).applyMatrix4(mesh.matrixWorld);
          if (within && p.distanceToSquared(from) > within) return;
          if (p.y - over < least) least = p.y - over;
        };
        visitLowest(mesh, () => least + over + (full ? TUCK : 0), visit, mine);
        if (skin && !drawn) hidden(mesh, visit, mine, lead);
      }
    });
    return Number.isFinite(least) ? (least - origin.y) / L + (drawn ? 0 : part === 'seat' ? give.seat : part === 'leg' ? give[leg] : 0) : Infinity;
  }
  // Let what bears weight in a stance give way as far as the drawn clothes hover.
  function press(stance) {
    let worst = 0;
    if (!skirts.size) for (const part of ['seat', 'near', 'far']) {
      if (!(part === 'seat' ? stance.sits : stance[part].down)) continue;
      const gap = part === 'seat' ? low('seat', undefined, undefined, true) : low('leg', part, { at: stance[part].knee, within: .24 }, true), before = give[part];
      if (gap < .06) give[part] = Math.min(.04, Math.max(before, before + gap));
      worst = Math.max(worst, give[part] - before);
    }
    return worst;
  }

  // Skin that the clothes hide has no faces left, but it is what bears the weight.
  const covered = new Map();
  function hidden(mesh, visit, mine, lead) {
    const { index } = mesh.geometry;
    if (!index) return;
    if (covered.get(mesh)?.index !== index) {
      const used = new Uint8Array(lead.length);
      for (const i of index.array) used[i] = 1;
      covered.set(mesh, { index, ids: Uint32Array.from(lead.keys()).filter(i => !used[i] && /^(pelvis|spine_01|thigh|calf|foot|ball)/.test(bones[lead[i]])) });
    }
    for (const i of covered.get(mesh).ids) if (mine[lead[i]]) visit(i);
  }

  // Everything that is planned lies in the plan, so all of it can be moved: the
  // place `from` in the plan comes to `to` in the room.
  function move({ yaw, from, to }) {
    facing.copy(face(yaw));
    origin.copy(to).sub(V(k * from.x, 0, from.z).multiplyScalar(L).applyQuaternion(facing));
  }

  return { human, skeleton, rig, L, k, side, names, legs, origin, facing, move, point, local, heading, frame, frameOf, hipsOf, kneeOf, overSole, sole, onHeel, pose, low, press, worn: drapes.get(skeleton) };
}
