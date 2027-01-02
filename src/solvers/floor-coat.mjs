// Coats, jackets and shirts on the floor. Tails that reach the thighs are nets of
// their own, which open at their vents and fall over the legs and over what is
// worn below them. A short one follows the hips, and where a thigh comes through
// it the cloth moves out the way it hangs, and takes the cloth round it along.
import { Matrix3, Vector3 } from 'three';
import { asCut, motionPanels, wornLevels } from '../shared/cloth.mjs';
import { BETWEEN, CAUGHT, OFF, ease } from '../shared/cloth-net.mjs';
import { makingNet } from './floor-net.mjs';

const { atan2 } = Math;
// Tails longer than this are nets, which start so far below the waist and are sewn
// to it down to here, in metres. An open front is measured in steps of the last.
const LONG = .17, TOP = .03, SEWN = .05, EDGE = .02;
// How much of a bend wool gives back each time, down and round.
const BEND = [.8, .2];
// Metres between trousers and coat, how far cloth is moved at most, and how near
// its neighbours are on the hanger. How often it is evened out in each round.
const ROOM = .007, FAR = .13, NEAR = .016, PASSES = [10, 4, 2, 1];

const tailsOf = human => wornLevels.get(human.skeleton) ? motionPanels(human).filter(({ kind, mesh }) => kind === 'tails' && mesh.isSkinnedMesh) : [];
// What is worn on top of what.
const ORDER = ['Garment_top', 'Garment_outerwear'], orderOf = ({ mesh }) => ORDER.indexOf(mesh.material.name);

// Every stitch of a tail by its angle from the front and its depth below the waist.
// A coat that hangs open goes round from one of its edges to the other, by `turn`.
const angleOf = ({ side, face }) => atan2(side, face / (1 + .4 * side * side));
function clothOf({ mesh, data: { stitches, sides, laps, belt, centre } }, turn) {
  const p = asCut(mesh) ?? mesh.geometry.attributes.position.array, shown = turn && new Set(mesh.geometry.index.array), angles = new Map(stitches.map(stitch => [stitch.i, angleOf(stitch)])), cloth = [];
  for (let id = 0; id < p.length / 3; id++) {
    const x = p[3 * id], d = belt - p[3 * id + 1], z = p[3 * id + 2] - centre;
    if (d > .8 * TOP && !(turn && !shown.has(id))) cloth.push({ id, a: turn?.(x, d, z) ?? angles.get(id) ?? atan2(x, z), d, x, z, front: turn ? sideOf(x) : sides[id] ?? 0, lap: laps[id] });
  }
  return cloth;
}
const sideOf = x => x < 0 ? -1 : 1;

// How far round from the edge of an open front a point is, on its own side, as an
// angle: 0 at the edges, PI at the back.
function roundFrom({ mesh, data: { belt, centre, length } }) {
  const p = asCut(mesh) ?? mesh.geometry.attributes.position.array, count = Math.ceil(length / EDGE), edges = [-1, 1].map(() => Array(count + 1).fill(Infinity));
  for (const id of mesh.geometry.index.array) {
    const x = p[3 * id], z = p[3 * id + 2] - centre, own = edges[x < 0 ? 0 : 1], row = Math.round((belt - p[3 * id + 1]) / EDGE);
    if (z > 0 && row >= 0 && row <= count) own[row] = Math.min(own[row], Math.abs(atan2(x, z)));
  }
  // A row without a stitch in it has the edge of the one above.
  for (const own of edges) own.forEach((a, n) => { if (a === Infinity) own[n] = n ? own[n - 1] : own.find(Number.isFinite); });
  return (x, d, z) => {
    const own = edges[x < 0 ? 0 : 1], v = Math.min(count, Math.max(0, d / EDGE)), n = Math.min(count - 1, Math.floor(v)), edge = own[n] + (own[n + 1] - own[n]) * (v - n);
    return sideOf(x) * Math.PI * Math.max(0, Math.abs(atan2(x, z)) - edge) / (Math.PI - edge);
  };
}

// Wool is stiffer than a skirt, and does not hold together below a vent.
const threads = ({ rows, held }) => (k, j, i, thread) => {
  if (j >= held) {
    thread(0, 0, 1, 0, 1.04 + .14 * j / rows, .92, .95, .2);
    thread(0, 0, 2, 0, 9, .8, 0, .3);
  }
  thread(0, 0, 1, 1, 1.05, .85, .3, .1); thread(1, 0, 0, 1, 1.05, .85, .3, .1);
  thread(0, 0, 0, 1, 1, .985, .95, .9);
  thread(0, 0, 0, 2, 9, .85, 0, .5);
  thread(0, 0, 0, 3, 9, .75, 0, .3);
};

// The vents of a tail. An open front is one from top to bottom, and the others are
// where it has taken their lips, and begin right above those.
function ventsOf({ mesh, data: { vents, stitches, laps, belt, centre } }, turn) {
  if (!turn) return vents;
  const p = asCut(mesh) ?? mesh.geometry.attributes.position.array, down = ({ i }) => belt - p[3 * i + 1];
  return [{ a: 0, start: 0 }, ...vents.filter(({ a }) => a).map(({ a }) => {
    const lips = stitches.filter(stitch => laps[stitch.i] && Math.cos(angleOf(stitch) - a) > .995);
    return { a: Math.abs(a) > 3 ? a : lips.reduce((sum, lip) => sum + turn(p[3 * lip.i], down(lip), p[3 * lip.i + 2] - centre), 0) / lips.length, start: Math.min(...lips.map(down)) - .007 };
  })];
}

// The meshes that tails are sewn to: they have stitches in the same places.
function seamsOf(human, panels) {
  return panels.flatMap(({ mesh, data: { level } }) => {
    const spots = m => { const p = asCut(m) ?? m.geometry.attributes.position.array; return Array.from({ length: p.length / 3 }, (_, n) => [0, 1, 2].map(a => Math.round(p[3 * n + a] * 2000)).join()); }, own = new Set(spots(mesh));
    return human.lod[level].filter(m => m !== mesh && m.isSkinnedMesh && m.material.name === mesh.material.name && spots(m).some(k => own.has(k))).map(mesh => ({ mesh, level }));
  });
}

// The nets of all long tails, each on those before it, the first on `below`.
export function* makingFloorCoats(human, body, floorY, below) {
  const nets = [], long = tailsOf(human).filter(({ data }) => data.length > LONG), worn = wornLevels.get(human.skeleton);
  for (const order of [...new Set(long.map(orderOf))].sort((a, b) => a - b)) {
    const panels = long.filter(p => orderOf(p) === order), main = panels.find(p => p.data.level === 0) ?? panels[0], turn = main.data.open && worn.quietly(() => roundFrom(main));
    yield;
    const sewnOn = worn.quietly(() => seamsOf(human, panels));
    yield;
    nets.push(yield* makingNet(human, body, floorY, { panels: worn.quietly(() => panels.map(p => ({ mesh: p.mesh, level: p.data.level, cloth: clothOf(p, turn), belt: p.data.belt, centre: p.data.centre }))),
      sewnOn, top: TOP, sewn: SEWN, own: [TOP, .06], turned: turn, open: Boolean(turn), vents: worn.quietly(() => ventsOf(main, turn)), sideOf: ({ front, lap }, vent) => vent.a ? lap : front, below: [...below, ...nets], threads, bend: BEND }));
  }
  return nets;
}

// The stitches round each stitch on the hanger, through both sides of the cloth.
function neighbours(rest) {
  const cells = new Map(), count = rest.length / 3, key = (x, y, z) => x + ',' + y + ',' + z, cell = n => [0, 1, 2].map(a => Math.floor(rest[3 * n + a] / NEAR));
  for (let n = 0; n < count; n++) { const k = key(...cell(n)); cells.get(k)?.push(n) ?? cells.set(k, [n]); }
  const start = new Uint32Array(count + 1), found = [];
  for (let n = 0; n < count; n++) {
    const [x, y, z] = cell(n);
    for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (let k = -1; k < 2; k++) for (const m of cells.get(key(x + i, y + j, z + k)) ?? [])
      if ((rest[3 * m] - rest[3 * n]) ** 2 + (rest[3 * m + 1] - rest[3 * n + 1]) ** 2 + (rest[3 * m + 2] - rest[3 * n + 2]) ** 2 < NEAR * NEAR) found.push(m);
    start[n + 1] = found.length;
  }
  return { start, found: Uint32Array.from(found) };
}

// Short tails over the `legs` as they are drawn, and over the net `below` them.
export function createShortTails(human, legs, skinOf, below = null) {
  const panels = tailsOf(human).filter(({ data }) => data.length <= LONG);
  if (!panels.length) return null;
  const p = new Vector3(), way = new Vector3(), near = new Vector3(), axis = new Vector3(), dir = new Vector3(), up = new Vector3(), turn = new Matrix3(), [hips, chest] = ['pelvis', 'spine_02'].map(name => human.skeleton.getBoneByName(name));
  const coats = panels.map(({ mesh, data: { belt, centre } }) => {
    // Nothing else lays the front of a shirt under a coat on the lap.
    const lap = mesh.material.name === ORDER[0] && human.lod.some(level => level.includes(mesh) && level.some(m => m.material.name === ORDER[1])), front = (x, z) => lap ? 1 - ease(Math.abs(atan2(x, z)), 1.1, 1.9) : 0;
    const rest = Float32Array.from(asCut(mesh) ?? mesh.geometry.attributes.position.array), count = rest.length / 3;
    return { mesh, count, rest, home: below && homesOf(rest, centre), round: neighbours(rest), front: Float32Array.from({ length: count }, (_, n) => front(rest[3 * n], rest[3 * n + 2] - centre)), out: Float32Array.from(rest, (v, i) => i % 3 === 1 ? 0 : i % 3 ? v - centre : v),
      loose: Float32Array.from({ length: count }, (_, n) => ease(belt - rest[3 * n + 1], .02, .10)), ids: Array.from({ length: count }, (_, n) => n), now: new Float32Array(3 * count), add: new Float32Array(3 * count), move: new Float32Array(3 * count), next: new Float32Array(3 * count) };
  });
  // Which node of the net each stitch is nearest to on the hanger.
  function homesOf(at, centre) {
    const { rest, belt, count } = below;
    return Int32Array.from({ length: at.length / 3 }, (_, n) => {
      let best = 0, least = Infinity;
      for (let m = 0; m < count; m++) {
        const r = (rest[3 * m] - at[3 * n]) ** 2 + (rest[3 * m + 1] - at[3 * n + 1] + belt) ** 2 + (rest[3 * m + 2] - at[3 * n + 2] + centre) ** 2;
        if (r < least) { least = r; best = m; }
      }
      return best;
    });
  }
  // How a point gets out of the net, on the side of it where the cloth hangs.
  const point = [0, 0, 0];
  function off(home) {
    const { nodes, posed } = below;
    p.toArray(point);
    const m = below.seek(below, nodes, 4, p.x, p.y, p.z, home, true), [x, y, z, nx, ny, nz] = posed.near(posed.of(m), point);
    near.set(p.x - x, p.y - y, p.z - z);
    dir.set(nx, ny, nz);
    const out = near.dot(dir), by = BETWEEN + below.standsOut(m) - out;
    // The lap is always under the coat, also of somebody who leans so far that it hangs towards that.
    return by > 0 && out > -CAUGHT && near.lengthSq() - out * out < OFF * OFF ? by * ease(Math.max(dir.dot(way), dir.y - .3), -.05, .1) : 0;
  }
  // How a point gets out of this leg: across it, the way the cloth hangs, or
  // straight out where that is along the leg.
  function through({ is, now }, out) {
    const t = Math.min(is[3], Math.max(0, (p.x - is[0]) * is[4] + (p.y - is[1]) * is[5] + (p.z - is[2]) * is[6]));
    near.set(p.x - is[0] - t * is[4], p.y - is[1] - t * is[5], p.z - is[2] - t * is[6]);
    const radius = legs.skin(is, now, p) + ROOM, inside = radius * radius - near.lengthSq();
    if (inside <= 0) return 0;
    axis.set(is[4], is[5], is[6]);
    dir.copy(way).addScaledVector(axis, -way.dot(axis)).addScaledVector(near, out / radius).normalize();
    const along = dir.dot(near);
    return Math.sqrt(along * along + inside) - along;
  }
  return {
    // Calls `put` with every stitch of a coat of this level that has to move, and how.
    lay(level, put) {
      const worn = coats.filter(({ mesh }) => human.lod[level].includes(mesh));
      if (!worn.length) return;
      // On straight legs a coat hangs as it does in any other pose.
      const bent = 1 - ease(Math.min(...legs.rods.filter(rod => rod.leg).map(({ is }) => -is[5])), .92, .985);
      if (!bent) return;
      for (const { mesh, count, home, round, front, out, loose, now, move, add, next, ids } of worn) {
        up.setFromMatrixPosition(chest.matrixWorld).sub(p.setFromMatrixPosition(hips.matrixWorld)).normalize();
        for (const n of ids) {
          mesh.getVertexPosition(n, p).applyMatrix4(mesh.matrixWorld).toArray(now, 3 * n);
          way.fromArray(out, 3 * n).applyMatrix3(turn.copy(skinOf(mesh, n))).normalize().lerp(up, front[n]).toArray(next, 3 * n);
        }
        const ways = next.slice();
        move.fill(0);
        // First in broad folds, then what of a leg still shows.
        // On a net at last each stitch by itself, out of a leg and then out of the net: it
        // lies in small hollows that broad folds pass over.
        (below ? [...PASSES, 1, 0, 0] : PASSES).forEach((passes, stage) => {
          add.fill(0);
          for (const n of ids) {
            p.set(now[3 * n] + move[3 * n], now[3 * n + 1] + move[3 * n + 1], now[3 * n + 2] + move[3 * n + 2]);
            way.fromArray(ways, 3 * n);
            let most = 0;
            for (const rod of legs.rods) {
              const far = rod.leg ? through(rod, 3 * Math.min(stage, PASSES.length - 1) + .5) : 0;
              if (far > most) dir.multiplyScalar(Math.min(most = far, FAR) * loose[n]).toArray(add, 3 * n);
            }
            const far = below ? off(home[n]) : 0;
            if (far > most) dir.multiplyScalar(far * (stage < PASSES.length ? loose[n] : Math.min(1, 3 * loose[n]))).toArray(add, 3 * n);
          }
          for (let pass = stage ? 1 : 0; pass <= passes; pass++) spread(!pass);
          for (let k = 0; k < 3 * count; k++) move[k] += add[k];
        });
        for (let k = 0; k < 3 * count; k++) move[k] *= bent;
        // Cloth goes with the cloth beside it, at first with what has to move most.
        function spread(widest) {
          const { start, found } = round;
          for (let n = 0; n < count; n++) {
            const from = start[n], end = start[n + 1];
            let x = 0, y = 0, z = 0, scale = loose[n];
            if (scale) {
              for (let k = from; k < end; k++) { const m = 3 * found[k]; x += add[m]; y += add[m + 1]; z += add[m + 2]; }
              if (widest) {
                let most = 0, sum = 0;
                for (let k = from; k < end; k++) { const m = 3 * found[k], own = add[m] * add[m] + add[m + 1] * add[m + 1] + add[m + 2] * add[m + 2]; sum += Math.sqrt(own); most = Math.max(most, own); }
                scale *= most ? Math.sqrt(most) / Math.max(Math.sqrt(x * x + y * y + z * z), .3 * sum) : 0;
              } else scale /= end - from;
            }
            next[3 * n] = x * scale; next[3 * n + 1] = y * scale; next[3 * n + 2] = z * scale;
          }
          add.set(next);
        }
        put(mesh, ids.filter(n => Math.abs(move[3 * n]) + Math.abs(move[3 * n + 1]) + Math.abs(move[3 * n + 2]) > 1e-5), move);
      }
    },
  };
}
