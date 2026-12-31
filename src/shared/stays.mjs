// A flap, a button band, a zip or a belt is stiffer than the cloth it is sewn to.
// The folds of a pose reach both alike, and would curl a flap or kink a zip. A stay
// takes from the cloth beneath only what is broader than itself: at nodes along the
// piece it reads how the shell around has moved, turned and stretched as a whole.
// The piece, the shell under it and whatever else lies there then follow the nodes
// together, so that no layer leaves another. Hollows are bridged and nothing sinks
// in. It starts from the settled clothes, so it depends on the pose alone.
// Here a pattern says which of its pieces are stiff. `stay-solver.mjs` holds them in a
// pose, and comes with `enableWardrobeStyling`: without that they are soft like the cloth.
import { stiffening } from './cloth.mjs';

const declared = new WeakMap();
export const drafts = [['draftPlace', 'position'], ['draftNormal', 'normal']];
export const stiffGarments = figure => declared.get(figure) ?? [];

// A garment on one level: `shells`, its meshes, each with the number of index entries
// that belong to the cloth which carries the rest. Its stays are { mesh, first, end,
// reach }, a range of stitches and how far in metres a fold has to go on before the
// piece follows it. A `rigid` one never bends.
export function declareStays(figure, { level, shells }) {
  const garment = { level, shells, stays: shells.flatMap(({ mesh }) => staysOf(mesh)) };
  if (!stiffening.figureStays || !garment.stays.length) return;
  // The pattern while it is closed. An opened front falls, and that is a fold like any
  // other. As attributes these are cut along with the rest when the front is parted.
  for (const { mesh: { geometry } } of shells) for (const [name, from] of drafts) geometry.setAttribute(name, geometry.attributes[from].clone());
  if (!declared.has(figure)) declared.set(figure, []);
  declared.get(figure).push(garment);
}

// The stays that were sewn to a mesh.
const sewn = new WeakMap();
export const staysOf = mesh => sewn.get(mesh) ?? [];

// Give the `grid` of a pattern, which counts its stitches with `count`, a way to make
// pieces that belong together. `keep` hands them to the finished mesh.
export function stayMaker(grid, count) {
  const stays = [];
  let inside = false;
  grid.stay = (reach, work, asHung, edge) => {
    // The stay of a flap holds what is sewn to it as well, but a button stays rigid.
    if (inside && reach) return work();
    const own = { first: count(), end: 0, reach, rigid: !reach, asHung: asHung || !reach, edge }, before = inside;
    stays.push(own);
    inside = true;
    const made = work();
    inside = before;
    own.end = count();
    return made;
  };
  return { keep(mesh) { sewn.set(mesh, stays.filter(({ first, end }) => end > first).map(stay => ({ mesh, ...stay }))); } };
}
// Whatever `work` sews on becomes one stay of this reach, or a rigid piece for 0. It takes
// its shape from the closed pattern, or with `asHung` from the coat as that hangs open: a
// band that reaches past the edge of the cloth has nothing beneath to tell how it turned.
// A tape along the edge of a broad piece holds only the stitches that `edge` picks out by
// their number, and the rest goes over from it to the cloth.
export const stayed = (grid, reach, work, asHung = false, edge = null) => grid.stay ? grid.stay(reach, work, asHung, edge) : work();
