import assert from 'node:assert/strict';
import test from 'node:test';
import { join } from 'node:path';
import { BufferGeometry, Float32BufferAttribute, Group, Mesh, Quaternion, Vector3 } from 'three';
import { WebGLAttributes } from 'three/src/renderers/webgl/WebGLAttributes.js';
import { assembleHuman } from 'parametric-human';
import { createFootwear, openShoes } from 'parametric-human/wardrobe/footwear';
import { registerLegwear } from 'parametric-human/wardrobe/legwear';
import { loadHuman } from 'parametric-human/node';
import { evaluateLocomotionPose, planFootsteps } from 'parametric-human/solvers';
import { createContactIndent } from 'parametric-human/solvers/contact-indent';
import { createFootBiomechanics } from 'parametric-human/solvers/foot-biomechanics';
import { shortHemSkin } from '../src/footwear/open-hem.mjs';
import { measureLast } from '../src/footwear/open-last.mjs';
import { crossings, firstCrossing } from './support/clearance.mjs';

const folder = process.env.HUMAN_BASES, bases = {};
const skip = folder ? false : 'set HUMAN_BASES to a folder with the adult bases';

async function setup(t, family = 'female', recipe = {}) {
  const base = await (bases[family] ??= loadHuman(join(folder, family + '_base.glb')));
  const figure = assembleHuman(base, { family, level: 'crowd', feet: {}, pose: { surfaceY: 0 }, ...recipe });
  const scene = new Group();
  scene.add(figure.root);
  const controller = createFootwear(figure, { parent: scene });
  t.after(() => {
    controller.dispose();
    figure.dispose();
  });
  return { figure, controller };
}

const finite = n => Number.isFinite(n);
function grounded(foot, bare = false, floor = 0) {
  assert.ok(Math.abs((bare ? foot.skinFloor : foot.shoeFloor) - floor) < .0008, JSON.stringify(foot));
}

function gapAboveFootbed({ mesh, ids, points }, shoe, include) {
  const bed = shoe.root.getObjectByName('Cushioned footbed');
  const chosen = ids.filter((_, n) => include(points[n]));
  const inverse = shoe.root.matrixWorld.clone(), vertex = new Vector3();
  return () => {
    // The drawn bed joins straight rows of equal height. Interpolate within
    // its actual outline, so skin beside or in front of the sole is excluded.
    const position = bed.geometry.attributes.position, rows = [];
    for (let i = 0; i < position.count; i++) {
      const z = position.getZ(i), x = position.getX(i);
      if (rows.at(-1)?.z === z) rows.at(-1).right = x;
      else rows.push({ z, y: position.getY(i), left: x, right: x });
    }
    inverse.copy(shoe.root.matrixWorld).invert();
    let gap = Infinity;
    for (const i of chosen) {
      mesh.getVertexPosition(i, vertex).applyMatrix4(mesh.matrixWorld).applyMatrix4(inverse);
      const end = rows.findIndex(row => row.z >= vertex.z);
      if (end < 1) continue;
      const a = rows[end - 1], b = rows[end], u = (vertex.z - a.z) / (b.z - a.z);
      if (vertex.x < a.left + u * (b.left - a.left) || vertex.x > a.right + u * (b.right - a.right)) continue;
      gap = Math.min(gap, vertex.y - (a.y + u * (b.y - a.y)));
    }
    return gap;
  };
}

test('sandals and toe motion upload the whole composed shape in either update order', { skip }, async t => {
  registerLegwear();
  for (const tights of [false, true]) await t.test(tights ? 'sheer tights' : 'bare toes', async st => {
    const { figure, controller } = await setup(st, 'female', {
      level: 'live', toenails: {}, wardrobe: ['basic_top', 'a_line_skirt', ...(tights ? ['sheer_tights'] : [])],
    });
    const toes = createFootBiomechanics(figure);
    st.after(toes.dispose);
    for (const side of ['left', 'right']) controller.wear(controller.makeShoe('sandal', side));
    toes.update({});
    controller.update();

    // Let the renderer choose the ranges and emulate only the card's buffer writes.
    let bound;
    const attributes = WebGLAttributes({
      createBuffer: () => ({}),
      bindBuffer: (_, buffer) => { bound = buffer; },
      bufferData: (_, source) => { bound.values = source.slice(); },
      bufferSubData: (_, offset, source, start = 0, count = source.length) => {
        bound.values.set(source.subarray(start, start + count), offset / source.BYTES_PER_ELEMENT);
      },
    });
    const drawn = figure.lod[0].filter(mesh => mesh.material.name === 'Human_skin' ||
      mesh.material.name === 'Garment_legwear_sheer_tights');
    function frame(label) {
      for (const mesh of drawn) for (const name of ['position', 'normal']) {
        const attribute = mesh.geometry.attributes[name];
        attributes.update(attribute, 0x8892);
        const { buffer: { values } } = attributes.get(attribute);
        let stale = 0;
        for (let i = 0; i < values.length; i++) if (values[i] !== attribute.array[i]) stale++;
        assert.equal(stale, 0, label + ' ' + mesh.material.name + '.' + name + ' stale elements');
      }
    }

    frame('sandals on');
    controller.update();
    toes.update({ l: { lift: 13 } });
    frame('shoes then toes');
    figure.setPose({ surfaceY: 0, joints: { shoulder_l: { raise: 15 } } });
    toes.update({ l: { lift: 19 } });
    controller.update();
    frame('pose, toes then shoes');
  });
});

test('gripping toes meet the sandal insole while the heel stays seated', { skip }, async t => {
  registerLegwear();
  for (const family of ['female', 'male']) for (const tights of [false, true]) {
    await t.test(family + (tights ? ' with sheer tights' : ' with bare toes'), async st => {
      const { figure, controller } = await setup(st, family, {
        level: 'live', wardrobe: ['basic_top', 'bermuda_shorts', ...(tights ? ['sheer_tights'] : [])],
      });
      const last = measureLast(figure, 'right', 1);
      const forefoot = last.ids.filter((_, n) => {
        const { y, z } = last.points[n];
        return z > last.ball + .025 && y < .035;
      });
      const toes = createFootBiomechanics(figure);
      st.after(toes.dispose);
      const right = controller.makeShoe('sandal', 'right');
      controller.wear(right);
      controller.wear(controller.makeShoe('sandal', 'left'));
      toes.update({});
      const toeGap = gapAboveFootbed(last, right, ({ y, z }) => y < .035 && z > last.ball + .025);
      const readings = [];
      function record(label, heelGap) {
        const gap = toeGap();
        st.diagnostic(`${label}: toe gap ${(1e3 * gap).toFixed(2)} mm` +
          (heelGap === undefined ? '' : `, heel gap ${(1e3 * heelGap).toFixed(2)} mm`));
        readings.push({ label, gap, heelGap });
      }

      controller.update();
      const start = last.mesh.geometry.attributes.position.array.slice();
      toes.update({ r: { grip: .8 } });
      record('grip');
      const bent = forefoot.some(i => Math.abs(last.mesh.geometry.attributes.position.getY(i) - start[3 * i + 1]) > .002);
      record('refit', controller.update().feet.right.heelGap);
      figure.setPose({ surfaceY: 0, root: { yaw: 7 } });
      toes.update({ r: { grip: .8 } });
      record('new pose, grip then fit', controller.update().feet.right.heelGap);
      for (const { label, gap, heelGap } of readings) {
        assert.ok(gap > -.001 && gap < .003, label + ' toe pad clearance');
        if (heelGap !== undefined) assert.ok(Math.abs(heelGap) < .0025, label + ' heel clearance');
      }
      assert.ok(bent, 'the skin over the toes still bends');
    });
  }
});

for (const style of Object.keys(openShoes)) for (const family of ['female', 'male']) {
  test(`open shoes keep both pads seated and the uppers clear during toe lift and grip in ${style} for ${family}`, { skip }, async st => {
    registerLegwear();
    const { figure, controller } = await setup(st, family, {
      level: 'live', wardrobe: ['basic_top', 'bermuda_shorts', ...(family === 'male' ? ['sheer_tights'] : [])],
    });
    const toes = createFootBiomechanics(figure);
    st.after(toes.dispose);
    const shoes = ['left', 'right'].map(side => {
      const last = measureLast(figure, side, 1), shoe = controller.makeShoe(style, side);
      controller.wear(shoe);
      const heel = gapAboveFootbed(last, shoe, ({ y, z }) => y < .019 && z < .22 * last.length);
      const ball = gapAboveFootbed(last, shoe, ({ y, z }) => y < .019 && Math.abs(z - last.ball) < .020);
      const tip = gapAboveFootbed(last, shoe, ({ y, z }) => y < .035 && z > last.ball + .025);
      const geometry = new BufferGeometry().setIndex(last.triangles.flat());
      const position = new Float32BufferAttribute(new Float32Array(last.ids.length * 3), 3);
      geometry.setAttribute('position', position);
      st.after(() => geometry.dispose());
      const skin = new Mesh(geometry, last.mesh.material), vertex = new Vector3();
      function sampleSkin() {
        for (const [n, i] of last.ids.entries()) {
          last.mesh.getVertexPosition(i, vertex).applyMatrix4(last.mesh.matrixWorld);
          position.setXYZ(n, vertex.x, vertex.y, vertex.z);
        }
        return skin;
      }
      const upper = shoe.root.children.filter(mesh => mesh.material?.name === 'Upper');
      const local = new Vector3(), low = openShoes[style].soleHeight + .004;
      const includeB = (_mesh, _ids, face) => face.every(p => shoe.root.worldToLocal(local.copy(p)).y > low);
      const post = shoe.root.getObjectByName('Toe post');
      function checkPost(label) {
        if (!post) return;
        const { position, uv } = post.geometry.attributes;
        let front = -Infinity, back = Infinity, forkZ = 0, count = 0;
        for (let i = 0; i < uv.count; i++) {
          const z = position.getZ(i);
          if (uv.getY(i) === .5) {
            front = Math.max(front, z);
            back = Math.min(back, z);
          }
          if (uv.getY(i) === 1) {
            forkZ += z;
            count++;
          }
        }
        last.mesh.getVertexPosition(last.ids[last.webIndex], vertex).applyMatrix4(last.mesh.matrixWorld);
        const liveWeb = shoe.root.worldToLocal(vertex).z + last.toePost.z - last.points[last.webIndex].z;
        assert.ok(Math.abs(forkZ / count - liveWeb) < .006, `${label}: ${side} strap junction stays by the toe web`);
        assert.ok(front - back > .0045 && front - back < .0055, `${label}: ${side} post width is about 5 mm`);
      }
      return { side, heel, ball, tip, upper, sampleSkin, includeB, checkPost };
    });
    let minimum = Infinity, maximum = -Infinity;
    function check(label) {
      for (const { side, heel, ball, tip, sampleSkin, upper, includeB, checkPost } of shoes) {
        for (const [pad, gap] of [['heel', heel()], ['ball', ball()]]) {
          minimum = Math.min(minimum, gap);
          maximum = Math.max(maximum, gap);
          assert.ok(Math.abs(gap) < .002, `${label}: ${side} ${pad} gap is ${(1e3 * gap).toFixed(2)} mm`);
        }
        const toeGap = tip();
        assert.ok(toeGap > -.001, `${label}: ${side} toe pad gap is ${(1e3 * toeGap).toFixed(2)} mm`);
        const hit = firstCrossing([sampleSkin()], upper, { includeB });
        assert.ok(!hit, `${label}: ${side} ${hit?.meshB.name} intersects the skin at ${hit?.point.toArray()}`);
        checkPost(label);
      }
    }

    toes.update({});
    controller.update();
    check('standing');
    for (const lift of [13, 30, 45]) {
      toes.update({ r: { lift } });
      check(`right lift ${lift}°`);
      toes.update({ l: { lift }, r: { lift } });
      check(`both lift ${lift}°`);
    }
    controller.update();
    check('refit at maximum lift');
    toes.update({ r: { grip: .8 } });
    check('right grip');
    toes.update({ l: { grip: .8 }, r: { grip: .8 } });
    check('both grip');
    controller.update();
    check('refit while gripping');
    st.diagnostic(`heel and ball gaps ${(1e3 * minimum).toFixed(2)} to ${(1e3 * maximum).toFixed(2)} mm`);
  });
}

test('the open footwear catalog has its own entry point and the controller requires an adult', async () => {
  const adult = await import('parametric-human');
  assert.equal(adult.createFootwear, undefined);
  assert.deepEqual(Object.keys(openShoes), ['sandal', 'slipper', 'flip_flop', 'mule', 'mary_jane', 'slingback']);
  assert.throws(() => createFootwear(), /assembled adult/);
});

test('fitted tights follow the calf in buckled shoes and recover their original shape', { skip }, async t => {
  registerLegwear();
  const { figure, controller } = await setup(t, 'female', {
    age: 34, level: 'live', toenails: {}, wardrobe: ['basic_top', 'a_line_skirt', 'sheer_tights'],
  });
  const skin = figure.lod[0].find(mesh => mesh.material.name === 'Human_skin');
  const tights = figure.lod[0].find(mesh => mesh.material.name === 'Garment_legwear_sheer_tights');
  const position = tights.geometry.attributes.position.array, before = position.slice();
  for (const side of ['left', 'right']) controller.wear(controller.makeShoe('mary_jane', side));
  controller.update();
  assert.notDeepEqual(position, before);
  const calf = (_mesh, _indices, corners) => corners.every(({ y }) => y > .18 && y < .29);
  assert.equal(firstCrossing([skin], [tights], { includeA: calf, includeB: calf })?.point, undefined);
  controller.dispose();
  assert.deepEqual(position, before);
});

test('each shoe is separately meshed and grounded, and the complete foot can come back out', { skip }, async t => {
  const { figure, controller } = await setup(t, 'female', { feet: { arch: .6, bunion: { l: .4 }, toes: 'greek' } });
  const skin = figure.lod[0].find(mesh => mesh.material.name === 'Human_skin'), source = skin.geometry;
  const sizes = new Set();
  for (const style of Object.keys(openShoes)) {
    const shoe = controller.makeShoe(style, 'left', style === 'mary_jane' ? { upperOpacity: .45 } : {}), meshCount = shoe.root.children.length;
    assert.ok(meshCount > 2);
    sizes.add(meshCount);
    if (style === 'mary_jane') assert.ok(shoe.root.children.some(child => child.material?.name === 'Upper' && child.material.opacity === .45));
    const origin = shoe.root.getWorldPosition(new Vector3());
    controller.wear(shoe);
    const view = controller.update();
    grounded(view.feet.left);
    grounded(view.feet.right, true);
    assert.equal(skin.geometry.index, source.index);
    assert.equal(skin.geometry.attributes.position.count, source.attributes.position.count);
    shoe.root.traverse(object => {
      if (object.isMesh) assert.ok(object.geometry.attributes.position.array.every(finite), object.name);
    });
    controller.setDown(shoe, { position: origin });
    grounded(controller.update().feet.left, true);
    controller.remove(shoe);
    assert.equal(shoe.root.parent, null);
  }
  assert.ok(sizes.size >= 4);
  controller.dispose();
  assert.equal(skin.geometry, source);
});

if (folder) test('a lower geometry controller updates the visible mesh and can be removed first', async t => {
  const base = await (bases.female ??= loadHuman(join(folder, 'female_base.glb')));
  const kinds = ['indentation', 'bare-foot motion', 'open footwear'];
  for (const first of kinds) for (const second of kinds.filter(kind => kind !== first)) {
    await t.test(first + ' then ' + second, st => {
      const figure = assembleHuman(base, { level: 'crowd', feet: {}, wardrobe: ['basic_top', 'trousers'] });
      st.after(() => figure.dispose());
      const skin = figure.lod[0].find(mesh => mesh.material.name === 'Human_skin'), source = skin.geometry;
      const initial = source.attributes.position.array.slice();
      function install(kind) {
        if (kind === 'bare-foot motion') {
          const feet = createFootBiomechanics(figure);
          feet.update({ l: { load: 1.4, lift: 12 } });
          return { dispose: feet.dispose, change: () => feet.update({ l: { lift: 25 }, r: { grip: .8 } }) };
        }
        if (kind === 'open footwear') {
          const shoes = createFootwear(figure);
          const shoe = shoes.makeShoe('mary_jane', 'left');
          shoes.wear(shoe);
          shoes.update();
          return { dispose: shoes.dispose, change() {
            shoes.setDown(shoe, { position: [.35, 0, .35] });
            shoes.update();
          } };
        }
        const contact = createContactIndent(figure), point = new Vector3(), vertex = new Vector3();
        figure.root.updateMatrixWorld(true);
        for (let i = 0; i < skin.geometry.attributes.position.count; i++) {
          skin.getVertexPosition(i, vertex).applyMatrix4(skin.matrixWorld);
          if (vertex.y > 1.30 && vertex.z > point.z) point.copy(vertex);
        }
        assert.ok(point.y > 1.30, 'sample on the upper body');
        const press = penetration => contact.apply([{ mesh: skin, point, normal: [0, 0, 1], radii: [.023, .027], kind: 'skin', penetration }]);
        press(.003);
        return { dispose: contact.dispose, change: () => press(.005) };
      }

      const lower = install(first), lowerGeometry = skin.geometry;
      st.after(() => lower.dispose());
      assert.notEqual(lowerGeometry, source);
      const upper = install(second), upperGeometry = skin.geometry;
      st.after(() => upper.dispose());
      assert.notEqual(upperGeometry, lowerGeometry);
      const position = upperGeometry.attributes.position, before = position.array.slice(), keys = Object.keys(upperGeometry.attributes);
      lower.change();
      assert.notDeepEqual(skin.geometry.attributes.position.array, before);
      lower.dispose();
      assert.equal(skin.geometry, upperGeometry);
      assert.equal(skin.geometry.attributes.position, position);
      assert.ok(position.array.every(Number.isFinite));
      assert.deepEqual(Object.keys(skin.geometry.attributes), keys);
      assert.ok(skin.geometry.index);
      upper.dispose();
      assert.equal(skin.geometry, source);
      assert.deepEqual(skin.geometry.attributes.position.array, initial);
      assert.doesNotThrow(() => figure.setPose({ root: { yaw: 10 } }));
      figure.dispose();
    });
  }
});

if (folder) test('foot pressure and lifted toes do not push visible skin through sheer or opaque tights', async t => {
  registerLegwear();
  const base = await (bases.female ??= loadHuman(join(folder, 'female_base.glb')));
  const foot = (_mesh, _ids, corners) => corners.every(({ y }) => y < .15);
  for (const tights of ['sheer_tights', 'opaque_tights']) {
    const figure = assembleHuman(base, { level: 'live', wardrobe: ['basic_top', 'a_line_skirt', tights] });
    t.after(() => figure.dispose());
    const skin = figure.lod[0].find(mesh => mesh.material.name === 'Human_skin');
    const cloth = figure.lod[0].find(mesh => mesh.material.name === 'Garment_legwear_' + tights);
    const positions = cloth.geometry.attributes.position.array, before = positions.slice();
    const feet = createFootBiomechanics(figure);
    t.after(() => feet.dispose());
    for (const state of [{ l: { load: 1.8 }, r: { load: 0 } }, { l: { load: 0, lift: 45 }, r: { load: 1 } }]) {
      feet.update(state);
      assert.notDeepEqual(positions, before);
      const overlap = crossings([skin], [cloth], { includeA: foot, includeB: foot });
      const depth = overlap.reduce((largest, hit) => Math.max(largest, hit.depth), 0);
      assert.ok(depth <= .0025, `${tights} crosses the foot by ${(1000 * depth).toFixed(2)} mm`);
    }
    feet.dispose();
    assert.deepEqual(positions, before);
  }
});

if (folder) test('bare toes move with standing sandals and recover after the toe controller is removed', async t => {
  const base = await (bases.female ??= loadHuman(join(folder, 'female_base.glb')));
  const figure = assembleHuman(base, { level: 'live', wardrobe: ['basic_top', 'trousers'], pose: { surfaceY: 0 } });
  t.after(() => figure.dispose());
  const skin = figure.lod[0].find(mesh => mesh.material.name === 'Human_skin');
  const toes = createFootBiomechanics(figure), shoes = createFootwear(figure);
  t.after(() => { toes.dispose(); shoes.dispose(); });
  shoes.setDown(shoes.makeShoe('sandal', 'left'), { position: [.35, 0, .35] });
  shoes.update();
  const shown = skin.geometry.attributes.position.array, rest = shown.slice();
  toes.update({ l: { lift: 25 }, r: { grip: .8 } });
  assert.ok(shown.some((value, i) => Math.abs(value - rest[i]) > .01), 'the visible toes move without a change in shoe fit');
  toes.dispose();
  figure.setPose({ surfaceY: 0 });
  shoes.update();
  assert.ok(shown.every((value, i) => Math.abs(value - rest[i]) <= .0025), 'the visible toes recover their resting shape');
});

// Eyes, mouth and cheeks shape the layer on top. An update of the layer below copied its
// old face over them, and whichever layer went took the face along until the next pose.
test('toes and shoes that come, move and go leave the face alone', { skip }, async t => {
  const base = await (bases.female ??= loadHuman(join(folder, 'female_base.glb'))), wear = { level: 'live', wardrobe: ['basic_top', 'bermuda_shorts'] };
  const smile = { surfaceY: 0, morphs: { expr_smile_duchenne: 1, blink: .5 }, mouth: { swallow: .5 } }, calm = { surfaceY: 0 };
  const plain = assembleHuman(base, wear), figure = assembleHuman(base, wear);
  t.after(() => { plain.dispose(); figure.dispose(); });
  const shape = human => human.lod[0].find(mesh => mesh.material.name === 'Human_skin').geometry.attributes;
  const same = what => {
    const [now, wanted] = [figure, plain].map(shape);
    for (const name of ['position', 'normal']) {
      let off = 0;
      for (let i = 0; i < wanted.position.count; i++) {
        if (wanted.position.getY(i) < 1.2) continue;
        for (let k = 0; k < 3; k++) off = Math.max(off, Math.abs(now[name].getComponent(i, k) - wanted[name].getComponent(i, k)));
      }
      assert.ok(off < 1e-5, `${what}: ${name} of the face is off by ${off}`);
    }
  };
  for (const [from, to] of [[calm, smile], [smile, calm]]) for (const first of ['toes', 'shoes']) {
    figure.setPose(from);
    const toes = createFootBiomechanics(figure), shoes = createFootwear(figure);
    toes.update({});
    for (const side of ['left', 'right']) shoes.wear(shoes.makeShoe('sandal', side));
    for (const human of [plain, figure]) human.setPose(to);
    const way = `${to === smile ? 'smiling' : 'calm'}, ${first} go first`;
    same(way);
    toes.update({ l: { lift: 13 } });
    same(way + ', toes up');
    shoes.update();
    same(way + ', shoes updated');
    const layers = { toes, shoes };
    layers[first].dispose();
    same(way + ', one gone');
    layers[first === 'toes' ? 'shoes' : 'toes'].dispose();
    same(way + ', both gone');
  }
});

if (folder) test('sheer tights follow toe motion under sandals', async t => {
  registerLegwear();
  const base = await (bases.female ??= loadHuman(join(folder, 'female_base.glb')));
  const figure = assembleHuman(base, { level: 'live', wardrobe: ['basic_top', 'a_line_skirt', 'sheer_tights'] });
  const skin = figure.lod[0].find(mesh => mesh.material.name === 'Human_skin');
  const tights = figure.lod[0].find(mesh => mesh.material.name === 'Garment_legwear_sheer_tights');
  const toes = createFootBiomechanics(figure);
  toes.update({ l: { lift: 13 } });
  const shoes = createFootwear(figure);
  t.after(() => { toes.dispose(); shoes.dispose(); figure.dispose(); });
  for (const side of ['left', 'right']) shoes.wear(shoes.makeShoe('sandal', side));
  shoes.update();
  const foot = (_mesh, _ids, corners) => corners.every(({ y }) => y < .15);
  for (const lift of [13, 17]) {
    toes.update({ l: { lift } });
    const depth = crossings([skin], [tights], { includeA: foot, includeB: foot }).reduce((largest, hit) => Math.max(largest, hit.depth), 0);
    assert.ok(depth <= .0025, `skin crosses the tights by ${(1000 * depth).toFixed(2)} mm`);
  }
});

test('a changing heel raises and bends its leg independently of the bare support foot', { skip }, async t => {
  const { controller } = await setup(t, 'male', { heightScale: 1.09, feet: { swelling: .42 } });
  const shoe = controller.makeShoe('slingback', 'right', { soleHeight: .014, heelHeight: 0 });
  controller.wear(shoe);
  let previous;
  for (let i = 0; i <= 8; i++) {
    controller.adjust(shoe, { soleHeight: .014 + .001 * i, heelHeight: .008 * i });
    const output = controller.update(), left = output.feet.left, right = output.feet.right;
    grounded(left, true);
    grounded(right);
    assert.equal(left.plantarflexion, 0);
    if (previous) {
      const old = previous.feet.right;
      assert.ok(right.plantarflexion > old.plantarflexion);
      assert.ok(right.mtp > old.mtp && right.achillesTension > old.achillesTension);
      assert.ok(right.ankle.y - old.ankle.y < .014);
      assert.ok(right.knee.distanceTo(old.knee) < .027);
      assert.ok(output.pelvis.distanceTo(previous.pelvis) < .015);
    }
    previous = output;
  }
  assert.ok(previous.feet.right.plantarflexion > .28);
  assert.throws(() => controller.adjust(shoe, { heelHeight: NaN }), /heelHeight/);
});

test('open backs lag in swing, heel separation closes under load, and the locomotion sample is repeatable', { skip }, async t => {
  const { figure, controller } = await setup(t);
  const plan = planFootsteps({ skeleton: figure.skeleton, targetPos: { x: 0, z: 3.2 }, speed: 1.14 });
  const step = plan.steps.filter(step => step.side === 'left')[2];
  const sample = (time, coupling = 1) => {
    const walk = evaluateLocomotionPose(figure.skeleton, plan, time, { arms: false });
    return controller.update({ walk, coupling }).feet.left;
  };
  const time = step.lift + .31 * (step.land - step.lift);
  const gaps = {};
  for (const style of ['mule', 'flip_flop', 'mary_jane']) {
    const shoe = controller.makeShoe(style, 'left');
    controller.wear(shoe);
    const free = sample(time);
    if (style === 'mule') {
      const skin = figure.lod[0].find(mesh => mesh.material.name === 'Human_skin');
      const vamp = shoe.root.getObjectByName('Vamp and toe box');
      assert.ok(vamp);
      assert.equal(firstCrossing([skin], [vamp]), null);
    }
    if (style === 'flip_flop') {
      const pushOff = sample(step.lift);
      assert.ok(pushOff.mtp - pushOff.plantarflexion > .04, JSON.stringify(pushOff));
      assert.ok(pushOff.shoeFloor >= -.0008, JSON.stringify(pushOff));
      const skin = figure.lod[0].find(mesh => mesh.material.name === 'Human_skin');
      const post = shoe.root.getObjectByName('Toe post');
      assert.ok(post);
      // The post stands between two toes, where nobody can see it, and a real one presses into
      // the skin there: 0.44 mm on the woman of format 4 as the foot lifts.
      const pressed = Math.max(0, ...crossings([skin], [post]).map(hit => hit.depth));
      assert.ok(pressed < .0005, `the post goes ${(1000 * pressed).toFixed(2)} mm into the toes`);
    }
    const carried = sample(time, 0);
    gaps[style] = free.heelGap - carried.heelGap;
    assert.ok(free.skinFloor >= -.0008 && free.shoeFloor >= -.0008, JSON.stringify(free));
    const plant = sample(step.land + .12);
    grounded(plant);
    assert.ok(plant.heelGap < free.heelGap, style);
    assert.ok(sample(time).ankle.distanceTo(free.ankle) < 1e-8, style);
    controller.remove(shoe);
  }
  assert.ok(gaps.mule > .009 && gaps.flip_flop > .013 && gaps.mary_jane < gaps.mule, JSON.stringify(gaps));
});

test('a tipped slip-on rolls onto the floor and stays detachable across a repeatable step in and out', { skip }, async t => {
  const { figure, controller } = await setup(t);
  const shoe = controller.makeShoe('mule', 'left'), q = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 1.24);
  const position = figure.bones.foot_l.getWorldPosition(new Vector3()).add(new Vector3(.012, 0, .235));
  controller.setDown(shoe, { position, rotation: q });
  const putOn = controller.planTransfer(shoe);
  const first = controller.update({ transfer: putOn, time: 0 });
  grounded(first.feet.left);
  assert.ok(shoe.root.quaternion.angleTo(q) < 1e-7);
  const push = controller.update({ transfer: putOn, time: .20 * putOn.duration });
  assert.equal(push.phase, 'right-shoe');
  assert.ok(shoe.root.quaternion.angleTo(q) > .3);
  assert.ok(push.feet.left.ankle.distanceTo(first.feet.left.ankle) > .02);
  grounded(push.feet.left);
  const late = controller.update({ transfer: putOn, time: .80 * putOn.duration });
  grounded(late.feet.right, true);
  assert.equal(late.phase, 'lower-heel');
  assert.ok(shoe.root.quaternion.angleTo(new Quaternion()) < 1e-6);
  assert.ok(controller.update({ transfer: putOn, time: .20 * putOn.duration }).feet.left.ankle.distanceTo(push.feet.left.ankle) < 1e-8);
  const on = controller.finishTransfer(putOn);
  assert.ok(controller.update().feet.left.ankle.distanceTo(on.feet.left.ankle) < .0008);
  const takeOff = controller.planTransfer(shoe, { action: 'doff' });
  assert.ok(controller.update({ transfer: takeOff, time: 0 }).feet.left.ankle.distanceTo(on.feet.left.ankle) < .0008);
  const off = controller.finishTransfer(takeOff);
  const after = controller.update();
  assert.ok(after.feet.left.ankle.distanceTo(off.feet.left.ankle) < .0008);
  assert.ok(after.feet.left.ankle.distanceTo(on.feet.left.ankle) > .04);
  grounded(after.feet.left, true);
  assert.ok(Math.abs(shoe.root.getWorldPosition(new Vector3()).y) < .0008);
  const putBackOn = controller.planTransfer(shoe);
  const restart = controller.update({ transfer: putBackOn, time: 0 });
  assert.ok(restart.feet.left.ankle.distanceTo(after.feet.left.ankle) < .0008);
});

test('both hands operate a planted shoe buckle from a half-kneel and return to standing', { skip }, async t => {
  const { figure, controller } = await setup(t, 'female', { wardrobe: ['basic_top', 'track_shorts'] });
  const skin = figure.lod[0].find(mesh => mesh.material.name === 'Human_skin');
  const standingIndex = skin.geometry.index;
  const left = figure.bones.hand_l, right = figure.bones.hand_r, at = bone => bone.getWorldPosition(new Vector3());
  const start = [at(left), at(right)];
  const position = at(figure.bones.foot_l).add(new Vector3(.012, 0, .20));
  const handMoves = () => [at(left), at(right)].map((p, i) => p.distanceTo(start[i]));
  const boneRegion = pattern => (mesh, ids) => ids.every(id => {
    const { skinIndex, skinWeight } = mesh.geometry.attributes;
    let main = 0;
    for (let i = 1; i < skinWeight.itemSize; i++) {
      if (skinWeight.getComponent(id, i) > skinWeight.getComponent(id, main)) main = i;
    }
    return pattern.test(figure.skeleton.bones[skinIndex.getComponent(id, main)].name);
  });
  for (const style of ['sandal', 'mary_jane', 'slingback']) {
    const shoe = controller.makeShoe(style, 'left');
    const tipped = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 1);
    controller.setDown(shoe, { position, rotation: tipped });
    assert.throws(() => controller.planTransfer(shoe), /upright/);
    controller.setDown(shoe, { position });
    const don = controller.planTransfer(shoe);
    const reach = controller.update({ transfer: don, time: .72 * don.duration });
    assert.equal(reach.phase, 'thread-strap');
    assert.ok(reach.buckle?.reached, JSON.stringify(reach.buckle));
    assert.ok(skin.geometry.index.count > standingIndex.count);
    assert.ok(handMoves().every(distance => distance > .20), style);
    assert.ok(reach.feet.left.load > .99 && reach.feet.right.load > .99);
    grounded(reach.feet.left);
    grounded(reach.feet.right, true);
    const hip = at(figure.bones.thigh_l), knee = reach.feet.left.knee;
    const frontAngle = hip.clone().sub(knee).angleTo(reach.feet.left.ankle.clone().sub(knee));
    const shoulders = at(figure.bones.upperarm_l).lerp(at(figure.bones.upperarm_r), .5);
    const hips = hip.lerp(at(figure.bones.thigh_r), .5);
    const torsoAngle = shoulders.sub(hips).angleTo(new Vector3(0, 1, 0));
    assert.ok(frontAngle > 1.15 && frontAngle < 1.85, `front knee ${frontAngle} rad`);
    assert.ok(reach.feet.right.knee.y > .025 && reach.feet.right.knee.y < .095, 'rear knee supports the kneel near the floor');
    assert.ok(torsoAngle > .43 && torsoAngle < 1.07, `torso ${torsoAngle} rad`);
    const crossing = firstCrossing([skin], [skin], {
      includeA: boneRegion(/^(thigh|calf)_/), includeB: boneRegion(/^(upperarm|lowerarm)_/),
    });
    assert.ok(!crossing, `${style} arm crosses the kneeling leg`);
    const held = [at(left), at(right)];
    const standing = controller.finishTransfer(don);
    assert.equal(skin.geometry.index, standingIndex);
    assert.ok(handMoves().every(distance => distance < .04), style);
    assert.ok(standing.pelvis.y - reach.pelvis.y > .10, style);
    const doff = controller.planTransfer(shoe, { action: 'doff' });
    const release = controller.update({ transfer: doff, time: .28 * doff.duration });
    assert.equal(release.phase, 'withdraw-strap');
    assert.ok(release.buckle?.reached, JSON.stringify(release.buckle));
    [at(left), at(right)].forEach((p, i) => assert.ok(p.distanceTo(held[i]) < .02, style));
    controller.finishTransfer(doff);
    grounded(controller.update().feet.left, true);
    controller.remove(shoe);
  }
});

test('a seated transfer keeps its supporting surface and leg pose through both landings', { skip }, async t => {
  const { figure, controller } = await setup(t, 'female', { wardrobe: ['basic_top', 'track_shorts'] });
  const shoe = controller.makeShoe('mary_jane', 'right');
  const floor = 0, seatHeight = .27;
  const position = figure.bones.foot_r.getWorldPosition(new Vector3()).add(new Vector3(-.012, 0, .20));
  controller.setDown(shoe, { position, floorY: floor });
  const on = controller.planTransfer(shoe, { seatHeight });
  const start = controller.update({ transfer: on, time: 0 });
  const thread = controller.update({ transfer: on, time: on.duration * .72 });
  assert.ok(thread.buckle?.reached);
  assert.ok(Math.abs(start.seat.y - (floor + seatHeight)) < .001);
  assert.ok(thread.seat.distanceTo(start.seat) < .001);
  assert.ok(thread.feet.left.knee.y > .30);
  grounded(thread.feet.right);
  grounded(thread.feet.left, true);
  const worn = controller.finishTransfer(on);
  const settled = controller.update();
  assert.ok(worn.seat.distanceTo(settled.seat) < .001);
  assert.ok(worn.pelvis.distanceTo(settled.pelvis) < .003);
  const off = controller.planTransfer(shoe, { action: 'doff', seatHeight });
  const release = controller.update({ transfer: off, time: off.duration * .28 });
  assert.ok(release.buckle?.reached);
  const bare = controller.finishTransfer(off);
  const after = controller.update();
  assert.ok(bare.pelvis.distanceTo(after.pelvis) < .003);
  assert.ok(bare.seat.distanceTo(after.seat) < .001);
  grounded(after.feet.left, true);
  grounded(after.feet.right, true);
});

test('slingback forearms and wrists turn continuously during the reach, lift and rise', { skip }, async t => {
  const { figure, controller } = await setup(t, 'male', { wardrobe: ['basic_top', 'track_shorts'] });
  const joints = ['lowerarm_l', 'lowerarm_r', 'hand_l', 'hand_r'];
  for (const side of ['left', 'right']) {
    controller.update();
    const shoe = controller.makeShoe('slingback', side);
    const position = figure.bones['foot_' + side[0]].getWorldPosition(new Vector3())
      .add(new Vector3(side === 'left' ? .012 : -.012, 0, .20));
    controller.setDown(shoe, { position });
    const plan = controller.planTransfer(shoe);
    for (const [start, end] of [[.532, .550], [.632, .670], [.950, .966]]) {
      let previous;
      for (let u = start; u <= end; u += .0005) {
        const { phase } = controller.update({ transfer: plan, time: u * plan.duration });
        const next = joints.map(name => figure.bones[name].getWorldQuaternion(new Quaternion()));
        if (previous) next.forEach((angle, i) => {
          assert.ok(angle.angleTo(previous[i]) < .16, `${side} shoe ${joints[i]} snapped during ${phase} at ${u}`);
        });
        previous = next;
      }
    }
    controller.remove(shoe);
  }
});

test('seeking past an unreachable buckle leaves the shoe detached on the floor', { skip }, async t => {
  const { figure, controller } = await setup(t);
  const shoe = controller.makeShoe('sandal', 'left');
  controller.setDown(shoe, { position: [1.5, 0, .35] });
  const before = shoe.root.getWorldPosition(new Vector3());
  const hand = figure.bones.hand_r, at = hand.getWorldPosition(new Vector3());
  const plan = controller.planTransfer(shoe);
  assert.throws(() => controller.update({ transfer: plan, time: plan.duration }), /Both hands need to reach/);
  assert.ok(shoe.root.getWorldPosition(new Vector3()).distanceTo(before) < .0008);
  assert.ok(hand.getWorldPosition(new Vector3()).distanceTo(at) < .04);
  grounded(controller.update().feet.left, true);
});

// The hem of a raised leg shows the skin further up. Shorts that were not on a list of names had a hole there.
test('the thighs stay whole inside the hem of any shorts while somebody buckles a sandal', { skip }, async () => {
  const base = await (bases.female ??= loadHuman(join(folder, 'female_base.glb')));
  for (const [garment, shorts] of [['basic_shorts', true], ['bermuda_shorts', true], ['jeans', false], ['pleated_skirt', false]]) {
    const figure = assembleHuman(base, { family: 'female', wardrobe: ['basic_top', garment], pose: { surfaceY: 0 } });
    const { geometry } = figure.lod[0].find(mesh => mesh.material.name === 'Human_skin'), before = geometry.index.count, show = shortHemSkin(figure);
    show?.(true);
    assert.equal(geometry.index.count > before, shorts, garment);
    show?.(false);
    assert.equal(geometry.index.count, before, garment);
    figure.dispose();
  }
});
