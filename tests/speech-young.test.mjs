// Lips of children and teenagers in speech, each dressed. Set HUMAN_BASES to the folder with child_04.glb and the others.
// The limits come from pictures at the distance of a talk, not from adults: a child's mouth is smaller, with
// bigger front teeth for its size.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { assembleChild } from 'parametric-human/children';
import { loadChild } from 'parametric-human/node';
import { planSpeech, poseSound, sampleViseme } from 'parametric-human/solvers';
import { band, depth, named, rims, seen, shown, surface } from './support/mouth.mjs';
import { utter } from './support/speech.mjs';

const folder = process.env.HUMAN_BASES;
const files = folder ? (await readdir(folder)).filter(name => /^child_/.test(name)) : [];
const between = (vowel, sound) => sampleViseme(planSpeech([[vowel, 0, .2], [sound, .2, .34], [vowel, .34, .6]].map(([phoneme, start, end]) => ({ phoneme, start, end }))), .27);

for (const file of files) test(file + ' speaks with a small mouth that shows each sound', async () => {
  const human = assembleChild(await loadChild(join(folder, file))), read = rims(human);
  assert.ok(named(human, 'LOD0_teeth'));
  const look = pose => {
    human.setPose(pose);
    const { open } = read(), wide = open.filter(({ gap }) => gap > .6), top = Math.max(...open.map(({ gap }) => gap));
    return { high: top, wide: wide.length ? Math.abs(wide.at(-1).x - wide[0].x) : 0, teeth: shown(human).LOD0_teeth ?? 0 };
  };
  const says = (what, { high, wide, teeth }) => [what, 'opens', high.toFixed(1), 'by', wide.toFixed(1), 'mm and shows', teeth.toFixed(0), 'mm² of teeth'].join(' ');
  // Two front teeth once stood alone in a dark hole in sh.
  for (const vowel of ['ɛ', 'uː']) {
    const m = look(between(vowel, 'ʃ'));
    assert.ok(m.high > 1.2 && m.high < 3.3 && m.teeth > 10, says('sh beside ' + vowel, m));
  }
  // f and v once looked like p, most of all after oo and in the youngest.
  for (const [vowel, sound] of [['ɑː', 'f'], ['ə', 'v'], ['uː', 'v']]) {
    const m = look(between(vowel, sound));
    assert.ok(m.teeth > 15, says(sound + ' after ' + vowel, m));
  }
  human.setPose(between('ɛ', 'p'));
  assert.deepEqual(seen(human, 0), ['skin'], 'p is shut');
  // oo was a slit as wide as the front teeth, with more of them in it than of the dark behind.
  const oo = look(poseSound('u')), o = look(poseSound('o')), ee = look(poseSound('i')), e = look(poseSound('e'));
  // The lips of a child of two still all but close in it.
  if (!file.startsWith('child_02')) assert.ok(oo.high > 2 && oo.high < 4.3 && oo.wide < 5.5 * oo.high, says('oo', oo));
  assert.ok(oo.wide < 18 && oo.teeth < 12, says('oo', oo));
  assert.ok(o.high > 1.3 * oo.high && o.wide < 27, says('o', o));
  assert.ok(ee.high < .65 * e.high && ee.wide > 1.6 * oo.wide, says('ee', ee) + ', ' + says('e', e));
  // Lips that gather like an adult's went into the small teeth close behind them.
  for (const sound of ['ʊ', 'y', 'o']) {
    human.setPose(poseSound(sound));
    const deep = depth(band(human, -20, 12), surface(named(human, 'LOD0_teeth')));
    assert.ok(deep < .5, sound + ' puts the lips ' + deep.toFixed(1) + ' mm into the teeth');
  }
  // An s beside oo keeps its gap, or the lips shut for a moment in "hoods sue us".
  const plan = planSpeech(utter('sˈəʊ hˈuːd sˈuː ʌs tˈuː')), hisses = plan.sounds.filter(({ symbol }) => symbol === 's');
  assert.ok(hisses.length > 2);
  for (const { start, end } of hisses) {
    const gaps = [.3, .5, .7].map(x => {
      human.setPose(sampleViseme(plan, start + x * (end - start)));
      return Math.max(...read().open.map(line => line.gap));
    });
    assert.ok(Math.max(...gaps) > 1 && (file.startsWith('child_02') || Math.min(...gaps) > 1), 's at ' + start.toFixed(2) + ' opens ' + gaps.map(gap => gap.toFixed(1)) + ' mm');
  }
  human.dispose();
});
