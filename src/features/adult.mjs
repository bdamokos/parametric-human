// Every feature of an adult, as `assembleHuman` has them.
import { raisedArm } from './raised-arm.mjs';
import { ageing } from './ageing.mjs';
import { bodyFat } from './body-fat.mjs';
import { bodyHair } from './body-hair.mjs';
import { chest } from './chest.mjs';
import { face } from './face.mjs';
import { feet } from './feet.mjs';
import { hairLoss } from './hair-loss.mjs';
import { hands } from './hands.mjs';
import { mouth } from './mouth.mjs';
import { nails } from './nails.mjs';
import { navel } from './navel.mjs';
import { optics } from './optics.mjs';
import { pregnancy } from './pregnancy.mjs';
import { poser } from './poser.mjs';
import { proportions } from './proportions.mjs';
import { skin } from './skin.mjs';
import { swelling } from './swelling.mjs';

export { ageing, bodyFat, bodyHair, chest, face, feet, hairLoss, hands, mouth, nails, navel, optics, pregnancy, proportions, raisedArm, skin, swelling };
export const adultFeatures = Object.freeze([
  face, ageing, chest, bodyFat, feet, pregnancy, swelling, proportions, hairLoss, skin, optics, nails, hands, navel, mouth, bodyHair, raisedArm, poser,
]);
