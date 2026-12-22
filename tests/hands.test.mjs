// Joints and skin of the hand, on the synthetic figure and on built bases.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { Quaternion, Vector3 } from 'three';
import { assembleHuman, contract } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { solveFingerGrasp } from 'parametric-human/solvers';
import { FINGERS, anglesOf, handModel, namedAngles } from '../src/shared/hand-model.mjs';
import { HANDSHAPES, LETTERS } from '../src/shared/hand-library.mjs';
import { handAnatomy } from '../src/solvers/grip-hand.mjs';
import { handSkin, overlap } from '../src/solvers/hand-contact.mjs';
import { planHandshape, preparedHandshape } from '../src/solvers/handshapes.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const near = (a, b, tolerance, message) => assert.ok(Math.abs(a - b) <= tolerance, `${message}: ${a} against ${b}`);
const fist = Object.fromEntries(FINGERS.map(digit => [digit, { mcp: 85, pip: 95, dip: 55 }]));
const bend = ({ mcp, pip, dip }) => mcp + pip + dip;

test('angles survive the trip through the joints', () => {
  const { skeleton } = assembleHuman(syntheticHuman());
  for (const side of ['left', 'right']) {
    const model = handModel(skeleton, side);
    const asked = anglesOf(model, { ...fist, index: { mcp: 70, spread: 12, pip: 40, dip: 9 }, pinky: { cup: 20, mcp: 80, spread: -9 },
      thumb: { abduct: 31, flex: 17, roll: 22, mcp: 25, ip: 41 } });
    model.apply(asked);
    model.measure().forEach((value, i) => near(value, asked[i], 1e-9, `${side} ${model.angles[i].digit} ${model.angles[i].control}`));
    assert.throws(() => anglesOf(model, { index: { cup: 5 } }), RangeError);
  }
});

test('half-rotation joints follow fingers posed by hand', () => {
  const { root, bones } = assembleHuman(syntheticHuman());
  root.updateMatrixWorld(true);
  const [limb, helper] = [bones.index_02_l, bones.index_02_half_l], rest = helper.quaternion.clone(), start = limb.quaternion.clone();
  limb.quaternion.multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 1.4));
  root.updateMatrixWorld(true);
  near(rest.angleTo(helper.quaternion), .7, 1e-6, 'half the turn');
  limb.quaternion.copy(start);
  root.updateMatrixWorld(true);
  near(rest.angleTo(helper.quaternion), 0, 1e-6, 'back at rest');
});

test('a base without palm joints asks for a new build', () => {
  const old = syntheticHuman();
  old.scene.traverse(o => { if (/_metacarpal_/.test(o.name)) o.name = 'old_' + o.name; });
  assert.throws(() => assembleHuman(old), /Build the bases again/);
});

const folder = process.env.HUMAN_BASES;
for (const file of folder ? (await readdir(folder)).filter(name => name.endsWith('_base.glb')) : []) {
  test(file + ' bends at the anatomical joints', async t => {
    const h = assembleHuman(await loadHuman(join(folder, file)));
    t.after(() => h.dispose());
    const length = contract.families[h.recipe.family].variants.standard.proportions.hand;
    for (const side of ['left', 'right']) {
      const skin = handSkin(h.skeleton, side), { model } = skin, { bind, palm } = model, p = new Vector3();
      const local = v => [v.dot(palm.radial), v.dot(palm.normal), v.dot(palm.along)];
      let low = 0, high = 0;
      for (let i = 0; i < skin.count; i++) {
        const [x, , z] = local(p.fromArray(skin.rest, 3 * i));
        if (Math.abs(z - .43 * length) > .03 * length || x > .2 * length) continue;
        [low, high] = [Math.min(low, x), Math.max(high, x)];
      }
      const { fingers, thumb } = handAnatomy('right', length, high - low);
      for (const { name, mcp } of fingers) {
        const [x, , z] = local(bind[name + '_01'].p), off = Math.hypot(x - mcp[0], z - mcp[2]);
        assert.ok(off < .003, `${side} ${name} knuckle is ${off} m from the reference`);
      }
      const [x, y, z] = local(bind.thumb_01.p), [a, b, c] = thumb.basePos, off = Math.hypot(x - a, y + b, z - c);
      assert.ok(off < .003, `${side} thumb base is ${off} m from the reference`);

      // Skin on the back of each knuckle stays out as the finger folds.
      const over = FINGERS.map(name => {
        const at = bind[name + '_01'].p, back = [];
        for (let i = 0; i < skin.count; i++) {
          const d = p.fromArray(skin.rest, 3 * i).sub(at), out = -d.dot(palm.normal);
          if (out > 0 && out < .016) back.push([Math.hypot(d.dot(palm.radial), d.dot(palm.along)), i]);
        }
        return back.sort((a, b) => a[0] - b[0]).slice(0, 3).map(([, i]) => i);
      });
      const heights = () => FINGERS.map((name, k) => {
        const hinge = model.hinges.find(j => j.name === name + '_01');
        return Math.max(...over[k].map(i => p.fromArray(skin.posed, 3 * i).distanceTo(hinge.p)));
      });
      assert.equal(overlap(skin, model.rest).digits, 0);
      const flat = heights();
      overlap(skin, anglesOf(model, fist));
      heights().forEach((height, k) => assert.ok(height > .88 * flat[k], `${side} ${FINGERS[k]} knuckle sinks from ${flat[k]} to ${height}`));

      // The outer metacarpals close the palm round an object.
      const knuckle = () => model.hinges.find(j => j.name === 'pinky_01').p.dot(palm.normal);
      model.solve(anglesOf(model, { ring: { cup: 0 }, pinky: { cup: 0 } }));
      const open = knuckle();
      model.solve(anglesOf(model, { ring: { cup: 10 }, pinky: { cup: 25 } }));
      assert.ok(knuckle() - open > .015, 'cupping lifts the little knuckle by ' + (knuckle() - open));
    }
  });

  test(file + ' hangs its hands in a cascade', async t => {
    const h = assembleHuman(await loadHuman(join(folder, file)));
    t.after(() => h.dispose());
    for (const side of ['left', 'right']) {
      const model = handModel(h.skeleton, side), skin = handSkin(h.skeleton, side);
      h.setPose({});
      const angles = namedAngles(model, model.measure()), curl = FINGERS.map(name => bend(angles[name]));
      curl.slice(1).forEach((value, i) => assert.ok(value > curl[i] + 1, side + ' curl ' + curl));
      assert.ok(overlap(skin, model.measure()).digits < .0005);
      solveFingerGrasp(h.skeleton, side, 'pinch');
      assert.ok(overlap(skin, model.measure()).digits < .0005, 'pinch');
      solveFingerGrasp(h.skeleton, side, 'relaxed');
      const again = namedAngles(model, model.measure());
      for (const name of FINGERS) near(bend(again[name]), bend(angles[name]), .01, side + ' ' + name);
      assert.ok(again.thumb.roll >= HANDSHAPES.relaxed.angles.thumb.roll - .01);
    }
  });

  test(file + ' keeps the thumb beside a flat or open palm', async t => {
    const h = assembleHuman(await loadHuman(join(folder, file)));
    t.after(() => h.dispose());
    for (const side of ['left', 'right']) {
      const skin = handSkin(h.skeleton, side), { model } = skin, p = new Vector3();
      const front = regions => Math.max(...regions.flatMap(r => skin.members[r]).map(i => p.fromArray(skin.posed, 3 * i).dot(model.palm.normal)));
      for (const grasp of ['flat_palm', 'open_support']) {
        solveFingerGrasp(h.skeleton, side, grasp);
        assert.ok(overlap(skin, model.measure()).digits < .0005, side + ' ' + grasp);
        const beyond = front([0]) - front([1, 2, 3, 4, 5]);
        assert.ok(beyond < .001, `${side} ${grasp} thumb stands ${beyond} m in front of the palm`);
      }
    }
  });

  test(file + ' finds its handshapes prepared', async t => {
    const h = assembleHuman(await loadHuman(join(folder, file)));
    t.after(() => h.dispose());
    for (const side of ['left', 'right']) {
      const model = handModel(h.skeleton, side);
      for (const [name, { contacts }] of Object.entries({ ...HANDSHAPES, ...LETTERS })) if (contacts)
        assert.ok(preparedHandshape(model, name)?.difference < .001, `Run npm run handshapes: ${side} ${name}`);
      const { values } = planHandshape(h.skeleton, side, { ...HANDSHAPES.pad_pinch }), stored = preparedHandshape(model, 'pad_pinch').values;
      values.forEach((value, i) => near(value, stored[i], .01, `Run npm run handshapes: ${side} ${model.angles[i].digit} ${model.angles[i].control}`));
    }
  });
}
