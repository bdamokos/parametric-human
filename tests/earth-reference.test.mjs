import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Quaternion } from 'three';
import { earthPhysics, earthWalk } from './support/earth-reference.mjs';

const root = new URL('../', import.meta.url);
const stored = JSON.parse(readFileSync(new URL('./support/earth-reference.json', import.meta.url)));

// Sub-millimetre positions, a small fraction of a degree and a fraction of a frame.
const length = .0008, turn = .008, time = .008;

function near(actual, expected, tolerance, where) {
  const seen = [actual].flat(), wanted = [expected].flat();
  assert.equal(seen.length, wanted.length, where);
  for (const [i, value] of seen.entries()) {
    const delta = Math.abs(value - wanted[i]);
    assert.ok(delta <= tolerance, `${where} [${i}] differs by ${delta}, limit ${tolerance}`);
  }
}

test('default and explicit Earth both preserve stored cloth, hair, jewellery, tissue and load results', async () => {
  const expected = stored.physics;
  for (const options of [{}, { gravity: 'earth' }]) {
    const actual = await earthPhysics(root, options), mode = options.gravity ?? 'default';
    near(actual.panel.points, expected.panel.points, length, mode + ' cloth positions');
    near(actual.panel.normals, expected.panel.normals, turn, mode + ' cloth normals');
    near(actual.strand, expected.strand, length, mode + ' hair positions');
    near(actual.jewellery.position, expected.jewellery.position, length, mode + ' pendant position');
    const from = new Quaternion().fromArray(actual.jewellery.rotation), to = new Quaternion().fromArray(expected.jewellery.rotation);
    near(from.angleTo(to), 0, turn, mode + ' pendant rotation');
    near(actual.tissue.offset, expected.tissue.offset, length, mode + ' tissue offset');
    near(actual.tissue.load, expected.tissue.load, .01, mode + ' tissue load');
    near(actual.loads, expected.loads, .001, mode + ' object forces');
  }
});

test('default and explicit Earth both preserve the stored walk after the heel-strike repair', async () => {
  const expected = stored.walk;
  for (const options of [{}, { gravity: 'earth' }]) {
    const actual = await earthWalk(root, options), mode = options.gravity ?? 'default';
    near(actual.duration, expected.duration, time, mode + ' walk duration');
    near(actual.speed, expected.speed, .005, mode + ' walk speed');
    near(actual.positions, expected.positions, length, mode + ' pelvis and ankle positions');
    near(actual.angles, expected.angles, turn, mode + ' pelvis, foot and knee angles');
    assert.deepEqual(actual.contacts, expected.contacts, mode + ' foot contacts');
  }
});
