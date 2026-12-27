// What the young have. Whatever else a figure can get is for adults, and stays out until it stands here.
import { face } from '../features/face.mjs';
import { hairLoss } from '../features/hair-loss.mjs';
import { hands } from '../features/hands.mjs';
import { mouth } from '../features/mouth.mjs';
import { nails } from '../features/nails.mjs';
import { optics } from '../features/optics.mjs';
import { proportions } from '../features/proportions.mjs';
import { skin } from '../features/skin.mjs';
import { swelling } from '../features/swelling.mjs';

export const youngFeatures = Object.freeze([face, proportions, hairLoss, skin, optics, nails, hands, mouth]);
/** Children and teenagers also get swollen hands and feet, after an injury or in the heat. */
export const childFeatures = Object.freeze([...youngFeatures, swelling]);
