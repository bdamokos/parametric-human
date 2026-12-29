import { shoeGive, stiffen } from '../../footwear/give.mjs';
import { footwearResponse } from '../../footwear/response-hooks.mjs';

export { footwear } from '../../footwear/index.mjs';

/** Use leather creases and foam compression in fitted shoes. */
export function enableFootwearResponse() {
  Object.assign(footwearResponse, { give: shoeGive, stiffen });
}
