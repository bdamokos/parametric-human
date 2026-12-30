// A band collar that stands up round the neck, drafted on the measured skin.
import { MathUtils, Vector3 } from 'three';
import { shade } from './coat-details.mjs';
import { collarEdge } from './coat-lapel.mjs';
import { neckRadius } from './coat-lapel-shirt.mjs';

const { cos, max, PI, sin } = Math;
const { lerp, smoothstep } = MathUtils;
const tau = 2 * PI;
const collars = new WeakMap();
const waves = (a, order) => { let sum = 1; for (let k = 1; k <= order; k++) sum += 2 * cos(k * a); return sum; };

// It stands on the cut edge of the cloth, with its two rounded ends meeting under
// the throat, or closed all the way round when it is `whole`. It leans on the neck
// without touching it and leaves it that much `room`.
export function standingCollar(ctx, { height, throat = height, dye, edge, gap = .0016, room = .0045, whole = false }) {
  const { neck, grid, level, simple } = ctx, fine = !level && !simple;
  const at = collarEdge(ctx), skin = neckRadius(ctx), count = 48, tiers = 4;
  const origin = new Vector3(), way = new Vector3();
  const angle = i => PI * (2 * i / count - 1);
  // The even line that the first few waves round the neck make of some values.
  const even = (values, order) => values.map((_, i) => values.reduce((sum, value, k) => sum + value * waves(angle(i) - angle(k), order), 0) / count);
  // It may be lower under the chin than at the nape.
  const tall = a => lerp(height, throat, smoothstep(cos(a), 0, .95));
  // The joint of the neck lies near the nape. Draft round the middle of the seam.
  const cut = Array.from({ length: 96 }, (_, i) => at(PI * (i / 48 - 1), .006, .0032)), depths = cut.map(p => p.z);
  const mid = { x: neck.x, z: (max(...depths) + Math.min(...depths)) / 2 };
  const round = cut.map(p => ({ p, a: Math.atan2(p.x - mid.x, p.z - mid.z) })).sort((a, b) => a.a - b.a);
  const seam = Array.from({ length: count }, (_, i) => {
    const a = angle(i), j = round.findIndex(v => v.a > a), b = round[max(0, j)], c = round.at(max(0, j) - 1);
    const way = MathUtils.euclideanModulo(b.a - c.a, tau) || 1;
    return c.p.clone().lerp(b.p, MathUtils.euclideanModulo(a - c.a, tau) / way);
  });
  const foot = even(seam.map(p => Math.hypot(p.x - mid.x, p.z - mid.z)), 8), low = even(seam.map(p => p.y), 2);
  // The cloth climbs to a point on either side of the neck. The foot goes some of the way.
  const climb = even(seam.map(p => p.y), 4).map((y, i) => .5 * (y - low[i]));
  const reach = Array.from({ length: tiers + 1 }, (_, j) => {
    const near = Array.from({ length: count }, (_, i) => {
      const a = angle(i), t = j / tiers;
      origin.set(mid.x, low[i] + (1 - t) * climb[i] + tall(a) * t, mid.z);
      const r = skin(origin, way.set(sin(a), 0, cos(a)));
      return (Number.isFinite(r) ? r : 0) + room;
    });
    const line = even(near, 5), short = max(...near.map((r, i) => r - line[i]));
    return line.map((r, i) => max(r + .5 * short, near[i] - .4 * room));
  });
  // Leave the seam at its own distance and close in on the neck.
  const wall = reach.map((ring, j) => ring.map((r, i) => max(r, lerp(foot[i], reach[tiers][i], smoothstep(j / tiers, 0, 1)))));
  const ring = (values, a) => {
    const t = MathUtils.euclideanModulo((1 + a / PI) * count / 2, count), i = Math.floor(t);
    return lerp(values[i], values[(i + 1) % count], t - i);
  };
  // The foot goes straight down into the cloth.
  const point = (a, v, h) => {
    const t = max(0, v) * tiers, j = MathUtils.clamp(Math.floor(t), 0, tiers - 1), r = lerp(ring(wall[j], a), ring(wall[j + 1], a), t - j) + h;
    return new Vector3(mid.x + r * sin(a), ring(low, a) + (1 - v) * ring(climb, a) + tall(a) * v, mid.z + r * cos(a));
  };
  const cols = fine ? 112 : 56, rows = fine ? 8 : 5, first = ctx.vertexCount();
  // From one end, round the back, to the other.
  const lay = (u, v, h) => {
    const radius = ring(wall[0], 0), from = whole ? 0 : gap / radius, d = Math.min(u, 1 - u) * tau * radius;
    const corner = whole ? 0 : .30 * (1 - Math.sqrt(1 - max(0, 1 - d / .011) ** 2));
    return point(lerp(from, tau - from, u), v * (1 - corner), h);
  };
  const across = u => { const t = 2 * u - 1; return .5 + .5 * t * (.8 + .2 * t * t); };
  const turned = (u, v) => v === 1 || !whole && (!u || u === 1) ? shade(dye, .8) : dye;
  // It starts a little inside the cloth that it is sewn to.
  grid(cols, rows, (u, v) => lay(across(u), lerp(-.16, 1, v), .0012), turned);
  grid(cols, rows, (u, v) => lay(across(u), v, -.0009), shade(dye, .86), { under: true });
  grid(cols, 2, (u, v) => { const p = lay(across(u), 1, .0012 - .0021 * v); p.y += .0007 * sin(PI * v); return p; }, shade(dye, .9));
  if (!whole) for (const end of [0, 1]) grid(2, rows, (u, v) => lay(end, v, .0012 - .0021 * u), shade(dye, .8));
  const line = (v, width, color) => grid(cols, 1, (u, w) => lay(whole ? across(u) : lerp(.012, .988, across(u)), v + width * (w - .5), .0017), color);
  if (edge) for (const v of [.20, .80]) line(v, .14, edge);
  else if (fine) for (const v of [.10, .90]) line(v, .024, shade(dye, .84));
  if (!whole) steadyFront(ctx.mesh, ctx.figure, mid);
  collars.set(ctx.body, { from: first, to: ctx.vertexCount(), height, mid });
  return { point, mid };
}

// A turn of the head takes the skin of the throat along. The cloth there is held by
// the chest instead, so that a placket stays straight up to the collar. A collar closed all
// round has none and follows the throat. `loose` is the share by which a vertex may
// still follow the neck.
function steadyFront({ geometry }, figure, mid, loose = () => 0) {
  const { position, skinIndex, skinWeight } = geometry.attributes, { bones } = figure.skeleton;
  const neck = [figure.bones.neck_01, figure.bones.head].map(bone => bones.indexOf(bone)), chest = bones.indexOf(figure.bones.spine_03);
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i) - mid.x, z = position.getZ(i) - mid.z, held = .9 * smoothstep(z / Math.hypot(x, z), .1, .8) * (1 - loose(i));
    if (!held) continue;
    const slots = [0, 1, 2, 3], is = j => skinIndex.getComponent(i, j), w = j => skinWeight.getComponent(i, j);
    const moving = slots.filter(j => neck.includes(is(j)) && w(j) > 0);
    const to = slots.find(j => is(j) === chest && w(j) > 0) ?? slots.find(j => !w(j));
    if (!moving.length || to == null) continue;
    let taken = 0;
    for (const j of moving) { taken += held * w(j); skinWeight.setComponent(i, j, (1 - held) * w(j)); }
    skinIndex.setComponent(i, to, chest);
    skinWeight.setComponent(i, to, w(to) + taken);
  }
}

// The skin under the band goes with the neck, the shoulders and the back by turns.
// Even that out round the neck and give more of the upper edge to the neck itself,
// under the throat a little less.
export function holdCollar(mesh, { figure, body }) {
  const { from, to, height, mid } = collars.get(body), { position, skinIndex, skinWeight } = mesh.geometry.attributes;
  const bins = 36, joint = figure.skeleton.bones.indexOf(figure.bones.neck_01), shares = Array.from({ length: bins }, () => new Map());
  const turn = i => (1 + Math.atan2(position.getX(i) - mid.x, position.getZ(i) - mid.z) / PI) * bins / 2;
  for (let i = from; i < to; i++) {
    const near = turn(i);
    for (let k = -4; k <= 4; k++) {
      const share = shares[(Math.round(near) + k + 2 * bins) % bins], w = Math.exp(-((Math.round(near) + k - near) ** 2) / 5);
      for (let j = 0; j < 4; j++) { const bone = skinIndex.getComponent(i, j); share.set(bone, (share.get(bone) ?? 0) + w * skinWeight.getComponent(i, j)); }
    }
  }
  for (const share of shares) { const sum = [...share.values()].reduce((a, b) => a + b, 0); for (const [bone, w] of share) share.set(bone, w / sum); }
  const lowest = shares.map(() => Infinity);
  for (let i = from; i < to; i++) { const k = Math.round(turn(i)) % bins; lowest[k] = Math.min(lowest[k], position.getY(i)); }
  const lift = new Float32Array(position.count);
  for (let i = from; i < to; i++) {
    const t = turn(i), k = Math.floor(t), f = t - k, a = shares[k % bins], b = shares[(k + 1) % bins], mix = new Map();
    const rise = .5 * (lift[i] = smoothstep(position.getY(i) - lerp(lowest[k % bins], lowest[(k + 1) % bins], f), 0, height));
    for (const [bone, w] of a) mix.set(bone, (1 - rise) * (1 - f) * w);
    for (const [bone, w] of b) mix.set(bone, (mix.get(bone) ?? 0) + (1 - rise) * f * w);
    mix.set(joint, (mix.get(joint) ?? 0) + rise);
    const most = [...mix].sort((a, b) => b[1] - a[1]).slice(0, 4), sum = most.reduce((total, [, w]) => total + w, 0);
    for (let j = 0; j < 4; j++) { skinIndex.setComponent(i, j, most[j]?.[0] ?? 0); skinWeight.setComponent(i, j, (most[j]?.[1] ?? 0) / sum); }
  }
  steadyFront(mesh, figure, mid, i => .8 * lift[i]);
}
