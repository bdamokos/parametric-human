import { registerAbaya } from './abaya.mjs';
import { registerKimono } from './kimono.mjs';
import { registerSari } from './sari.mjs';

/** All of them at once. */
export function registerWorld(library) {
  registerAbaya(library);
  registerKimono(library);
  registerSari(library);
}
