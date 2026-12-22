// Measure the work behind each step of the ladder on dressed figures, in a
// browser. costs.html shows the result as src/ladder-costs.mjs.
import { assembleHuman } from '../../src/index.mjs';
import { gpuClock, loopTime, measureDevice } from '../../src/device.mjs';
import { countOf, count } from '../../src/ladder.mjs';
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
export async function measureCosts({ renderer, scene, camera, view, bases, log = () => {} }) {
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
    const row = { items: countOf(recipe), parts: {} }, plain = await build({}), work = count(plain, 0);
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
    row.light = { ...cost(await gpu() - empty, light) };
    row.whole = cost(whole - empty, total);
    plain.setLOD(0);
    // Posing: the quickest of a few strides, so other work on the machine
    // leaves it alone.
    const time = human => {
      const times = Array.from({ length: 30 }, (_, i) => {
        const start = performance.now();
        human.setPose(stride(i));
        return performance.now() - start;
      }).sort((a, b) => a - b);
      return mean(times.slice(0, 15));
    };
    row.joints = time(plain);
    drop(plain);
    for (const [part, steps] of Object.entries(contract.parts)) for (const step of Object.keys(steps).slice(part === 'body' ? 2 : 1)) {
      if (part === 'hair' && step === 'strands' || step === 'displaced') continue;
      const human = await build({ [part]: step });
      if (part === 'motion') row.settled = time(human);
      else {
        const now = sum(count(human, 0));
        row.parts[part].push(cost(await gpu() - whole, { draws: now.draws - total.draws, vertices: now.vertices - total.vertices }));
      }
      drop(human);
    }
    log(JSON.stringify(row));
    all.push(row);
  }
  view(1000);
  return { device, loop: loopTime(), rows: all };
}

// Least squares without negative shares, enough for four unknowns.
function share(rows, value) {
  const n = rows[0].length, x = new Array(n).fill(0);
  for (let turn = 0; turn < 4000; turn++) for (let k = 0; k < n; k++) {
    let up = 0, down = 0;
    rows.forEach((row, i) => {
      up += row[k] * (value[i] - row.reduce((sum, v, j) => sum + (j === k ? 0 : v * x[j]), 0));
      down += row[k] ** 2;
    });
    x[k] = down ? Math.max(0, up / down) : 0;
  }
  return x;
}

const tidy = work => Object.fromEntries(Object.entries(work).map(([key, v]) => [key, +v.toFixed(3)]).filter(([, v]) => v));

export function tableOf({ device, loop, rows }) {
  const work = {}, keys = ['draws', 'vertices', 'fill'], per = { cloth: 'cloth', trim: 'trim', hair: 'hair' };
  for (const [part, steps] of Object.entries(contract.parts)) {
    const names = Object.keys(steps);
    if (part === 'motion') continue;
    work[part] = {};
    const first = part === 'body' ? 1 : 0;
    names.forEach((name, at) => {
      if (at < first) return;
      // Offline steps draw what the best live step draws.
      const last = Math.min(at, rows[0].parts[part].length - 1), row = {}, worn = rows.filter(each => !per[part] || each.items[part]);
      const value = (each, key) => (each.parts[part][first][key] ?? 0) + (last > first ? each.parts[part][last][key] : 0);
      for (const key of keys) row[key] = worn.reduce((sum, each) => sum + value(each, key), 0) / worn.reduce((sum, each) => sum + (per[part] ? each.items[part] : 1), 0);
      work[part][name] = per[part] ? { per: { [part]: tidy(row) } } : tidy(row);
    });
  }
  const light = mean(rows.map(row => row.light.fill / row.whole.fill)), one = key => mean(rows.map(row => row.light[key]));
  work.body = { coarse: tidy({ draws: one('draws'), vertices: one('vertices'), fill: work.body.full.fill * light }), ...work.body };
  const items = rows.map(({ items }) => [1, items.cloth, items.trim, items.hair]), fit = values => share(items, values);
  const motion = values => { const [hook, cloth, trim, hair] = fit(values); return { hook: +hook.toFixed(2), per: { cloth: tidy({ hook: cloth }), trim: tidy({ hook: trim }), hair: tidy({ hook: hair }) } }; };
  work.motion = { joints: motion(rows.map(row => row.joints)), settled: motion(rows.map(row => row.settled)) };
  const { name, ...speeds } = device;
  return { device: { name, ...Object.fromEntries(Object.entries({ ...speeds, hook: 1 }).map(([key, v]) => [key, +v.toPrecision(3)])) }, loop: +loop.toPrecision(3), light: +light.toFixed(2), work };
}
