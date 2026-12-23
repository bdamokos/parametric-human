// Collarbone, shoulder blade and upper arm as one mechanism. No bases needed.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { armPlane, shoulderGirdle, shoulderRhythm, shoulderYield, solveHandChain, SHOULDER_REST } from 'parametric-human/solvers';
import { syntheticHuman } from './support/synthetic.mjs';

const base = syntheticHuman(), DEG = Math.PI / 180;
const near = (a, b, tolerance, label) => assert.ok(Math.abs(a - b) <= tolerance, `${label}: ${a} is not ${b}`);
const at = bone => bone.getWorldPosition(new Vector3());
const along = (elevation, plane, sign = 1) => new Vector3(
  sign * Math.sin(elevation * DEG) * Math.cos(plane * DEG), -Math.cos(elevation * DEG), Math.sin(elevation * DEG) * Math.sin(plane * DEG));

// Ludewig et al. 2009: bone pins in twelve shoulders, arm raised in the
// scapular plane, with the span between abduction and flexion.
test('the rhythm follows bone-pin measurements up to 120°', () => {
  for (const [elevation, c, s] of [[30, [23, 11, 0], [37, 11, -13]], [120, [39, 17, 31], [35, 50, 8]]]) {
    const { clavicle, scapula } = shoulderRhythm({ elevation, plane: 40 });
    for (const [i, name] of ['retraction', 'elevation', 'roll'].entries()) near(clavicle[name], c[i], 5, `collarbone ${name} at ${elevation}°`);
    for (const [i, name] of ['internal', 'upward', 'tilt'].entries()) near(scapula[name], s[i], 5, `blade ${name} at ${elevation}°`);
  }
  const side = shoulderRhythm({ elevation: 90, plane: 0 }), front = shoulderRhythm({ elevation: 90, plane: 90 });
  near(side.clavicle.retraction - front.clavicle.retraction, 15, 4, 'retraction, side against front');
  near(front.scapula.internal - side.scapula.internal, 14.5, 3, 'internal rotation, front against side');
  const rest = shoulderRhythm({ elevation: 0 });
  for (const bone of ['clavicle', 'scapula']) for (const key in SHOULDER_REST[bone]) near(rest[bone][key], SHOULDER_REST[bone][key], .5, 'rest ' + bone + ' ' + key);
});

test('both shoulders move alike and without jumps over the whole reach', () => {
  const human = assembleHuman(base), girdle = shoulderGirdle(human.skeleton), { bones } = human;
  const names = ['clavicle_', 'scapula_', 'upperarm_half_', 'upperarm_twist_01_', 'upperarm_twist_02_'];
  human.setPose({});
  const chest = at(girdle.chest), pose = (elevation, plane, roll) => {
    for (const [s, sign] of [['l', 1], ['r', -1]]) {
      girdle.pose(s, girdle.aim(s, along(elevation, plane, sign), roll * DEG));
      girdle.drive(s);
    }
    const [l, r] = ['l', 'r'].map(s => at(bones['upperarm_' + s]).sub(chest));
    near(l.x, -r.x, 1e-6, 'mirrored x'); near(l.y, r.y, 1e-6, 'mirrored y'); near(l.z, r.z, 1e-6, 'mirrored z');
    return names.map(name => bones[name + 'l'].getWorldQuaternion(new Quaternion()));
  };
  for (const roll of [-80, 0, 80]) for (let plane = -80; plane <= 135; plane += 21.5) {
    let last = null;
    for (let elevation = 2; elevation <= 176; elevation += 2) {
      const now = pose(elevation, plane, roll);
      if (last) now.forEach((q, i) => assert.ok(q.angleTo(last[i]) < 6 * DEG, `${names[i]} jumped at ${elevation}° in plane ${plane}°, roll ${roll}°`));
      last = now;
    }
  }
  human.dispose();
});

// Behind the back and across the chest have rules of their own. Halfway round
// through the body one must turn into the other, also close to the vertical.
test('collarbone and blade have no seam behind the body', () => {
  for (const elevation of [8, 20, 45, 60, 100, 170]) {
    let last = null;
    for (let plane = 0; plane <= 360; plane += 2) {
      const { clavicle, scapula } = shoulderRhythm({ ...armPlane(along(elevation, plane), 'l') }), now = [...Object.values(clavicle), ...Object.values(scapula)];
      if (last) now.forEach((angle, i) => near(angle, last[i], 3, `angle ${i} at ${elevation}°, plane ${plane}°`));
      last = now;
    }
  }
});

test('an arm that something else has turned keeps its direction', () => {
  const human = assembleHuman(base), girdle = shoulderGirdle(human.skeleton), { upperarm_l: arm, scapula_l: blade } = human.bones;
  human.setPose({});
  const before = blade.quaternion.clone();
  arm.quaternion.premultiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 1));
  const asked = arm.getWorldQuaternion(new Quaternion()), local = arm.quaternion.clone();
  human.setPose({});
  arm.quaternion.copy(local);
  girdle.settle('l');
  near(arm.getWorldQuaternion(new Quaternion()).angleTo(asked), 0, 1e-4, 'the arm in the world');
  assert.ok(blade.quaternion.angleTo(before) > 5 * DEG, 'the blade follows');
  human.dispose();
});

// The torso leans first and the shoulder stretches for what is left, so a
// further target never bends the elbow more.
test('reaching further straightens the elbow', () => {
  const human = assembleHuman(base), { bones } = human, length = at(bones.upperarm_l).distanceTo(at(bones.lowerarm_l)) + at(bones.lowerarm_l).distanceTo(at(bones.hand_l));
  let last = Infinity;
  for (const share of [.8, .9, 1, 1.1]) {
    human.setPose({});
    solveHandChain(human.skeleton, 'left', { position: at(bones.upperarm_l).add(new Vector3(0, 0, share * length)) });
    const [a, b, c] = ['upperarm_l', 'lowerarm_l', 'hand_l'].map(name => at(bones[name])), bend = b.clone().sub(a).angleTo(c.sub(b)) / DEG;
    assert.ok(bend < last + 1, `${bend.toFixed(0)}° at ${share} arm lengths, ${last.toFixed(0)}° before`);
    last = bend;
  }
  human.dispose();
});

test('the upper arm keeps the asked direction and its roll is spread along it', () => {
  const human = assembleHuman(base), girdle = shoulderGirdle(human.skeleton), { bones } = human;
  human.setPose({});
  const turn = name => bones[name].getWorldQuaternion(new Quaternion());
  const parts = ['upperarm_twist_01_l', 'upperarm_twist_02_l', 'upperarm_l'], rolls = {};
  for (const roll of [0, 60]) {
    const direction = along(80, 30);
    girdle.pose('l', girdle.aim('l', direction, roll * DEG));
    girdle.drive('l');
    assert.ok(at(bones.lowerarm_l).sub(at(bones.upperarm_l)).normalize().distanceTo(direction) < 1e-6);
    rolls[roll] = parts.map(turn);
  }
  [.25, .62, 1].forEach((share, i) => near(rolls[0][i].angleTo(rolls[60][i]) / DEG, 60 * share, .01, parts[i]));
  human.dispose();
});

test('a shrug and a load on the hand survive the hand solver', () => {
  const human = assembleHuman(base), { bones } = human;
  human.setPose({});
  const target = { position: at(bones.hand_l).add(new Vector3(-.05, .15, .2)) };
  const height = (pose, extra) => {
    human.setPose(pose);
    const [result] = [solveHandChain(human.skeleton, 'left', { ...target, ...extra })].flat();
    assert.ok(at(bones.hand_l).distanceTo(target.position) < 1e-4);
    return { y: at(bones.upperarm_l).y, result };
  };
  const plain = height({}), shrug = height({ joints: { clavicle_l: { lift: 18 } } });
  assert.ok(shrug.y - plain.y > .03, 'a shrug lifts the shoulder under a fixed hand');
  assert.ok(height({}, { force: new Vector3(0, -200, 0) }).y < plain.y - .008, 'a suitcase pulls the shoulder down');
  assert.ok(height({}, { force: new Vector3(0, 300, 0) }).y > plain.y + .015, 'leaning on the hand pushes it up');
  near(height({}).y, plain.y, 1e-9, 'nothing stays behind');
  human.dispose();
});

test('a load moves the shoulder by a bounded amount', () => {
  assert.deepEqual(shoulderYield({}), { lift: 0, protract: 0 });
  assert.ok(shoulderYield({ up: -1e5 }).lift > -6 && shoulderYield({ up: 1e5 }).lift < 16);
  assert.throws(() => shoulderYield({ up: NaN }), TypeError);
});

// Past the end of the range the skin of the upper arm turns inside out.
test('an arm stops rolling where a shoulder does, without a jump', () => {
  const human = assembleHuman(base), { bones } = human;
  const turned = (side, controls) => {
    human.setPose({ joints: { ['shoulder_' + side]: controls } });
    return ['upperarm_', 'lowerarm_'].map(name => bones[name + side].getWorldQuaternion(new Quaternion()));
  };
  for (const side of ['l', 'r']) {
    const over = twist => turned(side, { raise: 175, twist });
    over(90).forEach((q, i) => {
      assert.ok(q.angleTo(over(170)[i]) < 1e-6, 'no roll beyond the range');
      near(q.angleTo(over(0)[i]) / DEG, 60, 3, 'the range that is left overhead');
    });
    near(turned(side, {})[0].angleTo(turned(side, { twist: 90 })[0]) / DEG, 90, 1e-3, 'a hanging arm turns freely');
    for (const twist of [-170, 90, 170]) for (const lifted of ['raise', 'abduct']) {
      let last;
      for (let angle = 0; angle <= 175; angle += 2.5) {
        const [now] = turned(side, { [lifted]: angle, twist });
        if (last) assert.ok(now.angleTo(last) / DEG < 8, `jump at ${lifted} ${angle}, twist ${twist}`);
        last = now;
      }
    }
  }
  human.dispose();
});

test('a misspelt shoulder control is refused with the right names', () => {
  const human = assembleHuman(base);
  for (const [entry, names] of [
    [{ joints: { clavicle_l: { shrug: 20 } } }, /shrug.*lift, protract/], [{ joints: { shoulder: { raise: 9 } } }, /shoulder_l/],
    [{ handForce: { l: [0, -300, 0] } }, /left, right/], [{ handForce: [0, -300, 0] }, /left: \[x, y, z\]/], [{ handForce: { left: [0, NaN, 0] } }, /handForce\.left/],
    [{ dominantHand: 'l' }, /left, right/],
  ]) assert.throws(() => human.setPose(entry), names);
  const position = at(human.bones.hand_l);
  assert.throws(() => solveHandChain(human.skeleton, 'left', { position, shoulder: { shrug: 5 } }), /shrug.*lift, protract/);
  human.dispose();
});
