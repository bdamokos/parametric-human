import { registerAbaya } from './abaya.mjs';
import { registerKilt } from './kilt.mjs';
import { registerKimono } from './kimono.mjs';
import { registerSari } from './sari.mjs';
import { registerWheelchairCape } from './wheelchair-cape.mjs';

/** All of them at once. */
export function registerWorld(library) {
  registerAbaya(library);
  registerKilt(library);
  registerKimono(library);
  registerSari(library);
  registerWheelchairCape(library);
}
