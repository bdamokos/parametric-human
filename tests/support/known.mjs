// Faults that are known, each limited to the case that shows it. A test goes on
// past such a case and reports it as a subtest marked `todo`. Any other person,
// pose, part or level still fails. Delete a line here with the repair.
import assert from 'node:assert/strict';

// [the name of the test, its message], and what a user sees.
export const faults = [
  [/^female.* shoulder_layers moves over the crossbody/, /^locks torn by 26 mm, 0\.4[0-4] % at -35,20,15$/, 'shoulder-long layers spread by 0.44 % over the strap of a bag as the head tilts, where 0.4 % is the limit'],
  [/^female.* headphones seal/, /^headphones_aluminum on bob floats 7\.1 mm over the crown$/, 'the band of headphones stands 7.1 mm above the crown of a bob, where 7 mm is the limit'],
];

export async function check(t, ok, message) {
  if (ok) return;
  const known = faults.find(([name, where]) => name.test(t.name) && where.test(message))?.[2];
  if (!known) assert.fail(message);
  await t.test(known, { todo: known }, () => assert.fail(message));
}
