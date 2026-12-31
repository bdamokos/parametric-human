// Skirts on the floor. Legs that open sideways, fold under or kneel leave the
// lap that seated skirts are solved for, so here the cloth itself is moved: a net
// of the skirt falls over the posed legs on to the floor. Hands sweep it under the
// seat and over the knees, and skin that it leaves is drawn again.
import { BufferAttribute, Vector3 } from 'three';
import { motionPanels, wornLevels } from '../shared/cloth.mjs';
import { runs, upload } from '../shared/upload.mjs';
import { AROUND, ROW, createNet, ease } from './floor-net.mjs';

const { abs, sqrt, min, max, floor, ceil, PI } = Math;
const clamp = (x, a, b) => x < a ? a : x > b ? b : x;

// Where the net starts below the waist.
const TOP = .066;
// How much of a bend a skirt gives back each time, down and round.
const BEND = (globalThis.process?.env?.SKIRTBEND ?? '.04/.15').split('/').map(Number);
// The pull of the hands that arrange the skirt, in m/s².
const SWEEP = 14;

// `body` are the limbs that every net lies on. The waist may be `covered` by a coat.
export function createFloorSkirt(human, body, floorY, covered) {
  const { skeleton } = human, worn = wornLevels.get(skeleton), panels = motionPanels(human).filter(({ kind, mesh }) => kind === 'skirt' && mesh.isSkinnedMesh);
  if (!panels.length || !worn) return null;
  const levelOf = ({ mesh }) => human.lod.findIndex(list => list.includes(mesh)), { fit, flare = 0, whole } = (panels.find(p => levelOf(p) === 0) ?? panels[0]).data, narrow = whole ? 0 : 1 - ease(flare, .02, .09);
  // Round and down the threads hardly stretch, and down the skirt they do not
  // bunch, so what is too long falls into folds. The bias gives, and two nodes
  // away the cloth only resists being creased.
  function threads({ rows, held, rest, rough }) {
    // How much cloth the folds and pleats hold.
    const spare = Float32Array.from(rough, r => 1.14 + .12 * narrow + min(.42, 24 * max(0, r - .003)));
    // Crossed legs need this much hem. A wide skirt that has a little less gets it, and
    // so does a robe from the knees down, which is cut to sit on the floor in.
    let round = 0;
    for (let k = rows * AROUND, i = 0; i < AROUND; i++) { const a = 3 * (k + i), b = 3 * (k + (i + 1) % AROUND); round += sqrt((rest[a] - rest[b]) ** 2 + (rest[a + 1] - rest[b + 1]) ** 2 + (rest[a + 2] - rest[b + 2]) ** 2); }
    const need = min(whole ? 2 : 1.4, (.18 + 2.2 * (fit.thigh + fit.shin) + 14 * max(0, fit.leg - .176)) / round) * (1 - narrow);
    for (let k = 0; k < spare.length; k++) spare[k] = max(spare[k], 1 + (need - 1) * ease(floor(k / AROUND) / rows, .1, whole ? .4 : .9));
    return (k, j, i, thread) => {
      if (j >= held) {
        thread(0, 0, 1, 0, (spare[k] + spare[j * AROUND + (i + 1) % AROUND]) / 2, .9, .95, .12);
        thread(0, 0, 2, 0, 9, .35, 0, .12);
      }
      thread(0, 0, 1, 1, 1.05, .8, .25, .06); thread(1, 0, 0, 1, 1.05, .8, .25, .06);
      thread(0, 0, 0, 1, 1, .985, .95, .9);
      thread(0, 0, 0, 2, 9, .35, 0, .20 - .08 * narrow);
    };
  }
  const net = createNet(human, body, floorY, { panels: panels.map(({ mesh, data: { cloth } }) => ({ mesh, level: levelOf({ mesh }), cloth, belt: fit.belt, centre: fit.hip.z })),
    top: TOP, length: fit.length, sewn: fit.yoke - .015, own: [TOP, max(TOP + .03, fit.yoke - .012)], lets: true, lifts: !covered, threads, bend: BEND });
  const { p, rows, count, sewn, size, nodes, posed } = net;

  // Who sits down on the floor sweeps the back of the skirt under the seat. The
  // hem is then free to come forward, and is drawn over the knees.
  const shins = body.rods.filter(({ from }) => from.startsWith('calf'));
  let tall = 0;
  function sweep(dt) {
    const { here } = body.rods[0], [x, , z, wide, ex, , ez] = here, mx = x + wide * ex / 2, mz = z + wide * ez / 2, high = (here[1] + wide * here[5] / 2 - (body.seat?.ground(mx, mz, floorY) ?? floorY)) / tall;
    const seat = 1 - ease(high, .2, .4), lap = 1 - ease(high, .36, .56), r = sqrt(ex * ex + ez * ez) || 1, fx = -ez / r, fz = ex / r;
    if (!lap) return;
    // Each thread of the front goes towards its place between the knees. A little
    // past them the hem hangs by itself.
    for (let i = 0; i < AROUND; i++) {
      const u = clamp(.5 - .75 * Math.sin(2 * PI * i / AROUND), 0, 1), [l, r] = shins, X = l.here[0] * u + r.here[0] * (1 - u) - mx, Z = l.here[2] * u + r.here[2] * (1 - u) - mz, far = sqrt(X * X + Z * Z) + 1e-6;
      way[3 * i] = X / far; way[3 * i + 1] = Z / far; way[3 * i + 2] = far + .09; peak[i] = l.here[1] * u + r.here[1] * (1 - u) + .09;
    }
    for (let n = sewn; n < count; n++) {
      const k = 3 * n, i = n % AROUND, x = p[k] - mx, z = p[k + 2] - mz, front = -cosine[i];
      const back = seat * min(1, max(0, 8 * (.12 - x * fx - z * fz))) * min(1, max(0, 20 * (here[1] - .03 - p[k + 1])));
      const over = front < 0 ? 0 : lap * min(1, 3 * front) * min(1, max(0, 12 * (way[3 * i + 2] - x * way[3 * i] - z * way[3 * i + 1]))) * (n / count) ** 2;
      const pull = SWEEP * max(back, over) * dt * dt;
      if (back > over) { p[k] += pull * fx; p[k + 2] += pull * fz; }
      else {
        p[k] += pull * way[3 * i]; p[k + 2] += pull * way[3 * i + 1];
        // Over a knee that is higher than the hips, not into the thigh.
        p[k + 1] += 1.3 * pull * clamp(8 * (peak[i] - p[k + 1]), 0, 1) * ease(peak[i] - here[1], .1, .2);
      }
    }
  }
  const way = new Float32Array(3 * AROUND), peak = new Float32Array(AROUND);
  const cosine = Float32Array.from({ length: AROUND }, (_, i) => Math.cos(2 * PI * i / AROUND));

  // Skin that the skirt hides as it is cut and may have to show now: thighs and
  // shins, down to the shoes. What lies under other clothes stays hidden.
  const skins = human.lod.map(list => {
    const mesh = list.find(m => m.isSkinnedMesh && m.material.name === 'Human_skin'), { fullIndex, fullPosition } = mesh?.geometry.userData ?? {};
    if (!fullIndex) return null;
    let shoes = -Infinity;
    for (const m of list) if (m.material.name === 'Garment_feet') { const { position } = m.geometry.attributes; for (let i = 0; i < position.count; i++) shoes = max(shoes, position.getY(i)); }
    return { mesh, shoes, fullIndex, fullPosition };
  });
  // Which of the points that the snapshots know about goes with a vertex. The
  // simple mesh asks the nearest one of the full mesh.
  function placed({ count }) {
    const places = new Int32Array(count).fill(-1);
    body.bared.forEach((id, m) => { places[id] = m; });
    return places;
  }
  function nearest(position) {
    const { fullPosition: full } = skins[0], places = new Int32Array(position.count).fill(-1);
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
      if (y > fit.belt) continue;
      let least = .0009;
      body.bared.forEach((id, m) => { const d = (full.getX(id) - x) ** 2 + (full.getY(id) - y) ** 2 + (full.getZ(id) - z) ** 2; if (d < least) { least = d; places[i] = m; } });
    }
    return places;
  }
  function readSkins() {
    for (const [level, skin] of skins.entries()) {
      if (!skin || skin.faces) continue;
      const { mesh: { geometry }, shoes, fullIndex, fullPosition } = skin, { position } = geometry.attributes, places = level ? nearest(fullPosition) : placed(fullPosition);
      const mine = i => places[i] >= 0 && fullPosition.getY(i) > shoes + .004 && fullPosition.getY(i) < fit.belt - fit.rise + .1;
      const faces = [], others = [], source = geometry.index.array, drawn = new Set();
      const key = (list, k) => list[k] + ',' + list[k + 1] + ',' + list[k + 2];
      for (let k = 0; k < source.length; k += 3) (mine(source[k]) && mine(source[k + 1]) && mine(source[k + 2]) ? [] : others).push(source[k], source[k + 1], source[k + 2]);
      for (let k = 0; k < others.length; k += 3) drawn.add(key(others, k));
      for (let k = 0; k < fullIndex.count; k += 3) {
        const face = [fullIndex.getX(k), fullIndex.getX(k + 1), fullIndex.getX(k + 2)];
        if (face.every(mine) && !drawn.has(key(face, 0))) faces.push(...face);
      }
      // Where the skin was cut it was also drawn in under the hem, and thighs go in
      // under the cloth.
      const inset = [...new Set(faces)].filter(i => body.top[places[i]] || [0, 1, 2].some(a => abs(position.array[3 * i + a] - fullPosition.array[3 * i + a]) > 1e-5));
      Object.assign(skin, { faces: Uint32Array.from(faces), others: Uint32Array.from(others), places, inset, spans: runs(inset, 64), at: new Float32Array(3 * inset.length), last: null });
    }
  }
  function bare(skin, marks) {
    const { mesh: { geometry }, faces, others, places, inset, spans, at } = skin, { attributes: { position, normal }, userData: { fullPosition } } = geometry;
    bared.push({ skin, index: geometry.index });
    inset.forEach((i, n) => {
      for (let a = 0; a < 3; a++) {
        at[3 * n + a] = position.array[3 * i + a];
        position.array[3 * i + a] = fullPosition.array[3 * i + a] - deep[places[i]] * normal.getComponent(i, a);
      }
    });
    if (inset.length) upload(position, spans);
    if (!skin.last || marks.some((m, k) => m !== skin.marks[k])) {
      const shown = new Uint32Array(others.length + faces.length);
      let n = others.length;
      shown.set(others);
      for (let k = 0; k < faces.length; k += 3) if (!(marks[places[faces[k]]] && marks[places[faces[k + 1]]] && marks[places[faces[k + 2]]])) { shown[n++] = faces[k]; shown[n++] = faces[k + 1]; shown[n++] = faces[k + 2]; }
      skin.last = new BufferAttribute(shown.slice(0, n), 1);
      skin.marks = marks.slice();
    }
    geometry.setIndex(skin.last);
  }

  // How deep a point of a thigh has to go in, against the way it faces, to be under
  // the upper part of the skirt as the net lies now. Over the seat that part is cut
  // close, and its pleats reach further in than the skin.
  const upper = min(count, AROUND * ceil(.24 / ROW)), snug = Float32Array.from({ length: rows + 1 }, (_, j) => .03 * (1 - ease(TOP + j * net.high, .17, .24)));
  function outside(x, y, z, ax, ay, az) {
    const { out } = posed;
    let deep = 0;
    for (let n = 0; n < upper; n++) {
      const dx = p[3 * n] - x, dy = p[3 * n + 1] - y, dz = p[3 * n + 2] - z, r = dx * dx + dy * dy + dz * dz;
      if (r > .0144) continue;
      const t = dx * ax + dy * ay + dz * az, need = .008 + snug[floor(n / AROUND)] - t, o = posed.of(n);
      // Only cloth that faces the same way lies over it.
      if (need > deep && r - t * t < .0049 && (n < AROUND || out[o] * ax + out[o + 1] * ay + out[o + 2] * az > .1)) deep = need;
    }
    return deep;
  }

  const bared = [], marks = new Uint8Array(body.bared.length), deep = new Float32Array(marks.length);
  return {
    ...net,
    begin() {
      tall = body.rods.reduce((sum, { leg, is }) => leg ? sum + is[3] / 2 : sum, 0);
      worn.quietly(readSkins);
      net.begin();
    },
    step: (dt, u, first) => net.step(dt, u, first, sweep),
    take(frame) {
      const shot = net.take(frame, 2 * marks.length);
      posed.fit(p);
      body.cover(p, 3 * AROUND * (rows - 2), shot, size, outside);
      return shot;
    },
    // A snapshot between two others. Only what is hidden in both stays hidden.
    mix: (a, b, by) => a.map((v, k) => k < size || k >= size + marks.length ? v + (b[k] - v) * by : min(v, b[k])),
    wear(level, a, b, u) {
      net.wear(level);
      // Between two moments only what the cloth hides in both of them is hidden.
      for (let k = 0; k < marks.length; k++) marks[k] = min(a[size + k], b[size + k]) > .5 ? 1 : 0;
      for (let k = 0, o = size + marks.length; k < marks.length; k++) deep[k] = a[o + k] + (b[o + k] - a[o + k]) * u;
      if (skins[level]?.faces) bare(skins[level], marks);
    },
    undo() {
      net.undo();
      for (const { skin: { mesh: { geometry }, inset, spans, at }, index } of bared.splice(0)) {
        const { position } = geometry.attributes;
        inset.forEach((i, n) => { for (let a = 0; a < 3; a++) position.array[3 * i + a] = at[3 * n + a]; });
        if (inset.length) upload(position, spans);
        geometry.setIndex(index);
      }
    },
  };
}
