// Every built-in hairstyle, by family.
import * as short from './short.mjs';
import * as medium from './medium.mjs';
import * as long from './long.mjs';
import * as coils from './coils.mjs';
import * as updos from './updos.mjs';
import { originals } from './originals.mjs';

const families = [short, medium, long, coils, updos];
export const hair = Object.assign({}, ...families.map(family => family.styles), ...families.map(family => family.classics));
// One entry per style for galleries and pickers: { id, label, group, family, color }.
export const hairCatalog = Object.freeze([...originals, ...families.flatMap(family => family.catalog)]);
