// Children in a crowd: the clothes are the figure, on every double as well.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { PerspectiveCamera, Vector3 } from 'three';
import { assembleChild, childGait } from 'parametric-human/children';
import { bakePerson, closeLevel, createCrowd, crowdLevels, standClip, walkClip } from 'parametric-human/crowd';
import { loadChild } from 'parametric-human/node';
import { doubleViews, figureViews, sides } from './support/alike.mjs';

const folder = process.env.HUMAN_BASES, file = age => join(folder ?? '', `child_${age}.glb`), frame = { pixel: .02, wide: 60, tall: 90 };
// Skin of a green that nothing else in the picture has, over warm clothes.
const outfit = { outfit: 'dress', skinHex: '#1fb41f', hair: { id: 'bob', color: '#7a3a1a' }, colors: { top: '#c03a2a', trim: '#b03a2a', bottom: '#8a3a5a', feet: '#c8a08a', sole: '#c8b0a0' } };
const bare = (color, i) => color[3 * i + 1] > 1.3 * Math.max(color[3 * i], color[3 * i + 2]);

// Fails when a level cuts so many triangles, or traces its colours from so far
// away, that skin shows where the child wears clothes.
for (const age of ['04', '10']) test(`a child of ${+age} is dressed at every level of a crowd`, { skip: !existsSync(file(age)) }, async () => {
  const child = assembleChild(await loadChild(file(age)), outfit), middle = new Vector3(0, .55 * child.stature, 0), full = figureViews(child, middle, frame);
  const person = bakePerson(child, { levels: [closeLevel, ...crowdLevels], clips: { walk: figure => walkClip(figure, childGait(+age)), stand: standClip } });
  let skin = 0;
  person.levels.forEach((level, l) => {
    const double = doubleViews(level, middle, frame);
    for (const side of Object.keys(sides)) {
      const { cover, color, wide, tall } = full[side];
      for (let y = 1; y < tall - 1; y++) for (let x = 1; x < wide - 1; x++) {
        const i = y * wide + x;
        if (!l) skin += cover[i] === 1 && bare(color, i);
        let clothed = true;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) clothed &&= cover[i + dy * wide + dx] === 1 && !bare(color, i + dy * wide + dx);
        if (clothed) assert.ok(!bare(double[side].color, i), `level ${l} from the ${side}: skin ${((tall / 2 - y) * frame.pixel + middle.y).toFixed(2)} m up`);
      }
    }
  });
  assert.ok(skin > 40, 'face and hands are told from clothes');

  // The full figure that takes over is the same dressed child.
  const crowd = createCrowd([person], { shadows: false }), member = crowd.add(person, { position: [0, 0, -9], clip: 'walk' }), camera = new PerspectiveCamera(40, 16 / 9, .1, 200);
  camera.position.set(0, .9, 0);
  camera.updateMatrixWorld();
  crowd.promote(member, child);
  let f = 0;
  for (; f < 1500 && !member.hero.shown; f++) {
    member.position.z = Math.min(-1.6, f / 60 - 9);
    crowd.update(camera, f / 60, { height: 1080 });
    await new Promise(done => setImmediate(done));
  }
  assert.ok(member.hero.shown, 'the full figure takes over');
  assert.ok(child.lod[0].some(mesh => /^Garment_/.test(mesh.material.name) && mesh.visible));
  const top = child.bones.head.getWorldPosition(new Vector3()).y;
  assert.ok(top > .8 * person.height && top < person.height, `a head at ${top} m of ${person.height} m`);
  crowd.dispose();
  child.dispose();
});
