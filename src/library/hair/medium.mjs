import { catalog, classics, styles } from '../../hair/medium.mjs';
import { originals } from '../../hair/originals.mjs';

export const medium = { ...styles, ...classics };
export const mediumCatalog = [...originals.filter(({ id }) => Object.hasOwn(classics, id)), ...catalog];
