import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Box3, Ray, Vector3 } from 'three';
import { assembleHuman, contract, setWatchTime } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { accessorySuite, poses } from './support/catalog.mjs';
import { eachFace } from './support/clearance.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const ids = ['digital_watch', 'steel_digital_watch', 'rugged_digital_watch'];
accessorySuite(ids.map(id => ({ id })));

const draws = human => [...new Set(human.lod.flat().filter(mesh => mesh.material.name.startsWith('Accessory_')))];
const triangles = human => draws(human).reduce((sum, mesh) => sum + mesh.geometry.index.count / 3, 0);
const glass = human => draws(human).find(mesh => mesh.material.name.endsWith('_display'));
// The dark share of a display: the bars that are on, opaque on clear glass.
function ink(human) {
  const { data } = glass(human).material.map.image;
  let dark = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] > 128) dark++;
  return dark / (data.length / 4);
}

for (const id of ids) {
  test(id + ' shows the time it is given and takes a new one', () => {
    const base = syntheticHuman(), wear = time => assembleHuman(base, { accessories: [{ id, time }] });
    const few = wear('11:11:11'), many = wear({ hours: 20, minutes: 8, seconds: 8, day: 28 }), preset = wear();
    const picture = human => Buffer.from(glass(human).material.map.image.data);
    const { map } = glass(few).material;
    assert.ok(map.image.width >= 512 && map.colorSpace === 'srgb' && !map.generateMipmaps, 'a sharp picture in sRGB');
    // A reflective display is clear over a pale reflector where no bar is on, and never glows.
    assert.ok(ink(few) > .01 && ink(many) > 1.4 * ink(few) && ink(many) < .4, 'eights darken more of the glass than ones');
    const reflector = draws(few).find(mesh => mesh.material.name.endsWith('_reflector'));
    assert.ok(glass(few).material.transparent && !reflector.material.transparent && reflector.material.map.image.data[1] > 150, 'clear glass over a pale reflector');
    const depth = mesh => new Box3().setFromBufferAttribute(mesh.geometry.attributes.position).getCenter(new Vector3());
    assert.ok(depth(glass(few)).distanceTo(depth(reflector)) > .0003, 'which lies behind the glass');
    for (const mesh of [glass(few), reflector]) assert.equal(mesh.material.emissive.getHex(), 0);
    assert.notDeepEqual(picture(few), picture(many));
    const version = map.version;
    setWatchTime(few.root, { hours: 20, minutes: 8, seconds: 8, day: 28 });
    assert.deepEqual(picture(few), picture(many), 'setWatchTime redraws the display');
    assert.ok(map.version > version, 'and uploads it again');
    setWatchTime(few.root, '10:09:36');
    assert.deepEqual(picture(few), picture(preset), 'the preset time is 10:09:36');
    setWatchTime(few.root, '10:09:37');
    assert.notDeepEqual(picture(few), picture(preset), 'the seconds tick');
    setWatchTime(many.root, new Date(2026, 11, 19, 7, 5, 0));
    assert.notDeepEqual(picture(many), picture(few));
    for (const human of [few, many, preset]) human.dispose();
  });

  test(id + ' follows the date and takes its readings', () => {
    const base = syntheticHuman(), wear = options => assembleHuman(base, { accessories: [{ id, ...options }] });
    const picture = human => Buffer.from(glass(human).material.map.image.data);
    const plain = wear(), seen = [picture(plain)];
    const fresh = (human, what) => {
      const shown = picture(human);
      assert.ok(seen.every(other => !other.equals(shown)), what + ' changes the display');
      seen.push(shown);
    };
    setWatchTime(plain.root, { day: 9 });
    fresh(plain, 'the day of the month');
    setWatchTime(plain.root, { weekday: 4 });
    fresh(plain, 'the day of the week');
    setWatchTime(plain.root, '2027-01-06T10:09:36');
    const dated = wear({ time: { day: 6, weekday: 3 } });
    assert.deepEqual(picture(plain), picture(dated), 'a date and time string gives both');
    fresh(plain, 'a date');
    for (const [key, value] of [['alarm', true], ['signal', true], ['hour24', false]]) {
      const built = wear({ readings: { [key]: value } });
      fresh(built, key);
      setWatchTime(plain.root, undefined, { [key]: value });
      assert.deepEqual(picture(plain), picture(built), key + ' is taken later too');
      // A reading stays until it is given again.
      setWatchTime(plain.root, '10:09:37');
      setWatchTime(built.root, '10:09:37');
      assert.deepEqual(picture(plain), picture(built), key + ' outlasts a new time');
      setWatchTime(plain.root, undefined, { [key]: !value });
      built.dispose();
    }
    // Counting 12 hours, the afternoon is marked.
    const morning = wear({ time: '03:04:00', readings: { hour24: false } }), afternoon = wear({ time: '15:04:00', readings: { hour24: false } });
    assert.notDeepEqual(picture(morning), picture(afternoon));
    setWatchTime(afternoon.root, '03:04:00');
    assert.deepEqual(picture(morning), picture(afternoon));
    for (const human of [plain, dated, morning, afternoon]) human.dispose();
  });

  test(id + ' spends its detail by quality tier', () => {
    const count = quality => {
      const human = assembleHuman(syntheticHuman(), { level: quality, accessories: [id] }), total = triangles(human);
      for (const mesh of draws(human)) for (const attribute of Object.values(mesh.geometry.attributes)) assert.ok(attribute.array.every(Number.isFinite), mesh.name);
      human.dispose();
      return total;
    };
    const low = count('crowd'), standard = count('live'), studio = count('preview');
    assert.ok(low < 6000, 'low ' + low);
    assert.ok(standard > low && standard < 30000, 'standard ' + standard);
    assert.ok(studio > standard && studio < 150000, 'studio ' + studio);
  });
}

// The crossing checks would pass a watch that hovers. Under the display, rays
// from the axis of the arm must meet skin just before the case back and, on
// the other three sides, just before the strap or bracelet.
const folder = process.env.HUMAN_BASES;
for (const file of folder ? (await readdir(folder)).filter(name => name.endsWith('_base.glb')) : []) {
  test(file + ' digital watches rest on the wrist', async () => {
    const base = await loadHuman(join(folder, file)), hit = new Vector3();
    for (const identity of [{}, { build: 'lean', stature: 'short' }, { build: 'broad', morphs: { height_delta: 1 } }]) {
      // Watches ignore one another, so one figure wears them all on both wrists.
      const sockets = ['wrist_l', 'wrist_r'];
      const human = assembleHuman(base, { ...identity, accessories: ids.flatMap(id => sockets.map(socket => ({ id, socket }))) });
      human.setPose(poses.neutral);
      human.root.updateMatrixWorld(true);
      for (const id of ids) for (const socket of sockets) {
        const watch = draws(human).filter(m => m.material.name.startsWith('Accessory_' + id + '_') && m.name.endsWith('_' + socket));
        const face = watch.find(m => m.material.name.endsWith('_display'));
        const side = socket.endsWith('_l') ? 1 : -1, frame = human.socket(socket).matrixWorld;
        const along = new Box3().setFromBufferAttribute(face.geometry.attributes.position).getCenter(new Vector3()).y;
        const origin = new Vector3(0, along, 0).applyMatrix4(frame);
        const probes = [['back', -side, 0, .0015], ['palm', side, 0, .004], ['twelve', 0, -1, .004], ['six', 0, 1, .004]].map(([name, x, z, limit]) =>
          ({ name, limit, ray: new Ray(origin, new Vector3(x, 0, z).transformDirection(frame)), skin: Infinity, watch: Infinity }));
        const sample = (mesh, key) => eachFace(mesh, (face, box) => {
          for (const probe of probes) if (probe.ray.intersectsBox(box) && probe.ray.intersectTriangle(...face, false, hit)) {
            probe[key] = Math.min(probe[key], hit.distanceTo(origin));
          }
        });
        sample(human.lod[0].find(mesh => mesh.material.name === contract.asset.materials.skin), 'skin');
        for (const mesh of watch) sample(mesh, 'watch');
        for (const { name, limit, skin, watch } of probes) {
          const gap = watch - skin;
          assert.ok(gap > 0 && gap < limit, [id, socket, JSON.stringify(identity), name, 'gap', gap.toFixed(5)].join(' '));
        }
      }
      human.dispose();
    }
  });
}
