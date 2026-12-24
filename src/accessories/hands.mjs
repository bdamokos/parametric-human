// Rings. Every one follows the measured cross-section of its finger. Settings
// sit on the back of the finger, in a frame with x across it, y towards the
// fingertip and z out of the skin.
import {
  BufferGeometry, CatmullRomCurve3, Color, CubicBezierCurve3, Float32BufferAttribute, MathUtils, Matrix4,
  SphereGeometry, TubeGeometry,
} from 'three';
import { wearRing } from '../shared/hand-library.mjs';
import { count, gold, part, point, section, silver, tau } from './kit.mjs';

const { cos, sin, abs, sqrt, PI } = Math, { lerp, smoothstep } = MathUtils;
const clear = '#e0e2e5', up = point(0, 1, 0);
// Slightly metallic, so that the facets flash light and dark but stay clear.
const brilliant = [.3, .04, { kind: 'gem' }];
const range = (n, make) => Array.from({ length: n }, (_, i) => make(i));

// The back of a finger faces away from the plane of the knuckles. The thumb
// is turned against the hand. Its joint lies under the back of the flesh, and
// the nail faces a little further round.
function backOf(local, socket, side, centre) {
  if (socket.includes('thumb')) return point(-centre.x, 0, -centre.z).normalize().applyAxisAngle(up, -side * .28);
  const s = side > 0 ? '_l' : '_r', across = local('index_01' + s).sub(local('pinky_01' + s));
  return point(-side * across.z, 0, side * across.x).normalize();
}

// Distance from the centre to a closed outline in even steps of the angle.
const steps = 512;
function radii(outline, centre) {
  const polar = outline.map(p => [Math.atan2(p.z - centre.z, p.x - centre.x), Math.hypot(p.x - centre.x, p.z - centre.z)])
    .sort((a, b) => a[0] - b[0]);
  polar.push([polar[0][0] + tau, polar[0][1]]);
  let k = 0;
  return range(steps, i => {
    const t = polar[0][0] + tau * i / steps;
    while (k < polar.length - 2 && polar[k + 1][0] < t) k++;
    const [[a, r], [b, s]] = [polar[k], polar[k + 1]];
    return { angle: t, radius: lerp(r, s, (t - a) / (b - a)) };
  });
}

// The path of a shank. `head` is the length of finger under the setting, which
// has to clear the skin on the back only. `spot` takes a share of the
// circumference from the middle of the back, -.5 to .5.
function shank({ surfaces, local, socket, side }, width, { head = width, y = 2, clearance = .45 } = {}) {
  const slim = section(surfaces, y, width, clearance, 0, 25)();
  const centre = slim.reduce((sum, p) => sum.add(p), point(0, 0, 0)).divideScalar(count);
  const back = backOf(local, socket, side, centre), rest = Math.atan2(back.z, back.x);
  const measured = radii(slim, centre);
  if (head > width) {
    const wide = radii(section(surfaces, y, head, clearance, 0, 25)(), centre), first = wide[0].angle;
    for (const m of measured) {
      const { radius } = wide[Math.round((m.angle - first) / tau * steps + steps) % steps];
      m.radius += Math.max(0, radius - m.radius) * smoothstep(cos(m.angle - rest), .1, .8);
    }
  }
  // Metal does not follow every bump of the skin. Keep the first harmonics
  // of the outline and let the result out until it encloses the measurement.
  const waves = range(7, k => [cos, sin].map(f =>
    measured.reduce((sum, { angle, radius }) => sum + radius * f(k * angle), 0) * (k ? 2 : 1) / steps));
  const smooth = angle => waves.reduce((sum, [c, s], k) => sum + c * cos(k * angle) + s * sin(k * angle), 0);
  const ease = Math.max(0, ...measured.map(({ angle, radius }) => radius - smooth(angle)));
  // Shares grow with x in the frame of a setting, against the polar angle.
  const ring = share => {
    const angle = rest - tau * share, r = smooth(angle) + ease;
    return point(centre.x + r * cos(angle), y, centre.z + r * sin(angle));
  };
  const arc = [0];
  for (let i = 1; i <= steps; i++) arc.push(arc[i - 1] + ring(i / steps).distanceTo(ring((i - 1) / steps)));
  const length = arc[steps];
  function at(share, lift = 0, off = 0) {
    const s = (share - Math.floor(share)) * length;
    let low = 0, high = steps;
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (arc[middle] > s) high = middle; else low = middle;
    }
    const t = (low + (s - arc[low]) / (arc[high] - arc[low])) / steps;
    const normal = ring(t + .002).sub(ring(t - .002)).normalize().cross(up);
    return { position: ring(t).addScaledVector(normal, off).setY(y + lift), normal };
  }
  const spot = (share, lift, off) => at(share, lift, off).position;
  // The frame of a setting at some place on the shank.
  function frame(share = 0, lift = 0, off = 0) {
    const { position, normal } = at(share, lift, off);
    return new Matrix4().makeBasis(up.clone().cross(normal), up, normal).setPosition(position);
  }
  return { length, spot, frame };
}

function build(positions, indices) {
  const g = new BufferGeometry().setIndex(indices);
  g.setAttribute('position', new Float32BufferAttribute(positions, 3));
  g.computeVertexNormals();
  return g;
}

// A tube through rows of points, each a closed loop. It joins up with its own
// start unless `open`. The signed volume tells which way the faces wind.
function loft(rows, open = false) {
  const n = rows[0].length, points = rows.flat(), indices = [];
  for (let j = 0; j < rows.length - open; j++) {
    for (let i = 0; i < n; i++) {
      const a = j * n + i, b = j * n + (i + 1) % n;
      const c = (j + 1) % rows.length * n + i, d = (j + 1) % rows.length * n + (i + 1) % n;
      indices.push(a, b, c, b, d, c);
    }
  }
  let volume = 0;
  for (let k = 0; k < indices.length; k += 3) {
    const [a, b, c] = [0, 1, 2].map(o => points[indices[k + o]]);
    volume += a.dot(b.clone().cross(c));
  }
  return build(points.flatMap(p => p.toArray()), volume < 0 ? indices.reverse() : indices);
}

// Sweep flat stock round the finger. `shape(share)` gives its { width, thick,
// lift, dome, ease, fillet }. Towards the edges the inside stands off by `ease`
// for comfort and the outside falls by `dome`. A small radius breaks each corner.
function sweep({ spot }, shape, rows = 144, across = 6) {
  return loft(range(rows, j => {
    const share = j / rows - .5, { width, thick, lift = 0, dome = .25, ease = .1, fillet = .22 } = shape(share);
    const flat = width / 2 - fillet, high = thick - dome - fillet, low = ease + fillet;
    const corner = (y, z, from, to) => range(to - from + 1, k => {
      const angle = PI / 6 * (from + k);
      return [y + fillet * cos(angle), z + fillet * sin(angle)];
    });
    const profile = [
      ...range(across + 1, i => 1 - 2 * i / across).map(q => [q * flat, thick - dome * q * q]),
      ...corner(-flat, high, 4, 6), ...corner(-flat, low, 6, 9),
      ...[-.5, 0, .5].map(q => [q * flat, ease * q * q]),
      ...corner(flat, low, 9, 12), ...corner(flat, high, 0, 2),
    ];
    return profile.map(([y, z]) => spot(share, lift + y, z));
  }));
}

// Shanks are filed thinner at the sides, where the next finger presses.
const slender = share => lerp(.95, 1.3, smoothstep(.2 - abs(share), 0, .2));

// A brilliant cut with separate corners for each facet, so that light breaks
// at every edge. The girdle lies at z = 0. The kites of the crown and the
// mains of the pavilion are flat by construction. `simple` is the single cut
// used for the smallest stones.
function gem(a, b, crown, depth, { simple = false, table = .56, n = 8 } = {}) {
  const ring = (r, z, shift = 0) => range(n, k => {
    const t = tau * (k + shift) / n;
    return point(a * r * cos(t), b * r * sin(t), z);
  });
  const faces = [], tip = point(0, 0, -depth), rim = crown * .06, half = cos(PI / n);
  const top = ring(table, crown + rim), next = k => (k + 1) % n;
  const fan = (ring, centre) => ring.forEach((p, k) => faces.push([centre, p, ring[(k + 1) % ring.length]]));
  fan(top, point(0, 0, crown + rim));
  if (simple) {
    const girdle = ring(1, rim), under = ring(1, -rim);
    for (let k = 0; k < n; k++) {
      faces.push([top[k], girdle[k], girdle[next(k)]], [top[k], girdle[next(k)], top[next(k)]]);
      faces.push([girdle[k], under[k], under[next(k)]], [girdle[k], under[next(k)], girdle[next(k)]]);
    }
    fan(under, tip);
  } else {
    const girdle = z => range(2 * n, k => point(a * cos(PI * k / n), b * sin(PI * k / n), z));
    const high = girdle(rim), low = girdle(-rim);
    const star = ring(.82, rim + crown * (1 - .82 * half) / (1 - table), .5);
    const main = ring(.34, -rim - (depth - rim) * (1 - .34 * half), .5);
    for (let k = 0; k < n; k++) {
      const before = (k + n - 1) % n, i = 2 * k, j = 2 * next(k);
      faces.push([top[k], star[k], top[next(k)]]);
      faces.push([top[k], star[before], high[i]], [top[k], high[i], star[k]]);
      faces.push([star[k], high[i], high[i + 1]], [star[k], high[i + 1], high[j]]);
      faces.push([tip, main[before], low[i]], [tip, low[i], main[k]]);
      faces.push([main[k], low[i], low[i + 1]], [main[k], low[i + 1], low[j]]);
    }
    for (let k = 0; k < 2 * n; k++) {
      const l = (k + 1) % (2 * n);
      faces.push([high[k], low[k], low[l]], [high[k], low[l], high[l]]);
    }
  }
  const inside = point(0, 0, (crown - depth) / 4), positions = [];
  for (const [p, q, r] of faces) {
    const facing = q.clone().sub(p).cross(r.clone().sub(p)).dot(p.clone().sub(inside));
    for (const v of facing > 0 ? [p, q, r] : [p, r, q]) positions.push(v.x, v.y, v.z);
  }
  return build(positions, range(positions.length / 3, i => i));
}

const bead = (r, p) => new SphereGeometry(r, 8, 6).translate(p.x, p.y, p.z);

// Wire that tapers from one radius to another, with rounded ends.
function stem(points, from, to = from, steps = 12, sides = 9) {
  const path = new CatmullRomCurve3(points), { tangents, normals, binormals } = path.computeFrenetFrames(steps);
  const ring = (i, r, along = 0) => range(sides, k => path.getPointAt(i / steps).addScaledVector(tangents[i], along)
    .addScaledVector(normals[i], r * cos(tau * k / sides)).addScaledVector(binormals[i], r * sin(tau * k / sides)));
  const cap = [90, 60, 30].map(a => a * PI / 180);
  return loft([...cap.map(a => ring(0, from * cos(a), -from * sin(a))),
    ...range(steps + 1, i => ring(i, lerp(from, to, i / steps))),
    ...cap.reverse().map(a => ring(steps, to * cos(a), to * sin(a)))], true);
}

const oval = (a, b, t, z = 0) => point(a * cos(t), b * sin(t), z);
const rail = (a, b, z, r) => new TubeGeometry(new CatmullRomCurve3(range(32, i => oval(a, b, tau * i / 32, z)), true), 64, r, 8, true);

// Angles that divide an oval into equal lengths.
function spaced(a, b, n, shift = 0) {
  const arc = [0];
  for (let i = 1; i <= steps; i++) arc.push(arc[i - 1] + oval(a, b, tau * i / steps).distanceTo(oval(a, b, tau * (i - 1) / steps)));
  return range(n, k => {
    const s = (k + shift) / n * arc[steps], i = arc.findIndex(v => v > s);
    return tau * (i - 1 + (s - arc[i - 1]) / (arc[i] - arc[i - 1])) / steps;
  });
}

// Turn a profile of [inset from the edge, height] on an oval. Each step has
// its own corners, which keeps engraved lines and chamfers sharp.
function turned(a, b, profile, sides = 72) {
  return profile.slice(1).map((end, k) => {
    const positions = [], indices = [];
    for (const [inset, z] of [profile[k], end]) for (let i = 0; i < sides; i++) {
      positions.push(...oval(a - inset, b - inset, tau * i / sides, z).toArray());
    }
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      indices.push(i, j, sides + i, j, sides + j, sides + i);
    }
    return build(positions, indices);
  });
}

// The face of a signet: a very shallow oval dome round a star of eight rays,
// chip-cut so that two flat facets of each ray meet in a valley.
function starFace(a, b, z, { rise = .14, long = 2.8, short = 1.6, notch = .62, depth = .3 } = {}) {
  const sides = 144, rings = 7, surface = p => p.setZ(z + rise * (1 - (p.x / a) ** 2 - (p.y / b) ** 2));
  const corners = range(16, k => surface(oval(1, 1, tau * k / 16).multiplyScalar(k % 2 ? notch : k % 4 ? short : long)));
  const positions = [], indices = [];
  for (let k = 0; k <= rings; k++) for (let i = 0; i < sides; i++) {
    const p = corners[Math.floor(i / 9)], q = corners[(Math.floor(i / 9) + 1) % 16];
    const inner = p.clone().lerp(q, i % 9 / 9), angle = Math.atan2(inner.y, inner.x);
    const reach = 1 / Math.hypot(cos(angle) / a, sin(angle) / b);
    positions.push(...surface(inner.lerp(oval(reach, reach, angle), (k / rings) ** 1.3)).toArray());
  }
  for (let k = 0; k < rings; k++) for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides, row = k * sides, next = row + sides;
    indices.push(row + i, next + i, next + j, row + i, next + j, row + j);
  }
  const middle = [0, 0, z + rise - depth];
  const cuts = corners.flatMap((p, k) => [...middle, ...p.toArray(), ...corners[(k + 1) % 16].toArray()]);
  return [build(positions, indices), build(cuts, range(48, i => i))];
}

// An engraved oval face with a beaded line round its border. The shoulders
// leave the edge of the face along its own curve and taper into the shank.
function signetRing({ color = gold, finish, ...fit }) {
  const a = 4.7, b = 5.5, height = 2.35, width = 2.4, thick = 1.25, quarter = .27;
  const ring = shank(fit, width, { head: 1.7 * b }), top = ring.frame();
  const local = (x, y, z) => point(x, y, z).applyMatrix4(top);
  const across = 14, edge = range(across + 1, i => 1 - 2 * i / across), reach = .707 * a / ring.length;
  const surface = (share, q) => ring.spot(share, q * width / 2, thick * (1 - .28 * q * q));
  // Outer points from one edge to the other, then the inside of the band.
  const row = (outer, share, inside) => [...outer,
    ...[-1, -.5, 0, .5, 1].map(q => ring.spot(share, q * inside))];
  const face = range(17, j => {
    const r = j / 8 - 1;
    const outer = edge.map(q => local(a * r * sqrt(1 - q * q / 2), b * q * sqrt(1 - r * r / 2), height));
    return row(outer, r * reach, .74 * b * sqrt(1 - r * r / 2));
  });
  const shoulder = way => range(22, k => {
    const t = (k + 1) / 22;
    const outer = edge.map(q => {
      const x = a * sqrt(1 - q * q / 2), y = b * q * .707, end = surface(way * quarter, q);
      const back = surface(way * (quarter - .004), q).sub(end).normalize();
      return new CubicBezierCurve3(local(way * x, y, height), local(way * (x + 2.3), y - 1.5 * q, height - .9),
        end.clone().addScaledVector(back, 4.5), end).getPoint(t);
    });
    return row(outer, way * lerp(reach, quarter, t), lerp(.74 * b * .707, width * .45, smoothstep(t, 0, .8)));
  });
  const under = range(43, k => {
    const share = quarter + (k + 1) / 44 * (1 - 2 * quarter);
    return row(edge.map(q => surface(share, q)), share, width * .45);
  });
  const place = g => g.applyMatrix4(top);
  const plate = turned(a + .05, b + .05, [[0, height - .12], [0, height + .1], [.16, height + .24], [.62, height + .24],
    [.68, height + .1], [1.08, height + .1], [1.14, height + .24]]);
  const floor = plate.splice(4, 1);
  plate.push(...starFace(a - 1.09, b - 1.09, height + .24));
  finish('band', color, [loft([...face, ...shoulder(1), ...under, ...shoulder(-1).reverse()]), ...plate.map(place),
    ...spaced(a - .83, b - .83, 72).map(t => place(bead(.15, oval(a - .83, b - .83, t, height + .12))))], .88, .24);
  // Polish never reaches the bottom of an engraved line.
  finish('engraving', new Color(color).multiplyScalar(.22), floor.map(place), .8, .5);
}

// A round brilliant in six claws on two gallery rails.
function solitaireRing({ color = gold, options, finish, ...fit }) {
  const ring = shank(fit, 1.9, { head: 4 }), top = ring.frame(), r = 2.8, girdle = 3.75;
  const metal = [sweep(ring, share => {
    const near = smoothstep(.16 - abs(share), 0, .16);
    return { width: lerp(1.9, 1.45, near), thick: lerp(slender(share), 1.45, near), dome: .3 };
  }, 176, 8)];
  const setting = [rail(1.62, 1.62, 1.75, .27), rail(2.3, 2.3, 2.75, .23)];
  for (let i = 0; i < 6; i++) {
    const t = tau * (i + .5) / 6, on = (d, z) => oval(d, d, t, z);
    setting.push(stem([on(1.1, .9), on(1.75, 1.95), on(2.5, 2.95), on(r + .17, girdle - .1), on(r + .06, girdle + .4), on(r - .4, girdle + .68)], .34, .2, 18, 12));
  }
  finish('band', color, [...metal, ...setting.map(g => g.applyMatrix4(top))], .88, .2);
  finish('stone', options.stone ?? clear, [gem(r, r, .92, 2.3).translate(0, 0, girdle).applyMatrix4(top)], ...brilliant);
}

// Stones all the way round between two rails, with a shared bead at each gap.
function eternityBand({ color = silver, options, finish, ...fit }) {
  const ring = shank(fit, 2.5), n = Math.round(ring.length / 1.92), stones = [], seats = [];
  for (const lift of [-1.1, 1.1]) seats.push(sweep(ring, () => ({ width: .34, thick: 1.25, lift, dome: .03, fillet: .1 }), 144, 2));
  seats.push(sweep(ring, () => ({ width: 2.2, thick: .45, dome: 0, fillet: .1 }), 96, 2));
  for (let k = 0; k < n; k++) {
    stones.push(gem(.92, .92, .32, .7).applyMatrix4(ring.frame(k / n, 0, 1.18)));
    for (const s of [-1, 1]) seats.push(bead(.23, ring.spot((k + .5) / n, s * .68, 1.22)));
  }
  finish('band', color, seats, .9, .2);
  finish('stones', options.stone ?? clear, stones, ...brilliant);
}

// An oval stone in double claws, a halo of small stones and an open gallery
// over a shank that splits towards the setting.
function cocktailRing({ color = silver, options, finish, ...fit }) {
  const ring = shank(fit, 2.5, { head: 7 }), top = ring.frame(), a = 3, b = 4, girdle = 3.5, seat = 2.85;
  const parting = share => .52 + 1.55 * smoothstep(.25 - abs(share), 0, .17);
  const metal = [-1, 1].map(s => sweep(ring, share => ({ width: 1.2, thick: slender(share), lift: s * parting(share) })));
  const setting = [...turned(a + 1.42, b + 1.42, [[2, seat - .35], [.1, seat - .35], [0, seat - .2], [0, seat + .1], [.1, seat + .2],
    [1.35, seat + .2], [1.6, seat - .1], [2, seat - .35]]), rail(a - .7, b - .7, 1.5, .3)];
  for (let i = 0; i < 10; i++) {
    const t = tau * (i + .5) / 10;
    setting.push(stem([oval(a - .7, b - .7, t, 1.4), oval(a + .1, b + .1, t, 2.1), oval(a + .75, b + .75, t, seat - .3)], .3, .24, 8, 8));
  }
  for (const q of [1, 3, 5, 7]) for (const s of [-1, 1]) {
    const t = q * tau / 8 + s * .085, on = (d, z) => oval(a + d, b + d, t, z);
    setting.push(stem([on(.1, seat - .2), on(.14, girdle), on(.02, girdle + .38), on(-.5, girdle + .7)], .26, .17, 10, 9));
  }
  const halo = { a: a + .82, b: b + .82, n: 21 }, stones = [];
  for (const t of spaced(halo.a, halo.b, halo.n)) {
    stones.push(gem(.56, .56, .22, .42, { simple: true }).rotateZ(t).translate(...oval(halo.a, halo.b, t, seat + .3).toArray()));
  }
  for (const d of [-.46, .46]) for (const t of spaced(halo.a + d, halo.b + d, halo.n, .5)) {
    setting.push(bead(.17, oval(halo.a + d, halo.b + d, t, seat + .34)));
  }
  finish('band', color, [...metal, ...setting.map(g => g.applyMatrix4(top))], .88, .2);
  finish('halo', clear, stones.map(g => g.applyMatrix4(top)), ...brilliant);
  finish('stone', options.stone ?? '#173a6b', [gem(a, b, 1.1, 2, { n: 10, table: .5 }).translate(0, 0, girdle).applyMatrix4(top)], ...brilliant);
}

// A polished bombe band, hollowed to the finger and full on top.
function domeRing({ color = gold, finish, ...fit }) {
  const ring = shank(fit, 2.6, { head: 7.4 });
  finish('band', color, [sweep(ring, share => {
    const full = smoothstep(.36 - abs(share), 0, .36);
    return { width: lerp(2.6, 9, full), thick: lerp(.95, 2.9, full), dome: lerp(.25, 1.7, full) };
  }, 192, 24)], .9, .16);
}

// A wedding band with a court profile, rounded inside and out.
function plainBand({ color = gold, finish, ...fit }) {
  finish('band', color, [sweep(shank(fit, 3), share => ({
    width: 3, thick: slender(share) + .2, dome: .42, ease: .18, fillet: .2,
  }), 192, 14)], .9, .18);
}

const fingers = first => [first, ...['ring', 'index', 'middle', 'pinky', 'thumb'].filter(f => f !== first)]
  .flatMap(f => ['finger_' + f + '_l', 'finger_' + f + '_r']);
const ring = (id, first, make, options) => part(id, fingers(first), context => {
  wearRing(context.figure.skeleton, context.socket);
  make(context);
}, { options });
export const parts = {
  signet_ring: ring('signet_ring', 'pinky', signetRing),
  solitaire_ring: ring('solitaire_ring', 'ring', solitaireRing, ['stone']),
  eternity_band: ring('eternity_band', 'ring', eternityBand, ['stone']),
  cocktail_ring: ring('cocktail_ring', 'middle', cocktailRing, ['stone']),
  dome_ring: ring('dome_ring', 'index', domeRing),
};

// The ring of the original six parts, under its own id.
export const classics = { ring: ring('ring', 'ring', plainBand) };

// Each ring on the back of the hand, then closer at three quarters. Rings
// face an azimuth of about 73 degrees. `along` moves the first view towards
// the middle of the hand.
function entry(id, label, family, finger, along, az) {
  const at = 'finger_' + finger + '_l', shot = { at, offset: [0, .004, along], az: 72, el: 5, height: .095 };
  return { id, label, group: 'hands', family, shot, shots: [shot, { at, az, el: 16, height: .056 }] };
}
export const catalog = [
  entry('ring', 'Plain band', 'female', 'ring', .006, 104),
  entry('signet_ring', 'Oval signet', 'male', 'pinky', .016, 106),
  entry('solitaire_ring', 'Solitaire', 'female', 'ring', .006, 104),
  entry('eternity_band', 'Eternity band', 'female', 'ring', .006, 104),
  entry('cocktail_ring', 'Halo cocktail ring', 'female', 'middle', 0, 42),
  entry('dome_ring', 'Dome ring', 'male', 'index', -.014, 44),
];
