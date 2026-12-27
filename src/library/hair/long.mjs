import { catalog, classics, styles } from '../../hair/long.mjs';
import { originals } from '../../hair/originals.mjs';

export const long = { ...styles, ...classics };
export const longCatalog = [...originals.filter(({ id }) => Object.hasOwn(classics, id)), ...catalog];
