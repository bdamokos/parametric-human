// What drawing takes on this machine, measured in a browser on dressed
// figures: the speed of the device, and what each step of the ladder adds.
// Save the result as JSON for costs.mjs.
import { assembleHuman } from '../../src/index.mjs';
import { gpuClock, loopTime, measureDevice } from '../../src/device.mjs';
import { count, piecesOf } from '../../src/ladder.mjs';
import { contract } from '../../src/contract.mjs';

const outfits = [
  ['female', { hair: 'bob', wardrobe: ['pintuck_blouse', 'pleated_skirt', 'penny_loafer'], accessories: ['watch'] }],
  ['male', { hair: 'side_part', wardrobe: ['oxford_shirt', 'blazer', 'pleated_trousers', 'derby'], accessories: ['glasses', 'dress_watch'] }],
  ['female', { hair: 'long_waves', wardrobe: ['hoodie', 'jeans', 'court_sneaker'], accessories: ['backpack', 'stud'] }],
  ['male', { hair: 'short', wardrobe: ['basic_top', 'basic_shorts', 'shoes'] }],
  ['female', { hair: 'bun', wardrobe: ['oxford_shirt', 'joggers', 'chelsea_boot'], accessories: ['browline', 'fedora', 'crossbody_bag', 'smart_watch'] }],
  ['male', { hair: 'short_curls', wardrobe: ['breton', 'wide_leg_trousers', 'penny_loafer'], accessories: ['rectangle_acetate', 'baseball_cap', 'watch'] }],
];
const stride = i => {
  const s = Math.sin(i / 4), c = Math.cos(i / 4);
  return { surfaceY: 0, joints: {
    shoulder_l: { abduct: 9, raise: 22 * s }, shoulder_r: { abduct: 9, raise: -22 * s }, elbow_l: { flex: 22 + 8 * s }, elbow_r: { flex: 22 - 8 * s },
    hip_l: { raise: 3 - 24 * s }, hip_r: { raise: 3 + 24 * s }, knee_l: { flex: 10 + 22 * Math.max(0, c) }, knee_r: { flex: 10 + 22 * Math.max(0, -c) },
  } };
};
const groups = { eyes: /^Human_(eyes|iris|cornea|pupil|sclera|waterline|tear)/, hair: /^Hair_/, cloth: /^Garment_/, trim: /^(?!Human_|Hair_|Garment_)/ };
const mean = list => list.reduce((a, b) => a + b, 0) / list.length;

// `view(px)` places the camera so that a person is `px` tall in the picture.
export async function measureGpu({ renderer, scene, camera, view, bases, log = () => {} }) {
  const clock = gpuClock(renderer.getContext()), device = await measureDevice(renderer), all = [];
  const draw = () => renderer.render(scene, camera);
  const gpu = async () => { draw(); draw(); return clock(draw, 15); };
  view(1000);
  const empty = await gpu();
  for (const [base, recipe] of outfits) {
    const cheapest = { ms: 1e6, pixels: 1e5, ...Object.fromEntries(Object.entries(contract.parts).map(([part, steps]) => [part, Object.keys(steps)[0]])), body: 'full' };
    const build = async pins => {
      const human = assembleHuman(bases[base], { ...recipe, level: { ...cheapest, ...pins } });
      scene.add(human.root);
      human.setPose(stride(0));
      return human;
    };
    const drop = human => { human.root.removeFromParent(); human.dispose(); };
    const sum = rows => Object.values(rows).reduce((a, row) => ({ draws: a.draws + row.draws, vertices: a.vertices + row.vertices }), { draws: 0, vertices: 0 });
    const row = { items: Object.fromEntries(Object.entries(piecesOf(recipe)).map(([part, ids]) => [part, ids.length])), parts: {} }, plain = await build({}), work = count(plain, 0);
    const whole = await gpu(), total = sum(work);
    const cost = (ms, { draws, vertices }) => ({ draws, vertices, fill: Math.max(0, ms - vertices * device.vertex) / device.pixel });
    let rest = whole - empty;
    for (const [part, names] of Object.entries(groups)) {
      const hidden = [];
      plain.root.traverse(mesh => { if (mesh.isMesh && mesh.visible && names.test(mesh.material.name)) hidden.push(mesh); });
      for (const mesh of hidden) mesh.visible = false;
      const ms = whole - await gpu();
      for (const mesh of hidden) mesh.visible = true;
      row.parts[part] = [cost(ms, work[part] ?? { draws: 0, vertices: 0 })];
      rest -= ms;
    }
    row.parts.body = [null, cost(rest, work.body)];
    row.parts.skin = [{}];
    plain.setLOD(1);
    const light = sum(count(plain, 1));
    row.light = cost(await gpu() - empty, light);
    row.coarse = sum(Object.fromEntries(Object.entries(count(plain, 1)).filter(([part]) => part === 'body' || part === 'eyes')));
    row.whole = cost(whole - empty, total);
    plain.setLOD(0);
    drop(plain);
    for (const [part, steps] of Object.entries(contract.parts)) if (part !== 'motion') for (const step of Object.keys(steps).slice(part === 'body' ? 2 : 1)) {
      if (part === 'hair' && step === 'strands' || step === 'displaced') continue;
      const human = await build({ [part]: step });
      const now = sum(count(human, 0));
      row.parts[part].push(cost(await gpu() - whole, { draws: now.draws - total.draws, vertices: now.vertices - total.vertices }));
      drop(human);
    }
    log(JSON.stringify(row));
    all.push(row);
  }
  return tableOf(device, all);
}

const tidy = work => Object.fromEntries(Object.entries(work).map(([key, v]) => [key, +v.toFixed(3)]).filter(([, v]) => v));

// Averages over the outfits. Clothes, hair and accessories count per piece,
// and only by the pixels they cover. costs.mjs counts their meshes one by one.
function tableOf(device, rows) {
  const work = {}, worn = ['hair', 'cloth', 'trim'];
  for (const [part, steps] of Object.entries(contract.parts)) {
    if (part === 'motion') continue;
    const first = part === 'body' ? 1 : 0, last = rows[0].parts[part].length - 1, pieces = row => (worn.includes(part) ? row.items[part] : 1), all = rows.reduce((sum, row) => sum + pieces(row), 0);
    const average = (at, key) => rows.reduce((sum, row) => sum + (pieces(row) && ((row.parts[part][first][key] ?? 0) + (at > first ? row.parts[part][at][key] : 0))), 0) / all;
    // Offline steps draw what the best live step draws, and a richer step
    // never covers less.
    let fill = 0;
    work[part] = Object.fromEntries(Object.keys(steps).map((name, i) => [name, Math.min(i, last)]).slice(first).map(([name, at]) => {
      fill = Math.max(fill, average(at, 'fill'));
      return [name, tidy(worn.includes(part) ? { fill } : { draws: average(at, 'draws'), vertices: average(at, 'vertices'), fill })];
    }));
  }
  const light = mean(rows.map(row => row.light.fill / row.whole.fill)), coarse = key => mean(rows.map(row => row.coarse[key]));
  work.body = { coarse: tidy({ draws: coarse('draws'), vertices: coarse('vertices'), fill: work.body.full.fill * light }), ...work.body };
  const { name, ...speeds } = device;
  return { device: { name, ...Object.fromEntries(Object.entries(speeds).map(([key, v]) => [key, +v.toPrecision(3)])), hook: 1 }, loop: +loopTime().toPrecision(3), light: +light.toFixed(2), work };
}
