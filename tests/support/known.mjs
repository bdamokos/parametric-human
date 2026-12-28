// Faults that are known, each limited to the case that shows it. A test goes on
// past such a case and reports it as a subtest marked `todo`. Any other person,
// pose, part or level still fails. Delete a line here with the repair.
import assert from 'node:assert/strict';

// [the name of the test, its message], and what a user sees.
export const faults = [
  [/^the cloth of an armpit does not go through itself/, /^male soft folded through itself \{"raise":144,"abduct":14\}/, 'the breton of a man of soft build crosses itself by a few stitches at the front of the armpit, with the arm raised forward by 138 to 147 degrees'],
  [/^female.* headphones seal/, /^headphones_aluminum on bob floats 7\.1 mm over the crown$/, 'the band of headphones stands 7.1 mm above the crown of a bob, where 7 mm is the limit'],
];

// Apart from `fail`, nothing reads the list: a new line reruns the tests that show a fault, not all that could.
export const check = async (t, ok, message) => { if (!ok) await fail(t, message); };
async function fail(t, message) {
  const known = faults.find(([name, where]) => name.test(t.name) && where.test(message))?.[2];
  if (!known) assert.fail(message);
  await t.test(known, { todo: known }, () => assert.fail(message));
}
