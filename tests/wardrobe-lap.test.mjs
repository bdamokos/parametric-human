import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Ray, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createGarmentMotion, evaluateSitToStandPose, planSitToStand, prepareClothes } from 'parametric-human/solvers';
import { enableSeatedFolds } from 'parametric-human/wardrobe/seated-folds';
import { unsolved } from '../src/shared/pose-grid.mjs';
import { syntheticHuman } from './support/synthetic.mjs';
import { crossings, eachFace } from './support/clearance.mjs';
import { release } from './support/release.mjs';

const sit = (raise = 90, flex = 90, abduct = 5) => ({ joints: { hip_l: { raise, abduct }, hip_r: { raise, abduct }, knee_l: { flex }, knee_r: { flex } } });
const slot = (figure, level, name) => figure.lod[level].filter(m => m.material.name === name);
const joint = (figure, name) => new Vector3().setFromMatrixPosition(figure.bones[name].matrixWorld);
const copy = figure => figure.lod[0].filter(m => m.isSkinnedMesh).map(m => m.geometry.attributes.position.array.slice());

// Skin that faces up or forward over the thighs and the knees, with the cloth
// just behind it and none in front.
function showing(figure, level, cloth) {
  figure.root.updateMatrixWorld(true);
  const cells = new Map(), key = (x, y, z) => x + ',' + y + ',' + z, cell = v => Math.floor(v / .03);
  for (const mesh of cloth) eachFace(mesh, (face, { min, max }) => {
    for (let x = cell(min.x); x <= cell(max.x); x++) for (let y = cell(min.y); y <= cell(max.y); y++) for (let z = cell(min.z); z <= cell(max.z); z++) {
      if (cells.has(key(x, y, z))) cells.get(key(x, y, z)).push(face);
      else cells.set(key(x, y, z), [face]);
    }
  });
  const found = [], p = new Vector3(), n = new Vector3(), hit = new Vector3(), at = new Vector3(), hip = joint(figure, 'thigh_l');
  for (const mesh of slot(figure, level, 'Human_skin')) {
    const { position, normal } = mesh.geometry.attributes, a = new Vector3(), b = new Vector3();
    for (const i of new Set(mesh.geometry.index.array)) {
      mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
      const knee = joint(figure, p.x > 0 ? 'calf_l' : 'calf_r');
      if (p.y > hip.y + .12 || p.y < knee.y - .08 || p.distanceTo(knee) > .4) continue;
      a.fromBufferAttribute(position, i);
      b.fromBufferAttribute(normal, i).add(a);
      n.subVectors(mesh.applyBoneTransform(i, b), mesh.applyBoneTransform(i, a)).transformDirection(mesh.matrixWorld);
      if (n.y < .1 && n.z < .3) continue;
      const out = new Ray(p.clone(), n.clone()), back = new Ray(p.clone(), n.clone().negate());
      let behind = 0, covered = false;
      for (let s = -1; s <= 4 && !covered; s++) {
        at.copy(p).addScaledVector(n, .025 * s);
        for (const face of cells.get(key(cell(at.x), cell(at.y), cell(at.z))) ?? []) {
          if (out.intersectTriangle(...face, false, hit)) covered = true;
          else if (back.intersectTriangle(...face, false, hit) && hit.distanceTo(p) < .025) behind = Math.max(behind, hit.distanceTo(p));
        }
      }
      if (behind && !covered) found.push(behind);
    }
  }
  return found;
}

test('sitting straight down and sitting by way of other poses leave the same lap', () => {
  const make = () => {
    const figure = assembleHuman(syntheticHuman(), { wardrobe: ['a_line_skirt'] });
    release(figure);
    return figure;
  };
  const [direct, wandering] = [make(), make()];
  direct.setPose(sit(84, 80));
  for (const pose of [sit(50, 40), sit(110, 130), {}, sit(84, 80)]) wandering.setPose(pose);
  assert.deepEqual(copy(direct), copy(wandering));
  wandering.setPose({});
  direct.setPose({});
  assert.deepEqual(copy(direct), copy(wandering));
});

// A crowd bake or a hand that feels for the clothes may read the level that is
// not on display. It found the cloth of the standing figure there.
test('a level that is not on display reads as it would lie on display', () => {
  const figure = assembleHuman(syntheticHuman(), { wardrobe: ['breton', 'a_line_skirt', 'derby'], level: 'live' });
  const read = level => figure.lod[level].filter(m => m.material.name.startsWith('Garment_')).map(m => m.geometry.attributes.position.array.slice());
  for (const shown of [0, 1]) {
    figure.setLOD(1 - shown);
    figure.setPose(sit());
    const wanted = read(1 - shown);
    figure.setPose({});
    figure.setLOD(shown);
    figure.setPose(sit());
    const before = read(shown), hidden = read(1 - shown);
    assert.ok(hidden.every((array, i) => array.every((v, j) => Math.abs(v - wanted[i][j]) < .002)), 'LOD' + (1 - shown) + ' lies elsewhere while hidden');
    assert.ok(read(shown).every((array, i) => array.every((v, j) => v === before[i][j])), 'reading LOD' + (1 - shown) + ' moved LOD' + shown);
  }
  figure.dispose();
});

test('clothes prepared between frames fall as they do when the pose asks for them', async () => {
  const [prepared, plain] = [0, 1].map(() => {
    const figure = assembleHuman(syntheticHuman(), { wardrobe: ['a_line_skirt'] });
    release(figure);
    return figure;
  });
  let frames = 0;
  // The wearer moves on meanwhile, and sits before the work is over.
  const wait = async () => {
    if (++frames === 20) prepared.setPose(sit(70, 70));
    if (frames === 40) prepared.setPose({ joints: { hip_l: { raise: 25 } } });
  };
  assert.equal(await prepareClothes(prepared, { budget: 20, wait }), true);
  prepared.setPose(sit(77, 101));
  plain.setPose(sit(77, 101));
  assert.deepEqual(copy(prepared), copy(plain));
  const named = assembleHuman(syntheticHuman(), { wardrobe: ['a_line_skirt'] });
  release(named);
  frames = 100;
  await prepareClothes(named, { budget: 20, wait, poses: [sit(77, 101)] });
  named.setPose(sit(77, 101));
  assert.deepEqual(copy(named), copy(plain));
  const stopped = new AbortController();
  stopped.abort();
  assert.equal(await prepareClothes(plain, { signal: stopped.signal, wait }), false);
});

// Hands go down on the lap once its folds are there, and only then do the arms
// ask for theirs. Looking for missing folds once left the sleeves unprepared.
// Looking at the poses in another order turned the arms by a hair.
test('sitting down with the hands on the lap has nothing left to solve once prepared', async () => {
  const [prepared, plain] = [0, 1].map(() => {
    const figure = assembleHuman(syntheticHuman(), { wardrobe: ['henley', 'a_line_skirt'] }), { skeleton } = figure;
    release(figure);
    const plan = planSitToStand({ skeleton, direction: 'sit', assistance: 'thigh_push' });
    return { figure, poses: [0, .4, .7, 1].map(part => () => evaluateSitToStandPose(skeleton, plan, part * plan.duration)) };
  });
  await prepareClothes(prepared.figure, { budget: 20, poses: prepared.poses });
  for (const [i, pose] of prepared.poses.entries()) {
    assert.equal(unsolved(() => { pose(); copy(prepared.figure); }).length, 0, 'pose ' + i + ' still has folds to solve');
    pose();
    plain.poses[i]();
    const [a, b] = [prepared, plain].map(({ figure }) => [...copy(figure), figure.skeleton.bones.flatMap(({ quaternion }) => quaternion.toArray())]);
    assert.ok(a.every((list, n) => list.every((v, k) => v === b[n][k])), 'pose ' + i + ' lies elsewhere');
  }
});

const folder = process.env.HUMAN_BASES;
for (const file of (folder ? await readdir(folder) : []).filter(f => /^(fe)?male_base\.glb$/.test(f))) {
  const base = await loadHuman(join(folder, file)), family = file.split('_')[0];
  const wear = (build, ...wardrobe) => {
    const figure = assembleHuman(base, { family, build, wardrobe });
    release(figure);
    return figure;
  };

  // The build is a morph of the base, so cloth fitted to the bare base would
  // let a soft thigh through.
  for (const [build, item] of [['soft', 'shift_dress'], ['broad', 'pencil_skirt'], ['athletic', 'wrap_dress'], ['athletic', 'a_line_skirt']]) {
    test(`${file} ${item} covers ${build} thighs and knees in any chair`, () => {
      const figure = wear(build, item);
      for (const pose of [sit(), sit(72, 66), sit(98, 104)]) for (const level of [0, 1]) {
        figure.setLOD(level);
        figure.setPose(pose);
        const skin = showing(figure, level, [...slot(figure, level, 'Garment_bottom'), ...slot(figure, level, 'Garment_top')]);
        assert.ok(skin.length <= 5 && skin.filter(v => v > .005).length <= 2, `${JSON.stringify(pose.joints.hip_l)} level ${level}: ${skin.length} stitches, ${1000 * Math.max(...skin)} mm`);
      }
      figure.setLOD(0);
    });
  }

  test(file + ' seated skirts keep the length they were cut to, clear of the floor', () => {
    for (const item of ['a_line_skirt', 'maxi_skirt']) {
      const figure = wear('athletic', item), [mesh] = slot(figure, 0, 'Garment_bottom').sort((a, b) => b.geometry.index.count - a.geometry.index.count);
      // The threads that run down the hanging skirt, all in one.
      let down;
      const length = () => {
        const all = [], steep = [];
        eachFace(mesh, face => {
          for (let i = 0; i < 3; i++) {
            const a = face[i], b = face[(i + 1) % 3], span = a.distanceTo(b);
            all.push(span);
            steep.push(span > .004 && Math.abs(a.y - b.y) > .9 * span);
          }
        });
        down ??= steep;
        return all.reduce((sum, v, i) => sum + (down[i] ? v : 0), 0);
      };
      figure.setPose({});
      const cut = length(), { skeleton, bones } = figure, sole = new Vector3().setFromMatrixPosition(skeleton.boneInverses[skeleton.bones.indexOf(bones.foot_l)].clone().invert()).y;
      figure.setPose(sit());
      const ratio = length() / cut;
      assert.ok(ratio > .88 && ratio < 1.03, `${item} hangs at ${ratio} of its length`);
      let low = Infinity;
      eachFace(mesh, (_, box) => { low = Math.min(low, box.min.y); });
      const floor = joint(figure, 'foot_l').y - sole;
      assert.ok(low > floor, `${item} hem ${floor - low} below the floor`);
    }
  });

  // The back of a skirt lies on the seat. It does not hang down through the board.
  test(file + ' sits on the back of a skirt', () => {
    for (const item of ['pleated_skirt', 'a_line_skirt']) {
      const figure = wear('athletic', item), { skeleton } = figure, plan = planSitToStand({ skeleton, direction: 'sit', assistance: 'unassisted' });
      evaluateSitToStandPose(skeleton, plan, plan.duration);
      const { seat, legLength } = plan;
      let deep = 0;
      for (const mesh of slot(figure, 0, 'Garment_bottom')) eachFace(mesh, face => {
        for (const p of face) if (Math.abs(p.x) < .28 * legLength && Math.abs(p.z - seat.z + .025) < .24 * legLength - .025) deep = Math.max(deep, seat.y - p.y);
      });
      assert.ok(deep < .06, `${item} hangs ${(1000 * deep).toFixed()} mm through the seat`);
    }
  });

  // What the wearer sits on is pressed flat out of sight. All the rest of a
  // skirt lies beneath the coat.
  test(file + ' a coat lies over a skirt on the lap', () => {
    for (const [coat, skirt] of [['blazer', 'a_line_skirt'], ['peacoat', 'pencil_skirt'], ['peacoat', 'pleated_skirt']]) {
      const figure = wear('athletic', coat, skirt);
      for (const level of [0, 1]) for (const pose of [sit(60, 67), sit(), sit(100, 110)]) {
        figure.setLOD(level);
        figure.setPose(pose);
        const under = joint(figure, 'thigh_l').y - .07;
        const through = crossings(slot(figure, level, 'Garment_bottom'), slot(figure, level, 'Garment_outerwear')).filter(({ point }) => point.y > under);
        assert.ok(!through.length, `${skirt} through ${coat} level ${level}: ${through.length} at ${through[0]?.point.toArray()}`);
      }
      figure.setLOD(0);
    }
  });

  // Cloth that lies on the seat beside the legs, past the hem of a coat, stays
  // there. Drawn in under the coat it came out through the thighs and the calves.
  for (const [build, stature] of file.startsWith('male') ? [['lean', 'tall']] : [['muscular', 'average'], ['athletic', 'short']]) {
    test(`${file} legs stay inside a skirt under a cardigan, ${build} and ${stature}`, () => {
      const figure = assembleHuman(base, { family, build, stature, level: 'live', wardrobe: ['cardigan', 'a_line_skirt'] }), { joints } = sit(100, 110, 8);
      release(figure);
      for (const level of [0, 1]) {
        figure.setLOD(level);
        figure.setPose({ joints: { ...joints, shoulder_l: { abduct: 13 }, shoulder_r: { abduct: 13 } } });
        const through = crossings(slot(figure, level, 'Human_skin'), slot(figure, level, 'Garment_bottom')), deep = Math.max(0, ...through.map(({ depth }) => depth));
        assert.ok(deep < .002, `level ${level}: a leg comes ${(1000 * deep).toFixed(1)} mm through the skirt`);
      }
    });
  }

  // Squeezed into the room under a coat, a skirt over one raised knee was drawn
  // up by a hand's breadth and more and left both legs bare.
  if (file.startsWith('male')) test(file + ' a coat leaves a skirt its length over one raised knee', () => {
    const [bare, coated] = [['a_line_skirt', 'henley'], ['a_line_skirt', 'henley', 'peacoat']].map(wardrobe => {
      const figure = assembleHuman(base, { build: 'athletic', wardrobe, pose: { joints: { hip_l: { raise: 90, abduct: 3 }, knee_l: { flex: 90 } } } });
      release(figure);
      const low = [Infinity, Infinity];
      for (const mesh of slot(figure, 0, 'Garment_bottom')) eachFace(mesh, face => {
        for (const p of face) low[p.x > 0 ? 0 : 1] = Math.min(low[p.x > 0 ? 0 : 1], p.y);
      });
      return low;
    });
    for (const side of [0, 1]) assert.ok(Math.abs(bare[side] - coated[side]) < .03, `the hem hangs at ${coated[side]} under the coat and at ${bare[side]} without`);
  });

  // A skirt goes round both legs. Solved for each leg on its own, the cloth over
  // a raised knee was torn open by it, or slid off behind it.
  test(file + ' one raised knee stays under the skirt', () => {
    for (const [skirt, top] of [['pleated_skirt', 'cable_sweater'], ['pencil_skirt', 'henley']]) {
      const figure = assembleHuman(base, { wardrobe: [skirt, top] });
      release(figure);
      for (const [level, side, raise, flex] of [[0, 'l', 75, 90], [0, 'l', 90, 90], [1, 'r', 105, 100]]) {
        figure.setLOD(level);
        figure.setPose({ joints: { ['hip_' + side]: { raise, abduct: 3 }, ['knee_' + side]: { flex } } });
        const cloth = slot(figure, level, 'Garment_bottom'), bare = showing(figure, level, cloth), at = joint(figure, 'calf_' + side), faces = [];
        assert.ok(bare.length <= 2, `${skirt} shows ${bare.length} stitches of skin with ${side} at ${raise}`);
        for (const mesh of cloth) eachFace(mesh, face => { faces.push(face.map(p => p.clone())); });
        for (const way of [[0, 1, 0], [0, 1, 1], [0, 0, 1]]) {
          const ray = new Ray(at, new Vector3(...way).normalize()), far = Math.min(...faces.map(face => ray.intersectTriangle(...face, false, new Vector3())?.distanceTo(at) ?? Infinity));
          assert.ok(far < .16, `${skirt} is ${far} from the knee along ${way} with ${side} at ${raise}`);
        }
      }
    }
  });

  test(file + ' the front of a seated coat stays in the middle', () => {
    for (const item of ['blazer', 'peacoat']) {
      const figure = wear('athletic', item, 'chinos');
      figure.setPose({});
      const hem = () => {
        let left = 0, right = 0;
        for (const mesh of slot(figure, 0, 'Garment_outerwear')) eachFace(mesh, (_, { min, max }) => {
          left = Math.max(left, max.x);
          right = Math.min(right, min.x);
        });
        return .5 * (left + right);
      };
      const before = hem();
      figure.setPose({ joints: { ...sit().joints, shoulder_l: { abduct: 5 }, shoulder_r: { abduct: 5 } } });
      const shift = Math.abs(hem() - before);
      assert.ok(shift < .02, item + ' crept ' + shift);
    }
  });

  // It was strung from one thigh to the other like a line, so its inside showed from in front.
  test(file + ' the hem of a knit dips between the thighs of a sitter', () => {
    for (const [item, cloth] of [['hoodie', 'woven'], ['pique_polo', 'woven'], ['pique_polo', 'plain']]) {
      const figure = assembleHuman(base, { family, build: 'athletic', wardrobe: [item, 'chinos'], level: { name: 'preview', cloth } }), p = new Vector3();
      release(figure);
      figure.setPose(sit());
      figure.root.updateMatrixWorld(true);
      const hip = joint(figure, 'thigh_l');
      // The height of the hem where it reaches furthest forward.
      const [middle, left, right] = [0, hip.x, -hip.x].map(x => {
        let far = -Infinity, height;
        for (const mesh of slot(figure, 0, 'Garment_top')) for (const i of new Set(mesh.geometry.index.array)) {
          mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
          if (Math.abs(p.x - x) < .008 && p.y < hip.y + .2 && p.z > far) [far, height] = [p.z, p.y];
        }
        return height;
      });
      const dip = .5 * (left + right) - middle;
      assert.ok(dip > .012, `${item} in ${cloth} cloth dips by ${1000 * dip} mm`);
    }
  });

  test(file + ' a hem that swings after a pose clears the trousers like one that is looked at anew', () => {
    const figure = wear('athletic', 'hoodie', 'jeans'), motion = createGarmentMotion(figure);
    const lowest = () => slot(figure, 0, 'Garment_top').map(m => m.geometry.attributes.position.array.slice());
    for (const pose of [{ joints: { hip_l: { raise: 24 } } }, sit()]) {
      figure.setPose(pose);
      motion.settle();
      const reused = lowest();
      // The same bones, moved there and back, make the solver look again.
      figure.bones.thigh_l.position.x += 1e-7;
      motion.settle();
      figure.bones.thigh_l.position.x -= 1e-7;
      const fresh = lowest();
      const apart = Math.max(...reused.map((a, m) => a.reduce((worst, v, i) => Math.max(worst, Math.abs(v - fresh[m][i])), 0)));
      assert.ok(apart < .004, 'apart by ' + apart);
    }
  });
}

for (const family of ['male', 'female']) {
  const file = process.env.HUMAN_BASES && join(process.env.HUMAN_BASES, family + '_base.glb');
  test(family + ' trousers fold over the lap and behind the knee, stay out of the legs and hang smooth again', { skip: !file }, async () => {
    enableSeatedFolds();
    const base = await loadHuman(file);
    for (const id of ['chinos', 'pleated_trousers']) {
      const figure = assembleHuman(base, { wardrobe: [id] }), [mesh] = slot(figure, 0, 'Garment_bottom');
      figure.setPose({});
      const hung = mesh.geometry.attributes.position.array.slice();
      figure.setPose(sit());
      // How often the cloth turns: the angle between faces that share an edge,
      // over the thigh from the groin to the knee.
      const hip = joint(figure, 'thigh_l'), knee = joint(figure, 'calf_l'), edges = new Map();
      let turns = 0, length = 0;
      const { index } = mesh.geometry, corners = Array.from({ length: mesh.geometry.attributes.position.count }, (_, i) =>
        mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld));
      for (let k = 0; k < index.count; k += 3) {
        const ids = [0, 1, 2].map(c => index.getX(k + c)), [a, b, c] = ids.map(i => corners[i]);
        if (a.x < .02 || a.z < hip.z + .04 || a.z > knee.z - .06 || a.y < hip.y) continue;
        const face = new Vector3().subVectors(b, a).cross(new Vector3().subVectors(c, a)).normalize();
        for (const [i, j] of [[0, 1], [1, 2], [2, 0]]) {
          const key = Math.min(ids[i], ids[j]) + ',' + Math.max(ids[i], ids[j]), other = edges.get(key), long = corners[ids[i]].distanceTo(corners[ids[j]]);
          if (other) { turns += long * face.angleTo(other); length += long; } else edges.set(key, face);
        }
      }
      const turn = turns / length * 180 / Math.PI;
      assert.ok(turn > 10, id + ' lies smooth over the thigh, ' + turn + ' degrees');
      assert.ok(showing(figure, 0, [mesh]).length === 0, id + ' shows skin on the lap');
      figure.setPose({});
      assert.deepEqual(mesh.geometry.attributes.position.array, hung, id + ' keeps its folds standing up');
      figure.dispose();
    }
  });
}
