// Where a milk tooth has just come out and the next one is not there yet.
export const toothPlaces = Object.freeze(['upper_left', 'upper_right', 'lower_left', 'lower_right']);
// The tooth that is missing, counted from the midline, by base: at seven the
// next incisor above, later the canines.
const LOST = { 7: { upper: 1, lower: 2 }, 10: { upper: 2, lower: 2 } };
export const loses = age => Object.hasOwn(LOST, age);

// The separate shells of a mesh as lists of triangles, joined where points coincide.
function shells({ index, attributes: { position } }) {
  const places = new Map(), root = Array.from({ length: position.count }, (_, i) => {
    const place = [position.getX(i), position.getY(i), position.getZ(i)].map(x => Math.round(1e6 * x)).join();
    if (!places.has(place)) places.set(place, i);
    return places.get(place);
  });
  const find = i => { while (root[i] !== i) i = root[i] = root[root[i]]; return i; };
  for (let t = 0; t < index.count; t += 3) for (const k of [1, 2]) root[find(index.getX(t + k))] = find(index.getX(t));
  const found = new Map();
  for (let t = 0; t < index.count; t += 3) {
    const shell = find(index.getX(t));
    if (!found.has(shell)) found.set(shell, []);
    found.get(shell).push(t);
  }
  return [...found.values()];
}

// Takes one tooth out of a mesh. Returns its new geometry, which shares all but the triangles.
export function loseTooth(mesh, age, place) {
  const [jaw, side] = place.split('_'), { geometry, skeleton } = mesh, { index, attributes: { position, skinIndex } } = geometry;
  const row = shells(geometry).map(triangles => {
    const points = new Set(triangles.flatMap(t => [0, 1, 2].map(k => index.getX(t + k))));
    const mean = read => [...points].reduce((sum, i) => sum + read(i), 0) / points.size;
    return { triangles, size: points.size, x: mean(i => position.getX(i)), z: mean(i => position.getZ(i)), bone: skeleton.bones[skinIndex.getX([...points][0])].name };
  });
  // In the simple mouth the teeth are the small shells in front of the wall of the throat.
  const simple = mesh.name.startsWith('LOD1'), front = Math.max(...row.map(shell => shell.z));
  const teeth = row.filter(shell => (!simple || shell.size <= 24 && shell.z > front - .03) && (shell.bone === 'jaw') === (jaw === 'lower') && shell.x > 0 === (side === 'left'))
    .sort((a, b) => Math.abs(a.x) - Math.abs(b.x));
  const gone = new Set(teeth[LOST[age][jaw]].triangles), kept = [];
  for (let t = 0; t < index.count; t += 3) if (!gone.has(t)) kept.push(index.getX(t), index.getX(t + 1), index.getX(t + 2));
  const result = geometry.clone();
  result.setIndex(kept);
  return result;
}
