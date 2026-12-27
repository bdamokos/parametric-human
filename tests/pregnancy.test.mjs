// The body of a pregnant adult: who can be one, and how belly, back and feet
// come out on both bases.
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { PREGNANT, assembleHuman, contract, pregnancyAmounts, pregnancyOf, readPregnancy } from 'parametric-human';
import { assembleChild, prepareChild } from 'parametric-human/children';
import { loadHuman } from 'parametric-human/node';
import { assembling } from '../src/assemble.mjs';
import { applyPregnancy } from '../src/pregnancy.mjs';
import { finish } from '../src/shared/pose-grid.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const { abs, max, min, hypot } = Math, key = contract.asset.userDataKey, light = { level: 'crowd' };
const skin = mesh => mesh.material.name === contract.asset.materials.skin;

test('weeks outside a pregnancy and anybody under 18 are refused', () => {
  const base = syntheticHuman(), make = recipe => () => assembleHuman(base, { ...light, ...recipe }).dispose();
  for (const wrong of [NaN, Infinity, '20', true, null]) assert.throws(make({ pregnancy: wrong }), { name: 'TypeError', message: /pregnancy/ });
  for (const wrong of [-1, 40.1]) assert.throws(make({ pregnancy: wrong }), { name: 'RangeError', message: /from 0 to 40 weeks/ });
  assert.throws(make({ pregnancy: 20, age: 17 }), RangeError);
  assert.throws(() => readPregnancy(20, { age: 17.9 }), /from 18 with pregnancy/);
  assert.throws(() => readPregnancy(20, { kind: 'child' }), /Only an adult/);
  assert.throws(() => readPregnancy(20, { kind: 'body', stage: 'child' }), /Only an adult/);
  assert.equal(readPregnancy(20, { kind: 'body', stage: 'adult', family: 'male', age: 18 }), 20);
});

test('nobody else pays for it: without weeks there is no target', () => {
  for (const pregnancy of [undefined, 0]) {
    const human = assembleHuman(syntheticHuman(), { ...light, pregnancy });
    for (const mesh of human.lod.flat()) assert.equal(mesh.morphTargetDictionary?.[PREGNANT], undefined);
    assert.ok(human.pregnancy === 0 && pregnancyOf(human.skeleton) === 0);
    human.dispose();
  }
  assert.equal(pregnancyAmounts(0), null);
});

test('amounts change from day to day without a jump, and the belly drops before birth', () => {
  let last = pregnancyAmounts(.1);
  for (let weeks = .2; weeks <= 40; weeks += .1) {
    const next = pregnancyAmounts(weeks);
    assert.ok(next.belly > last.belly - 1e-9 && next.belly - last.belly < .006, 'belly at ' + weeks);
    assert.ok(abs(next.fundus - last.fundus) < .005 && abs(next.top - last.top) < .006, 'height at ' + weeks);
    last = next;
  }
  assert.ok(pregnancyAmounts(40).fundus < pregnancyAmounts(35).fundus - .05 && last.belly > .99);
  assert.equal(pregnancyAmounts(30, { family: 'male' }).breastFullness, 0);
});

// Only the metadata of a child's file: the refusal comes before anything is built.
const folder = process.env.HUMAN_BASES, files = folder ? await readdir(folder) : [];
for (const file of files.filter(name => /^(child_|baby)/.test(name) && name.endsWith('.glb'))) test(file + ' is never pregnant', async () => {
  const bytes = await readFile(join(folder, file)), json = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)));
  const scene = { isObject3D: true, userData: json.scenes[json.scene ?? 0].extras };
  // Teenagers of 15 and 17 are children here, whatever their sex.
  const { kind, stage } = scene.userData[key], refused = kind === 'child' ? /Unknown pregnancy in the recipe of a child/ : /Expected a decoded child base/;
  assert.equal(kind, file.startsWith('baby') ? 'baby' : 'child');
  assert.notEqual(stage, 'adult');
  assert.throws(() => assembleChild(scene, { pregnancy: 20 }), refused);
  await assert.rejects(async () => prepareChild(scene, { pregnancy: 20 }), refused);
  assert.throws(() => assembleHuman(scene, { pregnancy: 20 }), /Expected a decoded parametric human base/);
  // Past the front door as well.
  assert.throws(() => finish(assembling(kind, scene, { pregnancy: 20 })), /Only an adult can be pregnant/);
});

// The bare body in its bind pose, without the rest of a figure.
function bodyOf(scene, build, weeks) {
  const root = scene.clone(), bones = {}, meshes = [], identity = { ...contract.presets.build[build] };
  root.traverse(object => {
    if (object.isBone) bones[object.name] = object;
    if (object.isSkinnedMesh) meshes.push(object);
  });
  const native = root.userData[key], meta = finish(applyPregnancy({ root, bones, meshes }, native, identity, weeks, () => {})) ?? native;
  if (weeks) identity[PREGNANT] = 1;
  const read = (mesh, name) => {
    const { attributes, morphAttributes } = mesh.geometry, out = Float64Array.from(attributes[name].array);
    for (const [target, k] of Object.entries(mesh.morphTargetDictionary)) if (identity[target]) morphAttributes[name][k].array.forEach((v, i) => { out[i] += identity[target] * v; });
    return out;
  };
  const levels = [0, 1].map(level => {
    const mesh = meshes.find(mesh => skin(mesh) && mesh.name.startsWith('LOD' + level)), { skinIndex, skinWeight } = mesh.geometry.attributes;
    const held = pattern => Float64Array.from({ length: skinIndex.count }, (_, i) => [0, 1, 2, 3].reduce((sum, j) => sum + (pattern.test(mesh.skeleton.bones[skinIndex.getComponent(i, j)].name) ? skinWeight.getComponent(i, j) : 0), 0));
    return { mesh, points: read(mesh, 'position'), normals: read(mesh, 'normal'), arm: held(/^(upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_/), head: held(/^head$/) };
  });
  const joint = name => {
    const p = new Vector3().setFromMatrixPosition(bones[name].matrixWorld);
    for (const [target, offsets] of Object.entries(meta.jointOffsets)) if (identity[target] && offsets[name]) p.addScaledVector(new Vector3(...offsets[name]), identity[target]);
    return p;
  };
  return { levels, joint, meta, identity, meshes };
}
// The foremost point of the belly near the middle.
function belly({ levels: [body], joint }, level = body) {
  const low = joint('pelvis').y + .02, high = joint('neck_01').y - .3, best = { z: -Infinity };
  level.points.forEach((x, i) => {
    if (i % 3 || abs(x) > .04 || level.points[i + 1] < low || level.points[i + 1] > high) return;
    if (level.points[i + 2] > best.z) Object.assign(best, { y: level.points[i + 1], z: level.points[i + 2] });
  });
  return best;
}
const lowest = ({ points }) => points.reduce((least, v, i) => i % 3 === 1 ? min(least, v) : least, Infinity);

for (const file of files.filter(name => name.endsWith('_base.glb'))) {
  const base = await loadHuman(join(folder, file)), male = file.startsWith('male');

  test(file + ' carries a belly that grows, drops and leaves arms, head and feet alone', () => {
    const weeks = [0, 16, 28, 35, 38, 40], bodies = weeks.map(week => bodyOf(base.scene ?? base, null, week)), [plain, , , , term] = bodies;
    const at = bodies.map(body => belly(body)), out = at.map(({ z }) => z - at[0].z);
    assert.ok(out[1] > .01 && out[2] > out[1] + .04 && out[4] > out[2] + .02, 'growth ' + out);
    assert.ok(out[4] > .12 && out[4] < .17, 'at term ' + out[4]);
    assert.ok(at[5].y < at[3].y - .01 && out[5] > .95 * out[4], `drops from ${at[3].y} to ${at[5].y}`);

    // The low back hollows: the loins move forward of the line from hips to chest.
    const hollow = body => {
      const [a, b, c] = ['pelvis', 'spine_02', 'neck_01'].map(body.joint);
      return b.z - a.z - (c.z - a.z) * (b.y - a.y) / (c.y - a.y);
    };
    assert.ok(hollow(term) > hollow(plain) + .003, 'back ' + (hollow(term) - hollow(plain)));
    assert.ok(term.joint('neck_01').z < plain.joint('neck_01').z - .005, 'no lean back against the load');
    for (const side of ['l', 'r']) assert.ok(term.joint('foot_' + side).distanceTo(plain.joint('foot_' + side)) < 1e-3, 'the feet move');

    for (const k of [0, 1]) {
      const body = term.levels[k], before = plain.levels[k], shift = ['upperarm_l', 'upperarm_r', 'head'].map(name => term.joint(name).sub(plain.joint(name)).toArray());
      assert.ok(abs(lowest(body) - lowest(before)) < 1e-4, 'the soles leave the floor');
      let arm = 0, head = 0, chest = 0;
      const breast = plain.joint('neck_01').y - .19;
      // The chest leans back with its joints, so count from there.
      const [low, high] = ['spine_03', 'neck_01'].map(plain.joint), [below, over] = ['spine_03', 'neck_01'].map(name => term.joint(name).z - plain.joint(name).z), leans = y => below + (over - below) * (y - low.y) / (high.y - low.y);
      for (let i = 0; i < body.arm.length; i++) {
        const moved = [0, 1, 2].map(c => body.points[3 * i + c] - before.points[3 * i + c]), off = by => hypot(...moved.map((v, c) => v - by[c]));
        if (body.arm[i] > .999) arm = max(arm, off(shift[before.points[3 * i] > 0 ? 0 : 1]));
        if (body.head[i] > .999) head = max(head, off(shift[2]));
        if (abs(before.points[3 * i + 1] - breast) < .04 && before.points[3 * i + 2] > .1) chest = max(chest, moved[2] - leans(before.points[3 * i + 1]));
        const n = hypot(...body.normals.subarray(3 * i, 3 * i + 3));
        assert.ok(Number.isFinite(n + moved[0] + moved[1] + moved[2]) && n > .9 && n < 1.1, 'normal ' + i);
      }
      assert.ok(arm < 1e-4, 'belly reaches the arms by ' + arm);
      assert.ok(head < 1e-4, 'the face changes by ' + head);
      if (male) assert.ok(chest < .003, 'a male chest grows by ' + chest);
      else assert.ok(chest > .002 && chest < .016, 'breasts grow by ' + chest);

      // The stored normals agree with the triangles of the finished belly.
      const { array } = body.mesh.geometry.index, [a, b, c] = [new Vector3(), new Vector3(), new Vector3()];
      const worst = [plain, term].map(({ levels }) => {
        const { points, normals } = levels[k];
        let sum = 0, area = 0;
        for (let t = 0; t < array.length; t += 3) {
          const ids = array.slice(t, t + 3);
          [a, b, c].forEach((p, j) => p.fromArray(points, 3 * ids[j]));
          if (abs(a.x) > .15 || a.y < plain.joint('pelvis').y || a.y > breast - .08 || a.z < .08) continue;
          const face = b.sub(a).cross(c.sub(a)), size = face.length(), n = new Vector3();
          for (const id of ids) n.add(new Vector3().fromArray(normals, 3 * id));
          if (size) [sum, area] = [sum + size * n.normalize().angleTo(face.normalize()), area + size];
        }
        return sum / area;
      });
      assert.ok(worst[1] < worst[0] + .05, `normals of LOD${k} are off by ${worst[1]} rad, ${worst[0]} before`);
    }
    // The outline doesn't jump when the level of detail changes.
    const [near, far] = term.levels.map(level => belly(term, level));
    assert.ok(abs(near.z - far.z) < .006, 'LOD1 differs by ' + (near.z - far.z));
  });

  test(file + ' keeps a natural belly in every build, and one more target is all it costs', () => {
    const out = Object.fromEntries(['lean', 'athletic', 'soft', 'broad'].map(build => {
      const [before, after] = [0, 38].map(weeks => belly(bodyOf(base.scene ?? base, build, weeks)).z);
      return [build, after - before];
    }));
    for (const [build, by] of Object.entries(out)) assert.ok(by > .11 && by < .17, build + ' ' + by);
    assert.ok(out.soft < out.lean, 'a soft belly grows as much as a lean one');

    const human = assembleHuman(base, { ...light, pregnancy: 38, age: 30 }), bodies = human.lod.flat().filter(skin);
    assert.ok(human.pregnancy === 38 && pregnancyOf(human.skeleton) === 38);
    let bytes = 0;
    for (const mesh of new Set(bodies)) {
      const { position } = mesh.geometry.morphAttributes, k = mesh.morphTargetDictionary[PREGNANT];
      assert.ok(k === position.length - 1 && mesh.morphTargetInfluences[k] === 1);
      // Four numbers of four bytes for each vertex, see src/shared/morphs.mjs.
      bytes += 16 * mesh.geometry.attributes.position.count;
    }
    assert.ok(bytes < 400e3, bytes + ' bytes on the graphics card');
    const ahead = new Vector3(0, 0, 1).transformDirection(human.socket('head').matrixWorld);
    assert.ok(abs(ahead.y) < .05, 'the head tips by ' + ahead.y);
    human.dispose();
  });
}
