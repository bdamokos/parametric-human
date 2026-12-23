// Every built-in hairstyle, by family.
import * as short from './short.mjs';
import * as medium from './medium.mjs';
import * as long from './long.mjs';
import * as coils from './coils.mjs';
import * as updos from './updos.mjs';

const families = [short, medium, long, coils, updos];
export const hair = Object.assign({}, ...families.map(family => family.styles), ...families.map(family => family.classics));
// The six basic cuts, each built by the family it belongs to.
const originals = [
  { id: 'short', label: 'Side-part crop', group: 'short', family: 'male', color: '#382321' },
  { id: 'bob', label: 'Chin bob', group: 'medium', family: 'female', color: '#6d4630' },
  { id: 'ponytail', label: 'High ponytail', group: 'updo', family: 'female', color: '#392528' },
  { id: 'braid', label: 'Low braid', group: 'braids', family: 'female', color: '#74502f' },
  { id: 'bun', label: 'High bun', group: 'updo', family: 'female', color: '#241e23' },
  { id: 'long', label: 'Long, swept back', group: 'long', family: 'female', color: '#4b2f25' },
];
// One entry per style for galleries and pickers: { id, label, group, family, color }.
export const hairCatalog = Object.freeze([...originals, ...families.flatMap(family => family.catalog)]);
