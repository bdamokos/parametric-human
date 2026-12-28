import { seatedExtras } from '../shared/seated-extra-hooks.mjs';
import data from './lap-folds-data.mjs';
import { calledUp, carry, lapDepth, laidFlat, lapFold, mirrored, turnOf, useLapFoldData } from './lap-folds.mjs';
import { crossed, crossing, seatOf, wrapped } from './seated-extra.mjs';

/** Fit clothing over crossed legs and use the baked trouser folds. */
export function enableSeatedFolds() {
  useLapFoldData(data);
  Object.assign(seatedExtras, { crossed, crossing, seatOf, wrapped, calledUp, carry, lapDepth, laidFlat, lapFold, mirrored, turnOf });
}
