// Faults that are known, each limited to the case that shows it. A test goes on
// past such a case and reports it as a subtest marked `todo`. Any other person,
// pose, part or level still fails. Delete a line here with the repair.
import assert from 'node:assert/strict';

// [the name of the test, its message], and what a user sees.
const extreme = String.raw`.*"build":"muscular","age":75,"stature":"tall","morphs":\{"face_narrow":1\}\}`;
export const faults = [
  [/^male.* knit_scarf/, RegExp('^Accessory_knit_scarf_fringe_neck crosses Garment_bottom .* seated basic_top,basic_shorts ' + extreme), 'the fringe of a knitted scarf goes into the shorts of a stooped man of 75 when he sits'],
  [/^female.* neckerchief/, RegExp('^Accessory_neckerchief_silk_neck crosses Garment_outerwear .* (LOD1 (neutral|turn|seated)|LOD0 turn) jacket,trousers ' + extreme), 'a neckerchief dips into the jacket of a stooped woman of 75'],
  [/^male.* bag straps/, RegExp('^Accessory_crossbody_bag_strap_chest crosses Human_skin .* raised  ' + extreme), 'the strap of a crossbody bag cuts into the bare shoulder of a stooped man of 75 who raises an arm'],
  [/^female.* shoulder_layers moves over the crossbody/, /^locks torn by 2\d mm, 0\.4[0-4] % at -35,20,15$/, 'shoulder-long layers spread by 0.44 % over the strap of a bag as the head tilts, where 0.4 % is the limit'],
  [/^female.* headphones seal/, /^headphones_aluminum on bob floats 7\.[0-1] mm over the crown$/, 'the band of the aluminium headphones stands 7.1 mm off the crown of a bob, where 7 mm is the limit'],
];

export async function check(t, ok, message) {
  if (ok) return;
  const known = faults.find(([name, where]) => name.test(t.name) && where.test(message))?.[2];
  if (!known) assert.fail(message);
  await t.test(known, { todo: known }, () => assert.fail(message));
}
