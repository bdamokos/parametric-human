import { skinFields } from '../skin/fields.mjs';

/** The vertices of a skin mesh less than `mm` from the edge of the lips, on either side of it. */
export function nearLips(mesh, mm) {
  const { lips } = skinFields(mesh), ids = [];
  for (let i = 0; i < lips.count; i++) if (Math.abs(lips.get(i)) < mm) ids.push(i);
  return ids;
}
