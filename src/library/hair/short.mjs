import { catalog, classics, styles } from '../../hair/short.mjs';
import { originals } from '../../hair/originals.mjs';

export const short = { ...styles, ...classics };
export const shortCatalog = [...originals.filter(({ id }) => Object.hasOwn(classics, id)), ...catalog];
