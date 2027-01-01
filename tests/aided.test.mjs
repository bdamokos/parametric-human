import { join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { evaluateAided, evaluateHandrail, evaluateLocomotionPose, evaluatePropel, evaluatePush, fitAid, groundSlope, groundStairs, planAided, planFootsteps, planHandrail, planPropel, planPush, steadyCycle } from 'parametric-human/solvers';
import { aids, createAid, readAid } from 'parametric-human/props/aids';
import { lowChair, syntheticHuman } from './support/synthetic.mjs';

const degree = Math.PI / 180, route = [[0, 0], [0, 3.2]];
const person = (options = {}) => assembleHuman(syntheticHuman(), options);
const walkers = Object.keys(aids).filter(id => aids[id].support), each = walkers.flatMap(aid => aids[aid].support.patterns.map(pattern => [aid, pattern]));
const at = b => b.getWorldPosition(new Vector3()), up = q => new Vector3(0, 1, 0).applyQuaternion(q);
// The point of an aid that a hand holds.
const gripOf = (aid, { position, quaternion }, side) => new Vector3(aid.support.hands === 2 ? aid.support.grip.x * (side === 'left' ? 1 : -1) : 0, aid.support.length, 0).applyQuaternion(quaternion).add(position);
const walk = (human, plan, each, hz = 60) => { for (let i = 0; i <= plan.duration * hz; i++) each(evaluateAided(human, plan, i / hz), i / hz); };

test('an aid is set for its user', () => {
  const small = person(), tall = person({ heightScale: 1.12 });
  for (const type of walkers) {
    const a = fitAid(small, type), b = fitAid(tall, type);
    assert.ok(Math.abs(a.support.bend - aids[type].support.elbow) < .5 && a.support.bend >= 20 && a.support.bend <= 40, type + ' bends the elbow by ' + a.support.bend);
    assert.ok(b.support.length > 1.08 * a.support.length, type);
    assert.ok(Math.abs(fitAid(small, type, { offset: .05 }).support.length - a.support.length - .05) < 1e-9);
    assert.ok(fitAid(small, type, { offset: .05 }).support.bend > a.support.bend + 8);
  }
  assert.throws(() => fitAid(small, 'broom'), /Unknown aid/);
  assert.throws(() => planAided({ human: small, aid: 'walker', pattern: 'four-point', route }), /patterns/);
  // A record of your own keeps what it carries for others.
  const own = { ...aids.stick, id: 'folding-stick', model: 'stick', extensions: { shop: { price: 12 } } };
  assert.deepEqual(planAided({ human: small, aid: own, route }).aid.extensions, own.extensions);
  assert.throws(() => fitAid(small, 'pram'), /Pram has no `support`/);
  // Radians instead of degrees, a misspelt field, a record that changed after it
  // was read, a frame without the place of its grips.
  const { support } = aids.stick, bad = change => () => fitAid(small, { ...aids.stick, ...change });
  assert.throws(bad({ support: { ...support, elbow: .47 } }), /support\.elbow should be at least 5, .*in degrees; it is 0\.47/);
  assert.throws(bad({ suport: support }), /suport is not a field/);
  const mine = structuredClone(aids.stick);
  assert.equal(readAid(mine).mass, .35);
  mine.mass = .5;
  assert.equal(readAid(mine).mass, .5);
  mine.feet.r = -1;
  assert.throws(() => readAid(mine), /feet\.r should be above 0/);
  assert.throws(() => fitAid(small, { ...aids.walker, support: { ...aids.walker.support, grip: { radius: .0165 } } }), /needs `support\.grip\.x`/);
  assert.throws(() => planAided({ human: small, aid: 'walker', route, ground: groundStairs() }), /ground without steps.*pickup walker/);
  assert.throws(() => planAided({ human: small, aid: 'crutches', pattern: 'three-point', bearing: 2, route }), /bearing from 0 to 1/);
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

// The faults to catch: the wrong leg first, a stick that is left behind on the step
// below, a tip on an edge or through a riser, and a stick that hangs off the hand.
test('on stairs the stronger leg goes up first, and the stick and the weaker leg go down first', () => {
  const human = person();
  for (const [rise, run, side] of [[.17, .29, 'left'], [-.17, .29, 'right'], [.2, .25, 'right'], [-.2, .25, 'left']]) {
    const count = 3, ground = groundStairs({ rise, run, count, start: 1 }), plan = planAided({ human, aid: 'stick', weaker: { side, strength: .5 }, route: [[0, 0], [0, 1.8 + run * 2]], ground });
    const what = `${rise} by ${run}, weak ${side}`, hand = side === 'left' ? 'right' : 'left', level = p => Math.round(ground(p.x, p.z) / rise), arrived = { stick: [], weaker: [], stronger: [] }, length = plan.aid.support.length;
    let past = [];
    walk(human, plan, (o, t) => {
      const { position, quaternion, planted, gap } = o.aids[hand], shaft = up(quaternion);
      for (const [name, at, down] of [['stick', position, planted], ['weaker', o.feet[side].ankle, o.feet[side].planted], ['stronger', o.feet[hand].ankle, o.feet[hand].planted]]) if (down) arrived[name][level(at)] ??= t;
      assert.ok(gap < .002, `${what}: the stick hangs ${gap} m up at ${t} s`);
      for (let y = 0; y < length; y += .03) {
        const p = position.clone().addScaledVector(shaft, y), over = p.y - Math.max(ground(p.x, p.z - .012), ground(p.x, p.z + .012));
        assert.ok(over > (y ? .01 : -.001), `${what}: the stick is in a step at ${t} s, ${y} m above its tip`);
      }
      if (planted) for (const by of [-.03, .03]) assert.equal(level({ x: position.x, z: position.z + by }), level(position), `${what}: the tip is on an edge at ${t} s`);
      if (past.length === 2) assert.ok(position.clone().add(past[0]).addScaledVector(past[1], -2).length() < .008, `${what}: the stick jumps at ${t} s`);
      past = [...past, position.clone()].slice(-2);
    });
    for (let k = 1; k <= count; k++) {
      const [stick, weaker, stronger] = [arrived.stick[k], arrived.weaker[k], arrived.stronger[k]];
      assert.ok(rise > 0 ? stronger < weaker && stronger < stick : stick < weaker && weaker < stronger, `${what}, step ${k}: stick ${stick}, weaker leg ${weaker}, stronger leg ${stronger}`);
      assert.ok(Math.abs(stick - weaker) < .3, `${what}, step ${k}: the stick does not go with the weaker leg`);
    }
  }
  human.dispose();
});

test('on stairs crutches go with the weaker leg, and a leg that may not bear touches no step', () => {
  const human = person(), foot = new Vector3();
  for (const [aid, rise, run, side, bearing, hand] of [['crutches', .17, .29, 'left', .4], ['crutches', -.17, .29, 'right', 0], ['axillary_crutches', .2, .25, 'right', 0], ['axillary_crutches', -.2, .25, 'left', .4], ['crutches', -.17, .29, 'left', 0, 'left'], ['axillary_crutches', .17, .29, 'left', 0, 'right']]) {
    const count = 3, ground = groundStairs({ rise, run, count, start: 1 }), plan = planAided({ human, aid, bearing, hand, weaker: { side }, route: [[0, 0], [0, 1.8 + run * 2]], ground });
    const what = `${aid} ${rise} by ${run}, weak ${side} ${bearing}, ${hand ?? 'both hands'}`, strong = side === 'left' ? 'right' : 'left', level = p => Math.round(ground(p.x, p.z) / rise), arrived = { crutches: [], weaker: [], stronger: [] }, length = plan.aid.support.length, past = {};
    assert.deepEqual(plan.holding, hand ? [hand] : ['left', 'right'], what);
    walk(human, plan, (o, t) => {
      const tips = Object.entries(o.aids), leg = o.feet[side], other = o.feet[strong];
      if (tips.every(([, a]) => a.planted && level(a.position) === level(tips[0][1].position))) arrived.crutches[level(tips[0][1].position)] ??= t;
      if (leg.planted) arrived.weaker[level(leg.ankle)] ??= t;
      if (other.planted) arrived.stronger[level(other.ankle)] ??= t;
      for (const [name, { position, quaternion, planted, gap }] of tips) {
        const shaft = up(quaternion);
        assert.ok(gap < .002, `${what}: the ${name} crutch hangs ${gap} m up at ${t} s`);
        for (let y = 0; y < length; y += .05) {
          const p = position.clone().addScaledVector(shaft, y), over = p.y - Math.max(ground(p.x, p.z - .012), ground(p.x, p.z + .012));
          assert.ok(over > (y ? .01 : -.001), `${what}: the ${name} crutch is in a step at ${t} s, ${y} m above its tip`);
        }
        if (planted) for (const by of [-.03, .03]) assert.equal(level({ x: position.x, z: position.z + by }), level(position), `${what}: the ${name} tip is on an edge at ${t} s`);
        const [a, b] = past[name] ?? [];
        if (a) assert.ok(position.clone().add(a).addScaledVector(b, -2).length() < .008, `${what}: the ${name} crutch jumps at ${t} s`);
        past[name] = [b, position.clone()];
      }
      // Nobody floats: with the stronger leg in the air the crutches stand.
      if (other.swing > .1 && other.swing < .9) assert.ok(tips.every(([, a]) => a.planted) && o.load[strong] < .02 * plan.weight, `${what}: nothing carries at ${t} s`);
      assert.ok(o.load[side] <= (bearing + .001) * plan.weight, `${what}: the weaker leg takes ${o.load[side]} N at ${t} s`);
      assert.ok(Math.abs(o.load.left + o.load.right + (o.rail ?? 0) + tips.reduce((sum, [name]) => sum + o.force[name], 0) - plan.weight) < .001 * plan.weight, `${what}: the loads miss the weight at ${t} s`);
      if (!bearing) {
        assert.ok(!leg.planted);
        // Under the heel, the ball and the tip of the shoe.
        const along = new Vector3(Math.sin(leg.yaw) * Math.cos(leg.pitch), Math.sin(leg.pitch), Math.cos(leg.yaw) * Math.cos(leg.pitch));
        for (const [name, on, under] of [['foot', -.06, .09], ['ball', 0, .035], ['ball', .085, .035]]) {
          foot.copy(at(human.bones[`${name}_${side[0]}`])).addScaledVector(along, on).y -= under * Math.cos(leg.pitch);
          assert.ok(foot.y - ground(foot.x, foot.z) > .02, `${what}: the shoe is ${foot.y - ground(foot.x, foot.z)} m above a step at ${t} s`);
        }
        const [a, b] = past.foot ?? [];
        if (a) assert.ok(leg.ankle.clone().add(a).addScaledVector(b, -2).length() < .008, `${what}: the foot jumps at ${t} s`);
        past.foot = [b, leg.ankle.clone()];
      }
    });
    for (let k = 1; k <= count; k++) {
      const { [k]: crutches } = arrived.crutches, { [k]: weaker = crutches } = arrived.weaker, { [k]: stronger } = arrived.stronger;
      assert.ok(rise > 0 ? stronger < weaker && stronger < crutches : crutches <= weaker && weaker < stronger, `${what}, step ${k}: crutches ${crutches}, weaker leg ${weaker}, stronger leg ${stronger}`);
      assert.ok(Math.abs(crutches - weaker) < .3, `${what}, step ${k}: the crutches do not go with the weaker leg`);
    }
  }
  assert.throws(() => planAided({ human, aid: 'crutches', pattern: 'swing-through', route, ground: groundStairs() }), /three-point on steps/);
  human.dispose();
});

test('on stairs the other hand meets the rail without a jump', () => {
  const human = person();
  for (const [aid, rise] of [['crutches', .17], ['crutches', -.17], ['stick', -.17]]) {
    const run = .29, end = .8 + run * 2, top = rise * 3, y = .9, ground = groundStairs({ rise, run, count: 3, start: .8 }), plan = planAided({ human, aid, hand: 'left', bearing: aid === 'stick' ? undefined : 0, weaker: { side: 'right' }, route: [[0, 0], [0, end + 1]], ground });
    const rail = planHandrail({ skeleton: human.skeleton, route: plan.walk, body: t => evaluateAided(human, plan, t), points: [[-.4, y, .35], [-.4, y + Math.max(0, rise), .8], [-.4, y + top - Math.min(0, rise), end], [-.4, y + top, end + .45]] });
    let past = [], held = 0;
    walk(human, plan, (_, t) => {
      if (evaluateHandrail(human.skeleton, rail, t).hold !== null) held++;
      const p = at(human.bones.hand_r);
      if (past.length === 2) assert.ok(p.clone().add(past[0]).addScaledVector(past[1], -2).length() < .015, `${aid} ${rise}: the hand jumps at ${t} s`);
      past = [...past, p].slice(-2);
    });
    assert.ok(held > 60, `${aid} ${rise}: the hand holds the rail for ${held} frames`);
  }
  human.dispose();
});

test('the weaker leg takes its share of the weight and the arms take the rest', () => {
  const human = person(), carried = (aid, pattern, options) => {
    const plan = planAided({ human, aid, pattern, route, ...options }), most = { leg: 0, arms: 0, off: 0, up: 0 };
    walk(human, plan, ({ load, force, aids: tips, feet }) => {
      const arms = force.left + force.right;
      most.leg = Math.max(most.leg, load.left / plan.weight); most.arms = Math.max(most.arms, arms / plan.weight);
      most.off = Math.max(most.off, Math.abs(load.left + load.right + arms - plan.weight) / plan.weight);
      most.up = Math.max(most.up, [...Object.values(tips), feet.left, feet.right].filter(s => !s.planted).length);
    }, 30);
    assert.ok(most.off < .02, pattern + ' loses ' + most.off + ' of the weight');
    return most;
  };
  for (const bearing of [.1, .3, 1]) {
    const { leg, arms } = carried('crutches', 'three-point', { bearing });
    assert.ok(Math.abs(leg - bearing) < .03, `the leg takes ${leg} and not ${bearing}`);
    assert.ok(Math.abs(arms - Math.max(.03, 1 - bearing)) < .03, 'the arms take ' + arms);
  }
  const four = carried('crutches', 'four-point', { weaker: { side: 'left', strength: .6 } });
  assert.ok(Math.abs(four.leg - .6) < .03 && four.arms < .45, JSON.stringify(four));
  assert.equal(four.up, 1, 'three of the four supports are always on the floor');
  const walker = carried('walker', 'step-to', { weaker: { side: 'left', strength: .6 } });
  assert.ok(walker.arms < .45, 'a walker carries ' + walker.arms);
  human.dispose();
});

test('a walk may have any length', () => {
  const human = person();
  for (const [aid, pattern] of each) for (const length of [.3, 1, 1.3]) {
    const plan = planAided({ human, aid, pattern, route: [[0, 0], [0, length]] }), { feet } = evaluateAided(human, plan, plan.duration);
    assert.ok(Math.abs(feet.right.ankle.z - length) < .06, `${aid} ${pattern} ends at ${feet.right.ankle.z} and not at ${length}`);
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
  assert.deepEqual(order('crutches', 'four-point').list, ['rightTip', 'leftFoot', 'leftTip', 'rightFoot']);
  assert.deepEqual(order('walker', 'step-to').list, ['frame', 'leftFoot', 'rightFoot']);
  assert.deepEqual(new Set(order('crutches', 'three-point').list), new Set(['rightTip', 'leftTip', 'leftFoot', 'rightFoot']));
  for (const [pattern, past] of [['swing-to', false], ['swing-through', true]]) {
    const { plan, list } = order('axillary_crutches', pattern);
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
  const human = person(), crutch = planAided({ human, aid: 'crutches', route }), { support: { cuff } } = crutch.aid;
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
  for (const pitch of [5, -5]) for (const [type, pattern] of [['stick'], ['walker'], ['crutches', 'four-point'], ['axillary_crutches', 'swing-through']]) {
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
  const human = person({ heightScale: .92 }), plan = planAided({ human, aid: 'crutches', pattern: 'swing-through', route: [[0, 0], [0, 2], [2, 2]] }), read = t => { evaluateAided(human, plan, t); return ['hand_l', 'foot_r', 'head'].map(b => at(human.bones[b])); };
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
    ['chair', planPropel({ rider: human, chair: lowChair, route: long }), evaluatePropel]];
  for (const [name, plan, evaluate] of plans) {
    const { start, duration } = steadyCycle(plan), pose = t => { human.setPose({}); evaluate(human, plan, t); const hips = at(human.bones.pelvis); return joints.map(b => at(b).sub(hips)); };
    assert.ok(start > 1 && duration > .5 && start + duration < plan.duration - 1, name);
    const a = pose(start), b = pose(start + duration);
    a.forEach((p, i) => assert.ok(p.distanceTo(b[i]) < .02, name + ' ends ' + p.distanceTo(b[i]) + ' away'));
  }
  assert.throws(() => steadyCycle(planAided({ human, aid: 'crutches', pattern: 'swing-through', route: [[0, 0], [0, 1.2]] })), /longer route/);
  human.dispose();
});

// How far the shoulders turn against the hips and back within a stride, in degrees.
const line = (human, bone) => { const v = at(human.bones[bone + '_l']).sub(at(human.bones[bone + '_r'])); return Math.atan2(v.z, v.x) / degree; };
const twist = (human, pose, start, duration) => {
  const turns = Array.from({ length: 40 }, (_, i) => { pose(start + duration * i / 40); return line(human, 'upperarm') - line(human, 'thigh'); });
  return Math.max(...turns) - Math.min(...turns);
};
// Arms that hold on to something do not swing. Behind a pram people were measured
// to turn the trunk 11.4 degrees less (O'Sullivan et al. 2016).
const turnsLess = (human, name) => {
  const { skeleton } = human, long = [[0, 0], [0, 7]], free = planFootsteps({ skeleton, targetPos: { x: 0, z: 7 }, variability: 0 }), step = free.steps.length >> 1, start = free.steps[step].land;
  const own = twist(human, t => evaluateLocomotionPose(skeleton, free, start + t), 0, free.steps[step + 2].land - start);
  const held = (what, plan, pose) => { const { start, duration } = steadyCycle(plan), less = own - twist(human, t => pose(plan, t), start, duration); assert.ok(less > 9 && less < 14.5, `${name}, ${what}: the trunk turns ${less} degrees less than the ${own} of a free walk`); };
  for (const [aid, pattern] of [['crutches', 'two-point'], ['crutches', 'three-point'], ['crutches', 'four-point'], ['axillary_crutches', 'four-point'], ['walker', 'step-to']])
    held(aid + ' ' + pattern, planAided({ human, aid, pattern, route: long, variability: 0 }), (plan, t) => evaluateAided(human, plan, t));
  for (const thing of ['pram', 'rollator']) held(thing, planPush({ skeleton, thing, route: long, variability: 0 }), (plan, t) => evaluatePush(skeleton, plan, t));
};
test('the trunk turns less with both hands on crutches, a walker or a pram', () => {
  const human = person();
  turnsLess(human, 'synthetic');
  human.dispose();
});

test('the models stand on the floor and carry their grip where the solver holds it', () => {
  const human = person();
  for (const type of walkers) for (const level of ['live', 'crowd']) {
    const aid = fitAid(human, type), group = createAid(aid, { level });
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
    assert.ok(triangles < (level === 'crowd' ? 3500 : 14000), type + ' has ' + triangles);
    group.userData.dispose();
  }
  assert.throws(() => createAid('stick'), /Fit the aid/);
  human.dispose();
});

// On the real figures, where hips, shoes and arms have their size: hands on the
// grips, tips on the floor and beside the shoes, and knees and elbows that go
// through their straightest without a snap.
for (const sex of process.env.HUMAN_BASES ? ['female', 'male'] : []) test(`corners and cross slopes leave ${sex} hands on the grips and joints smooth`, async () => {
  const base = await loadHuman(join(process.env.HUMAN_BASES, sex + '_base.glb')), corner = [[0, 0], [0, 1.5], [1.5, 1.5]], across = degrees => x => Math.tan(degrees * degree) * x;
  const human = assembleHuman(base, { level: 'live' }), { bones } = human, joints = ['calf_l', 'calf_r', 'lowerarm_l', 'lowerarm_r'];
  for (const [aid, pattern, options] of [['crutches', 'two-point', { route: corner }], ['axillary_crutches', 'four-point', { route: corner }], ['stick', undefined, { route, ground: across(8) }], ['crutches', 'swing-through', { route }]]) {
    human.setPose({});
    const plan = planAided({ human, aid, pattern, ...options }), name = [aid, pattern].join(' '), before = [];
    walk(human, plan, ({ hands, aids: tips, feet }, t) => {
      for (const side of plan.holding) {
        const { position: p, planted } = tips[side], { ankle, yaw } = feet[side], beside = (side === 'left' ? 1 : -1) * ((p.x - ankle.x) * Math.cos(yaw) + (p.z - ankle.z) * Math.sin(yaw)), ahead = (p.z - ankle.z) * Math.cos(yaw) - (p.x - ankle.x) * Math.sin(yaw);
        assert.ok(hands[side].positionError < .003, `${name}: the ${side} hand is ${hands[side].positionError} off the grip at ${t}`);
        if (planted) assert.ok(Math.abs(p.y - (options.ground?.(p.x) ?? 0)) < .005, `${name}: the ${side} tip hangs ${p.y - (options.ground?.(p.x) ?? 0)} above the floor at ${t}`);
        if (planted && ahead > -.06 && ahead < .2) assert.ok(beside > .055, `${name}: the ${side} tip stands ${beside} beside the middle of the shoe at ${t}`);
      }
      const now = joints.map(j => at(bones[j]));
      if (before.length === 2) now.forEach((p, i) => { const jump = p.clone().add(before[0][i]).addScaledVector(before[1][i], -2).length(); assert.ok(jump < .02, `${name}: ${joints[i]} snaps by ${jump} at ${t}`); });
      before.push(now);
      if (before.length > 2) before.shift();
    });
  }
  human.dispose();
});

// Three of the four supports carry the weight at any moment of this gait. Here a
// support counts when the lowest place of the tip or of the drawn shoe is on the
// floor, whatever the solver says about it.
for (const sex of process.env.HUMAN_BASES ? ['female', 'male'] : []) test(`${sex} four-point gait keeps three supports on the floor, and the trunk turns less`, async () => {
  const base = await loadHuman(join(process.env.HUMAN_BASES, sex + '_base.glb')), v = new Vector3(), corner = [[0, 0], [0, 1.5], [1.5, 1.5]], short = [[0, 0], [0, 2]];
  const looks = { female: [{ build: 'soft', heightScale: .93 }, {}], male: [{ build: 'broad', heightScale: 1.06 }, {}] }[sex];
  for (const [k, look] of looks.entries()) {
    const human = assembleHuman(base, { level: 'live', ...look, wardrobe: ['basic_top', 'trousers', 'oxford_shoes'] }), shoes = human.lod[0].find(m => m.material.name === 'Garment_feet');
    if (k) turnsLess(human, sex);
    human.setPose({ surfaceY: 0 });
    human.root.updateMatrixWorld(true);
    const place = i => shoes.getVertexPosition(i, v).applyMatrix4(shoes.matrixWorld), soles = { left: [], right: [] };
    for (const i of new Set(shoes.geometry.index.array)) if (place(i).y < .012) soles[v.x > 0 ? 'left' : 'right'].push(i);
    const flat = () => 0, up = groundSlope({ pitch: 5, start: .6 }), down = groundSlope({ pitch: -5, start: .6 });
    for (const [aid, options] of k ? [['crutches', { route: corner }], ['axillary_crutches', { route: short, speed: .7 }]]
      : [['crutches', { route: short, ground: up }], ['crutches', { route: short, ground: down }], ['axillary_crutches', { route: corner, speed: .3 }], ['crutches', { route: short, weaker: { side: 'right', strength: .4 } }]]) {
      const { ground = flat } = options, plan = planAided({ human, aid, pattern: 'four-point', ...options });
      walk(human, plan, ({ aids: tips }, t) => {
        human.root.updateMatrixWorld(true);
        const low = Object.fromEntries([...Object.entries(tips).map(([side, { position: p }]) => [side + ' tip', p.y - ground(p.x, p.z)]),
          ...Object.entries(soles).map(([side, list]) => [side + ' shoe', list.reduce((low, i) => Math.min(low, place(i).y - ground(v.x, v.z)), Infinity)])]);
        const down = Object.values(low).filter(gap => gap < .006).length;
        assert.ok(down >= 3, `${aid} ${JSON.stringify(options)}: ${down} supports at ${t}: ${JSON.stringify(low)}`);
      }, 25);
    }
    human.dispose();
  }
});

// The tube of a crutch between knee and waist, against every dressed vertex that
// does not belong to an arm.
if (process.env.HUMAN_BASES) test('a crutch passes outside broad hips and a coat', async () => {
  const base = await loadHuman(join(process.env.HUMAN_BASES, 'female_base.glb')), v = new Vector3();
  for (const [aid, look] of [['axillary_crutches', { build: 'soft', wardrobe: ['basic_top', 'trousers', 'oxford_shoes'] }], ['crutches', { wardrobe: ['basic_top', 'trousers', 'peacoat', 'oxford_shoes'] }]]) {
    const human = assembleHuman(base, { level: 'live', ...look }), plan = planAided({ human, aid, pattern: 'three-point', route }), arms = human.skeleton.bones.map(b => /^(clavicle|upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_/.test(b.name));
    for (const t of [0, 2, 2.4, 2.8]) {
      const { position, quaternion } = evaluateAided(human, plan, t).aids.left, tube = Array.from({ length: 26 }, (_, i) => new Vector3(0, .4 + .02 * i, 0).applyQuaternion(quaternion).add(position));
      human.root.updateMatrixWorld(true);
      human.root.traverse(mesh => {
        if (!mesh.isSkinnedMesh || !mesh.visible) return;
        const { index, attributes: { position: points, skinIndex, skinWeight } } = mesh.geometry;
        for (const i of new Set(index?.array ?? points.array.keys())) {
          if (i >= points.count || [0, 1, 2, 3].some(j => arms[skinIndex.getComponent(i, j)] && skinWeight.getComponent(i, j) > .1)) continue;
          mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld);
          const near = tube[Math.round((v.y - tube[0].y) / (tube[1].y - tube[0].y))];
          if (near && Math.abs(v.z - near.z) < .02) assert.ok(v.x < near.x - plan.aid.support.shaft, `${aid}: ${mesh.name} comes ${v.x - near.x} m through the tube at ${t}`);
        }
      });
    }
    human.dispose();
  }
});
