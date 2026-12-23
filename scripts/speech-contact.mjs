// Measures whether fast speech still closes: node scripts/speech-contact.mjs <bases> [faces] [first]
// Every face mixes all identity targets, wears an emotion and says sentences in
// four languages at one to three times the usual tempo. The figure is drawn at
// 25 frames a second from a random start. For each P, B, M, F and V the best
// frame is measured on the drawn triangles.
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { assembleHuman, contract } from 'parametric-human';
import { parseGLB } from 'parametric-human/node';
import { claimSpeech, createChannelMixer, createEmotionTimeline, FACIAL_EMOTIONS, planSpeech, SPEECH_EFFORTS } from 'parametric-human/solvers';
import { band, body, depth, distance, named, seen, surface } from '../tests/support/mouth.mjs';
import { random, sentences, utter } from '../tests/support/speech.mjs';

const [folder, faces = 20, first = 0] = process.argv.slice(2);
const { identity, signed } = contract.targets, totals = {};
const note = (name, value) => (totals[name] ??= []).push(value);

for (const file of (await readdir(folder)).filter(name => name.endsWith('_base.glb'))) {
  const base = await parseGLB(await readFile(join(folder, file)));
  for (let i = +first; i < +first + +faces; i++) {
    const next = random(i + 1), pick = list => list[Math.floor(next() * list.length)], between = (a, b) => a + (b - a) * next();
    const human = assembleHuman(base, { morphs: Object.fromEntries(identity.map(name => [name, between(signed.includes(name) ? -1 : 0, 1)])) });
    const tempo = 1 + i % 3, effort = pick(Object.keys(SPEECH_EFFORTS)), plan = planSpeech(utter(pick(Object.values(sentences)), { tempo, next, start: 1 }), { effort });
    const mixer = createChannelMixer({ layers: { speech: { undertone: .6 } } }), { frame } = claimSpeech(mixer, plan);
    const mood = createEmotionTimeline({ seed: i, initial: pick(FACIAL_EMOTIONS) }), phase = next() / 25;
    const pose = t => mixer.mix(t, { morphs: mood.sample(t).expressions }, { speech: frame });
    const { uv1 } = body(human).geometry.attributes, crowns = named(human, 'LOD0_teeth');
    for (const { symbol, start, end } of plan.sounds) {
      const lips = /[pbmɓ]/.test(symbol) ? 'expr_lip_seal' : /[fv]/.test(symbol) ? 'expr_lip_tuck' : null;
      if (!lips) continue;
      let best = null;
      for (let k = Math.ceil((start - .06 - phase) * 25); k / 25 + phase < end + .06; k++) {
        const entry = pose(k / 25 + phase);
        if (!best || entry.morphs[lips] > best.morphs[lips]) best = entry;
      }
      human.setPose(best);
      if (lips === 'expr_lip_seal') for (const level of [0, 1]) note(`PBM open at ${tempo}x, LOD${level}`, seen(human, level).some(name => name !== 'skin') ? 1 : 0);
      else {
        const row = surface(crowns), lip = band(human, -14, 12, true).filter(p => Math.abs(p.x) < .009);
        const skin = surface(body(human), v => Math.hypot(4 * uv1.getX(v) - 2, 2 - 4 * uv1.getY(v)) < 1.2);
        note(`FV gap at ${tempo}x`, Math.min(...lip.map(p => distance(p, row)), ...row.points.filter(p => Math.abs(p.x) < .009).map(p => distance(p, skin))));
        note('lip through teeth', depth(band(human, -20, 12), row));
      }
    }
    human.dispose();
  }
}
for (const [name, values] of Object.entries(totals).sort()) {
  values.sort((a, b) => a - b);
  const at = q => values[Math.min(values.length - 1, Math.floor(q * values.length))].toFixed(2);
  console.log(name.padEnd(26), String(values.length).padStart(5), 'median', at(.5), ' 95%', at(.95), ' worst', at(1), ' mean', (values.reduce((a, b) => a + b, 0) / values.length).toFixed(3));
}
