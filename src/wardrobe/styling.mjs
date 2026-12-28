import { thicken, wornUp } from './rolled-sleeve.mjs';
import { tucked } from './shirt-tuck.mjs';
import { styling } from './styling-hooks.mjs';
import { frontZip, hemZip, openButtons, openCardigan, openZip, wearOpen } from './worn-open.mjs';

/** Enable worn-open coats, turned sleeves and shirt tucks. */
export function enableWardrobeStyling() {
  Object.assign(styling, { wearOpen, openButtons, openCardigan, openZip, frontZip, hemZip, wornUp, thicken, tucked });
}
