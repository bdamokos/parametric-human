import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Ray, Vector3 } from 'three';
import { assembleHuman, contract, setWatchTime } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { accessorySuite, everybody, poses } from './support/catalog.mjs';
import { eachFace } from './support/clearance.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const loop = { strap: 'milanese', face: 'analog', metal: 'steel' };
accessorySuite([{ id: 'smart_watch' }, { id: 'fitness_band' }]);
accessorySuite([{ id: 'smart_watch', options: loop }, { id: 'round_smart_watch' }]);

const watches = [{ id: 'smart_watch' }, { id: 'smart_watch', ...loop }, { id: 'fitness_band' }, { id: 'round_smart_watch' }];
const draws = human => [...new Set(human.lod.flat())].filter(mesh => mesh.material.name.startsWith('Accessory_'));
const screenOf = human => draws(human).find(mesh => mesh.material.userData.finish === 'screen');
const picture = human => Buffer.from(screenOf(human).material.map.image.data);
const wearing = (watch, recipe = {}) => assembleHuman(syntheticHuman(), { accessories: [watch], ...recipe });
// The pixel at a share of the picture's half height from its centre.
function pixel(human, x, y) {
  const { data, width, height } = screenOf(human).material.map.image;
  const o = 4 * (Math.round(height / 2 * (1 + y)) * width + Math.round(width / 2 + height / 2 * x));
  return data[o] + data[o + 1] + data[o + 2];
}

test('a smart screen is a lit picture on true black, sharp enough for a macro', () => {
  for (const watch of watches) {
    const human = wearing(watch, { level: 'preview' }), { material } = screenOf(human), { data, width, height } = material.map.image;
    assert.ok(Math.max(width, height) >= 768, watch.id + ' picture size');
    assert.equal(material.map.colorSpace, 'srgb');
    assert.equal(material.emissiveMap, material.map);
    assert.equal(material.emissive.getHexString(), 'ffffff');
    // The border melts into the case: every edge of the picture is black.
    for (let i = 0; i < width; i++) for (const row of [0, height - 1]) assert.equal(data[4 * (row * width + i)] + data[4 * (row * width + i) + 1], 0);
    for (let j = 0; j < height; j++) for (const column of [0, width - 1]) assert.equal(data[4 * (j * width + column)] + data[4 * (j * width + column) + 1], 0);
    let lit = 0;
    for (let o = 0; o < data.length; o += 4) if (data[o] > 200) lit++;
    assert.ok(lit > .02 * width * height && lit < .4 * width * height, watch.id + ' lit share ' + lit / width / height);
    human.dispose();
  }
});

test('the time option and setWatchTime draw the same picture', () => {
  for (const watch of watches) {
    const preset = wearing(watch), early = wearing({ ...watch, time: '06:45:10' }), late = wearing({ ...watch, time: '21:30:55' });
    assert.ok(picture(preset).equals(picture(wearing({ ...watch, time: '10:09:36' }))), watch.id + ' default time');
    assert.ok(!picture(early).equals(picture(late)), watch.id + ' ignores its time');
    const version = screenOf(early).material.map.version;
    setWatchTime(early.root, { hours: 21, minutes: 30, seconds: 55 });
    assert.ok(picture(early).equals(picture(late)), watch.id + ' redraw');
    assert.ok(screenOf(early).material.map.version > version, watch.id + ' uploads the new picture');
    for (const human of [preset, early, late]) human.dispose();
  }
});

test('the date and every reading reach the screen, at assembly and later', () => {
  const at = { hours: 10, minutes: 9, seconds: 36 }, readings = { heartRate: 117, steps: 8120, stepGoal: 5000, battery: 23 };
  for (const watch of watches) {
    const plain = wearing({ ...watch, time: at }), shown = picture(plain);
    const differs = (recipe, label) => {
      const human = wearing({ ...watch, time: at, ...recipe }), other = picture(human);
      human.dispose();
      assert.ok(!other.equals(shown), [watch.id, watch.face, label].join(' ') + ' does not reach the screen');
      return other;
    };
    differs({ time: { ...at, day: 3 } }, 'day');
    // The analog face keeps the day alone in its window.
    if (watch.face !== 'analog') differs({ time: { ...at, weekday: 4 } }, 'weekday');
    differs({ time: '2027-03-09T10:09:36' }, 'date from an ISO string');
    for (const [key, value] of Object.entries(readings)) {
      const built = differs({ readings: { [key]: value } }, key);
      setWatchTime(plain.root, at, { [key]: value });
      assert.ok(picture(plain).equals(built), [watch.id, key, 'redraw'].join(' '));
      // A later tick keeps the reading, and so matches the time alone only
      // once the reading is back at its default.
      setWatchTime(plain.root, { ...at, seconds: 37 });
      setWatchTime(plain.root, at);
      assert.ok(picture(plain).equals(built), [watch.id, key, 'kept'].join(' '));
      setWatchTime(plain.root, at, { [key]: key === 'steps' ? undefined : { heartRate: 64, stepGoal: 10000, battery: 78 }[key] });
      assert.ok(picture(plain).equals(shown), [watch.id, key, 'reset'].join(' '));
    }
    plain.dispose();
  }
});

test('analog hands turn clockwise from twelve at the top of the picture', () => {
  const human = wearing({ id: 'smart_watch', face: 'analog', time: '03:00:30' });
  // Hour hand to the right, minute hand up, second hand down.
  assert.ok(pixel(human, .25, 0) > 60 && pixel(human, 0, .45) > 60 && pixel(human, 0, -.5) > 60);
  assert.equal(pixel(human, -.25, 0), 0);
  setWatchTime(human.root, '09:30:00');
  assert.ok(pixel(human, -.25, .03) > 60 && pixel(human, 0, -.45) > 60 && pixel(human, 0, .5) > 60);
  assert.equal(pixel(human, .25, 0), 0);
  human.dispose();
});

test('the picture reads upright and unmirrored on either wrist', () => {
  for (const watch of watches) for (const socket of ['wrist_l', 'wrist_r']) {
    const human = wearing({ ...watch, socket }), { geometry } = screenOf(human);
    const { position, uv, normal } = geometry.attributes, index = geometry.index.array, side = socket === 'wrist_l' ? 1 : -1;
    const p = i => new Vector3().fromBufferAttribute(position, i), extreme = (attribute, sign) => {
      let best = 0;
      for (let i = 1; i < uv.count; i++) if (sign * attribute(i) > sign * attribute(best)) best = i;
      return p(best);
    };
    // Twelve lies towards the little finger, three towards the hand on the
    // left wrist and the elbow on the right, and the glass faces off the wrist.
    assert.ok(extreme(i => uv.getY(i), 1).z < extreme(i => uv.getY(i), -1).z, socket + ' twelve');
    assert.ok(side * extreme(i => uv.getX(i), 1).y > side * extreme(i => uv.getX(i), -1).y, socket + ' three');
    for (let k = 0; k < index.length; k += 3) {
      const [a, b, c] = [index[k], index[k + 1], index[k + 2]];
      const area = (uv.getX(b) - uv.getX(a)) * (uv.getY(c) - uv.getY(a)) - (uv.getX(c) - uv.getX(a)) * (uv.getY(b) - uv.getY(a));
      const face = p(b).sub(p(a)).cross(p(c).sub(p(a)));
      assert.ok(area > -1e-9, socket + ' mirrored picture');
      assert.ok(-side * face.x > -1e-12 || face.length() < 1e-12, socket + ' glass faces the wrist');
    }
    assert.ok(-side * normal.getX(0) > 0);
    human.dispose();
  }
});

test('lower qualities drop the fine features and stay light', () => {
  const triangles = human => draws(human).reduce((sum, mesh) => sum + mesh.geometry.index.count / 3, 0);
  for (const watch of watches) {
    const [low, standard, studio] = ['crowd', 'live', 'preview'].map(quality => {
      const human = wearing(watch, { level: quality }), size = { count: triangles(human), pixels: screenOf(human).material.map.image.height };
      human.dispose();
      return size;
    });
    assert.ok(low.count < 4000 && low.count < standard.count / 2, watch.id + ' low ' + low.count);
    assert.ok(standard.count < 25000 && standard.count < studio.count / 2, watch.id + ' standard ' + standard.count);
    assert.ok(studio.count < 150000, watch.id + ' studio ' + studio.count);
    assert.ok(low.pixels < standard.pixels && standard.pixels < studio.pixels);
  }
});

// The clearance checks allow a watch that hovers. A ray from the middle of
// the glass into the wrist must meet the skin just behind the sensor window.
const folder = process.env.HUMAN_BASES;
for (const file of folder ? (await readdir(folder)).filter(name => name.endsWith('_base.glb')) : []) {
  test(file + ' smart watches rest on the back of the wrist', async () => {
    const base = await loadHuman(join(folder, file)), point = new Vector3();
    // Watches ignore one another, so one figure wears them all, but each kind only once a wrist.
    const [plain, looped, ...others] = watches, sockets = ['wrist_l', 'wrist_r'];
    for (const identity of everybody) for (const worn of [[plain, ...others], [looped]]) {
      const human = assembleHuman(base, { accessories: worn.flatMap(watch => sockets.map(socket => ({ ...watch, socket }))), ...identity });
      human.setPose(poses.neutral);
      human.root.updateMatrixWorld(true);
      const probes = worn.flatMap(watch => sockets.map(socket => {
        const own = draws(human).filter(m => m.material.name.startsWith('Accessory_' + watch.id + '_') && m.name.endsWith('_' + socket));
        const screen = own.find(m => m.material.userData.finish === 'screen'), back = own.find(m => m.material.name.endsWith('_back'));
        screen.geometry.computeBoundingBox();
        const origin = screen.geometry.boundingBox.getCenter(new Vector3()).applyMatrix4(screen.matrixWorld);
        const ray = new Ray(origin, new Vector3(socket === 'wrist_l' ? 1 : -1, 0, 0).transformDirection(screen.matrixWorld));
        return { label: [watch.id, socket, JSON.stringify(identity)].join(' '), back, ray, skin: Infinity, case: Infinity };
      }));
      const measure = (mesh, key, probes) => eachFace(mesh, (face, box) => {
        for (const probe of probes) {
          if (probe.ray.intersectsBox(box) && probe.ray.intersectTriangle(...face, false, point)) probe[key] = Math.min(probe[key], point.distanceTo(probe.ray.origin));
        }
      });
      measure(human.lod[0].find(mesh => mesh.material.name === contract.asset.materials.skin), 'skin', probes);
      for (const probe of probes) {
        measure(probe.back, 'case', [probe]);
        const gap = probe.skin - probe.case;
        assert.ok(gap > 0 && gap < .0035, probe.label + ' gap ' + gap);
      }
      human.dispose();
    }
  });
}
