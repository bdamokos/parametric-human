// Every built-in hairstyle, by family.
import * as classic from './classic.mjs';
import * as short from './short.mjs';
import * as medium from './medium.mjs';
import * as long from './long.mjs';
import * as coils from './coils.mjs';
import * as updos from './updos.mjs';

const families = [classic, short, medium, long, coils, updos];
// A family may rebuild one of the six original styles: its `classics` then
// stand behind the original id.
export const hair = Object.assign({}, ...families.map(family => family.styles), ...families.map(family => family.classics));
// One entry per style for galleries and pickers: { id, label, group, family, color }.
export const hairCatalog = Object.freeze(families.flatMap(family => family.catalog));
