import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Ray, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { registerLegwear } from 'parametric-human/wardrobe/legwear';
import { createFootwear } from 'parametric-human/wardrobe/footwear';
import { createFootBiomechanics, raiseHeels } from 'parametric-human/solvers/foot-biomechanics';
import { readBareFeet } from '../src/shared/bare-feet.mjs';
import { eachFace, firstCrossing } from './support/clearance.mjs';

const folder = process.env.HUMAN_BASES;
const bases = {};
async function setup(t, family, wardrobe, control = true) {
  const base = await (bases[family] ??= loadHuman(join(folder, family + '_base.glb')));
  const figure = assembleHuman(base, { family, level: 'live', feet: {}, toenails: {}, wardrobe, pose: { surfaceY: 0 } });
  const { sides: { l: foot } } = readBareFeet(figure);
  const feet = control ? createFootBiomechanics(figure) : null;
  t.after(() => { feet?.dispose(); figure.dispose(); });
  return { figure, foot, feet };
}

// A horizontal line through the two longest toes must enter and leave the
// cloth just once. Five separate sleeves would also pass a skin clearance test.
function layers(mesh, foot) {
  const { mesh: skin, ids } = foot.tables[0], p = new Vector3();
  let end = -Infinity;
  for (const i of ids) end = Math.max(end, skin.getVertexPosition(i, p).applyMatrix4(skin.matrixWorld).z);
  const ray = new Ray(new Vector3(0, .015, end - .021), new Vector3(1, 0, 0));
  let crossings = 0;
  eachFace(mesh, face => { if (ray.intersectTriangle(...face, false, p)) crossings++; }, true);
  return crossings;
}

if (folder) for (const [family, denier] of [['female', 60], ['male', 120]]) {
  test(family + ' opaque tights span the clefts and contain moving nails and tips in sandals', async t => {
    registerLegwear();
    const { figure, foot, feet } = await setup(t, family, ['basic_top', 'basic_shorts', { id: 'opaque_tights', denier }]);
    const [skin] = foot.tables, nails = foot.tables.find(table => table.nails);
    const knit = figure.lod[0].find(mesh => mesh.material.name === 'Garment_legwear_opaque_tights');
    feet.update();
    assert.equal(layers(knit, foot), 2);
    const shoes = createFootwear(figure);
    t.after(shoes.dispose);
    const ball = new Vector3(), ahead = new Vector3(), p = new Vector3();
    const region = (_, ids, face) => face.some(v => v.distanceTo(ball) < .105 && p.subVectors(v, ball).dot(ahead) > .016);
    for (const shoe of [null, 'sandal']) {
      if (shoe) shoes.wear(shoes.makeShoe(shoe, 'left'));
      for (const state of [{}, { lift: 30 }, { grip: 1 }, { lift: [30, 0, 0, 0, 0] }]) {
        feet.update({ l: state });
        if (shoe) shoes.update();
        figure.root.updateMatrixWorld(true);
        figure.bones.ball_l.getWorldPosition(ball);
        ahead.subVectors(ball, figure.bones.foot_l.getWorldPosition(p)).setY(0).normalize();
        const hit = firstCrossing([skin.mesh, nails.mesh], [knit], { includeA: region, includeB: region });
        assert.ok(!hit, [shoe, JSON.stringify(state), hit?.meshA.name, hit?.point.toArray()].join(' '));
      }
    }
  });
}

// A crease that pinches into a point shortens a whole edge of skin to
// almost nothing. Follow the same edges from rest through the bend.
function retention(table, include) {
  const { mesh, ids } = table, { index } = mesh.geometry;
  const points = new Map(), p = new Vector3();
  ids.forEach((i, n) => { if (include(n)) points.set(i, mesh.getVertexPosition(i, new Vector3())); });
  const edges = [];
  for (let i = 0; i < index.count; i += 3) for (let j = 0; j < 3; j++) {
    const a = index.getX(i + j), b = index.getX(i + (j + 1) % 3);
    if (!points.has(a) || !points.has(b)) continue;
    const length = points.get(a).distanceTo(points.get(b));
    if (length > .001) edges.push({ a, b, length });
  }
  assert.ok(edges.length > 10);
  return () => {
    for (const [i, v] of points) v.copy(mesh.getVertexPosition(i, p));
    return Math.min(...edges.map(({ a, b, length }) => points.get(a).distanceTo(points.get(b)) / length));
  };
}

if (folder) for (const family of ['male', 'female']) {
  test(family + ' big toe bends without pinching the skin behind its first joint', async t => {
    const { figure, foot, feet } = await setup(t, family, ['basic_top', 'basic_shorts']);
    const [skin] = foot.tables;
    const shortest = retention(skin, n => skin.high[n] > .56 && skin.across[n] < .42 && skin.t[n] > .58 && skin.t[n] < .86);
    for (const lift of [30, 45]) {
      feet.update({ l: { lift } });
      assert.ok(shortest() > .45, lift + ' degrees');
    }
    figure.setPose({ surfaceY: 0 });
    raiseHeels(figure, { l: 45, r: 45 });
    feet.update();
    assert.ok(shortest() > .45, 'push-off');
  });
}

if (folder) test('a raised heel keeps its contour and stays inside the back of the jeans cuff', async t => {
  const { figure, foot, feet } = await setup(t, 'male', ['basic_top', 'jeans']);
  const [skin] = foot.tables;
  const shortest = retention(skin, n => skin.t[n] < .10 && skin.rest[3 * n + 1] > 45);
  raiseHeels(figure, { l: 45, r: 45 });
  feet.update();
  assert.ok(shortest() > .35, 'Achilles fold');
  const ankle = figure.bones.foot_l.getWorldPosition(new Vector3());
  const near = (_, ids, face) => face.some(v => v.distanceTo(ankle) < .09);
  for (const level of figure.lod) {
    const body = level.filter(m => m.material.name === 'Human_skin');
    const jeans = level.filter(m => m.material.name === 'Garment_bottom');
    assert.ok(jeans.length);
    const hit = firstCrossing(body, jeans, { includeA: near, includeB: near });
    assert.ok(!hit, 'heel through jeans at ' + hit?.point.toArray());
  }
});

if (folder) test('lifting the toes inside a closed front does not stretch the vamp into a tall box', async t => {
  const { figure, feet } = await setup(t, 'female', ['basic_top', 'basic_shorts']);
  const shoes = createFootwear(figure);
  t.after(shoes.dispose);
  for (const style of ['slipper', 'mule', 'mary_jane', 'slingback']) {
    const shoe = shoes.makeShoe(style, 'left');
    shoes.wear(shoe);
    feet.update();
    shoes.update();
    const uppers = shoe.root.children.filter(m => m.material?.name === 'Upper');
    const tip = Math.max(...uppers.map(({ geometry }) => {
      geometry.computeBoundingBox();
      return geometry.boundingBox.max.z;
    }));
    function crown() {
      let high = -Infinity;
      for (const { geometry: { attributes: { position } } } of uppers) {
        for (let i = 0; i < position.count; i++) {
          if (position.getZ(i) > tip - .040) high = Math.max(high, position.getY(i));
        }
      }
      return high;
    }
    const standing = crown();
    assert.ok(Number.isFinite(standing));
    for (const lift of [30, 45]) {
      feet.update({ l: { lift } });
      assert.ok(crown() - standing < .010, style + ' at ' + lift + ' degrees');
    }
    shoes.remove(shoe);
  }
});

if (folder) test('the flip-flop fork rests against the toes with no toe controller', async t => {
  for (const family of ['male', 'female']) {
    const { figure, foot } = await setup(t, family, ['basic_top', 'basic_shorts'], false);
    const shoes = createFootwear(figure);
    t.after(shoes.dispose);
    const shoe = shoes.makeShoe('flip_flop', 'left');
    shoes.wear(shoe);
    shoes.update();
    const post = shoe.root.getObjectByName('Toe post');
    const { position, uv } = post.geometry.attributes, fork = new Vector3(), p = new Vector3();
    let count = 0;
    for (let i = 0; i < position.count; i++) if (uv.getY(i) === 1) {
      fork.add(p.fromBufferAttribute(position, i));
      count++;
    }
    fork.divideScalar(count);
    const { mesh, ids } = foot.tables[0];
    let top = -Infinity;
    for (const i of ids) {
      shoe.root.worldToLocal(mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld));
      if (Math.abs(p.x - fork.x) < .006 && Math.abs(p.z - fork.z) < .004) top = Math.max(top, p.y);
    }
    assert.ok(fork.y - top < .004, family + ' fork gap ' + (fork.y - top));
  }
});

if (folder) test('a stocking cannot pull the flip-flop post up through a full toe lift', async t => {
  registerLegwear();
  const { figure, feet, foot } = await setup(t, 'female', ['basic_top', 'basic_shorts', 'opaque_tights']);
  const shoes = createFootwear(figure);
  t.after(shoes.dispose);
  const shoe = shoes.makeShoe('flip_flop', 'left');
  shoes.wear(shoe);
  feet.update();
  shoes.update();
  const { geometry } = shoe.root.getObjectByName('Toe post');
  const height = () => {
    geometry.computeBoundingBox();
    return geometry.boundingBox.max.y - geometry.boundingBox.min.y;
  };
  const [skin] = foot.tables, p = new Vector3();
  const tip = () => {
    let high = -Infinity;
    for (const [n, id] of skin.ids.entries()) if (skin.t[n] > .95) {
      high = Math.max(high, skin.mesh.getVertexPosition(id, p).applyMatrix4(skin.mesh.matrixWorld).y);
    }
    return high - figure.bones.ball_l.getWorldPosition(p).y;
  };
  const rest = height(), standing = tip();
  feet.update({ l: { lift: 45 } });
  const held = tip();
  assert.ok(held > standing + .003, 'toes still move inside the strap');
  assert.ok(height() < rest + .012, 'the toe post grew by ' + (height() - rest) + ' m');
  shoes.remove(shoe);
  feet.update({ l: { lift: 45 } });
  assert.ok(tip() > held + .012, 'taking the flip-flop off frees the toes');
});
