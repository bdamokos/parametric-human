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
  [/ hair curly_bob/, RegExp('^curly_bob LOD0_hair_curly_bob_lengths_cards crosses skin .* gaze ' + extreme), 'a curl of a curly bob goes into the neck at 75 when the head turns up and aside'],
  [/^male.* hair french_bob/, RegExp('^french_bob LOD0_hair_french_bob_lengths_cards crosses skin .* turn ' + extreme), 'a lock of a French bob goes into the shoulder of a stooped man of 75 when he turns his head'],
  [/^female afro/, /^preview leaves a bare strip above ear 1 at 0 with 9 hairs \w+ cochlear_implant$/, 'an afro over glasses and a processor has 9 hairs at one spot above the ear, where 11 count as covered'],
  [/^female.* hair cover/, /^short mixed LOD1 hair covers 4\d% of coil and 0% of cable$/, 'short hair combed partly over a processor leaves the whole cable bare in the far level'],
  [/^female.* lob moves over the hoodie/, /^locks torn by 3\d mm, 0\.4[0-3] % at -45$/, 'a lob spreads by 0.42 % over the hood of a hoodie as the head turns, where 0.4 % is the limit'],
  [/^female.* shoulder_layers moves over the crossbody/, /^locks torn by (26|3\d) mm, 0\.4[0-4] % at -35,20,15$/, 'shoulder-long layers spread by up to 0.44 % over the strap of a bag as the head tilts, where 0.4 % is the limit'],
  [/^male.* long moves over the hoodie/, /^locks torn by 4[0-5] mm, 0\.[0-3]\d % at -45$/, 'one long lock stretches by 44 mm over the hood of a hoodie as the head turns, where 40 mm is the limit'],
];

export async function check(t, ok, message) {
  if (ok) return;
  const known = faults.find(([name, where]) => name.test(t.name) && where.test(message))?.[2];
  if (!known) assert.fail(message);
  await t.test(known, { todo: known }, () => assert.fail(message));
}
