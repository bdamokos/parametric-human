// What people lean on, push, sit in or drive, as plain records. No Three.js.
// The format: aid.schema.json and docs/aids.md.
import { readerOf } from './aid-records.mjs';
import { seatedAids, walkingAids } from './aids-adult.mjs';
import { aids as prams } from './prams.mjs';

export const aids = Object.freeze({ ...walkingAids, ...prams, ...seatedAids });
// An aid by name, or your own record, checked and with its defaults filled in.
// `needs` are the abilities that the caller asks of it.
export const readAid = readerOf(aids);
