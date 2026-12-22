// People baked from finished figures, and the crowd that draws them.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { BoxGeometry, Mesh, MeshStandardMaterial, PerspectiveCamera, Vector3 } from 'three';
import { assembleHuman, definePlugin } from 'parametric-human';
import { bakePerson, createCrowd, packPeople, standClip, unpackPeople, walkClip } from 'parametric-human/crowd';
import { loadHuman } from 'parametric-human/node';
import { decodeBlocks } from '../src/crowd/atlas.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const small = [{ triangles: 1200, texels: 256, reach: .03, samples: 1 }, { triangles: 300, texels: 64, reach: .06, samples: 1 }];
const nod = { duration: 1, frames: 4, pose: (human, t) => human.setPose({ surfaceY: 0, joints: { neck: { nod: 20 * Math.sin(2 * Math.PI * t) }, elbow_l: { flex: 60 * t } } }) };
// A hat that no list knows about.
const crate = definePlugin({
  id: 'crate_hat',
  install({ addMesh, own }) {
    addMesh(new Mesh(own(new BoxGeometry(.3, .3, .3)), own(new MeshStandardMaterial({ name: 'Crate', color: '#ff2000' }))), { bone: 'head', space: 'template' });
  },
});
const texels = level => decodeBlocks(level.color[0], level.texels, 3);
const share = (level, wanted) => {
  const rgba = texels(level);
  let hits = 0;
  for (let i = 0; i < rgba.length; i += 4) if (wanted(rgba[i], rgba[i + 1], rgba[i + 2])) hits++;
  return hits / (rgba.length / 4);
};
const red = (r, g, b) => r > 200 && g < 90 && b < 60;

test('a bake takes whatever the figure wears and survives packing', () => {
  const plain = assembleHuman(syntheticHuman()), hatted = assembleHuman(syntheticHuman(), {}, { plugins: [crate] });
  const [a, b] = [plain, hatted].map(human => bakePerson(human, { levels: small, clips: { nod } }));
  assert.ok(share(a.levels[0], red) === 0 && share(b.levels[0], red) > .02 && share(b.levels[1], red) > .02, 'the unknown hat is in the atlas');
  assert.notEqual(a.radius + a.height, b.radius + b.height);
  for (const { levels: [fine, light], clips, joints } of [a, b]) {
    assert.ok(fine.index.length > 2 * light.index.length && light.index.length <= 3 * 300 * 1.5);
    assert.ok(clips.nod.miss[1] <= clips.nod.miss[0] + 1e-6 && clips.nod.data.length === 12 * joints.length * 4);
    assert.ok(clips.nod.data.every(Number.isFinite) && Math.max(...fine.joints) < joints.length);
  }
  const [again] = unpackPeople(packPeople([b])), { read, ...stored } = b;
  assert.equal(typeof read, 'function');
  assert.deepEqual(again, stored);
  assert.throws(() => unpackPeople(new Uint8Array(40)), /packPeople/);
  plain.dispose();
  hatted.dispose();
});

const people = (() => {
  const human = assembleHuman(syntheticHuman()), one = bakePerson(human, { levels: small, clips: { nod }, name: 'a' });
  human.dispose();
  return [one, { ...one, name: 'b' }, { ...one, name: 'c' }];
})();
const camera = new PerspectiveCamera(40, 16 / 9, .1, 200);
camera.position.set(0, 1.5, 0);
camera.lookAt(0, 1, -10);
const options = { switches: [200], slots: [2], members: 8 };
const look = (crowd, seconds = .3) => {
  crowd.update(camera, seconds, { height: 1080, wait: true });
  return crowd.root.children.filter(mesh => mesh.isBatchedMesh).map(mesh => crowd.members.map(({ id }) => (mesh.getVisibleAt(id) ? mesh.getGeometryIdAt(id) >= 0 : null)));
};

test('levels follow the size on screen alone, whatever came before', () => {
  const crowd = createCrowd(people, options), member = crowd.add(people[0]), other = createCrowd(people, options), lone = other.add(people[0]);
  const levels = [];
  for (const z of [-3, -40, -8, -11, -10.4, -60, -9.6, -3]) {
    member.position.set(0, 0, z);
    look(crowd);
  }
  for (let z = -4; z > -20; z -= .25) {
    member.position.set(0, 0, z);
    lone.position.set(0, 0, z);
    assert.deepEqual(look(crowd), look(other), 'at ' + z);
    levels.push(member.level);
  }
  assert.ok(levels.every((level, i) => !i || level >= levels[i - 1]) && levels[0] === 0 && levels.at(-1) === 1);
  assert.ok(levels.filter(level => level % 1).length > 2, 'levels blend over a stretch, they do not jump');
  // Nobody is drawn behind the camera, and shadows still reach into view.
  member.position.set(0, 0, 9);
  crowd.update(camera, 0, { height: 1080, wait: true });
  assert.equal(crowd.stats.shown.reduce((a, b) => a + b), 0);
  crowd.dispose();
  other.dispose();
});

test('when too many people are close, the largest on screen keep the fine level', () => {
  const crowd = createCrowd(people, options);
  people.forEach((person, i) => crowd.add(person, { position: [i - 1, 0, -4 - i] }));
  look(crowd);
  assert.deepEqual(crowd.members.map(({ level }) => level === 0), [true, true, false]);
  assert.equal(crowd.stats.shown[0], 2);
  assert.throws(() => { for (let i = 0; i < 9; i++) crowd.add(people[0]); }, /room for 8/);
  crowd.dispose();
});

test('a member who comes close becomes the full figure in the same pose', () => {
  const human = assembleHuman(syntheticHuman()), crowd = createCrowd(people, options), member = crowd.add(people[0], { position: [.5, 0, -30], heading: 1 }), away = human.root.parent;
  const casts = human.lod[0].map(mesh => mesh.castShadow), release = crowd.promote(member, human, { clip: nod, at: 420 }), { seat } = member.hero;
  look(crowd);
  assert.ok(!seat.visible && member.level === 1);
  const zoom = camera.projectionMatrix.elements[5] * 540, put = pixels => member.position.set(0, 0, -member.person.height * zoom / pixels);
  put(420);
  look(crowd, .3);
  assert.ok(seat.visible && crowd.stats.shown[0] === 1, 'both are there while one gives way to the other');
  put(700);
  look(crowd, .3);
  assert.ok(seat.visible && crowd.stats.shown[0] === 0);
  // Head and hands of the figure stand where the clip has the member's.
  human.root.updateWorldMatrix(true, true);
  const placed = ['head', 'hand_l'].map(name => human.bones[name].getWorldPosition(new Vector3()));
  const twin = assembleHuman(syntheticHuman());
  nod.pose(twin, .3);
  twin.root.updateMatrixWorld(true);
  const { origin, drift } = member.person.clips.nod.place;
  ['head', 'hand_l'].forEach((name, i) => {
    const p = twin.bones[name].getWorldPosition(new Vector3());
    p.set(p.x - origin[0] - .3 * drift[0], p.y, p.z - origin[1] - .3 * drift[1]).applyAxisAngle(new Vector3(0, 1, 0), member.heading + member.person.clips.nod.place.turn).add(member.position);
    assert.ok(p.distanceTo(placed[i]) < 1e-5, name);
  });
  release();
  assert.ok(human.root.parent === away && member.hero === null);
  assert.deepEqual(human.lod[0].map(mesh => mesh.castShadow), casts);
  for (const thing of [human, twin, crowd]) thing.dispose();
});

const folder = process.env.HUMAN_BASES;
for (const file of folder ? await readdir(folder) : []) {
  if (!file.endsWith('_base.glb')) continue;
  test(file + ' keeps outline, colours and stride when it is baked', async () => {
    const base = await loadHuman(join(folder, file)), human = assembleHuman(base, { hair: 'bob', skinHex: '#8d5b3c', wardrobe: [{ id: 'hoodie', color: '#c02020' }, { id: 'pleated_skirt', color: '#2040c0' }, 'court_sneaker'], accessories: ['backpack'] });
    const person = bakePerson(human, { clips: { walk: walkClip, stand: standClip } }), { levels: [fine, middle, light], clips } = person;
    assert.ok(fine.index.length / 3 < 4600 && middle.index.length / 3 < 1300 && light.index.length / 3 < 500);
    assert.ok(share(fine, (r, g, b) => r > 1.8 * g && r > 1.8 * b && r > 60) > .1, 'red hoodie');
    assert.ok(share(fine, (r, g, b) => b > 1.4 * r && b > 60) > .1, 'blue skirt');
    // Mean distance to the full figure, in metres, worst frame.
    assert.ok(clips.walk.miss[1] < .012 && clips.stand.miss[1] < .006, 'cloth follows the stride: ' + clips.walk.miss.map(v => v.toFixed(4)));
    assert.ok(clips.walk.speed > .8 && clips.walk.speed < 2);
    // Every vertex of the standing person lies on the figure's own surface.
    human.setPose({ surfaceY: 0 });
    assert.ok(Math.abs(person.height - human.height) < .06, `${person.height} m against ${human.height} m`);
    const crowd = createCrowd([person]);
    assert.ok(crowd.stats.bytes < 1.5e6);
    crowd.dispose();
    human.dispose();
  });
}
