// The root of the thumb, on the synthetic figure.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { dimensions, fitHand } from '../src/solvers/activity-pose.mjs';
import { fitBar, ringRod } from '../src/solvers/bar-grip.mjs';
import { HAND_LIMITS, SADDLE, anglesOf, handModel, saddleRoll, saddleTurn, shareRoll } from '../src/shared/hand-model.mjs';
import { coverOf } from '../src/shared/own-geometry.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const DEG = Math.PI / 180, { flex, roll } = HAND_LIMITS.thumb, abduct = [HAND_LIMITS.thumb.abduct[0], 20];
const sweep = visit => { for (let a = abduct[0]; a <= abduct[1]; a += 4) for (let f = flex[0]; f <= flex[1]; f += 4) for (let r = roll[0]; r <= roll[1]; r += 4) visit(a * DEG, f * DEG, r * DEG); };

// Catches a short formula that no longer says what the two measured axes do.
test('the thumb turns with its root as the two axes of the saddle joint make it', () => {
  assert.ok(Math.abs(SADDLE.flexion.angleTo(SADDLE.abduction) / DEG - 124) < 19, 'the axes stand 124 ± 19 degrees apart');
  let seen = 0;
  for (let bend = -30; bend <= 32; bend += 3) for (let lift = -28; lift <= 28; lift += 4) {
    const turn = saddleTurn(bend * DEG, lift * DEG), y = new Vector3(0, 1, 0).applyQuaternion(turn), a = Math.atan2(y.x, y.y), f = Math.atan2(y.z, Math.hypot(y.x, y.y));
    if (a < abduct[0] * DEG || a > abduct[1] * DEG || f < flex[0] * DEG || f > flex[1] * DEG) continue;
    const own = saddleTurn(0, 0).setFromAxisAngle(new Vector3(0, 0, 1), -a).multiply(saddleTurn(0, 0).setFromAxisAngle(new Vector3(1, 0, 0), f)).invert().multiply(turn);
    const off = Math.abs(-2 * Math.atan2(own.y, own.w) - saddleRoll(a, f)) / DEG;
    assert.ok(off < 5, `bent by ${bend} and lifted by ${lift} the bone turns ${off.toFixed(1)} degrees off`);
    seen++;
  }
  assert.ok(seen > 150);
});

// Catches a root that is wrung further than a joint goes, and one joint that
// waits for the other, which shows as a jerk half way into a pinch.
test('root and knuckle share the turn of the thumb', () => {
  sweep((a, f, r) => {
    const { base, roll: give } = shareRoll(a, f, r), next = shareRoll(a, f, r + .02 * DEG);
    assert.ok(Math.abs(base - saddleRoll(a, f)) < 30 * DEG, 'the loose joint turns no further than 30 degrees past its own way');
    assert.ok(give > 0 && give <= 1 && Math.abs(next.roll - give) < .002, 'the share changes without a step');
  });
  const pinch = shareRoll(18 * DEG, 24 * DEG, 80 * DEG).base, flat = shareRoll(-25 * DEG, -10 * DEG, -10 * DEG).base;
  assert.ok(pinch - flat > 40 * DEG && pinch - flat < 50 * DEG, `${(pinch - flat) / DEG} from a flat hand to a pinch`);
});

// Catches slopes that send the solver of the contacts the wrong way.
test('every angle moves the thumb the way its slope says', () => {
  const { skeleton } = assembleHuman(syntheticHuman()), step = 1e-6;
  for (const side of ['left', 'right']) {
    const model = handModel(skeleton, side), chain = model.digits.thumb, tip = chain[2], mark = new Vector3(.004, .02, .008), at = values => (model.solve(values), mark.clone().applyQuaternion(tip.q).add(tip.p));
    for (const thumb of [{ abduct: 18, flex: 26, roll: 78, mcp: 12, ip: 20 }, { abduct: -24, flex: -8, roll: 3, mcp: 4, ip: 2 }, { abduct: 2, flex: 36, roll: 40, mcp: 40, ip: 50 }]) {
      const values = anglesOf(model, { thumb });
      for (const angle of model.angles.filter(({ digit }) => digit === 'thumb')) {
        const less = Float64Array.from(values), more = Float64Array.from(values);
        less[angle.index] -= step;
        more[angle.index] += step;
        const real = at(more).sub(at(less)).divideScalar(2 * step), p = at(values), slope = new Vector3();
        for (const hinge of chain) for (const { index, line } of hinge.turns) if (index === angle.index) slope.add(line.clone().cross(p.clone().sub(hinge.p)));
        assert.ok(real.distanceTo(slope) < 1e-6, `${side} ${angle.control}: ${real.distanceTo(slope)}`);
      }
    }
  }
});

// Catches a hand that rests on the root of its thumb because that skin stays with
// the wrist: palms then stand 8 mm off whatever they lie on.
for (const file of process.env.HUMAN_BASES ? ['female_base.glb', 'male_base.glb'] : []) test(file + ' keeps the ball of the thumb apart from the palm', async t => {
  const human = assembleHuman(await loadHuman(join(process.env.HUMAN_BASES, file)));
  t.after(() => human.dispose());
  const skinOf = lod => lod.find(({ material }) => material.name === 'Human_skin').geometry, names = human.skeleton.bones.map(({ name }) => name), fine = skinOf(human.lod[0]), cover = coverOf(fine);
  const thumb = ({ skinIndex, skinWeight }, i) => [0, 1, 2, 3].reduce((sum, k) => sum + (/^thumb_/.test(names[skinIndex.getComponent(i, k)]) ? skinWeight.getComponent(i, k) : 0), 0);
  let tied = 0;
  for (let i = 0; i < fine.attributes.position.count; i++) {
    const moves = thumb(fine.attributes, i), covers = thumb(cover, i);
    assert.ok(covers > moves - 1e-6 && covers < 1 + 1e-6);
    if (covers > .5 && moves <= .5) tied++;
  }
  assert.ok(tied > 100, `${tied} points of the ball stay with the wrist and still count as the thumb`);
});

// A thumb that met the bar first held the fist a centimetre off it. The wrist of a
// man with a dog then passed its limit, and a driver's hand slid along the wheel.
for (const family of ['female', 'male']) test(`the palm of the ${family} lies on every bar that the fist closes round`, { skip: !process.env.HUMAN_BASES }, async () => {
  for (const heightScale of [1, 1.07]) {
    const human = assembleHuman(await loadHuman(join(process.env.HUMAN_BASES, family + '_base.glb')), { heightScale }), { rig } = dimensions(human.skeleton), off = [];
    for (const side of ['left', 'right']) {
      const fists = { lead: fitHand(rig, side, .014), scooter: fitBar(human.skeleton, side, .0165).held };
      for (const tip of [-55, -15, 25]) fists['wheel ' + tip] = fitBar(human.skeleton, side, .0155, { thumb: 'along', solid: ringRod(.185, .0155, tip * Math.PI / 180) }).held;
      for (const [name, { contacts }] of Object.entries(fists)) {
        const { gap } = contacts.find(({ patch }) => patch === 'palm');
        if (Math.abs(gap) > .006) off.push(`${side} ${name}: ${(1e3 * gap).toFixed(1)} mm`);
      }
    }
    human.dispose();
    assert.deepEqual(off, [], 'at ' + heightScale);
  }
});
