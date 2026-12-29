import { createCrowd as crowdOf } from './crowd.mjs';
import { createHero } from './hero.mjs';

export { bakePerson, closeLevel, crowdLevels } from './bake.mjs';
export { standClip, walkClip } from './clips.mjs';
export { followTrack, personClips } from './follow.mjs';
export { glance, towards } from './look.mjs';
export { packPeople, unpackPeople } from './pack.mjs';

// The same crowd, where a full figure can take over from a member.
export const createCrowd = (people, options) => crowdOf(people, { ...options, hero: createHero });
