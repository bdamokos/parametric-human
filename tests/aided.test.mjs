import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { evaluateAided, evaluatePropel, evaluatePush, fitAid, groundSlope, planAided, planPropel, planPush, steadyCycle } from 'parametric-human/solvers';
import { createAid, walkingAids } from 'parametric-human/props/aids';
import { syntheticHuman } from './support/synthetic.mjs';

const degree = Math.PI / 180, route = [[0, 0], [0, 3.2]];
const person = (options = {}) => assembleHuman(syntheticHuman(), options);
const each = Object.entries(walkingAids).flatMap(([aid, { support: { patterns } }]) => patterns.map(pattern => [aid, pattern]));
const at = b => b.getWorldPosition(new Vector3()), up = q => new Vector3(0, 1, 0).applyQuaternion(q);
// The point of an aid that a hand holds.
const gripOf = (aid, { position, quaternion }, side) => new Vector3(aid.support.hands === 2 ? aid.support.grip.x * (side === 'left' ? 1 : -1) : 0, aid.support.length, 0).applyQuaternion(quaternion).add(position);
const walk = (human, plan, each, hz = 60) => { for (let i = 0; i <= plan.duration * hz; i++) each(evaluateAided(human, plan, i / hz), i / hz); };

test('an aid is set for its user', () => {
  const small = person(), tall = person({ heightScale: 1.12 });
  for (const type of Object.keys(walkingAids)) {
    const a = fitAid(small, type), b = fitAid(tall, type);
    assert.ok(Math.abs(a.support.bend - walkingAids[type].support.elbow) < .5 && a.support.bend >= 20 && a.support.bend <= 30, type + ' bends the elbow by ' + a.support.bend);
    assert.ok(b.support.length > 1.08 * a.support.length, type);
    assert.ok(Math.abs(fitAid(small, type, { offset: .05 }).support.length - a.support.length - .05) < 1e-9);
    assert.ok(fitAid(small, type, { offset: .05 }).support.bend > a.support.bend + 8);
  }
  assert.equal(fitAid(small, 'crutches').id, 'forearm-crutch');
  assert.throws(() => fitAid(small, 'broom'), /Unknown walking aid/);
  assert.throws(() => planAided({ human: small, aid: 'walker', pattern: 'four-point', route }), /patterns/);
  // A record of your own keeps what it carries for others.
  const own = { ...walkingAids.stick, id: 'folding-stick', model: 'stick', extensions: { shop: { price: 12 } } };
  assert.deepEqual(planAided({ human: small, aid: own, route }).aid.extensions, own.extensions);
  assert.throws(() => fitAid(small, { schema: 1, label: 'Handcart', mass: 9 }), /Handcart has no `support`/);
  small.dispose(); tall.dispose();
});

test('hands stay on the grips, tips and feet stay where they stand, and nothing jumps', () => {
  const human = person();
  for (const [type, pattern] of each) {
    const plan = planAided({ human, aid: type, pattern, route }), last = {}, name = type + ' ' + pattern;
    let slide = 0, miss = 0, floor = Infinity, sharpest = 0, tilt = 0, moved = 0, before = [];
    walk(human, plan, o => {
      for (const [key, aid] of Object.entries(o.aids)) {
        floor = Math.min(floor, aid.position.y);
        tilt = Math.max(tilt, Math.acos(up(aid.quaternion).y));
        if (aid.planted && last[key]?.planted) slide = Math.max(slide, Math.hypot(aid.position.x - last[key].at.x, aid.position.z - last[key].at.z));
        if (last[key] && !aid.planted) moved++;
        last[key] = { planted: aid.planted, at: aid.position.clone() };
      }
      for (const [side, hand] of Object.entries(o.hands)) {
        miss = Math.max(miss, hand.positionError);
        // The palm lies on the grip: wrist and grip are most of a palm apart.
        const d = at(human.bones['hand_' + side[0]]).distanceTo(gripOf(plan.aid, o.aids[side] ?? o.aids.frame, side));
        assert.ok(d > .05 && d < .13, name + ' holds the grip at ' + d);
      }
      const points = ['head', 'pelvis', 'hand_l', 'hand_r'].map(b => at(human.bones[b]));
      if (before.length === 2) points.forEach((p, i) => { sharpest = Math.max(sharpest, p.clone().add(before[0][i]).addScaledVector(before[1][i], -2).length() * 3600); });
      before = [...before.slice(-1), points];
    });
    assert.ok(moved > 10, name);
    assert.ok(miss < .002, name + ' misses the grip by ' + miss);
    assert.ok(slide < .004, name + ' slides by ' + slide + ' in a frame');
    assert.ok(floor > -.001, name);
    assert.ok(tilt < 25 * degree, name + ' tilts ' + tilt / degree);
    assert.ok(sharpest < 80, name + ' jerks at ' + sharpest);
    const end = evaluateAided(human, plan, plan.duration);
    assert.ok(Math.abs(end.feet.right.ankle.z - route[1][1]) < .06, name + ' ends at ' + end.feet.right.ankle.z);
  }
  human.dispose();
});

test('a stick goes with the weaker leg on the other side and takes weight then', () => {
  const human = person();
  for (const side of ['left', 'right']) {
    const plan = planAided({ human, aid: 'stick', weaker: { side, strength: .5 }, route }), hand = side === 'left' ? 'right' : 'left';
    let together = 0, all = 0, alone = 0, helped = 0;
    walk(human, plan, o => {
      assert.deepEqual(Object.keys(o.aids), [hand]);
      all++;
      if (o.aids[hand].planted === o.feet[side].planted) together++;
      const { left, right } = o.feet;
      if (o.feet[side].planted && !(left.planted && right.planted)) helped = Math.max(helped, o.force[hand]);
      if (!o.feet[side].planted) alone = Math.max(alone, o.force[hand]);
    });
    assert.ok(together > .85 * all, together / all + '');
    assert.ok(helped > .08 * plan.weight && helped < .3 * plan.weight && alone < .3 * helped, helped + ' N against ' + alone);
  }
  human.dispose();
});

test('each gait puts its supports down in its own order', () => {
  const human = person(), order = (aid, pattern) => {
    const plan = planAided({ human, aid, pattern, weaker: { side: 'left' }, route }), { moves } = plan.supports;
    // The moves of the second cycle, those that start together as one.
    const own = moves.slice().sort((a, b) => a.start - b.start), begin = own.findIndex((m, i) => i > 1 && m.who === own[0].who), count = own.slice(begin + 1).findIndex(m => m.who === own[0].who) + 1;
    return { plan, list: own.slice(begin, begin + count).map(m => m.who) };
  };
  assert.deepEqual(order('forearm-crutch', 'four-point').list, ['rightTip', 'leftFoot', 'leftTip', 'rightFoot']);
  assert.deepEqual(order('walker', 'step-to').list, ['frame', 'leftFoot', 'rightFoot']);
  assert.deepEqual(new Set(order('forearm-crutch', 'three-point').list), new Set(['rightTip', 'leftTip', 'leftFoot', 'rightFoot']));
  for (const [pattern, past] of [['swing-to', false], ['swing-through', true]]) {
    const { plan, list } = order('axillary-crutch', pattern);
    assert.deepEqual(list, ['rightTip', 'leftTip', 'rightFoot'], 'the left foot stays off the floor');
    const { moves } = plan.supports, foot = moves.filter(m => m.who === 'rightFoot')[1], tip = moves.filter(m => m.who === 'rightTip' && m.end < foot.start).at(-1);
    assert.equal(foot.to > tip.to, past, pattern);
    let low = Infinity, both = 0;
    walk(human, plan, o => {
      low = Math.min(low, o.feet.left.ankle.y - human.root.position.y);
      both = Math.max(both, o.force.left + o.force.right);
    }, 20);
    assert.ok(low > .12, 'the spared foot comes down to ' + low);
    assert.ok(Math.abs(both / plan.weight - 1) < .03, 'the arms carry it all for a moment: ' + both / plan.weight);
  }
  human.dispose();
});

test('a cuff holds the forearm, a grip that is wrong shows in the trunk and the shoulders', () => {
  const human = person(), crutch = planAided({ human, aid: 'forearm-crutch', route }), { support: { cuff } } = crutch.aid;
  walk(human, crutch, o => {
    for (const [side, { position, quaternion }] of Object.entries(o.aids)) {
      const c = new Vector3(...cuff.centre);
      if (side === 'right') c.x *= -1;
      c.applyQuaternion(quaternion).add(position);
      const elbow = at(human.bones['lowerarm_' + side[0]]), wrist = at(human.bones['hand_' + side[0]]), along = wrist.clone().sub(elbow), t = c.clone().sub(elbow).dot(along) / along.lengthSq(), off = elbow.clone().addScaledVector(along, t).distanceTo(c);
      assert.ok(off < .035, 'the forearm leaves the middle of the cuff by ' + off);
      assert.ok(t * along.length() > .025, 'the cuff stays below the elbow');
    }
  }, 15);
  const stand = offset => {
    const o = evaluateAided(human, planAided({ human, aid: fitAid(human, 'stick', { offset }), route }), 0), { left, right } = { left: at(human.bones.upperarm_l), right: at(human.bones.upperarm_r) };
    return { lean: o.lean, higher: right.y - left.y, bend: o.hands.right.elbowFlex };
  };
  const low = stand(-.12), fit = stand(0), high = stand(.12);
  assert.ok(low.lean > fit.lean + 3 * degree, 'a short stick stoops: ' + low.lean / degree);
  assert.ok(low.higher < fit.higher - .008, 'and pulls the trunk to its side');
  assert.ok(high.higher > fit.higher + .008 && high.bend > fit.bend + 15 * degree, 'a long one lifts the shoulder');
  human.dispose();
});

test('on a slope tips and soles lie on the floor and the trunk stays above them', () => {
  const human = person();
  for (const pitch of [5, -5]) for (const [type, pattern] of [['stick'], ['walker'], ['forearm-crutch', 'four-point'], ['axillary-crutch', 'swing-through']]) {
    const ground = groundSlope({ pitch, start: .8 }), name = [type, pattern, pitch].join(' '), plan = planAided({ human, aid: type, pattern, route, ground });
    walk(human, plan, o => {
      for (const [side, hand] of Object.entries(o.hands)) assert.ok(hand.positionError < .002, name + ' misses the grip on the ' + side);
      for (const { position: p, planted, quaternion } of Object.values(o.aids)) {
        if (planted) assert.ok(Math.abs(p.y - ground(p.x, p.z)) < .012, name + ' stands ' + (p.y - ground(p.x, p.z)) + ' above the floor');
        assert.ok(up(quaternion).y > Math.cos(27 * degree), name + ' tilts ' + Math.acos(up(quaternion).y) / degree);
      }
      for (const side of ['left', 'right']) {
        const toe = at(human.bones['ball_' + side[0]]);
        assert.ok(toe.y > ground(toe.x, toe.z) + .004, name + ' puts the toes ' + (toe.y - ground(toe.x, toe.z)) + ' above the floor');
      }
      assert.ok(o.lean > -.02 && o.lean < 27 * degree, name + ' leans ' + o.lean / degree);
    }, 20);
  }
  human.dispose();
});

test('any moment can be read on its own, at any scale', () => {
  const human = person({ heightScale: .92 }), plan = planAided({ human, aid: 'forearm-crutch', pattern: 'swing-through', route: [[0, 0], [0, 2], [2, 2]] }), read = t => { evaluateAided(human, plan, t); return ['hand_l', 'foot_r', 'head'].map(b => at(human.bones[b])); };
  const once = read(4.2);
  read(9); read(.3);
  read(4.2).forEach((p, i) => assert.ok(p.distanceTo(once[i]) < 1e-9));
  assert.throws(() => evaluateAided(human, plan, NaN), /seconds/);
  human.dispose();
});

test('a steady cycle ends in the pose that it starts from', () => {
  const human = person(), long = [[0, 0], [0, 8]], { skeleton } = human, joints = ['head', 'hand_l', 'hand_r', 'foot_l', 'foot_r'].map(name => human.bones[name]);
  const plans = [...each.map(([aid, pattern]) => [aid + ' ' + pattern, planAided({ human, aid, pattern, route: long, variability: 0 }), evaluateAided]),
    ['pram', planPush({ skeleton, thing: 'pram', route: long, variability: 0 }), (h, plan, t) => evaluatePush(skeleton, plan, t)],
    ['chair', planPropel({ rider: human, route: long }), evaluatePropel]];
  for (const [name, plan, evaluate] of plans) {
    const { start, duration } = steadyCycle(plan), pose = t => { human.setPose({}); evaluate(human, plan, t); const hips = at(human.bones.pelvis); return joints.map(b => at(b).sub(hips)); };
    assert.ok(start > 1 && duration > .5 && start + duration < plan.duration - 1, name);
    const a = pose(start), b = pose(start + duration);
    a.forEach((p, i) => assert.ok(p.distanceTo(b[i]) < .02, name + ' ends ' + p.distanceTo(b[i]) + ' away'));
  }
  assert.throws(() => steadyCycle(planAided({ human, aid: 'forearm-crutch', pattern: 'swing-through', route: [[0, 0], [0, 1.2]] })), /longer route/);
  human.dispose();
});

test('the models stand on the floor and carry their grip where the solver holds it', () => {
  const human = person();
  for (const type of Object.keys(walkingAids)) for (const quality of ['high', 'low']) {
    const aid = fitAid(human, type), group = createAid(aid, { quality });
    let low = Infinity, near = Infinity, triangles = 0;
    const p = new Vector3(), grip = gripOf(aid, { position: new Vector3(), quaternion: group.quaternion }, 'left');
    group.traverse(({ geometry, material }) => {
      if (!geometry) return;
      assert.match(material.name, /^Thing_/);
      const { position } = geometry.attributes;
      triangles += position.count / 3;
      for (let i = 0; i < position.count; i++) { p.fromBufferAttribute(position, i); low = Math.min(low, p.y); near = Math.min(near, Math.hypot(p.x - grip.x, p.y - grip.y) + Math.max(0, Math.abs(p.z - grip.z) - .07)); }
    });
    assert.ok(Math.abs(low) < .004, type + ' stands at ' + low);
    assert.ok(near < aid.support.grip.radius * 1.2, type + ' has its grip ' + near + ' away');
    assert.ok(triangles < (quality === 'low' ? 3500 : 14000), type + ' has ' + triangles);
    group.userData.dispose();
  }
  assert.throws(() => createAid('stick'), /Fit the aid/);
  human.dispose();
});
