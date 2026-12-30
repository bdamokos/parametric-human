import { EARTH_GRAVITY, floorGravity } from '../math.mjs';
export { EARTH_GRAVITY, GRAVITY_PRESETS, resolveGravity, floorGravity } from '../math.mjs';
// What pulls a figure towards the floor, in m/s².
export const weightOf = ({ gravity }) => gravity ? floorGravity(gravity) : EARTH_GRAVITY;
