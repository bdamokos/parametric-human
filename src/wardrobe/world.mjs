import { registerKimono } from './kimono.mjs';
import { registerSari } from './sari.mjs';

/** All of them at once. */
export function registerWorld(library) {
  registerKimono(library);
  registerSari(library);
}
