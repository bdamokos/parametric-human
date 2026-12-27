// A page that shows baked people without loading what makes a figure.
import assert from 'node:assert/strict';
import test from 'node:test';
import { PerspectiveCamera } from 'three';
import { assembleHuman } from 'parametric-human';
import { createCrowd as withFigures } from 'parametric-human/crowd';
import { bakePerson, packPeople } from '../src/crowd/baking.mjs';
import { createCrowd, glance, unpackPeople } from '../src/crowd/play.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

test('people play from their file alone, and a full figure names the entry that has them', () => {
  const human = assembleHuman(syntheticHuman()), pose = (figure, t) => figure.setPose({ surfaceY: 0, joints: { neck: { pitch: 20 * Math.sin(2 * Math.PI * t) } } });
  const levels = [{ triangles: 1200, texels: 256, reach: .03, samples: 1 }, { triangles: 300, texels: 64, reach: .06, samples: 1 }];
  const people = unpackPeople(packPeople([bakePerson(human, { levels, clips: { nod: { duration: 1, frames: 4, settle: 1, pose } } })]));
  const camera = new PerspectiveCamera(40, 16 / 9, .1, 200), options = { switches: [200], slots: [2], members: 4 };
  const played = [createCrowd, withFigures].map(create => {
    const crowd = create(people, options), member = crowd.add(people[0], { position: [0, 0, -4], clip: 'nod' });
    member.look = glance(3, .4);
    crowd.update(camera, .4, { height: 1080, wait: true });
    return { crowd, member };
  });
  const [alone, full] = played.map(({ crowd }) => crowd.root.children.map(({ name, visible }) => [name, visible]));
  assert.deepEqual(alone, full);
  assert.equal(played[0].member.pixels, played[1].member.pixels);
  assert.throws(() => played[0].crowd.promote(played[0].member, human), { name: 'RangeError', message: /parametric-human\/crowd$/ });
  played[1].crowd.promote(played[1].member, human)();
  for (const { crowd } of played) crowd.dispose();
});
