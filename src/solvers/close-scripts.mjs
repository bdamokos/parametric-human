// What two people of one height do in a close pose, for close-pose.mjs. Places
// are in shares of that height from the middle between them: `a` stands at -z and
// faces +z, `b` faces `a`. In the frame of a trunk they are [left, up, forward]
// from the middle of the hips. Angles in degrees, positive left and forward.
import { BufferAttribute, Matrix4, Quaternion, Vector3 } from 'three';
import { fittedPoints } from '../shared/hand-contact.mjs';
import { claspHands } from './hand-holding.mjs';
import { X, Y, rigFor, rotation, setWorld } from './locomotion-rig.mjs';
import { evaluateSitToStandPose, planSitToStand } from './sit-to-stand.mjs';
import { thickness } from '../shared/body-envelope.mjs';
import { draw, keyOf } from '../shared/seeded.mjs';

const clamp = x => Math.min(1, Math.max(0, x));
const soft = (t, a, b) => { const u = clamp((t - a) / (b - a)); return u * u * u * (10 + u * (6 * u - 15)); };
const during = (t, a, b, c, d) => soft(t, a, b) - soft(t, c, d);
const hill = (t, a, b) => { const u = clamp((t - a) / (b - a)); return Math.sin(Math.PI * u) ** 2; };

// --- Embrace -----------------------------------------------------------------

function embrace({ duration: D, seed, heights }) {
  const key = keyOf(seed, 7), taller = heights[0] - heights[1], uneven = Math.abs(taller) > .035;
  const start = .29, met = .117, aside = .034;
  const write = i => {
    const sign = i ? 1 : -1, late = (i ? .02 : 0) + .015 * draw(key, i), T = t => t / D - late * during(t / D, 0, .1, .9, 1);
    const tall = i ? taller < 0 : taller > 0;
    // Ahead of the start, in the direction of the look.
    const at = (ahead, left) => ({ x: -sign * left, z: sign * (start - ahead) }), go = start - met;
    const feet = u => {
      const step = (s, advance, across, from, to, back, home) => {
        const along = during(u, from, to, back, home);
        return { ...at(along * (go + advance), s * .055 + across * along),
          lift: .022 * (hill(u, from, to) + hill(u, back, home)), turn: 7 * s };
      };
      return { left: step(1, .055, -.023, .09, .23, .79, .93), right: step(-1, -.075, -.045, .21, .34, .71, .84) };
    };
    // Same height: the right arm over, the left one under. Else the taller
    // one has both over the shoulders and the shorter one both round the ribs.
    const over = side => uneven ? tall : side === 'right';
    // Round the ribs, `angle` degrees from the middle of the back to the flank,
    // fingers towards the spine and a little down. An arm that has to pass the
    // partner's side ends there with a straight wrist. The other one of a
    // shorter person has the way free to the middle of the back.
    const round = (s, angle, y, slope) => {
      const cos = Math.cos(angle * Math.PI / 180), sin = Math.sin(angle * Math.PI / 180);
      return { angle, from: [-s * .2, y, 0], out: [-s * sin, 0, -cos], fingers: [s * cos, slope, -sin] };
    };
    const arm = side => {
      const flank = side === 'left', angles = flank ? [70, 82, 94] : [10, 32], heights = flank ? [.26, .36, .44] : [.42, .5];
      const lower = angles.flatMap(angle => heights.flatMap(y => [-.5, -.15].map(slope => [angle, y, slope])));
      const s = side === 'left' ? 1 : -1, up = over(side), low = side === 'left' ? -.1 : .08;
      // The partner's left is on my right.
      const on = up ? { bone: 'spine_03', from: [-s * .5, .52 + low, 0], out: [-s * .18, 0, -1], fingers: [s * .75, -.65, 0], shape: 'rest', over: uneven ? .02 : -.11,
        // Two arms over one back: one hand above the other, each on its own half.
        spots: (uneven ? [[-.62, .52], [-.43, .52], [-.58, .62], [-.78, .58]] : [[-.5, .55], [-.35, .57], [-.4, .67], [-.72, .59], [-.83, .64]]).map(([x, y]) => [s * x, y + low, 0]) }
        : { bone: 'spine_02', ...round(s, 90, .33, -.3), shape: 'back', spots: lower.map(spot => round(s, ...spot)) };
      // The wrist goes around the shoulder or ribs before it turns onto the back.
      const beside = up ? [-s * .18, .37, .02] : [-s * .21, .17, .03];
      const behind = up ? [-s * .15, .34, -.09] : flank ? [-s * .17, .16, 0] : [-s * .18, .16, -.08];
      const end = up ? [-s * .07, .27, -.085] : flank ? [-s * .13, .15, -.01] : [-s * .1, .14, -.08];
      const pole = [s * (up ? .38 : .32), -1, -.045];
      const open = { own: [s * .17, .24, .21], pole: [s * .8, -.8, -.2] }, rest = { own: [s * .14, -.02, .04], pole: [s * .4, -.2, -1] };
      const lag = side === 'right' ? 0 : .01;
      return { on, raise: t => during(T(t), .07 + lag, .2 + lag, .8, .99), lie: t => during(T(t), .32 + lag, .425 + lag, .68, .77 + lag),
        keys: [{ t: 0, ...rest }, { t: .07 * D, ...rest }, { t: .23 * D, ...open }, { t: .34 * D, on: beside, pole }, { t: .39 * D, on: behind, pole }, { t: .43 * D, on: end, pole, rest: true }, { t: .68 * D, on: end, pole, rest: true }, { t: .735 * D, on: behind, pole }, { t: .8 * D, on: beside, pole }, { t: .89 * D, ...open }, { t: .99 * D, ...rest }, { t: D, ...rest }] };
    };
    return { arms: { left: arm('left'), right: arm('right') }, body: t => {
      const u = T(t), close = during(u, .2, .42, .7, .9), ahead = go * during(u, .06, .36, .74, .95), squeeze = hill(u, .43, .56), breath = Math.sin(2 * Math.PI * t / 4.2);
      const lean = 1.5 + (12 + (uneven && tall ? 5 : 0)) * close + 1.2 * squeeze + .3 * breath;
      return { ...at(ahead, -aside * close), yaw: i ? 180 : 0, lean, hinge: .32, side: -2 * close, drop: .004 + .004 * close, feet: feet(u),
        head: { pitch: (uneven && tall ? 24 : 9) * close - 3 * during(u, 0, .1, .3, .4), yaw: -32 * close, tilt: -6 * close },
        morphs: { smile: .2 + .3 * close, blink: .98 * during(u, .37, .46, .66, .75) } };
    } };
  };
  return { a: write(0), b: write(1), room: .13, touching: true, contact: .47 * D, contactAt: t => t > .45 * D && t < .69 * D };
}

// --- Up from a chair ---------------------------------------------------------

const v = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);
const shoulderOf = ({ human, shoulder }, side) => shoulder[side].clone().applyMatrix4(human.bones.spine_03.matrixWorld);
const ground = p => p.setY(0).normalize();
const sleeve = s => new RegExp(`^(?:upperarm|lowerarm).*_${s}$`);

function forearmOf({ human, envelope }, s) {
  const { bones, root } = human, elbow = v().setFromMatrixPosition(bones['lowerarm_' + s].matrixWorld);
  const line = v().setFromMatrixPosition(bones['hand_' + s].matrixWorld).sub(elbow), { lower, skin } = envelope.radii[s];
  return { elbow, line, length: line.lengthSq(), worn: lower, skin: skin.lower, scale: root.scale.x };
}

// The clasp measures the hand as it is shaped by age and build, not the plain
// mesh below the morphs.
function shaped({ skeleton, lod }) {
  const skins = lod[0].filter(mesh => mesh.material.name === 'Human_skin').map(({ material, bindMatrix, geometry, morphTargetInfluences }) => {
    const { attributes, morphAttributes } = geometry, points = fittedPoints({ geometry: { attributes, morphAttributes, userData: {} }, morphTargetInfluences });
    // The positions already include the morphs. The clasp reads them with Three's mesh accessor.
    const position = new BufferAttribute(new Float32Array(points), 3);
    return { material, bindMatrix, geometry: { attributes: { ...attributes, position }, morphAttributes: {} } };
  });
  return { skeleton, lod: [skins] };
}

// The wrists meet at the clasp. The forearms leading up to them need room
// to diverge even when both wrists can reach their place.
function armRoom(a, b) {
  let gap = Infinity;
  for (const [one, two] of [[a, b], [b, a]]) for (const u of [.22, .43, .64, .83, .98]) {
    const p = one.elbow.clone().addScaledVector(one.line, u).sub(two.elbow);
    const t = clamp(p.dot(two.line) / two.length);
    const width = Math.max(
      one.scale * thickness(one.skin, u) + two.scale * thickness(two.worn, t),
      one.scale * thickness(one.worn, u) + two.scale * thickness(two.skin, t),
    );
    gap = Math.min(gap, p.addScaledVector(two.line, -t).length() - width);
  }
  return 16 * Math.max(0, .003 - gap);
}

// `b` sits and rises by sit-to-stand.mjs. `a` stands before the chair, one foot
// ahead, knees and hips bent and the back straight, and holds the forearms from
// below while the hands of `b` lie on the forearms of `a`. The one who helps
// goes back with the hips as `b` comes up: weight, not arms, does the work.
function assistedRise({ duration: D, seed, H, seatHeight }) {
  const from = .3 * D, to = .82 * D, key = keyOf(seed, 9), late = .01 * draw(key, 0), up = t => soft(t, from + .3 * (to - from), from + .85 * (to - from));
  const toes = .1, hold = [.17 * D, .31 * D];
  const script = { order: [1, 0], contact: .45 * D, contactAt: t => t > hold[1] };
  // Support the sitter from below, just outside their arm. Keep the helper's
  // elbows low so the sitter can reach over the sleeve with the thumb inside.
  const under = side => ({ arm: side === 'left' ? 'right' : 'left', world(plan) {
    const { human } = plan.people[1], s = side === 'left' ? 'r' : 'l', elbow = v().setFromMatrixPosition(human.bones['lowerarm_' + s].matrixWorld), wrist = v().setFromMatrixPosition(human.bones['hand_' + s].matrixWorld), axis = elbow.clone().sub(wrist).normalize();
    const middle = v().setFromMatrixPosition(human.bones.spine_03.matrixWorld), aside = elbow.clone().sub(middle).setY(0);
    aside.addScaledVector(axis, -aside.dot(axis)).normalize();
    const out = v(0, -1, 0).addScaledVector(aside, .4);
    out.addScaledVector(axis, -out.dot(axis)).normalize();
    return { bone: 'lowerarm_' + s, from: elbow.clone().lerp(wrist, .66), out,
      fingers: axis.clone().addScaledVector(aside, -.7),
      only: sleeve(s), wide: .15, shape: 'round', press: -.003 };
  } });
  const arm = i => side => {
    const s = side === 'left' ? 1 : -1, rest = { own: [s * .14, -.02, .04], pole: [s * .3, -.5, -1] }, ready = { own: [s * .11, .12, .2], pole: [s * (i ? 2.8 : 1.2), -1, 0] };
    const motion = { raise: t => soft(t, .06 * D + late * i * D, .2 * D), lie: t => soft(t, ...hold),
      keys: [{ t: 0, ...rest }, { t: .06 * D, ...rest }, { t: .2 * D, ...ready }, { t: D, ...ready, rest: true }] };
    if (!i) return { ...motion, on: under(side) };
    return { ...motion,
      // Start over the helper's sleeve before both people close their grip.
      held(plan, _, side, t) {
        const across = side === 'left' ? 'right' : 'left', [you, me] = plan.people;
        const mine = shoulderOf(me, side), yours = shoulderOf(you, across), line = ground(yours.clone().sub(mine));
        const low = Math.min(mine.y, yours.y), high = Math.max(mine.y, yours.y), rise = up(t), pull = during(t, .2 * D, .41 * D, .57 * D, .76 * D);
        // Bring the forearms up towards the helper's reach while the sitter
        // is low, then let the joined arms settle as their shoulders rise.
        const centre = mine.clone().add(yours).multiplyScalar(.5).setY(.65 * low + .35 * high - (.103 + .042 * rise + .03 * pull) * plan.height);
        const aside = v().crossVectors(line, v(0, 1, 0)).multiplyScalar(side === 'left' ? -1 : 1);
        const position = centre.clone().addScaledVector(line, (.004 - .040 * rise - .032 * pull) * plan.height)
          .addScaledVector(aside, .002 * plan.height).add(v(0, .046 * plan.height, 0));
        const palm = v(0, -1, 0).addScaledVector(aside, -.3).normalize();
        const fingers = line.clone().addScaledVector(aside, .5).projectOnPlane(palm).normalize();
        return { position, turn: plan.turn(me, side, fingers, palm), pole: mine.clone().addScaledVector(line, -.05).addScaledVector(aside, .08).setY(centre.y - .15 + .085 * pull) };
      },
      // The second palm closes over the first person's sleeve. Keep the
      // wrist in line with its forearm as it comes around from above.
      restOn(plan, share) {
        const { human } = plan.people[0], me = plan.people[1].human, s = side === 'left' ? 'r' : 'l';
        const at = b => v().setFromMatrixPosition(human.bones[b + '_' + s].matrixWorld);
        const elbow = at('lowerarm'), wrist = at('hand'), axis = elbow.clone().sub(wrist).normalize();
        const away = v(s === 'l' ? 1 : -1, 0, 0).applyAxisAngle(v(0, 1, 0), plan.at.yaw * Math.PI / 180);
        const out = v(0, 1, 0).addScaledVector(away, .05).projectOnPlane(axis).normalize();
        // From the inside, reach across the crown of the sleeve. Tilting the
        // palm towards the wrist instead would put the thumb underneath.
        const over = away.clone().projectOnPlane(out).normalize();
        // The hand goes on from its own forearm as far as the sleeve lets it.
        const own = v().setFromMatrixPosition(me.bones['hand_' + side[0]].matrixWorld).sub(v().setFromMatrixPosition(me.bones['lowerarm_' + side[0]].matrixWorld)).projectOnPlane(out).normalize();
        const fingers = axis.clone().addScaledVector(over, 1.4).normalize().lerp(own, .2);
        return { bone: 'lowerarm_' + s, from: elbow.lerp(wrist, share), out, fingers,
          only: sleeve(s), shape: 'round', wide: .16 };
      } };
  };
  script.a = { arms: { left: arm(0)('left'), right: arm(0)('right') }, body: t => {
    const ready = soft(t, .02 * D, .2 * D), rise = up(t), back = soft(t, from, from + .75 * (to - from)), breath = Math.sin(2 * Math.PI * t / 4);
    const pull = during(t, .2 * D, .41 * D, .57 * D, .76 * D);
    return { x: 0, z: -.253 + .035 * ready - .112 * back - .092 * pull + .013 * soft(t, .7 * D, .9 * D), yaw: 0, hinge: .73, lean: 2 + 23 * ready - 23 * rise + .3 * breath, drop: .004 + .02 * ready * (1 - .8 * rise),
      feet: { left: { x: .13, z: -.2, turn: 6 }, right: { x: -.075, z: -.36, turn: -20 } }, head: { pitch: 12 * ready * (1 - rise), yaw: 0 }, morphs: { smile: .2 + .3 * rise } };
  } };
  const chair = {};
  script.b = { arms: { left: arm(1)('left'), right: arm(1)('right') }, body: t => {
    const rise = up(t), lean = 6 + 34 * soft(t, from, from + .35 * (to - from)) * (1 - rise);
    return { x: 0, z: toes + .19 * (1 - rise), yaw: 180, lean, drop: .004 + .25 * (1 - rise), feet: { left: { x: -.06, z: toes }, right: { x: .06, z: toes } }, morphs: { smile: .15 + .4 * rise },
      instead(person, _, t) {
        const { human } = person;
        human.setPose({ surfaceY: 0, root: { x: chair.x, z: chair.z, yaw: chair.yaw }, morphs: { smile: .15 + .4 * up(t) } });
        const rise = evaluateSitToStandPose(human.skeleton, chair.plan, clamp((t - from) / (to - from)) * (to - from));
        const { neck, head } = rigFor(human.skeleton), facing = rotation(Y, chair.yaw);
        if (neck) setWorld(neck, facing.clone().multiply(rotation(X, .31 * rise.trunkLean)));
        if (head) setWorld(head, facing.multiply(rotation(X, .15 * rise.trunkLean + .045)));
        human.root.updateMatrixWorld(true);
        return rise.trunkLean * 180 / Math.PI;
      } };
  } };
  script.prepare = (plan, turn) => {
    const { at, people } = plan, yaw = (at.yaw + 180) * Math.PI / 180, spot = v(0, 0, toes * H).applyAxisAngle(v(0, 1, 0), at.yaw * Math.PI / 180);
    Object.assign(chair, { x: at.x + spot.x, z: at.z + spot.z, yaw });
    // That solver counts its yaw the other way round.
    chair.plan = planSitToStand({ skeleton: people[1].human.skeleton, position: { x: chair.x, z: chair.z }, yaw: -yaw, duration: to - from, seatHeight });
    plan.seat = { position: chair.plan.seat.toArray(), yaw: at.yaw + 180 };
    plan.turn = turn;
  };
  return script;
}

// --- Dance hold --------------------------------------------------------------

// `a` leads. The box of a slow waltz: ahead, aside, close, back, aside, close.
function danceHold({ duration: D, seed }) {
  const unit = D / 9, first = 2.6 * unit, beat = .62 * unit, side = .13, ahead = .145, late = .02 * draw(keyOf(seed, 11), 0);
  const moved = (t, list) => {
    let x = 0, z = 0, lift = 0;
    for (const [n, dx, dz] of list) {
      const a = first + n * beat, end = a + .85 * beat, u = soft(t, a, end);
      x += dx * u;
      z += dz * u;
      lift += .017 * hill(t, a, end);
    }
    return { x, z, lift };
  };
  const near = [[0, 0, ahead], [2, -side, 0], [4, side, -ahead]], far = [[1, -side, ahead], [3, 0, -ahead], [5, side, 0]];
  const dancing = t => during(t, 1.7 * unit, 2.7 * unit, D - 2.6 * unit, D - 1.7 * unit);
  const beatWave = t => Math.sin(2 * Math.PI * (t - first) / (3 * beat)) * dancing(t);
  const script = { contact: 2.35 * unit, near: .035, contactAt: t => t > 2.2 * unit && t < D - 2 * unit };
  const raise = lag => t => during(t, (.2 + lag) * unit, (1.75 + lag) * unit, D - 1.7 * unit, D - .1 * unit), lie = lag => t => during(t, (1.1 + lag) * unit, (2.1 + lag) * unit, D - 2 * unit, D - 1 * unit);
  const rest = s => ({ own: [s * .14, -.02, .04], pole: [s * .4, -.2, -1] });
  const keys = (s, open, end, pole) => [{ t: 0, ...rest(s) }, { t: .2 * unit, ...rest(s) }, { t: 1.3 * unit, ...open, pole }, { t: 2 * unit, ...end, pole, rest: true }, { t: D - 1.9 * unit, ...end, pole, rest: true }, { t: D - 1.2 * unit, ...open, pole }, { t: D - .1 * unit, ...rest(s) }, { t: D, ...rest(s) }];
  let clasp, way = [1, .1, 0, .415, .019], swivel = [0, 0];
  // The joined hands stay out to the leader's left, clear of both faces.
  const joined = (plan, who, _, t) => {
    const chests = plan.people.map(({ human }) => v().setFromMatrixPosition(human.bones.spine_03.matrixWorld)), middle = chests[0].clone().add(chests[1]).multiplyScalar(.5);
    const yaw = (plan.at.yaw + 6 * beatWave(t)) * Math.PI / 180, line = v(Math.sin(yaw), 0, Math.cos(yaw)), left = v(line.z, 0, -line.x);
    const shoulders = [shoulderOf(plan.people[0], 'left'), shoulderOf(plan.people[1], 'right')];
    const heads = plan.people.map(({ human }) => v().setFromMatrixPosition(human.bones.head.matrixWorld));
    const [aside, ahead, spin, separation, aboveShoulder] = way;
    const farther = Math.max(...heads.map(head => head.clone().sub(middle).dot(left)));
    const centre = middle.addScaledVector(left, farther + separation);
    // Keep the hold between the shorter person's chin and shoulder.
    // Reserve reach for the width of the clasp as both partners turn.
    const lowShoulder = Math.min(...shoulders.map(p => p.y));
    const height = Math.min(lowShoulder + aboveShoulder + .006 * beatWave(t), ...shoulders.map((shoulder, i) => {
      const { bones, root } = plan.people[i].human, s = i ? 'r' : 'l';
      const reach = .94 * root.scale.x * (bones['lowerarm_' + s].position.length() + bones['hand_' + s].position.length());
      const across = Math.hypot(centre.x - shoulder.x, centre.z - shoulder.z);
      return shoulder.y + Math.sqrt(Math.max(.02, reach * reach - across * across));
    }));
    centre.y = height;
    const dir = left.clone().multiplyScalar(aside).add(v(0, .50, 0)).addScaledVector(line, ahead).normalize();
    const palm = line.clone().addScaledVector(dir, -dir.dot(line)).normalize().applyAxisAngle(dir, spin), lead = plan.turn(plan.people[0], 'left', dir, palm);
    const own = new Matrix4().compose(centre.addScaledVector(dir, -.045).addScaledVector(palm, -.012), lead, v(1, 1, 1)), shoulder = shoulders[who];
    if (who) own.multiply(clasp.place);
    const position = v().setFromMatrixPosition(own), turn = new Quaternion().setFromRotationMatrix(own);
    const axis = position.clone().sub(shoulder).normalize();
    const pole = v(0, -.12, 0).addScaledVector(line, who ? .18 : -.18).applyAxisAngle(axis, swivel[who]);
    return { position, turn, pole: position.clone().add(shoulder).multiplyScalar(.5).add(pole) };
  };
  script.a = { arms: {
    left: { raise: raise(0), lie: lie(0), held: joined, keys: keys(1, { own: [.22, .3, .1] }, { own: [.27, .36, .1] }, [.4, -1, 0]) },
    right: { raise: raise(.05), lie: lie(.05), on: { bone: 'spine_03', from: [.84, .64, 0], out: [.3, 0, -1], fingers: [-1, .10, 0], shape: 'rest',
      spots: [[.61, .71, 0], [.75, .68, 0], [.86, .65, 0], [.98, .60, 0], [1.08, .58, 0], [1.16, .55, 0]] },
      keys: keys(-1, { own: [-.17, .23, .2] }, { on: [.12, .22, -.07] }, [-1, -.35, 0]) } },
  body: body(0) };
  script.b = { arms: {
    right: { raise: raise(.05), lie: lie(0), held: joined, keys: keys(-1, { own: [-.22, .3, .1] }, { own: [-.27, .36, .1] }, [-.4, -1, 0]) },
    left: { raise: raise(.1), lie: lie(.15), keys: keys(1, { own: [.17, .3, .17] }, { on: [-.14, .26, .02] }, [1, -.7, -.1]),
      on: { arm: 'right', world(plan) {
        const { human } = plan.people[0], a = v().setFromMatrixPosition(human.bones.upperarm_r.matrixWorld), b = v().setFromMatrixPosition(human.bones.lowerarm_r.matrixWorld), axis = b.clone().sub(a).normalize();
        const chest = plan.people.map(({ human }) => v().setFromMatrixPosition(human.bones.spine_03.matrixWorld)), line = ground(chest[1].sub(chest[0])), out = v(0, 1, 0).addScaledVector(v(-line.z, 0, line.x), .62);
        out.addScaledVector(axis, -out.dot(axis)).normalize();
        const share = .43 + .26 * clamp((a.y - shoulderOf(plan.people[1], 'left').y - .02) / .18);
        return { bone: 'upperarm_r', from: a.lerp(b, share), out, fingers: axis.clone().multiplyScalar(-.62).addScaledVector(line, -.55), only: /^upperarm.*_r$/, shape: 'rest', wide: .16 };
      } } } },
  body: body(1) };
  function body(i) {
    const sign = i ? 1 : -1;
    return t => {
      const [mine, others] = i ? [far, near] : [near, far], step = [moved(t - late * i, mine), moved(t - late * i, others)];
      const sway = beatWave(t), start = during(t, 0, unit, D - unit, D), across = -sign * .042, apart = .142;
      const place = (f, offset) => ({ x: across - sign * offset + f.x, z: sign * apart + f.z, lift: f.lift, turn: Math.sign(offset) * 5 });
      const [left, right] = [place(step[0], .046), place(step[1], -.072)];
      // Move the hips over the shoe that stays as the other one glides.
      const share = .5 + 19 * (left.lift - right.lift);
      const x = left.x + share * (right.x - left.x), z = left.z + share * (right.z - left.z);
      return { x, z, yaw: (i ? 180 : 0) + 6 * sway, lean: i ? -5 : -4, hinge: .25, side: 2.2 * sign * sway, drop: .006 + .003 * dancing(t), feet: { left, right },
        head: { yaw: (i ? 34 : 29) * start, pitch: -4 * start }, morphs: { smile: .3 + .2 * dancing(t) } };
    };
  }
  script.prepare = (plan, turn) => {
    plan.turn = turn;
    plan.people.forEach(({ human }) => human.root.updateMatrixWorld(true));
  };
  // Turn the joined hands until both wrists can follow them.
  script.settle = function* (plan, strain, fit) {
    let best;
    const testArm = (i, angle) => {
      swivel[i] = angle;
      const cost = strain(i, i ? 'right' : 'left') + .04 * angle ** 2;
      return { angle, cost, arm: forearmOf(plan.people[i], i ? 'r' : 'l') };
    };
    const preference = ([aside, ahead, spin], held) => .06 * (Math.abs(aside - .95) + Math.abs(ahead) + .3 * Math.abs(spin)) - .02 * held.grip;
    const [lead, follow] = plan.people.map(({ human }) => shaped(human));
    for (const cross of [45, 65, 85, 105]) {
      const held = claspHands(lead, 'left', follow, 'right', { cross: cross * Math.PI / 180 });
      clasp = held;
      const candidates = [];
      swivel = [0, 0];
      for (const [separation, aboveShoulder] of [[.410, .014], [.423, .028], [.435, .010], [.418, .036]]) {
        for (const aside of [.55, .9, 1.25]) for (const ahead of [-.38, 0, .38]) for (const spin of [-1.2, -.8, -.4, 0, .4, .8]) {
          way = [aside, ahead, spin, separation, aboveShoulder];
          const a = testArm(0, 0), b = testArm(1, 0);
          candidates.push({ way, cost: a.cost + b.cost + armRoom(a.arm, b.arm) + preference(way, held) });
          yield;
        }
      }
      candidates.sort((a, b) => a.cost - b.cost);
      for (const candidate of candidates.slice(0, 6)) {
        way = candidate.way;
        swivel = [0, 0];
        const angles = [0, -.35, .35, -.7, .7, -1.05, 1.05];
        const [lead, follow] = [0, 1].map(i => angles.map(angle => testArm(i, angle)));
        yield;
        for (const a of lead) for (const b of follow) {
          const cost = a.cost + b.cost + armRoom(a.arm, b.arm) + preference(way, held);
          if (!best || cost < best.cost) best = { cost, way, held, swivel: [a.angle, b.angle] };
        }
      }
    }
    ({ way, held: clasp, swivel } = best);
    fit(clasp);
    script.a.arms.left.values = clasp.angles[0];
    script.b.arms.right.values = clasp.angles[1];
  };
  return script;
}

export const closeScripts = {
  embrace: { write: embrace, duration: 7.5, least: 5, most: 20 },
  dance_hold: { write: danceHold, duration: 9, least: 7, most: 20 },
  assisted_rise: { write: assistedRise, duration: 5, least: 3.5, most: 15 },
};
