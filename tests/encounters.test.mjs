import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { solveHandChain } from 'parametric-human/solvers';
import { evaluateGuiding, evaluateHandover, evaluateHandshake, planGuiding, planHandover, planHandshake } from 'parametric-human/solvers/encounters';

const folder = process.env.HUMAN_BASES, skip = !folder && 'set HUMAN_BASES to the folder with the GLB files';
const at = bone => new Vector3().setFromMatrixPosition(bone.matrixWorld);
const figure = async (sex, recipe) => assembleHuman(await loadHuman(join(folder, sex + '_base.glb')), recipe);
// Age and build are morphs, which the hands have to be measured with.
const pair = () => Promise.all([figure('female', { heightScale: .93, wardrobe: ['long_sleeve', 'jeans', 'court_sneaker'] }), figure('male', { age: 72, heightScale: 1.07, morphs: { weight: .3 }, wardrobe: ['oxford_shirt', 'chinos', 'penny_loafer'] })]);
const bottle = { massKg: .6, parts: [{ id: 'body', type: 'cylinder', radius: .033, height: .21 }], handles: [{ part: 'body', style: 'wrap', offset: -.056 }, { part: 'body', style: 'wrap', offset: .056 }] };
// How a joint lies in the frame of something else, for telling whether it stays there.
const seen = (from, bone) => { const p = new Vector3(), q = new Quaternion(); from.clone().invert().multiply(bone.matrixWorld).decompose(p, q, new Vector3()); return { p: p.multiplyScalar(new Vector3().setFromMatrixScale(from).x), q }; };
const stays = (a, b, limit, what) => {
  assert.ok(a.p.distanceTo(b.p) < limit, `${what}: ${(1e3 * a.p.distanceTo(b.p)).toFixed(1)} mm`);
  assert.ok(a.q.angleTo(b.q) < 5 * limit, `${what}: ${(57.3 * a.q.angleTo(b.q)).toFixed(1)} degrees`);
};
const gap = (one, two) => {
  let least = Infinity;
  for (const a of one) for (const b of two) for (let i = 0; i <= 6; i++) for (let k = 0; k <= 6; k++)
    least = Math.min(least, a.a.clone().lerp(a.b, i / 6).distanceTo(b.a.clone().lerp(b.b, k / 6)) - a.r - b.r);
  return least;
};

test('a small and a tall person shake hands, pass a bottle and walk as guide and guided', { skip }, async t => {
  const [small, tall] = await pair();

  await t.test('the hands of a handshake hold each other and hang before and after', () => {
    const plan = planHandshake(small, tall), { start, meet, apart, end } = plan.times, [one, two] = plan.clasp.links();
    // Neither through the other, and not beside it.
    const depth = gap(one, two);
    assert.ok(depth > -.006 && depth < .002, `the hands are ${(1e3 * depth).toFixed(1)} mm apart`);
    const hands = { a: small.bones.hand_r, b: tall.bones.hand_r }, elbows = [small, tall].map(({ bones }) => at(bones.lowerarm_r).y);
    let hold;
    for (let s = meet + .01; s < apart; s += .13) {
      const { a, b, touching } = evaluateHandshake(plan, s);
      assert.ok(touching && a.error.position < .002 && b.error.position < .002, 'an arm falls short at ' + s);
      const now = seen(hands.a.matrixWorld, hands.b);
      if (s > meet + .02 && s < apart - .02) stays(hold ??= now, now, .003, 'the hands slip at ' + s.toFixed(2));
    }
    assert.ok(plan.point.y > Math.min(...elbows) - .1 && plan.point.y < Math.max(...elbows) + .15, 'the hands meet at ' + plan.point.y);
    // They look each other in the face, up and down.
    evaluateHandshake(plan, meet + 1);
    assert.ok(at(small.bones.head).distanceTo(at(tall.bones.head)) > .5);
    for (const when of [start - .1, end + .1]) {
      evaluateHandshake(plan, when);
      for (const who of ['a', 'b']) assert.ok(hands[who].getWorldPosition(new Vector3()).y < .56 * (who === 'a' ? 1.62 : 1.9), who + ' keeps the hand up at ' + when);
    }
  });

  await t.test('a bottle is always in a hand on its way from one to the other', () => {
    const plan = planHandover(tall, small, bottle, { giverHand: 'left' }), { taken, released, end } = plan.times, hands = { a: tall.bones.hand_l, b: small.bones.hand_r }, first = {};
    let before;
    for (let s = 0; s <= plan.duration; s += .1) {
      const { object: { position, rotation }, holder, a, b } = evaluateHandover(plan, s), frame = new Matrix4().compose(new Vector3(...position), new Quaternion(...rotation), new Vector3(1, 1, 1));
      for (const who of holder === 'both' ? ['a', 'b'] : [holder]) {
        const now = seen(frame, hands[who]);
        stays(first[who] ??= now, now, .003, `the bottle slips from ${who} at ${s.toFixed(1)} s`);
      }
      assert.ok(new Vector3(0, 1, 0).applyQuaternion(new Quaternion(...rotation)).y > .999, 'the bottle tips');
      if (before) assert.ok(before.distanceTo(new Vector3(...position)) < .16, 'the bottle jumps at ' + s);
      before = new Vector3(...position);
      assert.ok(a && b);
    }
    assert.ok(taken < released && released < end);
    // It ends up near the one who took it.
    assert.ok(before.distanceTo(at(small.bones.spine_03)) < before.distanceTo(at(tall.bones.spine_03)));
    assert.throws(() => planHandover(tall, small, { ...bottle, handles: bottle.handles.slice(1) }), /two handles/);
    assert.throws(() => planHandover(tall, small, bottle, { distance: 4 }), RangeError);
    assert.throws(() => planHandover(tall, tall, bottle), TypeError);
    assert.throws(() => planHandshake(tall, small, { distanse: 1 }), /distance/);
  });

  await t.test('a book lies on the fingers with the thumbs on top, and no arm goes through a waist', () => {
    const book = { massKg: .4, parts: [{ id: 'book', half: [.11, .0125, .155] }], handles: [-1, 1].map(z => ({ part: 'book', style: 'grip', point: [0, 0, .155 * z], normal: [0, 0, z] })) };
    const plan = planHandover(small, tall, book), { start, taken, released, end } = plan.times;
    for (const s of [start, taken, released + .5, released + .8, end]) {
      evaluateHandover(plan, s);
      for (const { bones, skeleton } of [small, tall]) {
        if (s === taken) assert.ok(at(bones.thumb_03_r).y > at(bones.middle_03_r).y + .01, 'the thumb is below the book');
        const { clearance } = solveHandChain(skeleton, 'right', { position: at(bones.hand_r), quaternion: bones.hand_r.getWorldQuaternion(new Quaternion()), elbowPole: at(bones.lowerarm_r), elbowFixed: true }, { spine: false });
        assert.ok(clearance > -.004, `a forearm is ${(-1e3 * clearance).toFixed()} mm inside at ${s.toFixed(2)} s`);
      }
    }
  });

  await t.test('the hand stays above the elbow of the guide, fingers inside and thumb outside', () => {
    for (const [guide, guided, side, points] of [[small, tall, 'right', [{ x: 0, z: 0 }, { x: 0, z: 3 }]], [tall, small, 'left', [{ x: 0, z: 0 }, { x: .4, z: 2 }, { x: 1.8, z: 3.4 }]]]) {
      const plan = planGuiding(guide, guided, { points, side }), s = side[0], o = s === 'l' ? 'r' : 'l';
      let first;
      for (let i = 0; i <= 14; i++) {
        const { error } = evaluateGuiding(plan, i / 14 * plan.duration), now = seen(guide.bones['upperarm_' + s].matrixWorld, guided.bones['hand_' + o]);
        assert.ok(error.position < .004, `the arm falls ${(1e3 * error.position).toFixed(1)} mm short at ${i}`);
        stays(first ??= now, now, .005, side + ' hand slides on the arm at ' + i);
        const heading = new Vector3().subVectors(at(guide.bones.thigh_l), at(guide.bones.thigh_r)).setY(0).normalize(), out = heading.clone().multiplyScalar(side === 'left' ? 1 : -1), ahead = new Vector3(-heading.z, 0, heading.x);
        const behind = at(guide.bones.pelvis).sub(at(guided.bones.pelvis)).dot(ahead);
        assert.ok(behind > .1 && behind < .6, `${behind.toFixed(2)} m behind at ${i}`);
        const arm = at(guide.bones['upperarm_' + s]).lerp(at(guide.bones['lowerarm_' + s]), .75), beside = name => at(guided.bones[name + '_03_' + o]).sub(arm).dot(out);
        assert.ok(beside('thumb') > beside('middle') + .02, 'the thumb is not on the outside at ' + i);
      }
    }
  });
  small.dispose();
  tall.dispose();
});
