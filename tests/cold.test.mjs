import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readdir, readFile } from 'node:fs/promises';
import { ShaderLib } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { cold, readCold } from 'parametric-human/physiology';
import { sampleShivering, shiver } from 'parametric-human/solvers/shivering';
import { coldShare } from '../src/physiology/cold-map.mjs';
import { chill } from '../src/physiology/cold-shader.mjs';
import { skinFields } from '../src/skin/fields.mjs';

test('cold rejects what it cannot draw', () => {
  assert.throws(() => readCold({ levle: 1 }), /Unknown levle/);
  assert.throws(() => readCold(1.2), RangeError);
  assert.throws(() => readCold({ pallor: NaN }), TypeError);
  assert.throws(() => readCold([]), TypeError);
  assert.throws(() => sampleShivering(NaN), TypeError);
  assert.throws(() => sampleShivering(1, { level: 2 }), RangeError);
});

test('hands pale before the hairs rise, and blue comes last', () => {
  const [mild, more, most] = [.1, .4, 1].map(level => readCold(level));
  assert.ok(mild.pallor > 0 && !mild.goosebumps && !mild.cyanosis);
  assert.ok(more.goosebumps > .5 && more.cyanosis < .3);
  assert.deepEqual([most.goosebumps, most.pallor, most.cyanosis], [1, 1, 1]);
  assert.equal(readCold({ level: 1, goosebumps: 0 }).goosebumps, 0);
});

test('spent blood takes red and leaves blue, less so under much melanin', () => {
  const [fair, dark] = [.3, 2.6].map(melanin => chill(1, 1, melanin, 1));
  assert.ok(fair[0] < .97 && fair[2] > fair[0], fair.join());
  assert.ok(Math.abs(Math.log(dark[0])) < .7 * Math.abs(Math.log(fair[0])), dark.join());
  assert.ok(chill(1, 0, .3, 1)[1] > 1);
});

test('shivering is a function of time that stays small and leaves the legs alone', () => {
  const at = t => sampleShivering(t, { seed: 4, level: 1, hunch: 0 });
  assert.deepEqual(at(7.31), at(7.31));
  let turns = 0, most = 0, last = 0;
  for (let i = 0; i < 3000; i++) {
    const { joints, arms, morphs } = at(i / 100), x = arms.l.wrist.flex;
    assert.ok(!Object.keys(joints).some(name => /hip|knee|ankle|pelvis/.test(name)));
    assert.ok(morphs.expr_jaw_drop >= 0 && morphs.expr_jaw_drop < .15);
    most = Math.max(most, ...['l', 'r'].flatMap(side => Object.values(arms[side]).flatMap(Object.values).map(Math.abs)));
    if (i && x * last < 0) turns++;
    last = x;
  }
  // Two changes of sign to a beat, over 30 seconds.
  assert.ok(turns / 60 > 4 && turns / 60 < 12, turns / 60 + ' Hz');
  assert.ok(most > .5 && most < 4, most + ' degrees');
  const still = sampleShivering(3, { level: 0 });
  for (const list of [still.joints.spine, still.head, still.arms.r.wrist, still.morphs]) assert.ok(Object.values(list).every(x => Math.abs(x) < 1e-12));
});

test('shivering goes on top of a pose without changing what leads it', () => {
  const pose = { surfaceY: 0, gaze: [0, 1.6, 2], joints: { shoulder_l: { abduct: 20 } }, morphs: { expr_brow_furrow: .4 }, armOffset: { right: { wrist: { flex: 3 } } } };
  const before = structuredClone(pose), out = shiver(pose, 2, { level: .8 });
  assert.deepEqual(pose, before);
  assert.deepEqual(out.gaze.target, pose.gaze);
  assert.ok(!out.joints.head && out.gaze.headOffset.pitch && out.joints.shoulder_l.abduct !== 20 && !out.joints.shoulder_r && !out.armOffset.left);
  assert.ok(out.armOffset.right.wrist.flex !== 3 && out.morphs.expr_brow_furrow === .4);
});

test('the folder stands on its own beside children', async () => {
  const folder = new URL('../src/physiology/', import.meta.url);
  for (const name of await readdir(folder)) assert.doesNotMatch(await readFile(new URL(name, folder), 'utf8'), /children/, name);
});

const folder = process.env.HUMAN_BASES;
for (const variant of ['female', 'male']) test('cold on the ' + variant + ' base', { skip: !folder && 'Set HUMAN_BASES' }, async () => {
  const base = await loadHuman(join(folder, variant + '_base.glb')), make = plugins => assembleHuman(base, { level: 'preview', wardrobe: ['basic_top', 'trousers'] }, { plugins });
  const bodyOf = human => human.lod[0].find(mesh => mesh.material.name === 'Human_skin');
  const program = ({ material }) => {
    const { vertexShader, fragmentShader } = ShaderLib.physical, shader = { vertexShader, fragmentShader, uniforms: {} };
    material.onBeforeCompile(shader);
    return shader;
  };
  const plain = make([]), human = make([cold()]), body = bodyOf(human), before = bodyOf(plain), names = mesh => Object.keys(mesh.geometry.attributes);
  // Nothing exists before the first cold.
  for (const pose of [{}, { cold: 0 }]) {
    human.setPose(pose);
    assert.deepEqual(names(body), names(before));
    assert.equal(program(body).fragmentShader, program(before).fragmentShader);
    assert.equal(body.material.customProgramCacheKey(), before.material.customProgramCacheKey());
  }
  human.setPose({ cold: 1 });
  const { fragmentShader, uniforms } = program(body);
  assert.ok(fragmentShader.includes('coldBumps') && uniforms.skinCold.value[0] === 1);
  // Neighbouring pixels are compared outside every branch.
  const layer = fragmentShader.slice(fragmentShader.indexOf('void coldBumps'));
  assert.doesNotMatch(layer.slice(0, layer.indexOf('\n}\n')), /dFd[xy]|fwidth/);
  // Sixteen attributes are the most a browser takes. One stays free for sunburn, and sweat shares the one of cold.
  const declared = program(body).vertexShader.match(/attribute [^;(]+;/g).flatMap(line => line.split(','));
  assert.ok(declared.length + ['position', 'normal', 'uv', 'color', 'skinIndex', 'skinWeight'].length <= 15, declared.join());
  // Fingertips and arms, by the joint that holds each vertex most.
  const { skinIndex, skinWeight } = body.geometry.attributes, { array } = skinFields(body).zones.attribute, share = (i, field) => coldShare(array, i, field), bones = human.skeleton.bones;
  const mean = (pattern, field) => {
    let sum = 0, count = 0;
    for (let i = 0; i < skinIndex.count; i++) for (let k = 0; k < 4; k++) if (skinWeight.getComponent(i, k) > .8 && pattern.test(bones[skinIndex.getComponent(i, k)].name)) {
      sum += share(i, field);
      count++;
    }
    return sum / count;
  };
  assert.ok(mean(/^index_03/, 'ends') > .85 && mean(/^lowerarm/, 'ends') < .15 && mean(/^index_03/, 'bumps') < .02);
  assert.ok(mean(/^lowerarm/, 'bumps') > .5 && mean(/^thigh/, 'bumps') > .8);
  // All round the arm, also where its part of the UV map lies beside the face.
  let checked = 0;
  for (let i = 0; i < skinIndex.count; i++) {
    let forearm = 0;
    for (let k = 0; k < 4; k++) if (/^lowerarm_(twist_0\d_)?[lr]$/.test(bones[skinIndex.getComponent(i, k)].name)) forearm += skinWeight.getComponent(i, k);
    if (forearm > .95) checked++, assert.ok(share(i, 'bumps') > .4, 'smooth at ' + i);
  }
  assert.ok(checked > 0, 'no skin of the forearm found');
  assert.ok(mean(/^index_02/, 'bare') > .3 && mean(/^thigh/, 'bare') === 0);
  // The zones that sweat and flushes read stay as they are.
  const zones = human.skin.zones().get(body);
  for (let i = 0; i < zones.count; i++) {
    for (let k = 0; k < 3; k++) assert.equal(array[4 * i + k], zones.packed[4 * i + k]);
    assert.equal(array[4 * i + 3] & 0xffff, zones.packed[4 * i + 3]);
  }
  human.setPose({});
  assert.deepEqual([...uniforms.skinCold.value.slice(0, 3)], [0, 0, 0]);
  // Shivering moves the hands by millimetres and the feet not at all.
  const at = name => human.bones[name].getWorldPosition(human.root.position.clone());
  human.setPose(shiver({ surfaceY: 0 }, 0, { level: 0 }));
  const from = ['hand_l', 'foot_l'].map(at);
  let hand = 0, foot = 0;
  for (let i = 0; i < 30; i++) {
    human.setPose(shiver({ surfaceY: 0 }, i / 9, { level: 1, hunch: 0 }));
    hand = Math.max(hand, at('hand_l').distanceTo(from[0]));
    foot = Math.max(foot, at('foot_l').distanceTo(from[1]));
  }
  assert.ok(hand > .001 && hand < .03, 'hand ' + hand);
  assert.ok(foot < .0005, 'foot ' + foot);
  human.dispose();
  plain.dispose();
});
