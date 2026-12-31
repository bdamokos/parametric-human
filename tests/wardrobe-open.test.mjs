import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { PerspectiveCamera, Raycaster, Vector2, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createGarmentMotion } from 'parametric-human/solvers';
import { registerAdaptive } from 'parametric-human/wardrobe/adaptive';
import { enableWardrobeStyling } from 'parametric-human/wardrobe/styling';
import { sight } from './support/open-front.mjs';
import { placed } from './support/showing.mjs';

enableWardrobeStyling();
registerAdaptive();

const folder = process.env.HUMAN_BASES, step = .004, size = 480;
const dress = async (family, wardrobe, level = 'preview', age) => assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { family, wardrobe, level, ...age && { age } });

// How much of the top comes through the coat, in cm², seen from `turn` degrees
// to the wearer's left: where it is in front and the outer side of the coat
// follows close behind.
function through(figure, level, turn) {
  const a = turn * Math.PI / 180, p = new Vector3(), layers = {};
  for (const name of ['Garment_outerwear', 'Garment_top']) layers[name] = new Float64Array(size * size).fill(-Infinity);
  figure.root.updateMatrixWorld(true);
  for (const mesh of figure.lod[level]) {
    const depth = layers[mesh.material.name];
    if (!depth) continue;
    const { index, attributes: { position } } = mesh.geometry, flat = new Float64Array(3 * position.count);
    for (let i = 0; i < position.count; i++) {
      mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
      flat[3 * i] = (p.x * Math.cos(a) - p.z * Math.sin(a)) / step + size / 2;
      flat[3 * i + 1] = p.y / step;
      flat[3 * i + 2] = p.x * Math.sin(a) + p.z * Math.cos(a);
    }
    for (let k = 0; k < index.count; k += 3) {
      const [i, j, l] = [0, 1, 2].map(n => 3 * index.getX(k + n)), X = [flat[i], flat[j], flat[l]], Y = [flat[i + 1], flat[j + 1], flat[l + 1]];
      const area = (X[1] - X[0]) * (Y[2] - Y[0]) - (X[2] - X[0]) * (Y[1] - Y[0]);
      if (area <= 0) continue;
      for (let y = Math.max(0, Math.ceil(Math.min(...Y))); y <= Math.min(size - 1, Math.max(...Y)); y++) for (let x = Math.max(0, Math.ceil(Math.min(...X))); x <= Math.min(size - 1, Math.max(...X)); x++) {
        const u = ((X[1] - x) * (Y[2] - y) - (X[2] - x) * (Y[1] - y)) / area, v = ((X[2] - x) * (Y[0] - y) - (X[0] - x) * (Y[2] - y)) / area;
        if (u >= 0 && v >= 0 && u + v <= 1) depth[y * size + x] = Math.max(depth[y * size + x], u * flat[i + 2] + v * flat[j + 2] + (1 - u - v) * flat[l + 2]);
      }
    }
  }
  const { Garment_outerwear: coat, Garment_top: top } = layers;
  return top.reduce((sum, z, at) => sum + (z > coat[at] && z < coat[at] + .03), 0) * step * step * 1e4;
}

const seated = { joints: Object.fromEntries(['l', 'r'].flatMap(s => [['hip_' + s, { raise: 88 }], ['knee_' + s, { flex: 88 }]])) };
const raised = { joints: { shoulder_l: { raise: 80, abduct: 12 }, elbow_l: { flex: 30 }, shoulder_r: { abduct: 60 }, elbow_r: { flex: 60 } } };

function joinedAtWaist(figure) {
  const camera = new PerspectiveCamera(47, 1440 / 1080, .05, 40), ray = new Raycaster();
  camera.position.set(0, .88, 2.08);
  camera.lookAt(0, .88, 0);
  camera.updateMatrixWorld();
  figure.root.updateMatrixWorld(true);
  const layers = figure.lod[0].filter(mesh => /^Garment_(outerwear|bottom)$/.test(mesh.material.name));
  // Sample the join above the pocket, where the jeans showed through the raised cardigan.
  for (const [x, y] of [[777, 471], [784, 472], [801, 474]]) {
    ray.setFromCamera(new Vector2(2 * (x + .5) / 1440 - 1, 1 - 2 * (y + .5) / 1080), camera);
    const [hit] = ray.intersectObjects(layers, false);
    assert.equal(hit?.object.material.name, 'Garment_outerwear', 'the open cardigan separates at the waist');
  }
}

// Were the coat to lie on the shirt without room, the shirt would come through
// it in patches, and an unstable net leaves the hems at different heights.
for (const [family, coat, top] of [['female', 'field_jacket', 'oxford_shirt'], ['male', 'denim_jacket', 'oxford_shirt'], ['female', 'puffer_jacket', 'breton'], ['male', 'bomber_jacket', 'camp_shirt'], ['female', 'cardigan', 'basic_top'], ['male', 'hoodie', 'henley'], ['female', 'track_top', 'basic_top'], ['female', 'peacoat', 'breton']]) {
  test(`a ${coat} worn open hangs from the shoulders over a ${top}`, { skip: !folder }, async () => {
    const figure = await dress(family, [{ id: coat, open: 1 }, top, 'jeans']), motion = createGarmentMotion(figure);
    for (const mesh of figure.lod.flat()) assert.ok(mesh.geometry.attributes.position.array.every(Number.isFinite), mesh.material.name + ' has a point without a place');
    for (const [name, pose] of Object.entries({ standing: {}, 'with raised arms': raised, seated })) {
      figure.setPose(pose);
      motion.reset();
      motion.settle();
      if (coat === 'cardigan' && pose === raised) joinedAtWaist(figure);
      for (const level of [0, 1]) {
        figure.setLOD(level);
        for (const turn of [0, -40, 40]) {
          const area = through(figure, level, turn);
          assert.ok(area < 3, `${name}, level ${level}, from ${turn}°: ${area.toFixed(1)} cm² of the ${top} comes through`);
        }
      }
      figure.setLOD(0);
    }
    figure.dispose();
  });
}

// Were too much of the top left out where the coat covers it, someone who stands
// beside the wearer would look through the gap at a ragged edge.
for (const [family, coat, top] of [['female', 'peacoat', 'breton'], ['male', 'denim_jacket', 'basic_top'], ['female', 'cardigan', 'oxford_shirt']]) {
  test(`${top} under an open ${coat} goes on as far as one can look in`, { skip: !folder }, async t => {
    const figure = await dress(family, [{ id: coat, open: 1 }, top, 'chinos']), motion = createGarmentMotion(figure);
    t.after(() => figure.dispose());
    figure.setPose({});
    motion.settle();
    for (const turn of [0, 35, -35, 65, -65]) {
      const { cut } = sight(figure, turn);
      assert.ok(cut < 8, `from ${turn}°: ${cut.toFixed(0)} cm of cut edge in sight`);
    }
  });
}

// A shirt that lay far back behind the fronts left a strip of the lining in sight beside it.
test('someone beside the wearer sees the shirt up to the edge of an open cardigan', { skip: !folder }, async t => {
  const figure = await dress('male', [{ id: 'cardigan', open: 1 }, 'oxford_shirt', 'chinos']), motion = createGarmentMotion(figure);
  t.after(() => figure.dispose());
  figure.setPose({});
  motion.settle();
  // On the side of the buttons the front shows its facing too.
  for (const [turn, most] of [[25, 45], [-25, 100]]) {
    const { lining } = sight(figure, turn);
    assert.ok(lining < most, `from ${turn}°: ${lining.toFixed(0)} cm² of the inside of the cardigan beside the shirt`);
  }
});

// Raised arms draw the coat up over the hips and the armholes. A top that lay too
// close beneath it there showed in patches above the pockets and on the chest.
for (const [family, coat, top] of [['female', 'cardigan', 'breton'], ['female', 'cardigan', 'oxford_shirt'], ['female', 'cardigan', 'camp_shirt'], ['male', 'cardigan', 'cable_sweater'], ['male', 'denim_jacket', 'magnetic_shirt']]) {
  test(`${top} stays beneath the open ${coat} of the ${family} figure with raised arms`, { skip: !folder }, async t => {
    const figure = await dress(family, [{ id: coat, open: 1 }, top, 'chinos', 'derby'], 'live', 34);
    t.after(() => figure.dispose());
    const both = turn => ({ shoulder_l: turn, shoulder_r: turn });
    for (const [name, joints] of Object.entries({ 'out to the side': both({ abduct: 85 }), 'to the front': both({ raise: 100 }), 'one hand up': { shoulder_r: { raise: 60 }, elbow_r: { flex: 120 } } })) {
      figure.setPose({ surfaceY: 0, joints });
      for (const turn of [0, 35, -35, 60, -60]) {
        const { through } = sight(figure, turn);
        assert.ok(through < 5, `${name}, from ${turn}°: ${through.toFixed(1)} cm² of the ${top} comes through`);
      }
    }
  });
}

// The cloth of the fronts sprang out of the folds of the first swing here, and the
// jacket came to rest as a crumpled strip under the arms.
test('an open denim jacket hangs whole over a shirt with a high collar', { skip: !folder }, async () => {
  const figure = await dress('female', [{ id: 'denim_jacket', open: 1 }, 'magnetic_shirt', 'chinos', 'derby'], 'live', 34);
  const [shell] = figure.lod[0].filter(mesh => mesh.material.name === 'Garment_outerwear'), at = placed(shell), { array } = shell.geometry.index;
  let longest = 0;
  for (let k = 0; k < array.length; k++) {
    const a = 3 * array[k], b = 3 * array[k % 3 < 2 ? k + 1 : k - 2];
    longest = Math.max(longest, Math.hypot(at[a] - at[b], at[a + 1] - at[b + 1], at[a + 2] - at[b + 2]));
  }
  figure.dispose();
  assert.ok(longest < .06, `a thread ${(100 * longest).toFixed(1)} cm long`);
});

// How much of a collar is drawn: the share of its faces near the neck.
function collarDrawn(figure) {
  const neck = new Vector3().setFromMatrixPosition(figure.bones.neck_01.matrixWorld);
  let drawn = 0, whole = 0;
  for (const { geometry: { index, attributes: { position }, userData: { fullIndex, fullPosition } }, userData, material } of figure.lod[0]) {
    if (material.name !== 'Garment_top' || !userData.coatInsert) continue;
    const at = fullPosition ?? position, near = i => at.getY(i) > neck.y && Math.hypot(at.getX(i), at.getZ(i) - neck.z) < .14;
    const count = ({ array }) => { let n = 0; for (let k = 0; k < array.length; k += 3) n += near(array[k]); return n; };
    drawn += count(index);
    whole += count(fullIndex ?? index);
  }
  return drawn / whole;
}

// Half a collar leaves a frayed strip beside the neck.
test('a collar beneath an open coat is whole or turned in', { skip: !folder }, async () => {
  for (const [top, coat, share] of [['oxford_shirt', 'cardigan', 1], ['pique_polo', 'peacoat', 1], ['oxford_shirt', 'denim_jacket', 1], ['western_shirt', 'denim_jacket', 1], ['camp_shirt', 'bomber_jacket', 1]]) {
    const figure = await dress('female', [{ id: coat, open: 1 }, top, 'chinos']), drawn = collarDrawn(figure);
    figure.dispose();
    assert.ok(Math.abs(drawn - share) < .03, `${top} beneath a ${coat}: ${(100 * drawn).toFixed(0)} % of the collar is drawn`);
  }
});

// The front of the skirt can begin a little below the waist. Taken for the edge, the
// side of the coat was drawn to the front there and hung torn from the waist.
test('the front of an open cardigan runs on across the waist', { skip: !folder }, async () => {
  for (const top of ['basic_top', 'western_shirt']) {
    const figure = await dress('female', [{ id: 'cardigan', open: 1 }, top, 'chinos'], 'live');
    const shell = figure.lod[0].find(mesh => mesh.material.name === 'Garment_outerwear'), at = placed(shell), { array } = shell.geometry.index;
    const waist = figure.bones.spine_01.matrixWorld.elements[13];
    let longest = 0;
    for (let k = 0; k < array.length; k++) {
      const a = 3 * array[k], b = 3 * array[k % 3 < 2 ? k + 1 : k - 2];
      if (Math.abs(at[a + 1] - waist) < .12) longest = Math.max(longest, Math.hypot(at[a] - at[b], at[a + 1] - at[b + 1], at[a + 2] - at[b + 2]));
    }
    figure.dispose();
    assert.ok(longest < .04, `over a ${top}: a thread ${(100 * longest).toFixed(1)} cm long`);
  }
});

test('a shirt under an open coat returns to its fitted hem after the first stride', { skip: !folder }, async t => {
  const figure = await dress('male', ['oxford_shirt', 'chinos', { id: 'peacoat', open: 1 }]);
  t.after(() => figure.dispose());
  const motion = createGarmentMotion(figure);
  const positions = figure.lod[0].filter(mesh => mesh.material.name === 'Garment_top').map(mesh => mesh.geometry.attributes.position.array);
  const standing = positions.map(array => array.slice());
  assert.ok(standing.length);

  figure.setPose({ joints: { hip_l: { raise: 32 }, knee_l: { flex: 28 }, hip_r: { raise: -20 }, elbow_l: { flex: 32 } } });
  motion.settle();
  figure.setPose({});
  motion.settle();

  let drift = 0;
  positions.forEach((array, mesh) => {
    const before = standing[mesh];
    for (let i = 0; i < array.length; i += 3) {
      drift = Math.max(drift, Math.hypot(array[i] - before[i], array[i + 1] - before[i + 1], array[i + 2] - before[i + 2]));
    }
  });
  assert.ok(drift < 1e-6, `shirt drifted by ${(drift * 1000).toFixed(2)} mm`);
});

test('a front opened part of the way is shut below the slider', { skip: !folder }, async () => {
  for (const [family, coat] of [['male', 'bomber_jacket'], ['female', 'field_jacket'], ['female', 'hoodie']]) {
    const gap = async open => {
      const figure = await dress(family, [{ id: coat, open }, 'basic_top', 'jeans']), p = new Vector3(), width = {};
      figure.setPose({});
      const outer = figure.lod[0].filter(mesh => mesh.material.name === 'Garment_outerwear');
      const box = outer.flatMap(mesh => Array.from({ length: mesh.geometry.attributes.position.count }, (_, i) => mesh.getVertexPosition(i, p).clone())).filter(v => v.z > 0 && Math.abs(v.x) < .12);
      const top = Math.max(...box.map(v => v.y)), low = top - .42;
      for (const [name, y] of [['throat', top - .06], ['belly', low + .06]]) {
        const near = box.filter(v => Math.abs(v.y - y) < .02);
        width[name] = Math.min(...near.filter(v => v.x >= 0).map(v => v.x)) + Math.min(...near.filter(v => v.x < 0).map(v => -v.x));
      }
      figure.dispose();
      return width;
    };
    const part = await gap(.45), whole = await gap(1);
    assert.ok(part.throat > .015, `${coat}: open at the throat, ${part.throat.toFixed(3)} m`);
    assert.ok(part.belly < .02, `${coat}: shut at the waist, ${part.belly.toFixed(3)} m`);
    assert.ok(whole.belly > .04, `${coat}: wide open at the waist, ${whole.belly.toFixed(3)} m`);
  }
});

// What follows a raised arm fully at the waist and what only moves along with the chest
// met in a step of 1.5 cm in the edge of the front.
for (const family of ['female', 'male']) {
  test(`the edge of an open cardigan runs down to the waist of the ${family} figure without a step`, { skip: !folder }, async t => {
    const figure = await dress(family, [{ id: 'cardigan', open: 1 }, 'breton', 'chinos'], 'live', 34);
    t.after(() => figure.dispose());
    figure.setPose({ surfaceY: 0, joints: { shoulder_l: { abduct: 85 }, shoulder_r: { abduct: 85 } } });
    const mesh = figure.lod[0].find(m => m.material.name === 'Garment_outerwear'), { index, attributes: { position } } = mesh.geometry;
    const belt = figure.skeleton.bones.find(bone => bone.name === 'spine_01').getWorldPosition(new Vector3()).y;
    for (const side of [1, -1]) {
      const edge = new Array(24).fill(Infinity);
      for (const i of index.array) {
        const x = side * position.getX(i), row = Math.floor((position.getY(i) - belt - .06) / .0125);
        if (x > 0 && position.getZ(i) > .05 && row in edge) edge[row] = Math.min(edge[row], x);
      }
      edge.slice(1).forEach((x, row) => {
        const jump = Math.abs(x - edge[row]);
        assert.ok(jump < .008, `${side > 0 ? 'left' : 'right'}, ${(1.25 * row + 7).toFixed(0)} cm above the waist: ${(100 * jump).toFixed(1)} cm`);
      });
    }
  });
}

// The lower end of the band stands so far in front of the body that nothing moved it, and it tore
// from the button and the cloth beside it.
test('the band of an open cardigan stays whole down to its lowest button when the arms go up', { skip: !folder }, async t => {
  const figure = await dress('female', [{ id: 'cardigan', open: 1 }, 'oxford_shirt', 'chinos'], 'live', 34);
  t.after(() => figure.dispose());
  const coat = figure.lod[0].filter(m => m.material.name === 'Garment_outerwear'), belt = figure.skeleton.bones.find(bone => bone.name === 'spine_01').getWorldPosition(new Vector3()).y;
  const read = abduct => {
    figure.setPose({ surfaceY: 0, joints: { shoulder_l: { abduct }, shoulder_r: { abduct } } });
    return coat.map(m => m.geometry.attributes.position.clone());
  };
  const [down, up] = [read(0), read(85)], a = new Vector3(), b = new Vector3();
  coat.forEach(({ geometry: { index } }, m) => {
    const long = (at, i, j) => a.fromBufferAttribute(at[m], i).distanceTo(b.fromBufferAttribute(at[m], j));
    for (let k = 0; k < index.count; k++) {
      const i = index.getX(k), j = index.getX(k - k % 3 + (k + 1) % 3), y = down[m].getY(i) - belt;
      if (y < 0 || y > .1 || down[m].getZ(i) < .05 || Math.abs(down[m].getX(i)) > .1) continue;
      const short = long(down, i, j), more = long(up, i, j) - short;
      if (short < .005) assert.ok(more < .010, `${(100 * y).toFixed(0)} cm above the waist: ${(100 * more).toFixed(1)} cm longer`);
    }
  });
});

test('an open front needs a garment that opens and a top beneath it', { skip: !folder }, async () => {
  await assert.rejects(dress('female', [{ id: 'basic_top', open: 1 }, 'jeans']), /open/);
  await assert.rejects(dress('female', [{ id: 'cardigan', open: 1 }, 'jeans']), /top/);
  await assert.rejects(dress('female', [{ id: 'bomber_jacket', open: 2 }, 'basic_top', 'jeans']), /open/);
  await assert.rejects(dress('male', [{ id: 'peacoat', open: .5 }, 'basic_top', 'jeans']), /double-breasted/);
  const base = await loadHuman(join(folder, 'female_base.glb')), carrying = wardrobe => () => assembleHuman(base, { pregnancy: 28, wardrobe, level: 'preview' });
  assert.throws(carrying([{ id: 'cardigan', open: 1 }, 'basic_top', 'jeans']), /belly/);
  assert.throws(carrying([{ id: 'oxford_shirt', tuck: 'front' }, 'jeans']), /belly/);
  carrying([{ id: 'field_jacket', open: false }, 'basic_top', 'jeans'])().dispose();
});
