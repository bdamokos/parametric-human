import { seatedExtras } from '../shared/seated.mjs';
import data from './lap-folds-data.mjs';
import { calledUp, carry, lapDepth, laidFlat, lapFold, mirrored, turnOf, useLapFoldData } from './lap-folds.mjs';
import { across, beneath, crossed, crossing, padded, seatOf, thickened, wrapped } from './seated-extra.mjs';

/** Fit clothing over crossed legs and use the baked trouser folds. */
export function enableSeatedFolds() {
  useLapFoldData(data);
  Object.assign(seatedExtras, { across, beneath, crossed, crossing, padded, seatOf, thickened, wrapped, calledUp, carry, lapDepth, laidFlat, lapFold, mirrored, turnOf });
}
