// The built-in clothes, by family.
import { footwear } from './footwear/index.mjs';
import { adaptive } from './wardrobe/adaptive.mjs';
import { basics as plain } from './wardrobe/basics.mjs';
import { coats } from './wardrobe/coats.mjs';
import { evening } from './wardrobe/evening.mjs';
import { knits } from './wardrobe/knits.mjs';
import { pants } from './wardrobe/pants.mjs';
import { shirts } from './wardrobe/shirts.mjs';
import { skirts } from './wardrobe/skirts.mjs';

export const basics = { wardrobe: { ...plain, ...shirts, ...knits, ...coats, ...pants, ...skirts, ...footwear, ...evening, ...adaptive } };
