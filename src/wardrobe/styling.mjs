import { thicken, wornUp } from './rolled-sleeve.mjs';
import { tucked } from './shirt-tuck.mjs';
import { styling } from './styling-hooks.mjs';
import { openButtons, openZip, wearOpen } from './worn-open.mjs';

/** Enable worn-open coats, turned sleeves and shirt tucks. */
export function enableWardrobeStyling() {
  Object.assign(styling, { wearOpen, openButtons, openZip, wornUp, thicken, tucked });
}
