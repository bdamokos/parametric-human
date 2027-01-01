import { seatedExtras } from '../shared/seated.mjs';
import data from './lap-folds-data.mjs';
import { calledUp, carry, lapDepth, laidFlat, lapFold, mirrored, turnOf, useLapFoldData } from './lap-folds.mjs';
import { creased } from './sewn/crease.mjs';
import { across, beneath, covered, crossed, crossing, padded, seatOf, wrapped } from './seated-extra.mjs';

/** Fit clothing over crossed legs, use the baked trouser folds, and fold the front of a sewn shirt into a lap. */
export function enableSeatedFolds() {
  useLapFoldData(data);
  Object.assign(seatedExtras, { across, beneath, covered, creased, crossed, crossing, padded, seatOf, wrapped, calledUp, carry, lapDepth, laidFlat, lapFold, mirrored, turnOf });
}
