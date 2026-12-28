import { seatedExtras } from '../shared/seated-extra-hooks.mjs';
import data from './lap-folds-data.mjs';
import { useLapFoldData } from './lap-folds.mjs';
import { crossed, crossing, seatOf, wrapped } from './seated-extra.mjs';

/** Use the baked trouser folds when cutting garments for seated figures. */
export function enableSeatedFolds() {
  useLapFoldData(data);
  Object.assign(seatedExtras, { crossed, crossing, seatOf, wrapped });
}
