import { catalog, classics, styles } from '../../hair/updos.mjs';
import { originals } from '../../hair/originals.mjs';

export const updos = { ...styles, ...classics };
export const updosCatalog = [...originals.filter(({ id }) => Object.hasOwn(classics, id)), ...catalog];
