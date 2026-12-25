// A film of make-up at one point of the skin, built up layer by layer. Colour is
// linear and already weighed by how much of the skin it hides.
import { FINISH } from './look.mjs';

export const R = 0, COVER = 3, ROUGH = 4, FILM = 5, SHINE = 6, HEIGHT = 7, SIZE = 8;

/** Pigment that hides `cover` of what lies below. */
export function lay(out, rgb, cover) {
  if (cover <= 0) return;
  const left = 1 - Math.min(1, cover);
  for (let c = 0; c < 3; c++) out[c] = out[c] * left + rgb[c] * (1 - left);
  out[COVER] = 1 - (1 - out[COVER]) * left;
}
/** A surface of its own over `share` of the skin: how rough it is and how much it shines. */
export function polish(out, rough, share, shine = 0) {
  if (share <= 0) return;
  const left = 1 - Math.min(1, share);
  out[ROUGH] = out[ROUGH] * left + rough * (1 - left);
  out[FILM] = 1 - (1 - out[FILM]) * left;
  out[SHINE] = out[SHINE] * left + shine * (1 - left);
}
/** One of the named finishes over `share` of the skin. */
export function finishWith(out, name, share) {
  const { rough, film, gloss } = FINISH[name];
  polish(out, rough, film * share, gloss);
}
