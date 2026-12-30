import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { BufferGeometry, Matrix4, Vector3 } from 'three';
import { assembleHuman, contract, createHelperDriver, fittedPositions } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { evaluateLocomotionPose, planFootsteps, solveWholeBodyReach } from 'parametric-human/solvers';
import { measureHuman } from '../src/population/measure.mjs';
import { addShape } from '../src/shared/body-shape.mjs';
import { crossings, firstCrossing } from './support/clearance.mjs';
import { release } from './support/release.mjs';

const folder = process.env.HUMAN_BASES, { abs, hypot, max } = Math;
const skinOf = (figure, level = 0) => figure.lod[level].find(mesh => mesh.material.name === contract.asset.materials.skin);
const indexOf = ({ geometry }) => (geometry.userData.fullIndex ?? geometry.index).array;

// A body target moves the corner of one of two triangles. Their shared
// edge is split for texture coordinates. Both copies must catch the light.
test('a change in shape turns both sides of a skin seam together', t => {
  const geometry = new BufferGeometry().setFromPoints([
    new Vector3(), new Vector3(1), new Vector3(0, 1),
    new Vector3(0, 1), new Vector3(1), new Vector3(1, 1),
  ]).setIndex([0, 1, 2, 3, 4, 5]);
  geometry.computeVertexNormals();
  t.after(() => geometry.dispose());
  const mesh = { geometry, material: { name: contract.asset.materials.skin } };
  const corner = () => (i, x, y, z, out) => { if (!i) out[2] = .2; };
  Array.from(addShape([mesh], {}, {}, 'fold', corner, release => t.after(release), { rest: false }));
  const [normal] = mesh.geometry.morphAttributes.normal;
  const turn = i => new Vector3().fromBufferAttribute(normal, i);
  assert.ok(turn(1).length() > .1);
  assert.deepEqual(turn(1), turn(4));
  assert.deepEqual(turn(2), turn(3));
});

function volume(points, index) {
  let sum = 0;
  for (let f = 0; f < index.length; f += 3) {
    const [a, b, c] = [0, 1, 2].map(k => 3 * index[f + k]);
    sum += points[a] * (points[b + 1] * points[c + 2] - points[b + 2] * points[c + 1]) - points[a + 1] * (points[b] * points[c + 2] - points[b + 2] * points[c]) + points[a + 2] * (points[b] * points[c + 1] - points[b + 1] * points[c]);
  }
  return sum / 6;
}

// A joint of the bind pose.
function joint({ skeleton }, name) {
  const { elements } = skeleton.boneInverses[skeleton.bones.findIndex(bone => bone.name === name)].clone().invert();
  return elements.slice(12, 15);
}

for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  const base = await loadHuman(join(folder, file)), female = file.startsWith('female');
  const make = (recipe, level = 'crowd') => {
    const figure = assembleHuman(base, { level, ...recipe });
    release(figure);
    return figure;
  };
  const shaped = recipe => {
    const figure = make(recipe), mesh = skinOf(figure), points = fittedPositions(mesh);
    return { figure, mesh, points, hip: joint(figure, 'thigh_l') };
  };
  const plain = () => shaped({ morphs: {} });
  // How far the seat stands out behind the hip joints, by height, on the fullest part of each side.
  const seat = ({ points, hip }) => {
    const rows = [];
    for (let i = 0; i < points.length; i += 3) {
      const v = points[i + 1] - hip[1], x = abs(points[i]);
      if (abs(v) < .16 && x > .02 && x < .14) rows.push([v, hip[2] - points[i + 2]]);
    }
    const most = max(...rows.map(([, d]) => d)), near = rows.filter(([, d]) => d > most - .006);
    return { most, high: near.reduce((sum, [v]) => sum + v, 0) / near.length };
  };

  test(file + ' keeps its weight wherever the fat lies, and gets another waist', () => {
    for (const morphs of [{}, { weight: 1, body_fat_soft: 1 }, { weight: -1 }]) {
      const read = distribution => {
        const { figure, mesh, points } = shaped({ morphs, bodyFat: { distribution } }), { waistCircumference: waist, hipCircumference: hip } = measureHuman(figure);
        return { volume: volume(points, indexOf(mesh)), ratio: waist / hip };
      };
      const [less, own, more] = [-1, 0, 1].map(read);
      for (const { volume: v } of [less, more]) assert.ok(abs(v / own.volume - 1) < .003, 'volume ' + v / own.volume);
      const least = morphs.weight < 0 ? .03 : .06, most = morphs.weight > 0 ? .24 : .15;
      for (const change of [more.ratio - own.ratio, own.ratio - less.ratio]) assert.ok(change > least && change < most, JSON.stringify(morphs) + ' waist to hips ' + change);
    }
  });

  test(file + ' has buttocks of any fullness, height and width', () => {
    const own = seat(plain()), at = glutes => seat(shaped({ glutes })), full = at({ fullness: 1 }), flat = at({ fullness: -1 }), sunk = at({ lift: -1 }), high = at({ lift: 1 });
    const out = full.most - own.most;
    assert.ok(out > (female ? .034 : .030) && out < .046, 'stands out ' + out);
    assert.ok(own.most - flat.most > .015 && own.most - flat.most < .028);
    assert.ok(own.high - sunk.high > .015 && own.high - sunk.high < .055, 'sinks ' + (own.high - sunk.high));
    assert.ok(high.high > own.high);
    const wide = glutes => {
      const { points, hip } = shaped({ glutes });
      return points.reduce((most, x, i) => i % 3 || abs(points[i + 1] - hip[1] + .03) > .04 || abs(x) > .3 ? most : max(most, abs(x)), 0);
    };
    const usual = wide({});
    assert.ok(abs(wide({ width: 1 }) - usual - .0125) < .004);
    assert.ok(abs(usual - wide({ width: -1 }) - .0125) < .004);
  });

  test(file + ' has a crease below the buttock, or none', () => {
    const { points, hip } = plain(), read = fold => {
      const now = shaped({ glutes: { fold } }).points;
      let deepest = 0;
      for (let i = 0; i < now.length; i += 3) if (points[i + 1] - hip[1] < -.04 && points[i + 1] - hip[1] > -.16) deepest = max(deepest, (now[i + 2] - points[i + 2]) * fold);
      return deepest;
    };
    assert.ok(read(1) > .006 && read(1) < .013, 'crease ' + read(1));
    // Without one, the hollow below the seat fills up.
    let filled = 0;
    const now = shaped({ glutes: { fold: -1 } }).points;
    for (let i = 0; i < now.length; i += 3) filled = max(filled, points[i + 2] - now[i + 2]);
    assert.ok(filled > .006 && filled < .012);
  });

  test(file + ' has skin that hangs from its arms, belly and neck', () => {
    const own = plain(), { points, figure } = own;
    const arm = joint(figure, 'upperarm_l'), elbow = joint(figure, 'lowerarm_l'), long = hypot(...arm.map((v, k) => elbow[k] - v)), way = arm.map((v, k) => (elbow[k] - v) / long);
    // The furthest that skin of the upper arm goes, square to the arm and down.
    const loose = shaped({ bodyFat: { loose_arms: 1 } }).points;
    let hangs = 0, at = 0, along = 0, down = 0;
    for (let i = 0; i < points.length; i += 3) {
      const by = [0, 1, 2].map(k => loose[i + k] - points[i + k]), far = hypot(...by);
      if (points[i] < 0 || far <= hangs) continue;
      [hangs, down] = [far, by[1]];
      [at, along] = [[0, 1, 2].reduce((sum, k) => sum + (points[i + k] - arm[k]) * way[k], 0) / long, by.reduce((sum, v, k) => sum + v * way[k], 0)];
    }
    assert.ok(at > .2 && at < .8 && down < 0 && abs(along) < .1 * hangs, 'arm at ' + [at, along, down]);
    assert.ok(hangs > .015 && hangs < .021, 'arm ' + hangs);
    const { hip } = own, belly = shaped({ bodyFat: { belly_fold: 1 } }).points;
    let sinks = 0, out = 0;
    for (let i = 0; i < points.length; i += 3) if (abs(points[i]) < .04 && abs(points[i + 1] - hip[1]) < .1 && points[i + 2] > hip[2]) sinks = max(sinks, points[i + 1] - belly[i + 1]), out = max(out, belly[i + 2] - points[i + 2]);
    assert.ok(sinks > .03 && sinks < .05, 'belly sinks ' + sinks);
    assert.ok(out > .02 && out < .04, 'belly stands out ' + out);
    const neck = shaped({ bodyFat: { neck: 1 } }).points, nape = joint(figure, 'neck_01');
    let fuller = 0;
    for (let i = 0; i < points.length; i += 3) fuller = max(fuller, hypot(...[0, 1, 2].map(k => neck[i + k] - points[i + k])));
    assert.ok(fuller > .012 && fuller < .028, 'neck ' + fuller);
    for (let i = 0; i < points.length; i += 3) if (points[i + 1] > nape[1] + .1) assert.equal(neck[i + 1], points[i + 1]);
  });

  // Whether skin of the lower trunk and the thighs passes through other skin there, in the bind pose.
  const throughItself = ({ mesh, points, hip }) => {
    const { geometry } = mesh, still = { matrixWorld: new Matrix4(), geometry: { attributes: geometry.attributes, index: geometry.userData.fullIndex ?? geometry.index }, getVertexPosition: (i, out) => out.fromArray(points, 3 * i) };
    const near = (_, ids) => ids.every(i => abs(points[3 * i]) < .24 && points[3 * i + 1] > hip[1] - .2 && points[3 * i + 1] < hip[1] + .25);
    return firstCrossing([still], [still], { includeA: near, includeB: near });
  };

  test(file + ' never pushes skin through itself', () => {
    const ends = { distribution: 1, belly_fold: 1, neck: 1, loose_arms: 1 };
    for (const recipe of [
      { morphs: { weight: 1, curvy: 1 }, bodyFat: { ...ends, distribution: -1 }, glutes: { fullness: 1, lift: -1, width: 1, fold: 1, cleft: 1 } },
      { morphs: { weight: -1, muscle: 1 }, age: 80, bodyFat: ends, glutes: { fullness: -1, lift: 1, width: -1, fold: -1, cleft: -1 } },
      { morphs: { curvy: -1 }, age: 80, glutes: { fullness: 1, lift: -1, fold: 1, cleft: 1 } },
    ]) {
      const { bodyFat, glutes, ...own } = recipe, after = shaped(recipe), before = shaped(own), index = indexOf(after.mesh);
      // Neither side reaches the middle, so the thighs stay apart.
      for (let i = 0; i < after.points.length; i += 3) if (abs(before.points[i]) > 1e-4) assert.ok(after.points[i] * before.points[i] > 0);
      // Under the overhang of the belly triangles may point down, but none passes through the skin below.
      if (bodyFat?.belly_fold) assert.ok(!throughItself(after) || throughItself(before), 'the belly cuts into the skin');
      const face = (points, f) => {
        const [a, b, c] = [0, 1, 2].map(k => 3 * index[f + k]), p = [0, 1, 2].map(k => points[b + k] - points[a + k]), q = [0, 1, 2].map(k => points[c + k] - points[a + k]);
        return [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
      };
      let turned = 0;
      for (let f = 0; f < index.length; f += 3) {
        const a = 3 * index[f], front = before.points[a + 2] > before.hip[2] && abs(before.points[a + 1] - before.hip[1]) < .2 && abs(before.points[a]) < .24;
        const p = face(before.points, f), q = face(after.points, f);
        if (!(front && bodyFat?.belly_fold) && p[0] * q[0] + p[1] * q[1] + p[2] * q[2] < 0) turned++;
      }
      assert.ok(turned < 4, turned + ' triangles turned over');
    }
  });

  test(file + ' both levels of detail have the same shape', () => {
    const recipe = { bodyFat: { distribution: -1, belly_fold: 1 }, glutes: { fullness: 1, lift: -1 } }, sizes = [0, 1].map(level => {
      const figure = make(recipe), mesh = skinOf(figure, level);
      return volume(fittedPositions(mesh), indexOf(mesh));
    });
    assert.ok(abs(sizes[1] / sizes[0] - 1) < .004);
  });

  test(file + ' lets the buttocks follow the hips and come back', () => {
    const figure = make({ glutes: { fullness: 1, fold: 1 } }), read = () => ['seat_l', 'seat_r'].map(name => {
      const mesh = skinOf(figure);
      return mesh.morphTargetInfluences[mesh.morphTargetDictionary[name]];
    });
    const seated = raise => ({ joints: { hip_l: { raise }, knee_l: { flex: raise } } });
    assert.deepEqual(read(), [0, 0]);
    let last = 0;
    for (const raise of [10, 40, 70, 95]) {
      figure.setPose(seated(raise));
      const [l, r] = read();
      assert.ok(l >= last && l <= 1 && r === 0, raise + ' degrees gave ' + l);
      last = l;
    }
    assert.ok(last > .97);
    figure.setPose({});
    assert.deepEqual(read(), [0, 0]);
    // The free seat moves by millimetres. Only the underside, which the seat presses, goes further. Nothing moves on the other thigh.
    const mesh = skinOf(figure), { position } = mesh.geometry.morphAttributes, left = position[mesh.morphTargetDictionary.seat_l].array, points = fittedPositions(mesh), [, hip, middle] = joint(figure, 'thigh_l');
    // Front and back are told apart on the base, whose groin lies further back than that of the figure.
    const plain = base.scene.getObjectsByProperty('isSkinnedMesh', true).find(({ name }) => name === mesh.name).geometry.attributes.position.array;
    for (let i = 0; i < left.length; i += 3) {
      const far = hypot(left[i], left[i + 1], left[i + 2]);
      assert.ok(far < (points[i + 1] < hip + .02 && Math.min(points[i + 2], plain[i + 2]) < middle + .12 ? .06 : .016), 'moves ' + far + ' at ' + points.slice(i, i + 3));
      if (points[i] < -.03) assert.equal(far, 0);
    }
  });

  test(file + ' rests buttocks and thighs on one level plane', () => {
    const level = { base: 'stand', seat: true, surfaceY: 0, joints: Object.fromEntries(['l', 'r'].flatMap(s => [['hip_' + s, { raise: 90 }], ['knee_' + s, { flex: 90 }]])) };
    // The lowest skin in strips of 4 cm, from under the seat bones forward along the thigh.
    const strips = glutes => {
      const figure = make({ glutes }), mesh = skinOf(figure), at = new Vector3(), low = Array(5).fill(Infinity);
      figure.setPose(level);
      figure.root.updateMatrixWorld(true);
      const hip = figure.bones.thigh_l.getWorldPosition(new Vector3());
      for (const i of new Set(indexOf(mesh))) {
        mesh.getVertexPosition(i, at).applyMatrix4(mesh.matrixWorld);
        const strip = Math.floor((at.z - hip.z + .06) / .04);
        if (low[strip] !== undefined && abs(at.x) < .2) low[strip] = Math.min(low[strip], at.y);
      }
      return low;
    };
    for (const glutes of [{ fullness: 1, fold: 1, lift: -.5 }, { fullness: -.8, lift: -.7 }]) {
      const low = strips(glutes);
      assert.ok(max(...low.map(abs)) < .016, 'the underside lies ' + low.map(y => Math.round(1000 * y)) + ' mm above the seat');
    }
  });

  test(file + ' sits on clothes that move with the joints alone, not in them', () => {
    const both = (name, value) => ({ [name + '_l']: value, [name + '_r']: value }), at = new Vector3();
    for (const bottom of ['trousers', 'jeans', 'pencil_skirt']) for (const glutes of [{}, { fullness: .8, lift: -.4, width: .4 }]) {
      const figure = make({ glutes, wardrobe: ['basic_top', bottom] });
      figure.setPose({ seat: true, surfaceY: .45, joints: { ...both('hip', { raise: 90, abduct: 5 }), ...both('knee', { flex: 90 }) } });
      const { z } = figure.bones.thigh_l.getWorldPosition(new Vector3());
      for (const mesh of figure.lod[0]) if (mesh.material.name === 'Garment_bottom') for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
        mesh.getVertexPosition(i, at).applyMatrix4(mesh.matrixWorld);
        assert.ok(at.y > .448 || at.z > z + .15, bottom + ' ' + (1000 * (.45 - at.y)).toFixed(1) + ' mm below the seat');
      }
    }
  });

  test(file + ' brings the buttocks along when a solver moves the bones', () => {
    const figure = make({ glutes: { fullness: 1 } }), { skeleton } = figure, drive = createHelperDriver(figure), mesh = skinOf(figure);
    const plan = planFootsteps({ skeleton, targetPos: { x: 0, z: 2.5 } }), pressed = () => mesh.morphTargetInfluences[mesh.morphTargetDictionary.seat_l];
    let most = 0;
    for (let t = 0; t < plan.duration; t += .05) {
      evaluateLocomotionPose(skeleton, plan, t);
      drive();
      most = max(most, pressed());
    }
    assert.ok(most > 0 && most < .2, 'a stride gives ' + most);
    figure.setPose({});
    const hip = joint(figure, 'thigh_l');
    solveWholeBodyReach(skeleton, { right: { position: new Vector3(-.1, .3, hip[2] + .45) } });
    drive();
    assert.ok(pressed() > most, 'a reach to the floor gives ' + pressed());
  });

  test(file + ' keeps nothing of the outline its clothes are cut on', () => {
    const figure = make({ wardrobe: ['basic_top', 'jeans'], bodyFat: { belly_fold: 1, loose_arms: 1 } });
    for (const level of [0, 1]) assert.ok(!('clothed' in skinOf(figure, level).geometry.attributes));
  });

  test(file + ' takes every field at once, at every level', () => {
    for (const level of Object.keys(contract.levels)) {
      const figure = make({ age: 70, bodyFat: { distribution: 1, loose_arms: 1, belly_fold: 1, neck: 1 }, glutes: { fullness: 1, lift: -1, width: 1, fold: 1, cleft: 1 },
        feet: { arch: -1, bunion: 1, swelling: 1, toes: 'greek' }, toenails: {}, skin: { cellulite: 1 }, wardrobe: ['basic_top', 'basic_shorts'] }, level);
      for (const lod of [0, 1]) assert.ok(fittedPositions(skinOf(figure, lod)).every(Number.isFinite), level);
      figure.dispose();
    }
  });

  test(file + ' without the new fields is the figure it was', () => {
    const [own, empty] = [{}, { bodyFat: { distribution: 0 }, glutes: { lift: 0 } }].map(recipe => skinOf(make(recipe)));
    assert.deepEqual(Object.keys(own.morphTargetDictionary), Object.keys(empty.morphTargetDictionary));
    const template = base.scene.getObjectsByProperty('isSkinnedMesh', true).find(mesh => mesh.name === own.name);
    assert.deepEqual(own.morphTargetDictionary, template.morphTargetDictionary);
    // The mouth is reworked on every figure, and so are the groin and the inner thighs. What lies between, and the legs from the knee down, stay the base's own.
    const [now, was] = [own, template].map(mesh => mesh.geometry.attributes.position.array), [neck, hip, knee] = ['neck_01', 'thigh_l', 'calf_l'].map(name => joint(make({}), name)[1]);
    for (let i = 0; i < was.length; i += 3) {
      const y = was[i + 1], thigh = y < hip + .12 && y > knee, far = [0, 1, 2].map(k => abs(now[i + k] - was[i + k]));
      if (y < neck) assert.ok(thigh ? max(...far) < .025 : max(...far) === 0, `${was.slice(i, i + 3)} moved by ${far}`);
    }
    assert.deepEqual(Object.keys(own.geometry.attributes), Object.keys(empty.geometry.attributes));
    assert.ok(!('clothed' in own.geometry.attributes));
    assert.deepEqual(fittedPositions(own), fittedPositions(empty));
  });

  test(file + ' stays inside its clothes, standing and seated', () => {
    const sit = { joints: { hip_l: { raise: 90 }, hip_r: { raise: 90 }, knee_l: { flex: 90 }, knee_r: { flex: 90 } } };
    const through = recipe => {
      const figure = make(recipe, 'live');
      return [{}, sit].map(pose => {
        figure.setPose(pose);
        figure.root.updateMatrixWorld(true);
        return crossings([skinOf(figure)], figure.lod[0].filter(mesh => /^Garment_(top|bottom)$/.test(mesh.material.name))).filter(({ depth }) => depth > .001).length;
      });
    };
    for (const wardrobe of [['basic_top', 'jeans'], ['basic_top', 'trousers'], ['basic_top', 'basic_shorts']]) {
      const usual = through({ wardrobe });
      for (const recipe of [{ glutes: { fullness: 1, width: 1 } }, { glutes: { lift: -1, fold: 1 } }, { bodyFat: { distribution: 1, belly_fold: 1 } }]) {
        through({ wardrobe, ...recipe }).forEach((hits, k) => assert.ok(hits <= usual[k] + 6, `${wardrobe} ${JSON.stringify(recipe)} ${k ? 'seated' : 'standing'}: ${hits} against ${usual[k]}`));
      }
    }
  });

  // Fault: the front of very short shorts took the inside of the back for its own hem, and drew the hem into the thigh.
  test(file + ' stays inside the shortest shorts', () => {
    for (const leg of [.25, .3, .35]) {
      const figure = make({ wardrobe: ['basic_top', { id: 'basic_shorts', leg }] }, 'live');
      figure.setPose({});
      figure.root.updateMatrixWorld(true);
      const hits = crossings([skinOf(figure)], figure.lod[0].filter(mesh => mesh.material.name === 'Garment_bottom')).filter(({ depth }) => depth > .001);
      assert.equal(hits.length, 0, `leg ${leg}`);
    }
  });
}

test('traits out of range or unknown are refused', async () => {
  const { readBodyFat, readGlutes, checkBodyFat } = await import('../src/body-fat/index.mjs');
  assert.throws(() => readBodyFat({ loose_arms: -.1 }), RangeError);
  assert.throws(() => readBodyFat({ thighs: 1 }), RangeError);
  assert.throws(() => readGlutes({ lift: 1.1 }), RangeError);
  for (const recipe of [{ bodyFat: {} }, { glutes: { lift: .1 } }]) {
    assert.throws(() => checkBodyFat(recipe, false), RangeError);
    assert.doesNotThrow(() => checkBodyFat(recipe, true));
  }
});
