import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Bone, BufferGeometry, Float32BufferAttribute, MeshBasicMaterial, PlaneGeometry, Skeleton, SkinnedMesh, Triangle, Uint16BufferAttribute, Vector3 } from 'three';
import { assembleHuman, bindGarment, fittedPositions, hideCovered, transferSkin } from 'parametric-human';
import { bakeClip, rigFigure } from 'parametric-human/export/formats';
import { loadHuman } from 'parametric-human/node';
import { RAISED, raiseClothes, raisedShare } from '../src/shared/raised-arm.mjs';
import { crossings } from './support/clearance.mjs';

const needs = { skip: !process.env.HUMAN_BASES && 'Set HUMAN_BASES' };
const arms = (raise, abduct = 0) => ({ joints: { shoulder_l: { raise, abduct }, shoulder_r: { raise, abduct } } });
const top = { id: 'basic_top', sleeve: .21 };
const skinOf = figure => figure.lod[0].find(mesh => mesh.material.name === 'Human_skin');
const clothOf = figure => figure.lod[0].find(mesh => mesh.material.name === 'Garment_top');

// A base with the targets, or one that gets a plain dent behind each shoulder in their place.
async function base(family, raised = true) {
  const source = await loadHuman(join(process.env.HUMAN_BASES, family + '_base.glb')), { scene } = source;
  scene.traverse(mesh => {
    const names = mesh.morphTargetDictionary;
    if (mesh.material?.name !== 'Human_skin') return;
    const { position: moves, normal: tilts } = mesh.geometry.morphAttributes, { position } = mesh.geometry.attributes, { bones, boneInverses } = mesh.skeleton;
    if (!raised) { for (const name of Object.values(RAISED)) delete names[name]; return; }
    for (const name of Object.values(RAISED)) if (names[name] === undefined) {
      const joint = new Vector3().setFromMatrixPosition(boneInverses[bones.findIndex(b => b.name === 'upperarm_' + name.at(-1))].clone().invert()), p = new Vector3(), move = new Float32Array(3 * position.count);
      joint.z -= .05;
      for (let i = 0; i < position.count; i++) move[3 * i + 2] = .02 * Math.max(0, 1 - p.fromBufferAttribute(position, i).distanceTo(joint) / .09);
      names[name] = moves.push(new Float32BufferAttribute(move, 3)) - 1;
      tilts?.push(new Float32BufferAttribute(new Float32Array(3 * position.count), 3));
      mesh.morphTargetInfluences.push(0);
    }
  });
  return source;
}

const posed = (mesh, { root }) => {
  root.updateMatrixWorld(true);
  return Array.from({ length: mesh.geometry.attributes.position.count }, (_, i) => mesh.getVertexPosition(i, new Vector3()));
};

test('the share of the raised arm grows without a step and is gone below the shoulder', () => {
  // Fails if the shape comes in with a jump, or shows on an arm that hangs or lies on a table.
  let last = 0;
  for (let up = -1; up <= 1; up += .01) {
    const now = raisedShare(up);
    if (up < -.05) assert.equal(now, 0);
    assert.ok(now >= last && now - last < .02, 'a step of ' + (now - last) + ' at ' + up);
    last = now;
  }
  assert.ok(last > .98);
});

for (const family of ['female', 'male']) test('cloth goes with the skin round a raised arm, ' + family, needs, async () => {
  // Fails if cloth stays behind when the skin moves in, or takes the move twice:
  // once as a shape of its own and once where a sleeve is relaxed in its posed shape.
  const recipe = { family, level: 'live', wardrobe: [top, 'trousers'] }, [now, off] = [assembleHuman(await base(family), recipe), assembleHuman(await base(family), recipe)];
  for (const figure of [now, off]) figure.setPose(arms(168, 8));
  const skins = [now, off].map(skinOf), cloths = [now, off].map(clothOf);
  for (const name of Object.values(RAISED)) for (const mesh of [skins[0], cloths[0]]) assert.ok(mesh.morphTargetInfluences[mesh.morphTargetDictionary[name]] > .9, mesh.name + ' ' + name);
  // The same figure as if the base had no targets: the shape is taken off and the pose set again.
  for (const mesh of [skins[1], cloths[1]]) for (const name of Object.values(RAISED)) for (const by of [mesh.geometry.morphAttributes.position[mesh.morphTargetDictionary[name]]]) by.array.fill(0);
  off.setPose({});
  off.setPose(arms(168, 8));
  const most = meshes => {
    const [a, b] = meshes.map((mesh, k) => posed(mesh, [now, off][k]));
    return Math.max(...a.map((p, i) => p.distanceTo(b[i])));
  };
  const skin = most(skins), cloth = most(cloths);
  assert.ok(skin > .008, 'the skin moves ' + skin);
  assert.ok(cloth > .4 * skin && cloth < 1.3 * skin, 'cloth moves ' + cloth + ', the skin ' + skin);
  now.setPose(arms(0));
  for (const mesh of [skins[0], cloths[0]]) for (const name of Object.values(RAISED)) assert.equal(mesh.morphTargetInfluences[mesh.morphTargetDictionary[name]], 0);
  now.dispose();
  off.dispose();
});

// How much of a surface lies outside of one that was cut on it, in cm². In the folds of the armpit there is always some.
function outside(inner, outer, faces) {
  const under = new Triangle(), over = new Triangle(), middle = new Vector3(), v = new Vector3(), n = new Vector3();
  return faces.reduce((sum, face) => {
    face.forEach((i, c) => [[inner, under], [outer, over]].forEach(([from, to]) => from.getVertexPosition(i, to['abc'[c]])));
    return over.getNormal(n).dot(over.getMidpoint(v).sub(under.getMidpoint(middle))) < 0 ? sum + 1e4 * under.getArea() : sum;
  }, 0);
}

for (const family of ['female', 'male']) test('a garment that a page binds follows a raised arm, ' + family, needs, async () => {
  // Fails if only the clothes of the library know the shape: the shoulder then comes out through a suit
  // that somebody made, by up to 34 mm. Or if one geometry on two people is changed for both, or if the
  // knees and the shoulders each take a copy and one loses what the other did.
  const source = await base(family), [figure, other] = [1, 2].map(() => assembleHuman(source, { family, level: 'live' }));
  const body = figure.lod[1].find(mesh => mesh.material.name === 'Human_skin'), { normal } = body.geometry.attributes, { raised_l, raised_r } = body.morphTargetDictionary;
  const suit = gap => {
    const cut = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(fittedPositions(body).map((v, k) => v + gap * normal.array[k]), 3)).setIndex(body.geometry.index);
    cut.computeVertexNormals();
    return transferSkin(cut, body);
  };
  const spare = suit(.003), cuts = [.003, .006, .010].map(suit), sewn = cuts.map(cut => cut.attributes.position.array.slice()), bind = (to, cut) => bindGarment(to, cut, new MeshBasicMaterial(), { lod: 1 });
  const worn = cuts.map(cut => bind(figure, cut)), still = bind(other, cuts[0]);
  const moves = [raised_l, raised_r].map(m => body.geometry.morphAttributes.position[m]), v = new Vector3(), { array } = body.geometry.index;
  const near = Array.from({ length: array.length / 3 }, (_, k) => [...array.subarray(3 * k, 3 * k + 3)]).filter(face => face.some(i => moves.some(move => v.fromBufferAttribute(move, i).length() > 1e-5)));
  assert.ok(near.length > 500, near.length + ' faces round the shoulders');
  const through = mesh => outside(body, mesh, near);
  const bent = { joints: { ...arms(170, 8).joints, knee_l: { flex: 110 }, knee_r: { flex: 110 } } };
  for (const pose of [arms(120), arms(170), bent]) {
    figure.setPose(pose);
    figure.root.updateMatrixWorld(true);
    worn.forEach((mesh, k) => assert.ok(through(mesh) < 40, `${through(mesh)} cm² of skin come through cloth that was cut ${[3, 6, 10][k]} mm off it`));
  }
  // Put on with the arms up, and cut before that or only now.
  const late = bind(figure, spare), latest = bind(figure, suit(.003));
  figure.setPose(arms(170));
  figure.root.updateMatrixWorld(true);
  for (const mesh of [late, latest]) assert.ok(through(mesh) < 40, `${through(mesh)} cm² through a garment put on with the arms up`);
  figure.setPose({});
  for (const mesh of [...worn, late, latest]) for (const name of Object.values(RAISED)) assert.equal(mesh.morphTargetInfluences[mesh.morphTargetDictionary[name]], 0);
  worn.forEach((mesh, k) => assert.deepEqual(mesh.geometry.attributes.position.array, sewn[k]));
  assert.equal(still.geometry, cuts[0]);
  assert.ok(!cuts[0].morphAttributes.position);
  // A garment that has been taken off is left alone.
  figure.lod[1].splice(figure.lod[1].indexOf(late), 1);
  figure.setPose(arms(170));
  assert.equal(late.morphTargetInfluences[late.morphTargetDictionary.raised_l], 0);
  figure.dispose();
  other.dispose();
});

// What somebody might cut on the coarse skin of a figure, `gap` metres off it.
const cutOn = (body, gap = .005) => {
  const { normal } = body.geometry.attributes, cut = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(fittedPositions(body).map((v, k) => v + gap * normal.array[k]), 3)).setIndex(body.geometry.index);
  cut.computeVertexNormals();
  return transferSkin(cut, body);
};

test('a garment of a page needs no normals to follow a raised arm', needs, async () => {
  // Fails if every pose with an arm above level throws for a garment without normals, if it gets some that
  // its page did not ask for, or if one that cannot be fitted leaves the skin without the shape of the arm.
  const figure = assembleHuman(await base('female'), { level: 'live' }), body = figure.lod[1].find(mesh => mesh.material.name === 'Human_skin');
  const cut = cutOn(body).deleteAttribute('normal'), worn = bindGarment(figure, cut, new MeshBasicMaterial(), { lod: 1 });
  figure.setPose(arms(150));
  const { attributes, morphAttributes } = worn.geometry, m = worn.morphTargetDictionary.raised_l;
  assert.ok(morphAttributes.position[m].array.some(v => Math.abs(v) > .01), 'it stays behind');
  assert.ok(!attributes.normal && !morphAttributes.normal && !cut.attributes.normal);
  const share = () => body.morphTargetInfluences[body.morphTargetDictionary.raised_l], up = share(), broken = bindGarment(figure, cutOn(body), new MeshBasicMaterial(), { lod: 1 });
  Object.defineProperty(broken.userData, 'soft', { get() { throw new Error('broken'); } });
  assert.throws(() => figure.setPose(arms(150)), /broken/);
  assert.ok(up > .5 && share() === up, `${share()} of the shape is left, not ${up}`);
  figure.dispose();
});

test('a garment of a page on one level follows a raised arm beside one on both', needs, async () => {
  // Fails if the share of a level is never worked out, because what is already there was fitted to the other
  // level: bare skin then comes out through the second garment by up to 27 mm.
  const source = await base('female'), moves = first => {
    const figure = assembleHuman(source, { level: 'live' }), body = figure.lod[1].find(mesh => mesh.material.name === 'Human_skin');
    if (first) bindGarment(figure, cutOn(body, .004), new MeshBasicMaterial());
    const worn = bindGarment(figure, cutOn(body, .004), new MeshBasicMaterial(), { lod: 1 });
    figure.setPose(arms(150));
    figure.dispose();
    return worn.geometry.morphAttributes.position[worn.morphTargetDictionary.raised_l].array;
  };
  const alone = moves(false), off = moves(true).reduce((most, v, k) => Math.max(most, Math.abs(v - alone[k])), 0);
  assert.ok(off < 1e-4, `${(1000 * off).toFixed(1)} mm from where it goes on its own`);
});

test('trousers do not change how a jacket of a page follows a raised arm', needs, async () => {
  // Fails if the skin that is bare above trousers counts after a page has covered it: the whole move of the
  // shoulder then pushes a long sleeve into the neck. The trousers are of the library, or of the page itself.
  const source = await base('female'), peak = async (wardrobe, own) => {
    const figure = assembleHuman(source, { family: 'female', level: 'live', wardrobe }), body = figure.lod[1].find(mesh => mesh.material.name === 'Human_skin');
    if (own) {
      const legs = cutOn(body), { position } = legs.attributes, { array } = body.geometry.index;
      legs.setIndex(Array.from({ length: array.length / 3 }, (_, k) => [...array.subarray(3 * k, 3 * k + 3)]).filter(face => face.every(i => position.getY(i) < .9)).flat());
      const used = [...new Set(legs.index.array)], place = new Map(used.map((i, n) => [i, n])), cut = new BufferGeometry();
      for (const [name, { array: from, itemSize }] of Object.entries(legs.attributes)) cut.setAttribute(name, new (name === 'skinIndex' ? Uint16BufferAttribute : Float32BufferAttribute)(used.flatMap(i => [...from.subarray(itemSize * i, itemSize * (i + 1))]), itemSize));
      bindGarment(figure, cut.setIndex([...legs.index.array].map(i => place.get(i))), new MeshBasicMaterial(), { lod: 1 });
      figure.setPose(arms(150));
    }
    const jacket = cutOn(body, .01);
    hideCovered(body, () => true);
    const worn = bindGarment(figure, jacket, new MeshBasicMaterial(), { lod: 1 });
    figure.setPose(arms(150));
    figure.dispose();
    return worn.geometry.morphAttributes.position[worn.morphTargetDictionary.raised_l].array.reduce((most, v) => Math.max(most, Math.abs(v)), 0);
  };
  const bare = await peak([]);
  for (const [name, much] of [['the library', await peak(['trousers'])], ['the page', await peak([], true)]]) assert.ok(Math.abs(bare - much) < .002, `${(1000 * bare).toFixed()} mm without trousers, ${(1000 * much).toFixed()} mm with those of ${name}`);
});

test('a shirt of a page stays inside the coat over it on a raised arm', needs, async () => {
  // Fails if each garment goes along with the shoulder by what skin is bare when it is put on: a page that leaves
  // out the skin under a shirt and then adds a coat has the shirt come out through it.
  const figure = assembleHuman(await base('female'), { level: 'live' }), body = figure.lod[1].find(mesh => mesh.material.name === 'Human_skin'), put = gap => bindGarment(figure, cutOn(body, gap), new MeshBasicMaterial(), { lod: 1 });
  const shirt = put(.004);
  figure.setPose(arms(150));
  const coated = cutOn(body, .01), restore = hideCovered(body, () => true), coat = bindGarment(figure, coated, new MeshBasicMaterial(), { lod: 1 });
  figure.setPose(arms(150));
  const { array } = shirt.geometry.index, all = Array.from({ length: array.length / 3 }, (_, k) => [...array.subarray(3 * k, 3 * k + 3)]);
  figure.root.updateMatrixWorld(true);
  const through = outside(shirt, coat, all);
  assert.ok(through < 120, `${through.toFixed()} cm² of the shirt come out through the coat`);
  restore();
  figure.dispose();
});

test('a garment of a page keeps its own targets on a raised arm', needs, async () => {
  // Fails if targets that hold whole shapes, as three.js has them unless told otherwise, are read as moves
  // once the shape of the arm joins them: the garment then stands twice as high as its wearer.
  const figure = assembleHuman(await base('female'), { level: 'live' }), body = figure.lod[1].find(mesh => mesh.material.name === 'Human_skin'), cut = cutOn(body);
  const { position, normal } = cut.attributes, puffed = position.array.map((v, k) => v + .02 * normal.array[k]);
  cut.morphAttributes = { position: [new Float32BufferAttribute(puffed, 3)], normal: [normal.clone()] };
  const plain = bindGarment(figure, cutOn(body), new MeshBasicMaterial(), { lod: 1 }), worn = bindGarment(figure, cut, new MeshBasicMaterial(), { lod: 1 }), here = new Vector3(), there = new Vector3();
  // Nor does the shape of the arm depend on what the page shows when the arm first goes up.
  worn.morphTargetInfluences[0] = 1;
  figure.setPose(arms(150));
  assert.equal(worn.morphTargetInfluences[0], 1);
  const [puffy, slack] = [worn, plain].map(({ geometry, morphTargetDictionary }) => geometry.morphAttributes.position[morphTargetDictionary.raised_l].array);
  assert.ok(puffy.every((v, k) => Math.abs(v - slack[k]) < 1e-5), 'fitted on the puff');
  for (const pose of [arms(150), {}]) {
    figure.setPose(pose);
    for (let i = 0; i < position.count; i += 7) {
      const [flat, full] = [[0, here], [.5, there]].map(([share, p]) => { worn.morphTargetInfluences[0] = share; return worn.getVertexPosition(i, p).length(); });
      const gone = here.distanceTo(there);
      // Skin that turns with two joints draws such a puff in a little.
      assert.ok(gone > .004 && gone < .0101, `a puff of 10 mm moves the cloth ${(1000 * gone).toFixed(1)} mm, from ${flat.toFixed(2)} to ${full.toFixed(2)} m`);
    }
  }
  assert.ok(!cut.morphTargetsRelative && cut.morphAttributes.position.length === 1 && cut.morphAttributes.position[0].getX(0) === puffed[0], 'the geometry of the page is changed');
  figure.dispose();
});

for (const family of ['female', 'male']) test('the hem of a short sleeve stays outside a raised arm, ' + family, needs, async () => {
  // Fails if skin comes through the hem in ragged patches: when evening the hem draws it in,
  // or when the cloth behind a full arm lags after the skin.
  const figure = assembleHuman(await base(family), { family, level: 'live', wardrobe: [top, 'trousers'] });
  for (const [way, raise, abduct] of [['up', 168, 8], ['forward', 90, 0], ['sideways', 0, 90], ['sideways and up', 0, 120]]) {
    figure.setPose(arms(raise, abduct));
    figure.root.updateMatrixWorld(true);
    const chest = figure.bones.spine_02.getWorldPosition(new Vector3()).y;
    const deepest = Math.max(0, ...crossings([skinOf(figure)], [clothOf(figure)]).filter(({ point }) => point.y > chest).map(({ depth }) => depth));
    assert.ok(deepest < .003, 'arm ' + way + ': skin comes ' + deepest + ' m through the sleeve');
  }
  figure.dispose();
});

for (const family of ['female', 'male']) test('the skin goes on beneath the hem of a short sleeve, ' + family, needs, async () => {
  // Fails if the skin ends at the hem: a lifted arm opens the sleeve, and the hem looks torn where the
  // teeth of the skin show in it.
  const figure = assembleHuman(await base(family), { family, level: 'live', wardrobe: [{ id: 'basic_top', sleeve: .4 }, 'trousers'] });
  for (const lod of [0, 1]) {
    const [skin, cloth] = ['Human_skin', 'Garment_top'].map(name => figure.lod[lod].find(mesh => mesh.material.name === name)), { bones, boneInverses } = skin.skeleton;
    const [joint, elbow] = ['upperarm_l', 'lowerarm_l'].map(name => new Vector3().setFromMatrixPosition(boneInverses[bones.findIndex(bone => bone.name === name)].clone().invert())), p = new Vector3();
    // How far down the left arm the last of these points lies. Those of the trunk and the legs do not count.
    const arm = elbow.sub(joint).normalize(), limb = new Set(bones.flatMap(({ name }, j) => (/arm.*_l$/.test(name) ? [j] : [])));
    const last = ({ attributes: { position, skinIndex, skinWeight } }, points) => points.reduce((most, i) => {
      const own = [0, 1, 2, 3].reduce((sum, c) => sum + (limb.has(skinIndex.getComponent(i, c)) ? skinWeight.getComponent(i, c) : 0), 0);
      return own > .9 ? Math.max(most, p.fromBufferAttribute(position, i).sub(joint).dot(arm)) : most;
    }, 0);
    const hem = last(cloth.geometry, Array.from({ length: cloth.geometry.attributes.position.count }, (_, i) => i));
    // The corners of the skin that is left out.
    const { index, userData: { fullIndex } } = skin.geometry, faces = ({ array }) => Array.from({ length: array.length / 3 }, (_, k) => Array.from(array.slice(3 * k, 3 * k + 3)));
    const drawn = new Set(faces(index).map(String)), end = last(skin.geometry, faces(fullIndex).filter(face => !drawn.has(String(face))).flat());
    assert.ok(hem > .08 && end > .02, `hem ${hem} m and skin ${end} m down the arm`);
    assert.ok(hem - end > .025, `the skin ends ${(1000 * (hem - end)).toFixed()} mm inside the hem`);
  }
  figure.dispose();
});

for (const family of ['female', 'male']) test('the skin goes on beneath a cap sleeve in the armpit too, ' + family, needs, async () => {
  // Fails if only the skin of the arm goes on: in the armpit the chest begins right at the hem, and there
  // its teeth and the inside of the shirt show under a lifted arm.
  const share = .3, figure = assembleHuman(await base(family), { family, level: 'live', wardrobe: [{ id: 'basic_top', sleeve: share }, 'trousers'] });
  for (const level of figure.lod) {
    const { geometry: { index, userData: { fullIndex, fullPosition } }, skeleton: { bones, boneInverses } } = level.find(mesh => mesh.material.name === 'Human_skin');
    const [joint, elbow] = ['upperarm_l', 'lowerarm_l'].map(name => new Vector3().setFromMatrixPosition(boneInverses[bones.findIndex(bone => bone.name === name)].clone().invert())), p = new Vector3(), arm = elbow.sub(joint), length = arm.length();
    arm.normalize();
    const faces = ({ array }) => Array.from({ length: array.length / 3 }, (_, k) => Array.from(array.slice(3 * k, 3 * k + 3))), drawn = new Set(faces(index).map(String));
    let least = Infinity;
    for (const i of new Set(faces(fullIndex).filter(face => !drawn.has(String(face))).flat())) {
      const down = p.fromBufferAttribute(fullPosition, i).sub(joint).dot(arm);
      if (p.addScaledVector(arm, -down).length() < .06) least = Math.min(least, share * length - down);
    }
    assert.ok(least > .03 && least < .08, `the skin ends ${(1000 * least).toFixed()} mm inside the hem`);
  }
  figure.dispose();
});

for (const bare of [true, false]) test(bare ? 'close cloth keeps its distance from skin that turns' : 'a sleeve over covered skin goes only part of the way', () => {
  // Fails if thin cloth only slides along with skin that the shape tilts: under the arm the skin then shows through.
  // Or if a sleeve takes the whole move: it then bunches up against the neck and the jaw.
  const sheet = height => {
    const geometry = new PlaneGeometry(.2, .2, 8, 8).translate(0, 0, height), count = geometry.attributes.position.count;
    geometry.setAttribute('skinIndex', new Uint16BufferAttribute(new Uint16Array(4 * count), 4));
    geometry.setAttribute('skinWeight', new Float32BufferAttribute(Float32Array.from({ length: 4 * count }, (_, i) => +(i % 4 === 0)), 4));
    return Object.assign(new SkinnedMesh(geometry, new MeshBasicMaterial()), { morphTargetDictionary: {}, morphTargetInfluences: [] });
  };
  // Sleeves let go of the shoulder farther down the arm than this sheet reaches.
  const arm = Object.assign(new Bone(), { name: 'upperarm_l' }), lower = Object.assign(new Bone(), { name: 'lowerarm_l' });
  lower.position.x = .28;
  arm.add(lower);
  arm.updateMatrixWorld(true);
  const skin = sheet(0), cloth = sheet(.006), angle = 1, { position, normal } = skin.geometry.attributes, axis = new Vector3(1, 0, 0), p = new Vector3(), q = new Vector3();
  const turned = attribute => new Float32BufferAttribute(Array.from({ length: attribute.count }, (_, i) => p.fromBufferAttribute(attribute, i).applyAxisAngle(axis, angle).sub(q.fromBufferAttribute(attribute, i)).toArray()).flat(), 3);
  skin.geometry.morphAttributes = { position: [turned(position), turned(position)], normal: [turned(normal), turned(normal)] };
  skin.bind(new Skeleton([arm, lower]));
  skin.morphTargetDictionary = { [RAISED.l]: 0, [RAISED.r]: 1 };
  if (!bare) {
    skin.geometry.userData.fullIndex = skin.geometry.index;
    skin.geometry.setIndex([]);
  }
  for (const _ of raiseClothes(skin, [cloth], () => {}));
  const facing = new Vector3(0, 0, 1).applyAxisAngle(axis, angle), move = cloth.geometry.morphAttributes.position[cloth.morphTargetDictionary[RAISED.l]];
  for (let i = 0; i < move.count; i++) {
    if (!bare) {
      p.fromBufferAttribute(cloth.geometry.attributes.position, i);
      assert.ok(q.fromBufferAttribute(move, i).length() < .6 * p.distanceTo(p.clone().applyAxisAngle(axis, angle)) + 1e-9);
      continue;
    }
    const height = p.fromBufferAttribute(cloth.geometry.attributes.position, i).add(q.fromBufferAttribute(move, i)).dot(facing);
    assert.ok(Math.abs(height - .006) < 1e-5, 'cloth is ' + height + ' from the skin');
  }
});

test('the shape comes and goes with the arm without a pop', needs, async () => {
  // Fails if skin or cloth jumps from one degree to the next on the way up.
  const figure = assembleHuman(await base('female'), { family: 'female', level: 'live', wardrobe: [top, 'trousers'] }), meshes = [skinOf(figure), clothOf(figure)];
  const at = raise => { figure.setPose(arms(raise, 8)); return meshes.map(mesh => posed(mesh, figure)); };
  let before = at(60);
  for (let raise = 61; raise <= 170; raise++) {
    const after = at(raise);
    meshes.forEach((mesh, m) => {
      let most = 0;
      after[m].forEach((p, i) => { most = Math.max(most, p.distanceTo(before[m][i])); });
      // The hand is .75 m from the joint and goes 13 mm in a degree.
      assert.ok(most < .02, mesh.name + ' jumps ' + most + ' at ' + raise + '°');
    });
    before = after;
  }
  figure.dispose();
});

test('a base without the targets keeps its clothes as they were', needs, async () => {
  // Fails if every garment gets empty shapes, which cost memory, on bases that have none.
  const figure = assembleHuman(await base('female', false), { family: 'female', level: 'live', wardrobe: [top, 'trousers'] });
  figure.setPose(arms(168));
  assert.equal(clothOf(figure).morphTargetDictionary?.raised_l, undefined);
  figure.dispose();
});

test('an exported clip carries the shape, and a rig made with raised arms can lower them', needs, async () => {
  // Fails if a file shows the shoulder that joints alone make, or keeps the shape of raised arms on hanging ones.
  const figure = assembleHuman(await base('female'), { family: 'female', level: 'live', wardrobe: [top, 'trousers'] }), skinIn = rig => rig.parts.find(part => part.morphs.some(({ name }) => name === RAISED.l));
  figure.setPose(arms(0));
  const rest = rigFigure(figure), clip = bakeClip(figure, rest, { name: 'reach', duration: 1, pose: t => figure.setPose(arms(168 * t, 8)) }, { fps: 4, cloth: 0 });
  assert.equal(rest.weights[RAISED.l], 0);
  for (const name of Object.values(RAISED)) assert.ok(clip.weights[name][0] === 0 && clip.weights[name].at(-1) > .9, name + ' in the clip: ' + clip.weights[name]);
  figure.setPose(arms(168, 8));
  for (const expressions of [true, false]) {
    const up = rigFigure(figure, { expressions }), [a, b] = [rest, up].map(rig => skinIn(rig).position);
    assert.ok(up.weights[RAISED.l] > .9);
    assert.ok(a.every((v, i) => Math.abs(v - b[i]) < 2e-3), 'the shape is baked into the bind pose');
  }
  figure.dispose();
});
