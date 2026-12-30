import assert from 'node:assert/strict';
import test from 'node:test';
import { samplePeople } from 'parametric-human/population';
import { appearanceOf } from 'parametric-human/population/bodies';

// People drawn before would change, or a child would come with dyed hair.
test('sampled adults have dyed hair only when asked for, and children never', () => {
  const people = samplePeople({ count: 300, seed: 4, children: .3, dyedHair: true }), plain = samplePeople({ count: 300, seed: 4, children: .3 });
  let dyed = 0, adults = 0;
  people.forEach((person, i) => {
    if (person.age < 18) {
      assert.deepEqual(person, plain[i]);
      return assert.throws(() => appearanceOf(person, { dyedHair: true }), RangeError);
    }
    adults++;
    const look = appearanceOf(person), dye = look.hair?.dye;
    if (dye) delete look.hair.dye;
    assert.deepEqual(look, appearanceOf(plain[i]));
    dyed += Boolean(dye);
  });
  assert.ok(dyed > .08 * adults && dyed < .4 * adults, dyed + ' of ' + adults);
});
