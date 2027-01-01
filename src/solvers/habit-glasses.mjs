// Glasses off and on with one hand. Thumb and index finger take the temple just
// behind its hinge, one below and one above. The glasses then go forward along
// their temples, the back lifted so far that the ends come free of the ears, and
// down in front of the chest. On again is the same way back.
import { Quaternion } from 'three';
import { found, nearest } from '../shared/worn-surface.mjs';
import { clamp, DEG, ease, vec } from './habit-body.mjs';
import { poseInSteps } from '../shared/pose-grid.mjs';
import { carried, pinching, pointsOf, takingHold } from './habit-carry.mjs';
import { planningTake } from './habit-take.mjs';

// The glasses move this much further once their ends are past the face, in metres.
const BEYOND = .03, FLEX = .009;
const STEPS = 14, SLIDE = .5;
const smooth = x => { const t = clamp(x); return t * t * (3 - 2 * t); };
const few = (points, count) => { const step = Math.max(1, Math.floor(points.length / count)); return points.filter((_, i) => i % step === 0); };

export function* findingGlasses(human, touch) {
  const { held } = yield* touch.resolving(touch.anchor('glasses', 'r'), 'r');
  const all = [];
  human.root.traverse(o => { if (o.isMesh && o.parent === held.mesh.parent && o.material.name.startsWith(held.name)) all.push(o); });
  if (all.some(mesh => mesh.parent.children.some(({ material }) => material?.name.startsWith('Accessory_glasses_chain')))) throw new RangeError('Glasses on a chain stay on. Take off `glasses_chain` first');
  return all;
}

// Thumb and index finger on the temple behind its hinge, on the side of the hand.
export function* holdingTemple(human, side, worn, parts) {
  const s = side === 'l' ? 1 : -1, front = Math.max(...worn.map(p => p.z)), wide = Math.max(...worn.map(p => s * p.x));
  const at = front - .034, slice = worn.filter(p => Math.abs(p.z - at) < .009 && s * p.x > .8 * wide), range = key => [Math.min, Math.max].map(f => f(...slice.map(p => p[key])));
  const [low, high] = range('y'), [inner, outer] = range('x'), point = vec((inner + outer) / 2, (low + high) / 2, at), pinch = yield* pinching(human, side, high - low - .0004), ways = [];
  for (let tilt = -24; tilt <= 72; tilt += 12) for (let turn = -72; turn <= 36; turn += 12) {
    const across = vec(s * Math.sin(tilt * DEG), Math.cos(tilt * DEG), 0), ahead = vec(-s, 0, 0).addScaledVector(across, s * across.x).normalize().applyAxisAngle(across, s * turn * DEG);
    ways.push({ across, ahead, cost: ((tilt - 20) / 35) ** 2 + ((turn + 10) / 45) ** 2 });
  }
  return { point, pinch, taken: yield* takingHold(human, { side, frame: 'head', point, pinch, ways, parts }) };
}

// Where the glasses are after a share of the way: forward by `z`, up by `y`, and
// turned about their bridge so that the ends rise by an angle.
// First the ends rise behind the ears, then all goes forward.
export function* findingWayOff(worn, parts, bridge) {
  const skin = parts.filter(part => part.kind === 'skin'), front = bridge.z, back = Math.min(...worn.map(p => p.z)), ends = few(worn.filter(p => p.z < front - .02), 260);
  const spread = p => Math.sign(p.x) * clamp((front - .02 - p.z) / (front - .02 - back)) ** 2;
  // The temples give outwards while their ends pass the ears and the head, which
  // widens above them. Metres at the ends.
  const opened = z => FLEX * smooth(z / .006) * (1 - smooth((z - .075) / .03));
  const nose = Math.max(...skin.flatMap(part => Array.from(part.vertices, i => part.points[3 * i + 2])));
  const far = nose - back - .02, p = vec(), turned = vec(1, 0, 0);
  // Each point starts from the face it was nearest to one step before.
  const last = skin.map(() => new Int32Array(ends.length).fill(-1));
  const inside = (z, y, pitch) => {
    let sum = 0, most = 0;
    for (const [i, q] of ends.entries()) {
      p.copy(q).sub(bridge).applyAxisAngle(turned, pitch).add(bridge);
      p.x += opened(z) * spread(q); p.y += y; p.z += z;
      for (const [k, part] of skin.entries()) {
        if (!nearest(part, p.x, p.y, p.z, .012, last[k][i])) continue;
        last[k][i] = found.face;
        if (found.gap < 0) { sum -= found.gap; most = Math.max(most, -found.gap); }
      }
    }
    return { sum, most };
  };
  const choices = [0, .004, .008, .012, .016].flatMap(y => [0, 2, 4, 6, 8, 10, 12, 14, 16].map(a => ({ y, pitch: a * DEG })));
  let routes = [{ list: [{ z: 0, y: 0, pitch: 0, ...inside(0, 0, 0) }], cost: 0 }];
  for (let k = 1; k <= STEPS; k++) {
    const z = far * (k / STEPS) ** 1.6, next = [];
    for (const { y, pitch } of choices) {
      yield;
      const { sum, most } = inside(z, y, pitch), own = 60 * sum + (most / .0006) ** 2 + .2 * (y / .012) ** 2 + .2 * (pitch / DEG / 9) ** 2;
      next.push(routes.reduce((best, way) => {
        const last = way.list.at(-1), cost = way.cost + own + ((y - last.y) / .008) ** 2 + ((pitch - last.pitch) / DEG / 5) ** 2;
        return !best || cost < best.cost ? { cost, way, at: { z, y, pitch, sum, most } } : best;
      }, null));
    }
    routes = next.map(({ cost, way, at }) => ({ cost, list: [...way.list, at] }));
  }
  const stations = routes.reduce((a, b) => b.cost < a.cost ? b : a).list;
  const pace = STEPS * (far - stations[STEPS - 1].z);
  const along = share => {
    const x = clamp(share) * STEPS, i = Math.min(STEPS - 1, Math.floor(x)), t = x - i, at = k => k > STEPS ? { ...stations[STEPS], z: far + pace / STEPS } : stations[Math.max(0, k)], [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    return Object.fromEntries(['z', 'y', 'pitch'].map(key => {
      const m = .5 * (c[key] - a[key]), n = .5 * (d[key] - b[key]), rise = c[key] - b[key];
      return [key, b[key] + t * (m + t * (3 * rise - 2 * m - n + t * (m + n - 2 * rise)))];
    }));
  };
  const moved = share => {
    const { z, y, pitch } = along(share), turn = new Quaternion().setFromAxisAngle(turned, pitch), over = Math.max(0, share - 1) * pace;
    return { turn, shift: bridge.clone().sub(bridge.clone().applyQuaternion(turn)).add(vec(0, y, z + over)) };
  };
  return { moved, stations, spread, opened, along, pace };
}

// In short steps, which leave the figure in any pose.
export function* planningGlasses(scene, { off, hand, start, reach = .8, hold = true, leave = .8 }) {
  const { human, touch, under } = scene, side = hand[0], s = side === 'l' ? 1 : -1;
  yield* poseInSteps(human, under(start));
  yield;
  const thing = carried(human, yield* findingGlasses(human, touch)), shown = thing.meshes.filter(mesh => human.lod[0].includes(mesh));
  thing.wear();
  const nod = { pitch: 5, tilt: 3, lean: 1, eyes: 0 };
  const posed = under(start + (off ? reach : 0));
  yield* poseInSteps(human, { ...posed, joints: { ...posed.joints, head: { ...posed.joints?.head, pitch: (posed.joints?.head?.pitch ?? 0) + nod.pitch } } });

  const worn = pointsOf(human, shown, 'head'), { parts } = yield* touch.resolving(touch.anchor('temple', side), side), { point, taken } = yield* holdingTemple(human, side, worn, parts);
  const { moved, stations, spread, opened, along, pace } = yield* findingWayOff(worn, parts, vec(0, point.y, Math.max(...worn.map(p => p.z))));

  // The lids half close as the frame goes past the eyes.
  const flex = shown.map(mesh => {
    const { attributes: { position: { count } }, userData } = mesh.geometry, ids = [], offsets = [];
    pointsOf(human, [mesh], 'head').forEach((p, i) => { const x = spread(p); if (x) { ids.push(i); offsets.push(x, 0, 0); } });
    return { mesh: human.lod[0].indexOf(mesh), count, source: userData.sourceVertexCount ?? count, plain: true, ids, offsets };
  }).filter(({ ids }) => ids.length);
  const soft = (u, entry) => {
    const shut = .75 * (ease(u, -.06, .08) - ease(u, .2, .42)), open = opened(along(ease(u, 0, SLIDE) * (1 + BEYOND / pace)).z), out = { ...entry };
    if (shut > 0) out.morphs = { ...entry.morphs, blink: Math.max(entry.morphs?.blink ?? 0, shut) };
    if (open > 0) out.hands = { ...entry.hands, temples: { frame: 'head', weight: 1, dent: [{ parts: flex, share: open }] } };
    return out;
  };
  const plan = yield* planningTake(scene, { off, hand, start, reach, hold, leave, slide: SLIDE, carry: .75, beyond: BEYOND / pace, taken, path: moved, thing, shown, nod, way: [s * .8, -.1, .6], soft });
  return { ...plan, marks: { ...plan.marks, stations } };
}
