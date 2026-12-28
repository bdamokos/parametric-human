import data from './lap-folds-data.mjs';
import { useLapFoldData } from './lap-folds.mjs';

/** Use the baked trouser folds when cutting garments for seated figures. */
export function enableSeatedFolds() {
  useLapFoldData(data);
}
