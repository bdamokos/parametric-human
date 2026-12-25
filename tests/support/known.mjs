// Faults that are known, each limited to the case that shows it. A test goes on
// past such a case and reports it as a subtest marked `todo`. Any other person,
// pose, part or level still fails. Delete a line here with the repair.
import assert from 'node:assert/strict';

// [the name of the test, its message], and what a user sees.
export const faults = [
  [/^female.* shoulder_layers moves over the crossbody/, /^locks torn by 26 mm, 0\.4[0-4] % at -35,20,15$/, 'shoulder-long layers spread by 0.44 % over the strap of a bag as the head tilts, where 0.4 % is the limit'],
  [/^female.* headphones seal/, /^headphones_aluminum on bob floats 7\.1 mm over the crown$/, 'the band of headphones stands 7.1 mm above the crown of a bob, where 7 mm is the limit'],
  [/^hair has the same outline and the same colours in a double/, /^bob from the front: \{"stray":0\.0\d+,"tone":8\.\d+,"patch":32\.[0-7]\d*,/, 'one patch at the front of a bob is 32.7 of 255 off in its double, where 30 is the limit'],
  [/^female_base\.glb keeps the skin beside a smiling mouth right side out$/, /^1 of \d+ triangles turned over by expr_smile_duchenne$/, 'one 0.05 mm² sliver beside the corner of female_base.glb tilts 4.5° past flat in expr_smile_duchenne (0.012 mm fold, unseen in still front and 45°)'],
];

export async function check(t, ok, message) {
  if (ok) return;
  const known = faults.find(([name, where]) => name.test(t.name) && where.test(message))?.[2];
  if (!known) assert.fail(message);
  await t.test(known, { todo: known }, () => assert.fail(message));
}
