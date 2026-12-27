// How far cloth stands off the groin because the lower belly hangs over it.
import { MathUtils } from 'three';
import { bell } from './steps.mjs';

const { max } = Math, { smoothstep } = MathUtils;

// The groin rises from the middle to the hip bones, and the apron with it.
export const rise = u => .42 * max(0, u - .03);
export const wide = u => 1 - smoothstep(u, .08, .24);

/**
 * Cloth falls from the fullest line of the belly to the front of the thighs. In
 * the fork between them it lies as on any body. In the units of steps.mjs.
 */
export const drape = (amount, crotch) => (u, v) => .033 * amount * bell(v, .03 + rise(u), .22, .215) * wide(u)
  * (1 - (1 - smoothstep(u, .015, .075)) * (1 - smoothstep(v, crotch - .01, crotch + .045)));

const drapes = new WeakMap();
export const keepDrape = (root, amount, { size, crotch }) => {
  const by = drape(amount, crotch);
  drapes.set(root, (x, up) => size * by(Math.abs(x) / size, up / size));
};
const none = () => 0;
/** For a place across and its height over the hip joints in metres, how far the cloth in front stands off. */
export const drapeOver = root => drapes.get(root) ?? none;
/** What a sitter's lap takes back of it. The belly itself keeps its cloth. */
export const lapEase = root => drapes.has(root) ? (x, up) => drapes.get(root)(x, up) * (1 - smoothstep(up, .02, .09)) : none;
