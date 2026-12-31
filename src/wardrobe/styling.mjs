import { fitPoppedCollar, poppedCasualCollar, poppedOxfordLeaf, poppedPoloCollar, poppedShirtCollar, readCollar, readCuff, unbuttonedCuff } from './collar-cuff.mjs';
import { figureStays } from '../shared/stay-solver.mjs';
import { stiffening } from '../shared/cloth.mjs';
import { thicken, wornUp } from './rolled-sleeve.mjs';
import { rigidButtons } from './sewn/buttons.mjs';
import { tucked } from './shirt-tuck.mjs';
import { styling } from './styling-hooks.mjs';
import { readWear, wearSewn, wearSkirt, wearTail, wearTrouserPoint, wearUpper } from './wear-creases.mjs';
import { frontZip, hemZip, openButtons, openCardigan, openZip, wearOpen } from './worn-open.mjs';

/** Enable worn-open coats, turned sleeves, shirt tucks, popped collars, unbuttoned cuffs, wear creasing, and stiff flaps, bands and zips. */
export function enableWardrobeStyling() {
  stiffening.figureStays = figureStays;
  Object.assign(styling, {
    wearOpen, openButtons, openCardigan, openZip, frontZip, hemZip,
    wornUp, thicken, tucked,
    readCollar, readCuff, fitPoppedCollar, poppedPoloCollar, poppedOxfordLeaf, poppedShirtCollar, poppedCasualCollar, unbuttonedCuff,
    readWear, wearUpper, wearTail, wearSewn, wearTrouserPoint, wearSkirt, rigidButtons,
  });
}
