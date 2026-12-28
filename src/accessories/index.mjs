// Every built-in accessory, by family.
import * as classic from './classic.mjs';
import * as eyewear from './eyewear.mjs';
import * as headwear from './headwear.mjs';
import * as headwraps from './headwraps.mjs';
import * as hairpieces from './hairpieces.mjs';
import * as ears from './ears.mjs';
import * as neck from './neck.mjs';
import * as wrist from './wrist.mjs';
import * as watches from './watches.mjs';
import * as digital from './watches-digital.mjs';
import * as sport from './watches-sport.mjs';
import * as smart from './watches-smart.mjs';
import * as hands from './hands.mjs';
import * as wraps from './wraps.mjs';
import * as carry from './carry.mjs';
import * as audio from './audio.mjs';
import * as hearing from './hearing.mjs';
import * as piercings from './piercings.mjs';
import * as medical from './medical.mjs';

const families = [classic, eyewear, headwear, headwraps, hairpieces, ears, neck, wrist, watches, digital, sport, smart, hands, wraps, carry, audio, hearing, piercings, medical];
// A family may rebuild one of the six original parts: its `classics` then
// stand behind the original id.
export const accessories = Object.assign({}, ...families.map(family => family.parts), ...families.map(family => family.classics));
// One entry per part for galleries and pickers: { id, label, group, family, shot }.
export const accessoryCatalog = Object.freeze(families.flatMap(family => family.catalog));
