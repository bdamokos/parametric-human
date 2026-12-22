// Long, loose hair. Each lock leaves the scalp at a parting or a section
// line, drops from the widest part of the head and comes to rest on the
// measured shoulders, back and chest, a little off the skin.
import { CatmullRomCurve3, MathUtils } from 'three';
import { contract } from '../contract.mjs';
import { generator } from '../strands.mjs';
import { cap, carriers, defineStyle, fringeBands, hairlineHeight, lock, meander, restingPositions, temple, v } from './kit.mjs';

const { sin, cos, abs, sqrt, exp, max, min, floor, PI } = Math, { lerp, smoothstep } = MathUtils;
const cell = 40, bodies = new WeakMap();

// The skin and the clothes already on it, from the temples down to the
// waist, in millimetres in the head frame, with the few landmarks that place
// long hair: the top of the head, the half width at the ears and the height of
// the shoulder line.
function measure(figure, fit) {
  if (bodies.has(figure)) return bodies.get(figure);
  const top = fit.centre.y + fit.radii.y, widths = [], a = v(), b = v();
  const key = (x, y, z) => (floor(x / cell) * 512 + floor(y / cell)) * 512 + floor(z / cell);
  let ear = fit.radii.x;
  // One table of vertices with their normals per surface.
  const surfaces = figure.lod[0].filter(mesh => mesh.isSkinnedMesh && (mesh.material.name === contract.asset.materials.skin || mesh.material.name.startsWith('Garment_')));
  const layers = surfaces.map(mesh => {
    const points = restingPositions(figure, mesh), count = points.length / 3, bare = mesh.material.name === contract.asset.materials.skin, cells = new Map();
    const index = (mesh.geometry.userData.fullIndex ?? mesh.geometry.index)?.array ?? Uint32Array.from({ length: count }, (_, i) => i);
    const at = Array.from({ length: count }, (_, i) => v().fromArray(points, 3 * i).sub(fit.origin).multiplyScalar(1000));
    const normals = at.map(() => v(0, 0, 0));
    for (let k = 0; k < index.length; k += 3) {
      const corners = [index[k], index[k + 1], index[k + 2]];
      a.subVectors(at[corners[1]], at[corners[0]]).cross(b.subVectors(at[corners[2]], at[corners[0]]));
      for (const i of corners) normals[i].add(a);
    }
    at.forEach((p, i) => {
      if (p.y > top - 105 || p.y < top - 800 || abs(p.x) > 240) return;
      if (bare && p.y > top - 185) ear = max(ear, abs(p.x));
      if (p.y > top - 100) return;
      const band = floor((top - p.y) / 10), n = normals[i].normalize(), id = key(p.x, p.y, p.z);
      if (bare) widths[band] = max(widths[band] ?? 0, abs(p.x));
      if (!cells.has(id)) cells.set(id, []);
      cells.get(id).push(p.x, p.y, p.z, n.x, n.y, n.z);
    });
    // Fill large faces, or the surface between their corners goes unseen.
    const q = v(), n = v(), spacing = 11;
    for (let k = 0; k < index.length; k += 3) {
      const ids = [index[k], index[k + 1], index[k + 2]], [i, j, l] = ids.map(id => at[id]);
      if (i.y > top - 100 || i.y < top - 800 || abs(i.x) > 240) continue;
      const parts = Math.ceil(max(i.distanceTo(j), j.distanceTo(l), l.distanceTo(i)) / spacing);
      for (let s = 0; s <= parts; s++) for (let t = 0; t <= parts - s; t++) {
        if (max(s, t, parts - s - t) === parts) continue;
        const weights = [s / parts, t / parts, 1 - (s + t) / parts];
        q.set(0, 0, 0);
        n.set(0, 0, 0);
        ids.forEach((id, m) => { q.addScaledVector(at[id], weights[m]); n.addScaledVector(normals[id], weights[m]); });
        n.normalize();
        const cell = key(q.x, q.y, q.z);
        if (!cells.has(cell)) cells.set(cell, []);
        cells.get(cell).push(q.x, q.y, q.z, n.x, n.y, n.z);
      }
    }
    return cells;
  });
  // The neck is the narrowest band under the jaw. The shoulder line is where
  // the trapezius has widened well beyond it.
  let neck = 19;
  for (let band = 19; band < 44; band++) if ((widths[band] ?? Infinity) < (widths[neck] ?? Infinity)) neck = band;
  let line = neck;
  while (line < 60 && !(widths[line] > (widths[neck] ?? 55) + 30)) line++;
  const shoulder = top - 10 * line;

  // Distance from a point to one surface, positive outside. Blend the planes of
  // the nearby vertices. A point beside the edge of a surface lies near its
  // plane but far from its vertices. Far from the skin there is no estimate.
  function from(cells, x, y, z) {
    let sum = 0, total = 0, nearest = cell;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
      const list = cells.get(key(x + i * cell, y + j * cell, z + k * cell));
      if (!list) continue;
      for (let m = 0; m < list.length; m += 6) {
        const dx = x - list[m], dy = y - list[m + 1], dz = z - list[m + 2];
        const d = sqrt(dx * dx + dy * dy + dz * dz);
        if (d >= cell) continue;
        const w = (1 - d / cell) ** 5;
        nearest = min(nearest, d);
        sum += w * (dx * list[m + 3] + dy * list[m + 4] + dz * list[m + 5]);
        total += w;
      }
    }
    if (!total) return Infinity;
    const plane = sum / total, beside = sqrt(max(0, nearest * nearest - plane * plane));
    return plane + max(0, beside - 8);
  }
  // Locks lie close together, so they share the estimates of a grid.
  const grid = 10, known = new Map();
  function node(i, j, k) {
    const id = (i * 512 + j) * 512 + k;
    let d = known.get(id);
    if (d === undefined) known.set(id, d = min(cell, ...layers.map(cells => from(cells, i * grid, j * grid, k * grid))));
    return d;
  }
  function depth(x, y, z) {
    const i = floor(x /= grid), j = floor(y /= grid), k = floor(z /= grid), u = x - i, v = y - j, w = z - k;
    return (1 - w) * ((1 - v) * ((1 - u) * node(i, j, k) + u * node(i + 1, j, k)) + v * ((1 - u) * node(i, j + 1, k) + u * node(i + 1, j + 1, k))) +
      w * ((1 - v) * ((1 - u) * node(i, j, k + 1) + u * node(i + 1, j, k + 1)) + v * ((1 - u) * node(i, j + 1, k + 1) + u * node(i + 1, j + 1, k + 1)));
  }
  // The least move along `push` that leaves `gap` between a point and the
  // skin. March in from well outside, so a point deep in the body is found.
  function clear(p, push, gap) {
    const reach = 176, step = 8;
    let before = cell;
    for (let s = reach; s >= 0; s -= step) {
      const d = depth(p.x + push.x * s, p.y + push.y * s, p.z + push.z * s);
      if (d < gap) return s === reach ? reach : s + step * (gap - d) / (before - d);
      before = d;
    }
    return 0;
  }
  // The way out of the nearest surface, and a point moved out to stand `gap`
  // off it.
  const near = p => depth(p.x, p.y, p.z);
  function normal(p) {
    const e = 4, at = (x, y, z) => depth(p.x + x, p.y + y, p.z + z);
    const n = v(at(e, 0, 0) - at(-e, 0, 0), at(0, e, 0) - at(0, -e, 0), at(0, 0, e) - at(0, 0, -e));
    return n.lengthSq() > 1e-3 ? n.normalize() : null;
  }
  function settle(p, gap) {
    for (let pass = 0; pass < 3; pass++) {
      const d = near(p), n = d < gap && normal(p);
      if (!n) break;
      p.addScaledVector(n, gap - d);
    }
    return p;
  }
  const body = { top, ear, shoulder, clear, near, normal, settle, ride: riding(figure, fit) };
  bodies.set(figure, body);
  return body;
}

// The shares of the carriers in the skin around a point, times `w`, from a
// grid of averages. Hair that hangs free follows the spine.
function riding(figure, fit) {
  const skin = figure.lod[0].find(mesh => mesh.material.name === contract.asset.materials.skin);
  const points = restingPositions(figure, skin), { skinIndex, skinWeight } = skin.geometry.attributes, pitch = 16, reach = 44, n = carriers.length;
  // The arms and shoulder blades slide under the hair.
  const slots = figure.skeleton.bones.map(bone => max(0, carriers.indexOf(bone.name)));
  const nodes = new Map(), key = (i, j, k) => (i * 512 + j) * 512 + k, p = v();
  for (let i = 0; i < points.length / 3; i++) {
    p.fromArray(points, 3 * i).sub(fit.origin).multiplyScalar(1000);
    if (p.y > -60 || p.y < -420 || abs(p.x) > 180) continue;
    const span = Math.ceil(reach / pitch), [a, b, c] = p.toArray().map(x => Math.round(x / pitch));
    for (let x = a - span; x <= a + span; x++) for (let y = b - span; y <= b + span; y++) for (let z = c - span; z <= c + span; z++) {
      const d = Math.hypot(x * pitch - p.x, y * pitch - p.y, z * pitch - p.z);
      if (d >= reach) continue;
      const id = key(x, y, z), node = nodes.get(id) ?? new Float32Array(n + 1), w = (1 - d / reach) ** 3;
      nodes.set(id, node);
      for (let k = 0; k < 4; k++) node[slots[skinIndex.getComponent(i, k)]] += w * skinWeight.getComponent(i, k);
      node[n] += w;
    }
  }
  for (const node of nodes.values()) {
    // A thin edge of the average fades into the spine.
    const total = max(node[n], .02);
    for (let k = 0; k < n; k++) node[k] /= total;
  }
  const shares = new Float32Array(n);
  return (x, y, z, share) => {
    const i = floor(x /= pitch), j = floor(y /= pitch), l = floor(z /= pitch), u = x - i, v = y - j, w = z - l;
    shares.fill(0);
    let carried = 0;
    for (let corner = 0; corner < 8; corner++) {
      const a = corner & 1, b = corner >> 1 & 1, c = corner >> 2, node = nodes.get(key(i + a, j + b, l + c));
      if (!node) continue;
      const part = share * (a ? u : 1 - u) * (b ? v : 1 - v) * (c ? w : 1 - w);
      for (let k = 1; k < n; k++) {
        shares[k] += part * node[k];
        carried += part * node[k];
      }
    }
    shares[0] = share - carried;
    return shares;
  };
}

// Free lengths follow the head at the ear lobes and the upper spine from
// where they come to lie on the shoulders. In front they stay with the head to
// below the jaw, so that a turning jaw carries them along. These heights differ
// between figures, so each build records them before its geometry is skinned.
// Where the hair lies on the body it takes the joints of the skin there.
let lobes = -28, shoulder = -128, chin = -93, ride = null;
function weight(x, y, z) {
  const ahead = smoothstep(z, -20, 45);
  const w = smoothstep(-y, -lerp(lobes, chin + 25, ahead), -lerp(shoulder + 12, shoulder - 38, ahead));
  return w && ride ? ride(x, y, z, w) : w;
}

const direction = (x, z) => v(x, sqrt(max(0, 1 - x * x - z * z)), z);

// The centreline of one lock. On the scalp it runs from `root` to `end`, both
// directions from the centre of the fit, lifted by `lifts` at the root, over
// the head and where it leaves the head. From there it falls as hair does:
// straight down until it meets the body, then along the surface, down the
// front or the back of it as `way` is 1 or -1, and straight again where the
// surface turns away below it. It is as long as a fall to the height `hem`.
// A `tip` instead ends a short lock at that point in front of the face.
function strand(body, fit, { root, end, arch = .1, lifts, hem, way = 1, tip, gap = 12, wave }) {
  let [low, high, leave] = lifts;
  // Only a lock that crosses the ear has to stand off the head to clear it.
  const over = smoothstep(abs(end.x), .88, .97);
  if (over) leave += over * max(0, body.ear + 6 - abs(fit.offset(end, leave).x));
  const points = [];
  for (let i = 0; i <= 6; i++) {
    const f = i / 6, d = root.clone().lerp(end, f);
    d.y += arch * sin(PI * f);
    points.push(fit.offset(d, lerp(low, high, smoothstep(f, 0, .3)) + (leave - high) * smoothstep(f, .4, 1)));
  }
  const from = points[6], hang = [];
  // Beside the face the lock stands clear of the measured cheek and ear.
  const beside = p => {
    if (p.y < body.top - 215) return p;
    const out = v(p.x - fit.centre.x, 0, p.z - fit.centre.z).normalize();
    return p.addScaledVector(out, body.clear(p, out, 9));
  };
  if (tip) {
    const last = tip(from);
    hang.push(beside(from.clone().lerp(last, .5)), beside(last));
  } else {
    // It leaves the head on the course it was combed in, and its weight turns
    // it down over a few centimetres. The hair closes in a little on the neck.
    const step = 7, length = from.y - hem, fall = [from.clone()], course = from.clone().sub(points[5]).normalize(), down = v();
    let landed = false;
    for (let run = 0; run < length; run += step) {
      const p = fall.at(-1);
      down.set(-p.x, 0, fit.centre.z - 20 - p.z).normalize().multiplyScalar(.12 * smoothstep(body.top - 130 - p.y, 0, 60)).setY(-1);
      const next = beside(p.clone().addScaledVector(course.lerp(down, landed ? .6 : .2).normalize(), step));
      if (body.near(next) < gap) {
        const n = body.normal(next), slide = v(0, -1, .55 * way);
        if (n) slide.addScaledVector(n, -slide.dot(n));
        // Its neighbours keep it from sliding off sideways.
        slide.x *= .3;
        next.copy(p).addScaledVector(slide.normalize(), step);
        body.settle(next, gap);
        course.copy(slide);
        landed = true;
      }
      fall.push(next);
    }
    // Hair bends in long curves.
    for (let pass = 0; pass < 6; pass++) {
      for (let j = 1; j < fall.length - 1; j++) fall[j].multiplyScalar(2).add(fall[j - 1]).add(fall[j + 1]).multiplyScalar(.25);
      if (pass % 3 === 2) for (const p of fall.slice(1)) body.settle(beside(p), gap);
    }
    const count = max(2, Math.round(length / 21));
    for (let j = 1; j <= count; j++) hang.push(fall[Math.round(j / count * (fall.length - 1))]);
  }
  const line = [...points, ...hang], curve = new CatmullRomCurve3(line);
  // The way out of the head above the ears, of the surface where the lock
  // lies on the body, and away from the axis of the body where it hangs free.
  const outward = line.map(p => {
    const head = p.clone().sub(fit.centre).setY(max(0, p.y - fit.centre.y)).normalize();
    const free = v(p.x, 0, p.z - fit.centre.z + 20 * way).normalize(), n = body.normal(p);
    const out = n ? free.lerp(n, 1 - smoothstep(body.near(p), gap + 2, gap + 9)).normalize() : free;
    return head.lerp(out, smoothstep(body.top - 150 - p.y, 0, 90)).normalize();
  });
  for (let pass = 0; pass < 2; pass++) for (let j = 1; j < outward.length - 1; j++) {
    outward[j].multiplyScalar(2).add(outward[j - 1]).add(outward[j + 1]).normalize();
  }
  const radial = (p, t) => {
    const k = min(outward.length - 1.001, max(0, t) * (outward.length - 1)), i = floor(k);
    return outward[i].clone().lerp(outward[i + 1], k - i).normalize();
  };
  // Waves start below the jaw in front and at the ears behind.
  const start = way > 0 ? body.top - 215 : fit.centre.y - 50;
  const path = t => {
    const p = curve.getPoint(t);
    if (!wave) return p;
    const out = radial(p, t), across = v(out.z, 0, -out.x).normalize();
    const size = wave.size * smoothstep(start - p.y, 0, 90), phase = wave.phase - p.y * 2 * PI / wave.length;
    return p.addScaledVector(across, size * sin(phase)).addScaledVector(out, .35 * size * (1 + cos(phase + wave.twist)));
  };
  return { path, radial };
}

// A lock that stays on the head, combed from `root` to a tie at `end`.
function swept(fit, { root, end, arch, lean, lifts: [low, high, close] }) {
  const points = [], rise = .25 - .11 * smoothstep(high, 8, 11);
  for (let i = 0; i <= 8; i++) {
    const f = i / 8, d = root.clone().lerp(end, f);
    d.y += arch * sin(PI * f);
    d.x += lean * sin(PI * f);
    points.push(fit.offset(d.normalize(), lerp(low, high, smoothstep(f, 0, rise)) + (close - high) * smoothstep(f, .6, 1)));
  }
  const curve = new CatmullRomCurve3(points);
  return { path: t => curve.getPoint(t), radial: p => p.clone().sub(fit.centre) };
}

// Without cards a lock is one solid tapered ribbon.
function solid(hair, low, { path, radial }, { width, thickness, steps, key }) {
  lock(hair, low, path, steps, radial, t => {
    const taper = 1 - smoothstep(t, .76, 1.05);
    return [width * (.22 + .78 * smoothstep(t, 0, .16)) * taper, 1.4 * thickness * (.4 + .6 * smoothstep(t, 0, .14)) * taper];
  }, 14, 0, key);
}

// With cards a lock is a flat sheaf, as combed hair lies: overlapping strips
// of dense strands gathered into a few clumps that close up towards uneven
// tips, sparse strips of stray hairs that wander off it, and a recessed
// core that closes the gaps between them. Everything is bound to the guide
// chain of `key`. `spread` is the share of the width at the root, `wispy`
// thins the sheaf to a veil and `blunt` keeps it whole up to a tie.
function sheaf(hair, low, studio, random, { path, radial }, { width, thickness, steps, key, halo, facing = 0, tucked = false, spread = .25, wispy = false, core = true, blunt = false }) {
  const guide = hair.guide(key, path), n = low ? steps / 2 : steps, frames = [];
  let previous;
  for (let i = 0; i <= n; i++) {
    const t = i / n, p = path(t);
    const tangent = path(min(t + .001, 1)).sub(path(max(t - .001, 0))).normalize();
    const side = tangent.clone().cross(radial(p, t)).normalize();
    if (previous && previous.dot(side) < 0) side.negate();
    previous = side;
    frames.push({ p, tangent, side, out: side.clone().cross(tangent) });
  }
  // The face side of the lock may reverse in its transported frame.
  // Choose it at eye level, where the hair leaves the scalp.
  const rim = facing && !low && (frames.find(({ p }) => p.y < -15) ?? frames[n]);
  const edge = rim ? Math.sign(rim.side.z) : 0;
  const reach = frames[n].p.distanceTo(frames[n - 1].p);
  // A frame between samples, or a short way past the tip.
  function frame(f) {
    const i = min(floor(f), n - 1), a = frames[i], b = frames[i + 1], k = min(f - i, 1);
    return { p: a.p.clone().lerp(b.p, k).addScaledVector(b.tangent, max(0, f - n) * reach),
      side: a.side.clone().lerp(b.side, k), out: a.out.clone().lerp(b.out, k) };
  }
  const jitter = amount => amount * (2 * random() - 1);
  function strip(lane, first, last, shape) {
    hair.cards.ribbon(max(2, Math.round(last - first)), lane, t => {
      const f = lerp(first, last, t), { p, side, out } = frame(f);
      const [centre, half, height, tilt] = shape(f / n, t);
      return u => p.clone().addScaledVector(side, centre + half * u).addScaledVector(out, height + .2 * half * (1 - u * u) + tilt * half * u);
    }, guide, t => min(1, lerp(first, last, t) / n));
  }
  // Under the gathered section, a lock stays close to the skin until it
  // has passed below the tie's sweep. Strays emerge with their parent lock.
  const emerge = tucked ? .1 : 0;
  const fan = t => (spread + (1 - spread) * smoothstep(t, .35 * emerge, .16 + .5 * emerge))
    * (blunt ? 1 - .73 * smoothstep(t, .77, 1) : 1);
  const lifted = t => smoothstep(t, emerge, emerge + .14);
  const clumps = low ? 2 : 3, each = low || wispy ? 2 : studio ? 5 : 3;
  for (let c = 0; c < clumps; c++) {
    const middle = .7 * ((2 * c + 1) / clumps - 1) + jitter(.1), length = blunt ? 1.03 : 1 - .14 * random(), level = thickness * (.15 + .5 * random());
    const sway = jitter(.1), beat = 6.3 * random();
    for (let r = 0; r < each; r++) {
      const offset = jitter(.3), half = width * (.25 + .12 * random()), rise = level + .5 * thickness * random(), tilt = jitter(.3);
      // Split the face side of the sheaf itself. Narrow, uneven locks
      // bow past one another around the cheek, then rejoin below it.
      const border = edge * (middle + offset) > .12;
      const split = border ? .69 + .19 * cos(beat + r) : 1;
      strip(border ? 1 + Number(r % 3 === 1) : (c + r) % 2 + (wispy ? 1 : 0), floor(.05 * n * random()), n * (length - .06 * random()), (at, t) => {
        const tip = blunt ? 0 : smoothstep(t, .6, 1);
        const bow = border ? smoothstep(at, 0, .23) * (1 - smoothstep(at, .42, .78)) : 0;
        const drift = edge * bow * (.14 + .26 * sin(beat + 1.9 * r + 13 * at));
        const centre = middle + offset * (1 - .5 * tip) + sway * sin(beat + 5 * at);
        return [width * fan(at) * (centre + drift), half * fan(at) * split * (1 - .4 * tip), rise * lifted(at), tilt * lifted(at)];
      });
    }
  }
  // Overlap the short front clumps with the main fall, even where an
  // open space separates two of the longer cards. Their tips tuck back
  // into the same guide before the hair reaches the shoulder.
  if (edge) for (let i = 0; i < 6; i++) {
    const sweep = .12 * i, phase = 2.4 * i;
    strip(1, 0, n * (.53 + .15 * cos(phase)), (at, t) => {
      const centre = edge * (sweep + .13 * sin(phase + 7 * t)) * (1 - smoothstep(t, .5, 1));
      return [width * fan(at) * centre, .24 * width * fan(at) * (1 - .68 * t ** 3),
        (.35 + .05 * i) * thickness * lifted(at), .12 * sin(phase)];
    });
  }
  // Strays leave the sheaf along its length and some outrun the tips.
  for (let s = low ? 0 : studio ? 4 : 2; s > 0; s--) {
    const middle = jitter(1.2), drift = jitter(.3), beat = 6.3 * random(), lift = 2 + 5 * random(), half = width * (.3 + .2 * random());
    strip(2 + s % 2, floor((emerge + .3 * random()) * n), n * (.6 + .46 * random()), (at, t) =>
      [width * fan(at) * (middle + drift * sin(beat + 4 * at)), half * fan(at) * (1 - .4 * smoothstep(t, .7, 1)), (thickness + lift * sin(PI * t ** .8)) * lifted(at), 0]);
  }
  // Short hairs lift off the head near the parting.
  if (halo && !low) {
    const lift = 1.5 + 3 * random(), middle = jitter(.8);
    strip(3, 0, n * (.14 + .16 * random()), (at, t) => [width * fan(at) * middle, .45 * width * fan(at), thickness * lifted(at) + lift * t * t, 0]);
  }
  if (!core) return guide;
  // Tuck a slender core inside two grain-bearing layers. Sampling the
  // inside and outside on the same cross sections keeps a bend from
  // driving a long chord of solid hair through the curved ribbons.
  const from = Math.round(.22 * n), to = Math.round(.8 * n);
  const weave = generator(713 + guide);
  for (const sign of [-1, 1]) {
    const run = t => lerp(from - 1, to + 1, t) / n;
    hair.cards.ribbon(to - from + 2, 0, t => {
      const { p, side, out } = frame(run(t) * n);
      const widthAt = width * (.32 + .3 * sin(PI * t));
      return u => p.clone().addScaledVector(side, widthAt * u)
        .addScaledVector(out, thickness * (.14 + sign * (.35 - .11 * u * u)));
    }, guide, run, weave);
  }
  // Narrow, staggered inner bundles let light through along the grain.
  // A single broad face would produce a flat highlight across the lock.
  const bundles = low ? 1 : 3;
  for (let j = 0; j < bundles; j++) {
    const shift = (j - (bundles - 1) / 2) * .17;
    const a = from + (j % 2), b = to - j;
    for (let i = a; i <= b; i++) {
      const { p, side, out } = frames[i], closed = i === a || i === b, swell = sin(PI * (i - a) / (b - a)) ** .8;
      const centre = p.clone().addScaledVector(side, width * shift).addScaledVector(out, .09 * thickness);
      hair.follow(guide, i / n);
      hair.row(closed ? 1 : 4, angle => closed ? centre : centre.clone().addScaledVector(side, (low ? .24 : .055) * width * swell * sin(angle))
        .addScaledVector(out, .07 * thickness * swell * cos(angle)), i === a, () => .6);
    }
  }
  hair.follow(-1);
  return guide;
}

// The loose lengths. Locks combed down both sides from the parting, a fan
// from the crown over the back of the head, and two longer layers rooted
// under them. `look` holds the cut: `part` is the sideways shift of the
// parting, `hem` and `front` the depth of the tips below the head socket,
// `layered` shortens the upper layers by varied amounts, `fringe` adds a
// soft one and `tied` gathers the top section at the back of the crown.
function mane({ crown, lengths, fit, low, studio }, body, look) {
  const { part = 0, hem = 420, front = 330, layered = 0, wave, fringe, tied } = look;
  const random = generator(look.seed), jitter = amount => amount * (2 * random() - 1);
  const locks = [];
  // Waves run through neighbouring locks together, but never in step.
  const waved = x => wave && { size: wave.size * (1 + jitter(.25)), length: wave.length * (1 + jitter(.12)), phase: .004 * x + jitter(1.3), twist: jitter(.6) };
  // A shallow U across the back.
  const drop = (x, cut = 0) => -(hem - 34 * (x / 110) ** 2) * (1 - cut) + jitter(11);
  // Lengths that fall to the front of the shoulder and those that fall behind
  // it. The innermost at the front frame the face.
  const ahead = (side, rank) => ({ way: 1, hem: -front * (1 - layered * (.8 - .16 * rank + jitter(.05))) + jitter(12), gap: 12, wave: waved(side * (60 + 10 * rank)) });
  const behind = (x, cut) => ({ way: -1, hem: drop(x, cut), gap: wave ? 16 : 14, wave: waved(x) });
  const top = { width: 17, thickness: 4 }, lower = { width: 19, thickness: 4.6 };
  // No head of hair is mirrored. One side sits a little fuller.
  const fuller = random() < .5 ? -1 : 1, full = side => 1 + .07 * fuller * side;
  const sized = ({ width, thickness }, side = 0) => ({ width: width * full(side) + jitter(2.5), thickness: thickness * full(side) + jitter(.7) });

  if (!tied) {
    // The parting starts at the hairline.
    const edge = fringe ? .6 : sqrt(max(.5, 1 - part * part - (hairlineHeight(part) + .04) ** 2));
    // It wanders a little on its way back over the crown.
    const drift = meander(look.seed + 101);
    const rootAt = u => direction(part + drift(u), lerp(edge, -.3, u));
    crown.parting = Array.from({ length: 25 }, (_, i) => fit.offset(rootAt(i / 24), 0));
    // Lay the short undercoat in the same fan as the lengths. A radial
    // comb from the centre of the crown would cut across the parting.
    if (crown.cards) {
      const toss = generator(look.seed + 23), count = low ? 24 : studio ? 78 : 48;
      // At the forehead, finer roots start across the mouth of the
      // part. Stagger them in depth as well as across the hairline.
      const fringeCount = fringe || low ? 0 : studio ? 48 : 30;
      for (const side of [-1, 1]) for (let i = 0; i < count + fringeCount; i++) {
        const fine = i >= count;
        const u = fine ? .087 * toss() : (i + toss()) / count, root = rootAt(u);
        if (fine) root.z += .059 * toss();
        // A few hairs cross the front of the part before turning
        // into their own side of the comb.
        root.x += side * (.055 * toss() - (fine ? .095 : .055));
        const angle = fine ? .71 + .21 * toss() : lerp(.84, 2.3, u ** .92), end = v(side * sin(angle), .04, cos(angle));
        const reach = .49 + .42 * toss(), lift = 4.5 + .8 * toss(), width = 2.5 + 2.5 * toss();
        const arch = .1 + .05 * abs(part) + .04 * (toss() - .5);
        const base = fine ? 4.6 + 1.6 * toss() : 5.3 + .52 * toss();
        const half = fine ? width * .67 : width;
        crown.cards.ribbon(low ? 6 : 12, fine ? 1 + i % 2 : i % 3, t => {
          const f = reach * t, d = root.clone().lerp(end, f);
          d.y += arch * sin(PI * f);
          const tangent = end.clone().sub(root);
          tangent.y += PI * arch * cos(PI * f);
          const across = d.clone().cross(tangent).normalize();
          const p = fit.offset(d, lerp(base, lift, smoothstep(t, 0, .26)));
          return x => p.clone().addScaledVector(across, x * half * (.55 + .45 * sin(PI * t)));
        });
      }
    }
    // The two sides meet flat at the parting, with roots that cross it, and
    // lie close over the skull down to the temples and the ears.
    for (const side of [-1, 1]) for (let k = 0; k < 11; k++) {
      const u = (k + .5 + jitter(.18)) / 11, angle = lerp(.84, 2.3, u ** .92);
      const root = direction(part + drift(u) + side * (.035 * (k % 2) - .008), lerp(edge, -.3, u) + jitter(.012));
      const end = v(side * sin(angle), .1 + jitter(.09), cos(angle));
      const reach = (side * part < 0 ? 1 : .8) * (1 + abs(part));
      const fall = angle < 1.74 ? ahead(side, (angle - .84) / .19)
        : behind(side * lerp(124, 84, smoothstep(angle, 1.6, 2.3)) + jitter(6), layered * (.1 + .3 * random()));
      locks.push({ ...sized(top, side), facing: k === 0 ? side : 0, spec: { root, end, arch: .1 + .05 * abs(part),
        lifts: [3, (5 + 1.5 * reach) * full(side) + jitter(.8), lerp(8, 14, smoothstep(angle, 1.05, 1.4)) + jitter(1.5)], ...fall },
        key: (angle < 1.22 ? 'front' : angle < 1.74 ? 'ear' : 'side') + side, halo: k % 3 === 0, spread: .62 });
    }
    for (let j = 0; j < 9; j++) {
      const s = j / 4 - 1 + jitter(.05), turn = .8 * s;
      const root = direction(.62 * part + .15 * sin(turn) + jitter(.02), -.33 - .1 * cos(turn) + jitter(.02));
      locks.push({ ...sized(top), key: 'back' + Math.round(s), halo: j % 3 === 1,
        spec: { root, end: v(sin(turn), .04 + jitter(.1), -cos(turn)), arch: .06, lifts: [3, 6.5 + jitter(1), 13 + jitter(2)],
          ...behind(104 * s + jitter(5), layered * (.1 + .3 * random())) } });
    }
    // A few shorter locks grow under the comb. Keep them close to
    // the skin and turn them down with the fall at the temples.
    if (!fringe) for (const side of [-1, 1]) for (let i = 0; i < 4; i++) {
      const angle = part + side * (1 - .6 * side * part) * (.36 + .14 * i + jitter(.06)), on = angle + side * (.24 + jitter(.07));
      const high = hairlineHeight(angle) + .015 + .03 * random(), low = high - .23 - .13 * smoothstep(abs(angle), .3, .9);
      const at = (a, h) => v(sin(a), 0, cos(a)).multiplyScalar(sqrt(1 - h * h)).setY(h);
      locks.push({ width: 4 + jitter(1), thickness: 1, key: 'hairline', scalp: true, wispy: true, core: false, steps: 10, spread: .35,
        spec: { root: at(angle, high), end: at(on, low), arch: .008, lean: 0, lifts: [1.6, 2.5, 2.9] } });
    }
  }
  // Under a tied top the upper of the two layers reaches round to the temples.
  for (const [tier, count, high, gap, span] of [[0, tied ? 24 : 8, .46, 11, tied ? 2.25 : 1.5], [1, 8, .3, 8, 1.42]]) {
    for (let j = 0; j < count; j++) {
      const s = (2 * j + 1 + jitter(.3)) / count - 1, turn = span * s, side = Math.sign(s), rank = (PI - abs(turn) - .84) / .23;
      // Under a tied top the loose hair comes out from under the edge of the
      // gathered section, which climbs from the temples to the tie.
      const bearing = PI - abs(turn);
      const height = tied && !tier ? max(hairlineHeight(bearing) + .085, .47 + .13 * smoothstep(bearing, .9, 2.2)) + jitter(.02) : high - .2 * abs(cos(turn));
      // Pick up the same rearward flow as the gathered top before the
      // lower section turns down. Stagger the meeting line of the locks.
      const sweep = tied && !tier ? (.035 + .04 * sin(7 * j)) * (1 - smoothstep(bearing, 1.4, 2.45)) : 0;
      const start = turn + side * sweep;
      const root = v(sin(start), height + .22 * sweep, -cos(start)).normalize(), end = v(sin(turn), -.14, -cos(turn));
      const fall = rank < 4.7 ? ahead(side, rank)
        : behind((tier ? 112 : 118) * sin(min(abs(turn), PI / 2)) * side + jitter(4), tier ? 0 : layered * .2 * random());
      fall.gap = gap + (wave ? 3 : 0);
      if (tier) fall.hem -= 8;
      locks.push({ ...sized(lower, side), tucked: tied && !tier && j > 0 && j < count - 1, facing: tied && !tier && (j === 0 || j === count - 1) ? side : 0,
        spread: tied && !tier ? .49 : .25, key: (tier ? 'under' : rank < 4.7 ? 'front' : 'mid') + Math.round(1.4 * s),
        // Each layer lies clear of the one above it on the back of the head.
        spec: { root, end, arch: .08 * sweep, lifts: [4.5 - .5 * tier, 6 - tier - 8 * sweep, (rank < 4.7 ? 12 : tier ? 8 : tied ? 12 : 10) + jitter(1)], ...fall } });
    }
  }
  if (tied) {
    // Comb the top section from the hairline to a tie, and let it fall as a
    // small tail over the lengths.
    const tie = v(0, .6, -.8), gather = 10.5, at = fit.offset(tie, gather);
    for (let i = 0; i < 23; i++) {
      const angle = lerp(-1.16, 1.16, i / 22);
      // Gather only the crown. The outer hairline dives toward the ear,
      // but the part between the sections stays above the temple.
      const high = max(hairlineHeight(angle) + .052, .425 - .11 * smoothstep(abs(angle), .79, 1.16))
        + .018 * sin(2.7 * i) + .012 * sin(4.3 * i), r = sqrt(1 - high * high);
      const side = smoothstep(abs(angle), .72, 1.16);
      locks.push({ ...sized({ width: 14 - 2 * side, thickness: 2 }), key: 'top', scalp: true, halo: i % 5 === 0,
        spread: .73 - .38 * side, blunt: true, core: false,
        spec: { root: v(r * sin(angle), high, r * cos(angle)), end: tie, arch: lerp(.34, .18, smoothstep(abs(angle), .3, 1.22)), lean: .1 * sin(angle),
          lifts: [4.1 - .3 * side, 8 + 2.4 * side + jitter(.6), gather] } });
    }
    for (let j = 0; j < 7; j++) {
      const s = (j - 3) / 3 + jitter(.08);
      locks.push({ ...sized({ width: 13, thickness: 5 }), key: 'tail' + Math.round(.6 * s),
        spec: { root: tie.clone().add(v(.05 * s, 0, 0)), end: v(.35 * s, -.05, -1), arch: 0, lifts: [gather, 15, 20],
          ...behind(62 * s + jitter(5), .1 + .12 * random()), gap: 17 } });
    }
    const axis = v(0, -.8, -.6), across = v(1, 0, 0), up = across.clone().cross(axis);
    for (let j = 0; j <= 4; j++) {
      const closed = j === 0 || j === 4, r = 6.7 + 1.3 * sin(PI * j / 4), p = at.clone().addScaledVector(axis, -2.8 + 1.6 * j);
      crown.row(closed ? 1 : low ? 8 : 16, angle => closed ? p.clone() : p.clone().addScaledVector(across, r * sin(angle)).addScaledVector(up, r * cos(angle)),
        j === 0, () => .22);
    }
  }
  if (fringe) for (let i = 0; i < 13; i++) {
    const s = 1.25 * (i / 6 - 1) + jitter(.07), x = .5 * s + .03 * fuller, low = .08 + .1 * s * s + jitter(.05);
    locks.push({ ...sized({ width: 8, thickness: 2.4 }), key: 'fringe', wispy: true, core: false, steps: 14,
      spec: { root: direction(.8 * x, .68 - .12 * s * s + jitter(.02)), end: v(1.25 * x + jitter(.03), low, 1).normalize(), arch: .12,
        lifts: [3, 7, 7 + jitter(1)], tip: from => v(from.x * 1.04, from.y - 28 - 24 * s * s + jitter(4), from.z + 5) } });
  }
  for (const { spec, scalp, steps = scalp ? 20 : spec.wave ? 52 : 36, ...shape } of locks) {
    const hair = scalp ? crown : lengths, strandOf = scalp ? swept(fit, spec) : strand(body, fit, spec);
    if (hair.cards) {
      if (shape.facing && !low) shape.width *= tied ? .62 : .72;
      const guide = sheaf(hair, low, studio, random, strandOf, { ...shape, steps });
      if (shape.facing) temple(hair.cards, fit, strandOf.path, guide, shape.facing, shape.width * (tied ? 1.1 : 1), look.seed + shape.facing);
    } else solid(hair, low, strandOf, { ...shape, steps });
  }
}

const looks = {
  long_straight: { seed: 11, hem: 425, front: 340, part: .035 },
  long_waves: { seed: 23, hem: 400, front: 330, part: -.1, wave: { size: 10, length: 112 } },
  long_layers: { seed: 37, hem: 335, front: 300, part: .3, layered: .6 },
  half_up: { seed: 41, hem: 410, front: 330, tied: true },
  long_fringe: { seed: 53, hem: 400, front: 320, part: -.04, fringe: true },
};

// The original `long` id: sleek lengths that drape from a soft side parting.
const original = { seed: 17, hem: 415, front: 335, part: .13 };

function lift(body, positions, gap) {
  const p = v();
  for (let i = 0; i < positions.length; i += 3) {
    p.fromArray(positions, i);
    if (p.y < chin && body.near(p) < gap) body.settle(p, gap).toArray(positions, i);
  }
}

function style(id, look = looks[id]) {
  return defineStyle(id, build => {
    const body = measure(build.figure, build.fit);
    lobes = body.top - 175, shoulder = body.shoulder, chin = body.top - 240, ride = body.ride;
    // Loose lengths hide the nape and the ears.
    const { brow, sideburn } = fringeBands, open = { brow, sideburn };
    cap(build.crown, build.fit, { axis: look.tied ? .6 : .62, tied: !!look.tied, radial: !!look.tied, undercoat: true,
      edge: { seed: look.seed + 7, bands: look.tied ? fringeBands : open } }, build.low);
    mane(build, body, look);
    // The sides of a wide lock may dip where the body swells beside it.
    for (const part of [build.lengths, build.lengths.cards]) if (part) lift(body, part.positions, 4.5);
  }, { weight, structure: look.wave ? 'wavy' : 'straight' });
}

export const styles = Object.fromEntries(Object.keys(looks).map(id => [id, style(id)]));
// Styles that take over ids of the original set.
export const classics = { long: style('long', original) };
const frame = { height: .74, drop: .18, back: .09 };
export const catalog = [
  { id: 'long_straight', label: 'Long and sleek', group: 'long', family: 'female', color: '#2b1c17', frame },
  { id: 'long_waves', label: 'Long loose waves', group: 'long', family: 'female', color: '#5c3d2a', frame },
  { id: 'long_layers', label: 'Long layers, side part', group: 'long', family: 'male', color: '#3c2a1f', frame },
  { id: 'half_up', label: 'Half up, half down', group: 'long', family: 'female', color: '#9a7b52', frame },
  { id: 'long_fringe', label: 'Long with a soft fringe', group: 'long', family: 'female', color: '#6f5440', frame },
];
