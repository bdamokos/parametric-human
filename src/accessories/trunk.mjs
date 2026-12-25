// The neck, shoulders and chest with the clothes over them, as a contact for
// chains and what hangs from them. It is the field that hair falls on, in finer
// cells and only as far down as a necklace goes. One serves all of a figure.
import { createHairSurface } from '../solvers/hair-surface.mjs';

const known = new WeakMap(), SKIN = 'Human_skin';

export function trunkContact(figure) {
  if (known.has(figure)) return known.get(figure);
  let field = null;
  const at = [0, 0, 0], found = [0, 0, 0, 0], way = [0, 0, 0];
  // Measured when something first needs it, since upright necklaces never do.
  const surface = () => {
    if (field) return field;
    const meshes = figure.lod[0].filter(({ material }) => material?.name === SKIN || material?.name?.startsWith('Garment_'));
    field = createHairSurface(figure, { meshes, cell: .006, reach: .36, side: .04, behind: .19, deep: .43, closing: .009 });
    field.update();
    return field;
  };
  const contact = {
    gap: 0, follows: true,
    update() { surface().update(); },
    push(point, radius, out) {
      field.toRest(point.x, point.y, point.z, at);
      const distance = field.sample(at[0], at[1], at[2], found)[3];
      contact.gap = distance - radius;
      if (distance >= radius) return false;
      field.turn(found[0], found[1], found[2], way);
      out.set(way[0], way[1], way[2]).multiplyScalar(radius - distance);
      return true;
    },
    // How far a point of the bind pose is from the surface.
    rest: ({ x, y, z }) => surface().sample(x, y, z, found)[3],
  };
  known.set(figure, contact);
  return contact;
}
