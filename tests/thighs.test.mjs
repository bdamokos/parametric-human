import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman, contract } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { evaluateLocomotionPose, planFootsteps, planSitting } from 'parametric-human/solvers';
import { createFloorPosture } from 'parametric-human/solvers/floor-postures';
import { gapOf, softness } from '../src/body-fat/thighs.mjs';
import { release } from './support/release.mjs';

const folder = process.env.HUMAN_BASES, { abs, min, max } = Math;

// The skin in the present pose, cut into the edges of its triangles.
function skinOf(figure, level) {
  const mesh = figure.lod[level].find(({ material }) => material.name === contract.asset.materials.skin), point = new Vector3(), { count } = mesh.geometry.attributes.position, at = new Float64Array(3 * count);
  figure.root.updateMatrixWorld(true);
  for (let i = 0; i < count; i++) mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld).toArray(at, 3 * i);
  return { at, index: (mesh.geometry.userData.fullIndex ?? mesh.geometry.index).array };
}

// Every place where an edge of the skin passes the level `value` of one axis.
function cut({ at, index }, axis, value, visit) {
  for (let f = 0; f < index.length; f++) {
    const a = 3 * index[f], b = 3 * index[f % 3 === 2 ? f - 2 : f + 1], from = at[a + axis] - value, to = at[b + axis] - value;
    if (from < 0 !== to < 0) visit(...[0, 1, 2].map(k => at[a + k] + from / (from - to) * (at[b + k] - at[a + k])));
  }
}

const sizeOf = figure => figure.nativeHeight / 1.745, hipOf = figure => figure.bones.thigh_l.getWorldPosition(new Vector3()).y;

// How far the crotch lies below the hips, on a body whose thighs do not touch. Pressed ones cross the middle further down.
function crotchOf(figure) {
  const hip = hipOf(figure), size = sizeOf(figure);
  let crotch = Infinity;
  cut(skinOf(figure, 0), 0, 0, (_, y) => { if (y > hip - .2 * size) crotch = min(crotch, y); });
  return (hip - crotch) / size;
}

// The gap between the thighs at some depths below the crotch of somebody who stands, in millimetres.
function gaps(figure, crotch, depths, level = 0) {
  const skin = skinOf(figure, level), size = sizeOf(figure), top = hipOf(figure) - crotch * size;
  return depths.map(depth => {
    let left = Infinity, right = Infinity;
    cut(skin, 1, top - depth * size, x => { if (abs(x) < .15) x < 0 ? right = min(right, -x) : left = min(left, x); });
    return 1000 * (left + right) / size;
  });
}

// How deep the inner side of one thigh lies in the other, in millimetres, on a grid of 4 mm seen from the side.
function pressed(figure) {
  const { at, index } = skinOf(figure, 0), { geometry: { attributes: { skinIndex, skinWeight } } } = figure.lod[0].find(({ material }) => material.name === contract.asset.materials.skin), cell = .004;
  const names = figure.skeleton.bones.map(({ name }) => name), side = i => {
    let sum = 0;
    for (let k = 0; k < 4; k++) if (/^thigh/.test(names[skinIndex.getComponent(i, k)])) sum += skinWeight.getComponent(i, k) * (names[skinIndex.getComponent(i, k)].endsWith('l') ? 1 : -1);
    return abs(sum) > .5 ? Math.sign(sum) : 0;
  };
  const sides = Int8Array.from({ length: at.length / 3 }, (_, i) => side(i)), reach = new Map();
  for (let f = 0; f < index.length; f += 3) {
    const which = sides[index[f]], [a, b, c] = [0, 1, 2].map(k => [at[3 * index[f + k] + 2] / cell, at[3 * index[f + k] + 1] / cell, at[3 * index[f + k]]]);
    const whole = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
    if (!which || !whole || [1, 2].some(k => sides[index[f + k]] !== which)) continue;
    for (let z = Math.ceil(min(a[0], b[0], c[0])); z <= max(a[0], b[0], c[0]); z++) for (let y = Math.ceil(min(a[1], b[1], c[1])); y <= max(a[1], b[1], c[1]); y++) {
      const u = ((z - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (y - a[1])) / whole, v = ((b[0] - a[0]) * (y - a[1]) - (z - a[0]) * (b[1] - a[1])) / whole;
      if (u < 0 || v < 0 || u + v > 1) continue;
      const key = z + ',' + y, x = a[2] + u * (b[2] - a[2]) + v * (c[2] - a[2]);
      if (!reach.has(key)) reach.set(key, { left: Infinity, right: -Infinity });
      const both = reach.get(key);
      if (which > 0) both.left = min(both.left, x); else both.right = max(both.right, x);
    }
  }
  return 1000 * max(...[...reach.values()].map(({ left, right }) => right - left));
}

// The depth of every layer of a surface that faces the viewer in front, from the nearest on, at one place.
function layersOf(figure, material) {
  const mesh = figure.lod[0].find(m => m.material.name === material), ids = (mesh.geometry.userData.fullIndex ?? mesh.geometry.index).array;
  const point = new Vector3(), at = Array.from({ length: mesh.geometry.attributes.position.count }, (_, i) => mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld).toArray());
  return (x, y) => {
    const depths = [];
    for (let f = 0; f < ids.length; f += 3) {
      const [a, b, c] = [0, 1, 2].map(k => at[ids[f + k]]), whole = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
      if (!(whole > 1e-12)) continue;
      const u = ((x - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (y - a[1])) / whole, v = ((b[0] - a[0]) * (y - a[1]) - (x - a[0]) * (b[1] - a[1])) / whole;
      if (u >= 0 && v >= 0 && u + v <= 1) depths.push(a[2] + u * (b[2] - a[2]) + v * (c[2] - a[2]));
    }
    return depths.sort((a, b) => b - a);
  };
}

// How far a surface dips along the groin below the straight line across it, in millimetres.
function dip(figure, material) {
  const layers = layersOf(figure, material), size = sizeOf(figure), base = hipOf(figure) - .081 * size;
  const all = [.05, .06, .07].flatMap(u => [-1, 1].map(side => {
    const beside = d => layers(side * size * (u + .768 * d), base + size * (1.2 * (u - .03) - .64 * d))[0];
    return 1000 * ((beside(-.03) + beside(.03)) / 2 - beside(0));
  }));
  return all.reduce((sum, by) => sum + by) / all.length;
}

const HEAVY = { morphs: { weight: .8, body_fat_soft: .6 } }, LEAN = { morphs: { weight: -.8 } };

for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  const base = await loadHuman(join(folder, file)), make = recipe => {
    const figure = assembleHuman(base, { level: 'crowd', ...recipe });
    release(figure);
    figure.setPose({});
    return figure;
  };

  // Fault: every build stood with the same gap of 23 to 31 mm right below the crotch, like an upside-down U.
  test(file + ' has thighs that touch on a heavy body and stand apart on a lean one', () => {
    const crotch = crotchOf(make(LEAN));
    for (const level of [0, 1]) {
      const [lean, usual, heavy] = [LEAN, {}, HEAVY].map(recipe => gaps(make(recipe), crotch, [.01, .02, .03, .05], level));
      assert.ok(max(...heavy) < 4, `heavy, level ${level}: ${heavy}`);
      assert.ok(usual[0] < 14 && usual[3] > 8 && usual[3] < 28, `usual, level ${level}: ${usual}`);
      assert.ok(lean[3] > 25, `lean, level ${level}: ${lean}`);
      // It opens downwards from a narrow top.
      for (const row of [lean, usual]) assert.ok(row.every((gap, k) => !k || gap > row[k - 1]), `level ${level}: ${row}`);
    }
  });

  // Fault: loose shorts copied the fold of the groin, like the line of underwear that shows through.
  test(file + ' keeps the fold of the groin out of loose shorts', () => {
    const figure = make({ ...HEAVY, level: 'live', wardrobe: ['basic_shorts'] });
    figure.root.updateMatrixWorld(true);
    const skin = dip(figure, contract.asset.materials.skin), cloth = dip(figure, 'Garment_bottom');
    assert.ok(skin > 8, `the skin dips ${skin} mm`);
    assert.ok(cloth < 3, `the cloth dips ${cloth} mm`);
  });

  // Fault: cloth cut on so narrow a fork folded over itself there, and a dark slit showed at every step.
  test(file + ' keeps loose shorts in one layer at the fork', () => {
    const figure = make({ ...HEAVY, level: 'live', wardrobe: ['basic_shorts'] });
    figure.root.updateMatrixWorld(true);
    const layers = layersOf(figure, 'Garment_bottom'), fork = hipOf(figure) - .088 * sizeOf(figure);
    let twice = 0;
    for (let i = 0; i < 15; i++) for (let j = 0; j < 15; j++) {
      const [near, next] = layers(-.0295 + .0042 * i, fork - .0295 + .0042 * j);
      if (near - next > .0005) twice++;
    }
    assert.ok(twice < 20, `double at ${twice} of 225 places`);
  });

  // Fault: right below the seam the legs of trousers stood apart, and light fell through a hole of some millimetres.
  test(file + ' lets no light through trousers right below the seam', () => {
    for (const recipe of [{}, LEAN, { morphs: { curvy: .8 } }]) {
      const figure = make({ ...recipe, level: 'live', wardrobe: ['trousers'] });
      figure.root.updateMatrixWorld(true);
      const layers = layersOf(figure, 'Garment_bottom'), size = sizeOf(figure), open = [];
      for (let depth = .085; depth < .125; depth += .001) for (const x of [-.0007, .0001, .0009]) if (!layers(x, hipOf(figure) - depth * size).length) open.push(depth.toFixed(3));
      assert.deepEqual(open, [], JSON.stringify(recipe));
    }
  });

  // Fault: the middle of the pelvis fell back behind the thighs, and left a shelf below the belly.
  test(file + ' goes on from the belly to the crotch without a shelf', () => {
    const figure = make({}), skin = skinOf(figure, 0), hip = figure.bones.thigh_l.getWorldPosition(new Vector3()), size = figure.nativeHeight / 1.745;
    const front = (x, down) => {
      let most = -Infinity;
      cut(skin, 0, x * size, (_, y, z) => { if (abs(y - hip.y + down * size) < .012 * size) most = max(most, z); });
      return 1000 * (most - hip.z) / size;
    };
    const behind = front(.08, .06) - front(.0005, .06);
    assert.ok(behind < (file.startsWith('female') ? 27 : 15), `the middle lies ${behind} mm behind the thigh`);
  });

  // Fault to catch: thighs brought together for standing that cut into each other when the legs bend.
  test(file + ' keeps the thighs of a heavy body out of each other on a seat and in a deep squat', () => {
    const figure = make(HEAVY), apart = () => {
      const { at, index } = skinOf(figure, 0), names = figure.skeleton.bones.map(({ name }) => name), { skinIndex, skinWeight } = figure.lod[0].find(({ material }) => material.name === contract.asset.materials.skin).geometry.attributes;
      const reach = { l: Infinity, r: -Infinity };
      for (const i of new Set(index)) {
        const share = { l: 0, r: 0 };
        for (let k = 0; k < 4; k++) if (/^thigh/.test(names[skinIndex.getComponent(i, k)])) share[names[skinIndex.getComponent(i, k)].at(-1)] += skinWeight.getComponent(i, k);
        if (share.l > .6) reach.l = min(reach.l, at[3 * i]);
        if (share.r > .6) reach.r = max(reach.r, at[3 * i]);
      }
      return 1000 * (reach.l - reach.r);
    };
    figure.setPose(planSitting(figure, { seat: .45 }).pose);
    assert.ok(apart() > -4, `seated ${apart()} mm`);
    figure.setPose({});
    const squat = createFloorPosture(figure, { posture: 'deep_squat', heels: 'flat' });
    squat.pose();
    assert.ok(apart() > -4, `squatting ${apart()} mm`);
    squat.dispose();
  });

  // Fault: feet as close as those of a lean walker drew the full thighs 10 to 13 mm through each other at every step.
  test(file + ' walks with thighs that press on each other without passing through', () => {
    const figure = make(HEAVY), plan = planFootsteps({ skeleton: figure.skeleton, targetPos: { x: 0, z: 5 } });
    for (let k = 0; k < 14; k++) {
      evaluateLocomotionPose(figure.skeleton, plan, plan.duration / 2 + .085 * k);
      figure.root.updateMatrixWorld(true);
      figure.followJoints();
      const deep = pressed(figure);
      assert.ok(deep < 6, `${deep} mm at moment ${k}`);
    }
  });
}

test('the gap narrows with weight and fat, and closes before the softest body', () => {
  for (const male of [false, true]) {
    let last = Infinity;
    for (const weight of [-1, -.5, 0, .3, .6, 1]) {
      const gap = gapOf(softness({ weight, body_fat_soft: max(0, weight) }), male);
      assert.ok(gap < last || gap === 0, `${gap} at ${weight}`);
      last = gap;
    }
    assert.equal(last, 0);
  }
});
