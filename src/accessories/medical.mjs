// What people wear on the body for their health: a glucose sensor, a cast and a sling.
import * as sensor from './medical-sensor.mjs';
import * as cast from './medical-cast.mjs';
import * as sling from './medical-sling.mjs';

const kinds = [sensor, cast, sling];
export const parts = Object.assign({}, ...kinds.map(kind => kind.parts));
export const catalog = kinds.flatMap(kind => kind.catalog);
