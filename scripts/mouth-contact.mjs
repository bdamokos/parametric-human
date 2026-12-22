// Measures how well speech closes on random faces: node scripts/mouth-contact.mjs <bases> [faces] [first]
// Every face mixes all identity channels, wears an emotion, and speaks. Gaps
// are millimetres between the drawn triangles of the two surfaces that meet.
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { assembleHuman, contract } from 'parametric-human';
import { parseGLB } from 'parametric-human/node';
import { articulate, FACIAL_EMOTIONS, planFacialExpression, sampleFacialExpression } from 'parametric-human/solvers';
import { band, body, depth, distance, named, seen, surface } from '../tests/support/mouth.mjs';

const [folder, faces = 40, first = 0] = process.argv.slice(2);
const random = seed => () => {
  seed = seed + 0x6d2b79f5 | 0;
  let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
  return ((t ^ t >>> 14) >>> 0) / 4294967296;
};
const { identity, signed } = contract.targets;
const places = { TH: ['dental', 'teeth'], DD: ['alveolar', 'gums'], SS: ['sibilant', 'gums'], CH: ['postalveolar', 'gums'], I: ['palatal', 'gums'], kk: ['velar', 'gums'], RR: ['retroflex', 'gums'] };
const gaps = {}, note = (name, value) => (gaps[name] ??= []).push(value);

for (const file of (await readdir(folder)).filter(name => name.endsWith('_base.glb'))) {
  const base = await parseGLB(await readFile(join(folder, file)));
  for (let i = +first; i < +first + +faces; i++) {
    const next = random(i + 1), between = (a, b) => a + (b - a) * next();
    const human = assembleHuman(base, { morphs: Object.fromEntries(identity.map(name => [name, between(signed.includes(name) ? -1 : 0, 1)])) });
    const teeth = named(human, 'LOD0_teeth'), gums = named(human, 'LOD0_gums'), tongue = named(human, 'LOD0_tongue'), head = human.skeleton.bones.indexOf(human.bones.head);
    const { uv1 } = body(human).geometry.attributes;
    const speak = (sound, opening, postures) => {
      const { expressions } = sampleFacialExpression(planFacialExpression(FACIAL_EMOTIONS[Math.floor(next() * FACIAL_EMOTIONS.length)], i), between(.5, 2.5));
      const pose = articulate({ [sound]: 1 }, expressions);
      pose.morphs.jaw_open = Math.max(pose.morphs.jaw_open ?? 0, opening);
      if (postures) pose.tongue = postures;
      human.setPose(pose);
      return pose;
    };
    speak('PP', between(0, .2));
    for (const level of [0, 1]) note('PP open at LOD' + level, seen(human, level).some(name => name !== 'skin') ? 1 : 0);

    speak('FF', between(0, .15));
    const row = surface(teeth), lip = band(human, -14, 12, true).filter(p => Math.abs(p.x) < .009);
    const skin = surface(body(human), v => Math.hypot(4 * uv1.getX(v) - 2, 2 - 4 * uv1.getY(v)) < 1.2);
    note('FF gap', Math.min(...lip.map(p => distance(p, row)), ...row.points.filter(p => Math.abs(p.x) < .009).map(p => distance(p, skin))));
    note('lip through teeth', depth(band(human, -20, 12), row));

    for (const [sound, [posture, target]] of Object.entries(places)) {
      speak(sound, between(0, sound === 'TH' || sound === 'SS' ? .15 : .35), { [posture]: 1 });
      const shape = surface(tongue), crowns = surface(teeth);
      const wall = target === 'teeth' ? crowns : surface(gums, v => gums.geometry.attributes.skinIndex.getX(v) === head);
      note(sound + ' gap', Math.min(...shape.points.map(p => distance(p, wall)), ...wall.points.map(p => distance(p, shape))));
      note('tongue through teeth', depth(shape.points, crowns));
      note('lip through teeth', depth(band(human, -20, 12), crowns));
    }
    human.dispose();
  }
}
for (const [name, values] of Object.entries(gaps)) {
  values.sort((a, b) => a - b);
  const at = q => values[Math.min(values.length - 1, Math.floor(q * values.length))].toFixed(2);
  console.log(name.padEnd(22), String(values.length).padStart(5), 'median', at(.5), ' 95%', at(.95), ' worst', at(1));
}
