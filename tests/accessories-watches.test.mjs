import assert from 'node:assert/strict';
import test from 'node:test';
import { Raycaster, Vector3 } from 'three';
import { assembleHuman, setWatchTime } from 'parametric-human';
import { accessorySuite } from './support/catalog.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const ids = ['gmt_watch', 'saxon_watch', 'snow_dial_watch', 'mountain_dial_watch'];
// A watch sits where a long cuff ends, so it is worn with bare forearms.
const wardrobes = [[], ['basic_top', 'basic_shorts']];
for (const id of ids) accessorySuite([{ id, wardrobes }]);

const wear = (id, socket, more = {}) => {
  const human = assembleHuman(syntheticHuman(), { accessories: [{ id, socket, ...more }] });
  human.root.updateMatrixWorld(true);
  return { human, meshes: human.lod[0].filter(m => m.name.startsWith('Accessory_')) };
};
const named = (meshes, name) => meshes.find(m => m.material.name.endsWith('_' + name));
// The dial frame of a worn watch in the coordinates of its meshes: 3 o'clock,
// 12 o'clock and the way out of the dial.
const frame = socket => {
  const side = socket === 'wrist_l' ? 1 : -1;
  return { three: new Vector3(0, side, 0), twelve: new Vector3(0, 0, -1), out: new Vector3(-side, 0, 0) };
};
// The corner of a hand furthest from the stack of hands, as a direction on the dial.
function pointing(mesh, centre, { three, twelve }) {
  const { position } = mesh.geometry.attributes, p = new Vector3();
  let far = 0, tip = new Vector3();
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i).sub(centre);
    const reach = Math.hypot(p.dot(three), p.dot(twelve));
    if (reach > far) [far, tip] = [reach, p.clone()];
  }
  return { three: tip.dot(three) / far, twelve: tip.dot(twelve) / far };
}

test('every watch shows the time it is given and takes a new one, on both wrists', () => {
  for (const id of ids) for (const socket of ['wrist_l', 'wrist_r']) {
    const { human, meshes } = wear(id, socket, { time: '06:30:15' }), axes = frame(socket), centre = new Vector3();
    const crystal = named(meshes, 'crystal'), hour = named(meshes, 'hour_hand'), minute = named(meshes, 'minute_hand');
    crystal.geometry.computeBoundingBox();
    crystal.geometry.boundingBox.getCenter(centre);
    let at = pointing(minute, centre, axes);
    assert.ok(at.twelve < -.99, [id, socket, 'minute hand at half past', at.twelve].join(' '));
    setWatchTime(human.root, '03:00:00');
    at = pointing(minute, centre, axes);
    assert.ok(at.twelve > .995, [id, socket, 'minute hand at twelve', at.twelve].join(' '));
    at = pointing(hour, centre, axes);
    assert.ok(at.three > .995, [id, socket, 'hour hand at three', at.three].join(' '));
    for (const mesh of meshes) for (const a of Object.values(mesh.geometry.attributes)) assert.ok(a.array.every(Number.isFinite), mesh.name);
    human.dispose();
  }
});

test('the travel watch turns its fourth hand once a day and every date window follows the day', () => {
  const { human, meshes } = wear('gmt_watch', 'wrist_l', { time: { hours: 18, minutes: 0, seconds: 0, day: 7 } }), axes = frame('wrist_l'), centre = new Vector3();
  named(meshes, 'crystal').geometry.computeBoundingBox();
  named(meshes, 'crystal').geometry.boundingBox.getCenter(centre);
  // Flatten the centre of the crystal box onto the hands: the magnifier sits off centre.
  const hand = named(meshes, 'day_hand');
  hand.geometry.computeBoundingSphere();
  const at = pointing(hand, hand.geometry.boundingSphere.center.clone().addScaledVector(axes.three, .0058), axes);
  assert.ok(at.three < -.9, 'eighteen hours is at nine o\'clock on a 24-hour scale: ' + at.three);
  human.dispose();
  for (const id of ids) {
    const worn = wear(id, 'wrist_l', { time: { hours: 10, minutes: 9, seconds: 36, day: 7 } });
    const numerals = named(worn.meshes, 'numerals'), single = numerals.geometry.index.count;
    setWatchTime(worn.human.root, { hours: 10, minutes: 9, seconds: 36, day: 28 });
    assert.ok(numerals.geometry.index.count > single, id + ' draws two figures for the 28th');
    assert.ok(numerals.geometry.attributes.position.array.every(Number.isFinite), id);
    worn.human.dispose();
  }
});

test('the second time zone and the power reserve are readings a wearer can set', () => {
  const evening = { hours: 18, minutes: 0, seconds: 0 }, axes = frame('wrist_l'), centre = new Vector3();
  const travel = wear('gmt_watch', 'wrist_l', { time: evening, readings: { gmtOffset: 6 } });
  const crystal = named(travel.meshes, 'crystal'), day = named(travel.meshes, 'day_hand');
  crystal.geometry.computeBoundingBox();
  crystal.geometry.boundingBox.getCenter(centre);
  let at = pointing(day, centre, axes);
  assert.ok(at.twelve > .99, 'six hours ahead of 18:00 is midnight, at the top: ' + at.twelve);
  setWatchTime(travel.human.root, evening, { gmtOffset: -6 });
  at = pointing(day, centre, axes);
  assert.ok(at.twelve < -.99, 'six hours behind 18:00 is evening, at the bottom: ' + at.twelve);
  setWatchTime(travel.human.root, { hours: 6, minutes: 0, seconds: 0 });
  at = pointing(day, centre, axes);
  assert.ok(at.twelve > .99, 'the offset stays when only the time changes: ' + at.twelve);
  travel.human.dispose();

  const tip = mesh => {
    const { position } = mesh.geometry.attributes, p = new Vector3(), q = new Vector3();
    let far = 0;
    mesh.geometry.computeBoundingBox();
    for (let i = 0; i < position.count; i++) if (p.fromBufferAttribute(position, i).distanceTo(centre) > far) far = q.copy(p).distanceTo(centre);
    return q;
  };
  const snow = wear('snow_dial_watch', 'wrist_l', { readings: { reserve: 0 } }), pointer = named(snow.meshes, 'reserve_hand');
  named(snow.meshes, 'crystal').geometry.computeBoundingBox();
  named(snow.meshes, 'crystal').geometry.boundingBox.getCenter(centre);
  const empty = tip(pointer);
  setWatchTime(snow.human.root, '10:09:36', { reserve: 1 });
  const full = tip(pointer);
  assert.ok(empty.distanceTo(full) > .003 && empty.distanceTo(full) < .012, 'the reserve pointer sweeps its scale: ' + empty.distanceTo(full));
  setWatchTime(snow.human.root, '10:09:36', { reserve: 7 });
  assert.ok(tip(pointer).distanceTo(full) < 1e-6, 'a reading past full stops at full');
  snow.human.dispose();
});

// The dial sits inside a solid case. If the case or the bezel rose over it
// the marks would vanish, yet nothing would cross the skin.
test('each dial is in view through its crystal', () => {
  for (const id of ids) for (const socket of ['wrist_l', 'wrist_r']) {
    const { human, meshes } = wear(id, socket), { three, twelve, out } = frame(socket), centre = new Vector3();
    const crystal = named(meshes, 'crystal'), inside = meshes.filter(m => m !== crystal);
    crystal.geometry.computeBoundingBox();
    crystal.geometry.boundingBox.getCenter(centre);
    for (let i = 0; i < 12; i++) {
      const a = Math.PI * 2 * (i + .5) / 12, from = centre.clone().addScaledVector(out, .02).addScaledVector(three, .0095 * Math.cos(a)).addScaledVector(twelve, .0095 * Math.sin(a));
      const ray = new Raycaster(from.applyMatrix4(crystal.matrixWorld), out.clone().negate().transformDirection(crystal.matrixWorld));
      const name = ray.intersectObjects(inside, false)[0]?.object.material.name.split('_watch_').at(-1);
      assert.ok(name && !['case', 'brushed', 'polish', 'strap', 'night', 'day'].includes(name), [id, socket, 'shows its', name, 'at', i].join(' '));
    }
    human.dispose();
  }
});

test('lower qualities shed detail and studio stays within its budget', () => {
  for (const id of ids) {
    const count = quality => {
      const human = assembleHuman(syntheticHuman(), { level: quality, accessories: [{ id }] });
      const triangles = human.lod[0].filter(m => m.name.startsWith('Accessory_')).reduce((sum, m) => sum + m.geometry.index.count / 3, 0);
      human.dispose();
      return triangles;
    };
    const [low, standard, studio] = ['crowd', 'live', 'preview'].map(count);
    assert.ok(low < 12000 && low < standard && standard < 26000 && standard < studio && studio < 200000, [id, low, standard, studio].join(' '));
  }
});
