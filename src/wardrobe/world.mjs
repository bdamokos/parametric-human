// Dress from several parts of the world and a cape for wheelchair users, each in a file
// of its own. This one loads them all.
import { abaya, registerAbaya } from './abaya.mjs';
import { kilt, registerKilt } from './kilt.mjs';
import { kimono, registerKimono } from './kimono.mjs';
import { registerSari, sari } from './sari.mjs';
import { cape, registerWheelchairCape } from './wheelchair-cape.mjs';

export const world = { ...abaya, ...kilt, ...kimono, ...sari, ...cape };

/** Add all of them to the built-in wardrobe or one of your own. */
export function registerWorld(library) {
  for (const register of [registerAbaya, registerKilt, registerKimono, registerSari, registerWheelchairCape]) register(library);
}
