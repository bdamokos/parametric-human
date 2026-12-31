// Yawn, cough, sneeze, stretch and rubbed eyes over any pose.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Line3, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createTouch, planSitting } from 'parametric-human/solvers';
import { PHYSIO_GESTURES, planGesture } from '../src/solvers/gestures-physio.mjs';
import { patch, patchPoint } from '../src/shared/hand-contact.mjs';
import { posing, smooth, touching } from './support/continuity.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const at = (human, name) => human.bones[name].getWorldPosition(new Vector3());
const show = (human, pose) => (human.setPose(pose), human.root.updateMatrixWorld(true));

test('without a hand the body moves smoothly and ends as it began, late starts included', () => {
  const human = assembleHuman(syntheticHuman()), under = t => ({ surfaceY: 0, root: { x: .1 * Math.sin(t) }, joints: { head: { yaw: 5 } } });
  for (const kind of ['yawn', 'cough', 'sneeze', 'stretch']) {
    const plan = planGesture(human, { kind, start: 1.5, seed: 4, pose: under, ...kind !== 'stretch' && { cover: false } });
    for (const t of [0, 1.5, plan.duration, plan.duration + 3]) assert.deepEqual(plan.pose(t), under(t), kind + ' leaves something behind at ' + t);
    smooth(kind, posing(human)(t => human.setPose(plan.pose(t))), { from: 1.4, to: plan.duration + .1, step: 1 / 30, fastest: { ...Object.fromEntries(['l', 'r'].flatMap(s => ['hand_', 'middle_01_', 'index_03_', 'thumb_03_'].map(b => [b + s, 5]))) } });
    const names = Object.values(plan.events);
    assert.ok(names.every(t => t >= 1.5 && t <= plan.duration), kind + ' names a moment outside itself');
  }
});

test('the mouth of a yawn is widest with the eyes shut, and shut at the end', () => {
  const human = assembleHuman(syntheticHuman());
  for (const seed of [1, 2, 3]) {
    const plan = planGesture(human, { kind: 'yawn', cover: false, seed, pose: { surfaceY: 0 } }), wide = plan.pose((plan.events.peak + plan.events.exhale) / 2), last = plan.pose(plan.events.closed + .1);
    assert.ok(plan.duration > 5 && plan.duration < 7, 'a yawn of ' + plan.duration + ' s');
    assert.ok(wide.morphs.jaw_open > .9 && wide.morphs.blink > .9 && wide.joints.head.pitch < -9);
    assert.ok(last.morphs.jaw_open < .02);
  }
});

test('nonsense is refused', () => {
  const human = assembleHuman(syntheticHuman());
  assert.throws(() => planGesture(human, { kind: 'hiccup' }), /sneeze/);
  assert.throws(() => planGesture(human, { kind: 'yawn', cover: 'hat' }), /elbow/);
  assert.throws(() => planGesture(human, { kind: 'stretch', cover: 'hand' }), /cover/);
  assert.throws(() => planGesture(human, { kind: 'cough', hand: 'both' }), /left or right/);
  assert.throws(() => planGesture(human, { kind: 'cough', strength: 1 }), /Unknown option strength/);
  assert.throws(() => planGesture(human, { kind: 'cough', intensity: 9 }), /intensity/);
});

// Where the lips are, and how far they are from the middle of the arm near the
// elbow, sleeve and flesh included.
function lipsOf(human, side) {
  const touch = createTouch(human), spot = touch.resolve(touch.anchor('lips', side), side);
  return spot.point.clone().applyMatrix4(human.bones[spot.bone].matrixWorld);
}
function fromArm(human, s, lips) {
  const [shoulder, elbow, wrist] = ['upperarm_', 'lowerarm_', 'hand_'].map(name => at(human, name + s));
  return Math.min(...[[shoulder, elbow], [elbow, wrist]].map(([a, b]) => new Line3(a, b).closestPointToPoint(lips, true, new Vector3()).distanceTo(lips)));
}
const folder = process.env.HUMAN_BASES, options = { skip: !folder && 'set HUMAN_BASES to the folder with the GLB files' };
test('hand and elbow come before the mouth and stay out of the face, standing and seated', options, async () => {
  for (const [sex, recipe] of [['female', { build: 'soft', wardrobe: ['breton', 'chinos'] }], ['male', { build: 'lean', wardrobe: ['oxford_shirt', 'chinos'] }]]) {
    const human = assembleHuman(await loadHuman(join(folder, sex + '_base.glb')), recipe), seated = planSitting(human, { seat: .45, seed: 2, hands: 'thighs' }).pose;
    for (const [kind, cover, moment, pose] of [['yawn', 'hand', e => (e.peak + e.exhale) / 2, { surfaceY: 0 }], ['sneeze', 'elbow', e => e.burst + .19, { surfaceY: 0 }], ['cough', 'elbow', e => e.burst + .1, seated]]) {
      const plan = planGesture(human, { kind, cover, hand: 'right', pose });
      show(human, plan.pose(moment(plan.events)));
      const lips = lipsOf(human, 'r'), label = `${sex} ${kind} into the ${cover}`;
      if (cover === 'elbow') {
        const far = fromArm(human, 'r', lips);
        assert.ok(far > .035 && far < .085, `${label}: the lips are ${(1000 * far).toFixed(0)} mm from the middle of the arm`);
      } else {
        const { contact, release } = plan.events;
        for (const t of [contact - .15, contact, release, release + .15]) {
          const { jaw_open, expr_jaw_drop } = plan.pose(t).morphs;
          assert.ok(Math.max(jaw_open, expr_jaw_drop) < .02, `${label}: the lips part while the hand is moving`);
        }
        const { depth } = createTouch(human).measure('right', 'lips').sink, far = at(human, 'middle_01_r').distanceTo(lips);
        assert.ok(depth < .004, `${label}: the hand is ${(1000 * depth).toFixed(1)} mm in the face`);
        assert.ok(far < .08, `${label}: the hand is ${(1000 * far).toFixed(0)} mm from the lips`);
      }
    }
    human.dispose();
  }
});

test('a hand comes to the face and leaves it without a jump', options, async () => {
  const human = assembleHuman(await loadHuman(join(folder, 'female_base.glb')), { wardrobe: ['breton', 'chinos'] });
  for (const kind of PHYSIO_GESTURES) {
    const plan = planGesture(human, { kind, pose: { surfaceY: 0 } });
    assert.ok(plan.reached !== false, kind + ' does not get there');
    // By this name the young refuse the pose. A sleeve that is folded for the first time
    // can leave the arm of the next pose 3 µm off.
    assert.equal(plan.pose(plan.duration / 2).reflex, kind);
    smooth(kind, posing(human)(t => human.setPose(plan.pose(t))), { to: plan.duration + .05, step: 1 / 20, ...touching, fastest: 5, memory: 1e-5 });
  }
  const rub = planGesture(human, { kind: 'rub_eyes', pose: { surfaceY: 0 } });
  show(human, rub.pose((rub.events.contact + rub.events.release) / 2));
  assert.ok(at(human, 'index_02_r').distanceTo(at(human, 'eye_r')) < .06, 'the knuckles are off the eye');
  human.dispose();
});

test('mouth covers and the rubbing knuckle line up on a short and a tall face', options, async t => {
  const misses = [];
  for (const [sex, heightScale] of [['female', .93], ['male', 1.07]]) {
    const human = assembleHuman(await loadHuman(join(folder, sex + '_base.glb')), { heightScale, wardrobe: ['oxford_shirt', 'chinos'] });
    try {
      const touch = createTouch(human), head = human.bones.head;
      const bind = human.skeleton.boneInverses[human.skeleton.bones.indexOf(head)].clone().invert();
      const scope = { hand: 'right', pose: { surfaceY: 0 }, seed: 1 };

      for (const [kind, pad, time] of [
        ['yawn', 'palm@.82,0', e => e.peak + .18],
        ['cough', 'index.proximal.radial', e => e.burst + .08],
        ['rub_eyes', 'index.distal.radial', e => e.contact + .34],
      ]) {
        const plan = planGesture(human, { ...scope, kind });
        show(human, plan.pose(time(plan.events)));
        const eye = kind === 'rub_eyes';
        const { now, skin, at: frame } = touch.measure('right', eye ? 'eye' : 'lips');
        const contact = patchPoint(skin, patch(skin, pad)).applyQuaternion(frame.q).add(frame.p).applyMatrix4(bind);
        const middle = eye
          ? head.worldToLocal(at(human, 'eye_r')).applyMatrix4(bind).add(new Vector3(.005, -.002, 0))
          : now.point.clone().applyMatrix4(bind).add(new Vector3(0, -.5 * human.mouth.opening * human.meta.mouth.scale, 0));
        const dx = (contact.x - middle.x) * human.root.scale.x, dy = (contact.y - middle.y) * human.root.scale.x;
        const error = Math.hypot(dx, dy);
        const max = eye ? .013 : .019;
        t.diagnostic(`${sex} ${kind}: ${(1000 * error).toFixed(1)} mm from centre`);
        if (!(error < max)) {
          misses.push(`${sex} ${kind}: contact is ${(1000 * dx).toFixed(1)} mm across and ${(1000 * dy).toFixed(1)} mm above centre`);
        }
      }
    } finally { human.dispose(); }
  }
  assert.equal(misses.length, 0, misses.join('\n'));
});
