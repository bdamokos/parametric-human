// Baby hairs: the fine, short, single hairs that grow out of the forehead and
// the temples in front of any hairstyle. They root on the final skin, inside
// the hairline and past it, and follow it through every expression.
import { BufferAttribute, BufferGeometry, Color, MathUtils, Mesh, Triangle, Vector3 } from 'three';
import { hormoneOf } from '../ageing/amounts.mjs';
import { contract } from '../contract.mjs';
import { finite } from '../math.mjs';
import { fitted } from '../mouth/fitted.mjs';
import { hairMaterial, sweep, whiten } from '../optics/fibres.mjs';
import { surface } from '../optics/lids.mjs';
import { definePlugin } from '../plugins.mjs';
import { adultsOnly } from '../shared/grown.mjs';
import { finish } from '../shared/pose-grid.mjs';
import { generator } from '../strands.mjs';
import { lostAt } from './ageing.mjs';
import { coverFor, under } from './cover.mjs';
import { generatedHair, lineOf, measureScalp } from './kit.mjs';
import { scalpLoss } from './loss.mjs';
import { insideDistance, rim, unchart } from './scalp.mjs';
import { measureSkin, styles as clipped } from './short.mjs';

const { abs, acos, atan2, cos, floor, max, min, sin, sqrt, PI } = Math, { clamp, lerp, smoothstep } = MathUtils;
const tied = new Set(['ponytail', 'low_ponytail', 'pigtails', 'braid', 'twin_braids', 'side_braid', 'bun', 'chignon']);
const parted = new Set(['pigtails', 'twin_braids']), combs = ['down', 'side', 'back'];

function read({ density = 1, length = 1, curl = 0, comb, color, seed = 1, ...rest } = {}) {
  const [extra] = Object.keys(rest);
  if (extra) throw new RangeError('Unknown baby hair option ' + extra + '. Expected density, length, curl, comb, color, seed');
  for (const [name, value, low, high] of [['density', density, 0, 2], ['length', length, .4, 2], ['curl', curl, 0, 1]]) {
    if (finite(value, 'babyHairs.' + name) < low || value > high) throw new RangeError('Expected babyHairs.' + name + ' from ' + low + ' to ' + high);
  }
  if (comb !== undefined && !combs.includes(comb)) throw new RangeError('Expected babyHairs.comb to be one of ' + combs.join(', '));
  if (color !== undefined && !(typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color))) throw new TypeError('Expected babyHairs.color as #rrggbb');
  finite(seed, 'babyHairs.seed');
  return { density, length, curl, comb, color, seed };
}

// The triangles of the forehead in cells of 8 mm, to find the skin next to a point.
function patch(faces) {
  const size = .008, cells = new Map(), id = (x, y, z) => x + 512 * (y + 512 * z), cell = value => floor(value / size) + 256;
  for (const face of faces) {
    const from = face.at.a.clone().min(face.at.b).min(face.at.c), to = face.at.a.clone().max(face.at.b).max(face.at.c);
    for (let x = cell(from.x); x <= cell(to.x); x++) for (let y = cell(from.y); y <= cell(to.y); y++) for (let z = cell(from.z); z <= cell(to.z); z++) {
      const key = id(x, y, z);
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push(face);
    }
  }
  const near = new Vector3(), found = new Vector3();
  return p => {
    let best, distance = Infinity;
    const x = cell(p.x), y = cell(p.y), z = cell(p.z);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) for (const face of cells.get(id(x + i, y + j, z + k)) ?? []) {
      const d = face.at.closestPointToPoint(p, near).distanceToSquared(p);
      if (d >= distance) continue;
      distance = d;
      best = face;
      found.copy(near);
    }
    return best && { face: best, at: found.clone() };
  };
}

// The outline of short hair juts out at the temple and steps back over the
// sideburn. The mean distance to it over a centimetre around rounds both off.
const temples = (field, a) => smoothstep(abs(a), .55, .8) * (1 - smoothstep(abs(a), field.ear.front - .12, field.ear.front));
function rounded(field) {
  const side = new Vector3(), up = new Vector3(), at = new Vector3();
  return d => {
    const near = field.inside(d), share = temples(field, atan2(d.x, d.z));
    if (!share || abs(near) > .3) return near;
    side.set(d.z, 0, -d.x).normalize();
    up.crossVectors(d, side);
    let sum = near;
    for (let k = 0; k < 8; k++) sum += field.inside(at.copy(d).addScaledVector(side, .11 * cos(k * PI / 4)).addScaledVector(up, .11 * sin(k * PI / 4)).normalize());
    return lerp(near, max(near, sum / 9 + .03), share);
  };
}

// Where a hairline recedes with age, the fine hairs go back with it: in each
// direction to the first place that keeps half of its hair, or away with the last.
const recedes = ({ meta, recipe }) => hormoneOf(meta.family, recipe.ageing) === 'testosterone';
function drawnBack(figure, inside) {
  const thinning = figure.years?.thinning ?? 0, line = lineOf(figure), at = new Vector3();
  if (!(thinning > .01) || !recedes(figure)) return inside;
  const left = insideDistance(angle => {
    const from = line(angle);
    let y = from;
    while (y < 1 && lostAt(at.set(sqrt(1 - y * y) * sin(angle), y, sqrt(1 - y * y) * cos(angle)), thinning, true, line) > .5) y += .01;
    // Beside it the hair begins where it always did.
    return y > from ? min(y, 1) : -1;
  });
  return d => min(inside(d), left(d));
}
const edgeOf = (figure, field) => drawnBack(figure, field ? rounded(field) : insideDistance(lineOf(figure)));

function grow(figure, fit, field, { density, length, curl, comb, seed }, glow, anchor) {
  const { recipe } = figure, id = recipe.hair?.id ?? recipe.hair, random = generator(9311 + 71 * seed);
  const inside = edgeOf(figure, (clipped[id] || id === 'short') && field), reach = { buzz: 3, fade: 4 }[id] ?? Infinity;
  const back = comb ? comb === 'back' : tied.has(id), aside = comb === 'side' || !comb && !tied.has(id);
  const cover = coverFor(recipe), lost = scalpLoss(figure.hairLoss, lineOf(figure));
  // Thin hair has fewer of them, and a receding hairline fewest.
  const kept = density * (1 - .7 * (figure.years?.thinning ?? 0) * (recedes(figure) ? 1 : .5));
  const body = figure.lod[0].find(mesh => mesh.material.name === contract.asset.materials.skin);
  // The scalp is measured on the fitted head. Age, for one, brings that forward and down.
  const { index } = body.geometry, position = new BufferAttribute(fitted(body, figure.meta.targets.identity), 3), faces = [], p = new Vector3(), d = new Vector3();
  const toward = (point, out) => out.copy(point).sub(fit.origin).multiplyScalar(1000).sub(fit.centre).divide(fit.radii).normalize();
  const last = field.ear.front - .06;
  for (let k = 0; k < index.count; k += 3) {
    const ids = [index.getX(k), index.getX(k + 1), index.getX(k + 2)];
    toward(p.fromBufferAttribute(position, ids[0]), d);
    if (abs(atan2(d.x, d.z)) > last + .1 || d.y < -.4 || d.y > .85) continue;
    const at = new Triangle(...ids.map(i => new Vector3().fromBufferAttribute(position, i)));
    if (at.getArea() > 1e-12) faces.push({ ids, at, normal: at.getNormal(new Vector3()) });
  }
  const skin = patch(faces), share = new Vector3(), hairs = [];
  function seat(point, lift) {
    const hit = skin(point);
    if (!hit || hit.at.distanceToSquared(point) > .004 ** 2) return null;
    hit.face.at.getBarycoord(hit.at, share);
    return [hit.face.ids.map((i, k) => [i, share.getComponent(k)]), hit.face.normal.clone().multiplyScalar(lift)];
  }
  const root = new Vector3(), heading = new Vector3(), across = new Vector3();
  for (const { at, normal } of faces) {
    const count = floor(at.getArea() * 1e6 * kept * (back ? 1.12 : 1) + random());
    for (let i = 0; i < count; i++) {
      const s = sqrt(random()), t = random();
      root.copy(at.a).multiplyScalar(1 - s).addScaledVector(at.b, s * (1 - t)).addScaledVector(at.c, s * t);
      toward(root, d);
      const a = atan2(d.x, d.z), side = a < 0 ? -1 : 1, wide = abs(a), temple = smoothstep(wide, .45, .85), beside = smoothstep(wide, last - .4, last);
      // Millimetres past the hairline. It wanders, and they reach further out at the temples.
      const past = -inside(d) * fit.radii.y + 1.8 * sin(9 * a + seed) + 1.3 * sin(23 * a - 2 * seed), far = clamp(past / lerp(lerp(7, 12, temple), 4, beside), -1, 1);
      const pick = random(), long = random(), stray = random() < .04 * (1 - temple), tone = random(), thin = random();
      // Neighbours lie in the same small lock.
      const lock = sin(31 * a + 47 * d.y + 3 * seed) * sin(58 * a - 39 * d.y + seed), turn = .5 * lock + .35 * (random() - .5);
      // Under hair that is tied back long ones bridge the gap to where the combed mass starts.
      const join = back ? smoothstep(-past, -3, 3) : 0;
      // They thin out towards the skin, and down the front of a sideburn.
      if (past < (back ? -8 : -5) || wide > last || pick > .8 * (1 - max(0, far)) ** 1.5 * (1 - .8 * beside)) continue;
      if (lost && random() < lost(d) || cover && (!cover.rim || under(root.clone().sub(fit.origin).multiplyScalar(1000), fit, cover) > .2)) continue;
      // Out of the forehead they grow forwards and down, and turn back towards the temples.
      if (back) heading.set(side * .35 * wide, .75, -.8);
      else heading.set(side * ((aside ? .55 : .1) + .3 * temple), -1, -.55 * temple);
      heading.addScaledVector(normal, -heading.dot(normal)).normalize();
      across.crossVectors(normal, heading);
      const angle = (stray ? 1.4 : back ? .8 : .55) * turn * lerp(1, .3, join), short = lerp(4, 15, long ** 1.6) * lerp(1, .4, max(0, far)) * lerp(1, .6, beside);
      const size = .001 * min(reach, length * lerp(short, lerp(17, 27, long), join));
      const bend = (side * (back ? -.25 : .3) + .7 * (tone - .5) + 1.7 * curl * (lock > 0 ? 1 : -1)) * (1 - .85 * join);
      const step = (angle, far) => root.clone().addScaledVector(heading, far * cos(angle)).addScaledVector(across, far * sin(angle));
      // The middle knot pulls the curve and does not lie on it.
      const knots = [seat(root, -.00005), seat(step(angle, .55 * size), stray ? .0024 : .0009), seat(step(angle + bend, size * (1 - .3 * curl * (1 - join))), stray && !join ? .0022 : .00025 + .0004 * thin + .0016 * join)];
      if (knots.includes(null)) continue;
      const wideness = lerp(.000016, .00003, thin) * lerp(1, .7, max(0, far)) * lerp(1, 2.8, join), blunt = lerp(1.8, 5, join);
      hairs.push({ tone: lerp(.8, 1.2, tone), shade: glow.map(value => lerp(1, value, join)), radius: t => wideness * (1 - .9 * t ** blunt), knots: knots.map(knot => anchor(...knot)) });
    }
  }
  return hairs;
}

// The closed layer under short hair ends in a clean line, which shows through the
// thinner hair at the temples. Draw its rim back to where the hair is dense.
function recede({ geometry: { attributes: { position } } }, { centre, radii }, field) {
  const p = new Vector3(), d = new Vector3(), { front } = field.ear;
  // How far down the layer reaches in each of its columns.
  const last = new Float32Array(73), column = a => (a + PI) / (2 * PI) * 72;
  const place = i => {
    d.copy(p.fromBufferAttribute(position, i).multiplyScalar(1000)).sub(centre).divide(radii).normalize();
    return [atan2(d.x, d.z), acos(clamp(d.y, -1, 1))];
  };
  for (let i = 0; i < position.count; i++) {
    const [a, arc] = place(i);
    for (const k of [floor(column(a)), floor(column(a)) + 1]) last[k] = max(last[k], arc);
  }
  for (let i = 0; i < position.count; i++) {
    const [a, arc] = place(i), wide = abs(a), k = column(a);
    const rim = lerp(last[floor(k)], last[min(72, floor(k) + 1)], k % 1);
    const share = smoothstep(wide, .4, .75) * (1 - smoothstep(wide, front - .1, front + .25)) * smoothstep(arc / rim, .45, 1);
    if (!share) continue;
    const height = p.distanceTo(field.at(d, 0)), to = arc * (1 - share * (.19 + .03 * sin(17 * a) + .02 * sin(41 * a + 1)));
    d.set(sin(to) * sin(a), cos(to), sin(to) * cos(a));
    p.copy(field.at(d, height)).multiplyScalar(.001).toArray(position.array, 3 * i);
  }
  position.needsUpdate = true;
}

// The roots in the skin stand closer together: under hair that is pulled back
// everywhere up to its edge, under short hair at the temples, given its `field`
// and how far a direction lies `inside` the hairline.
function thicken({ material }, tint, field, inside) {
  const { cover } = material.userData.follicles, { data, width } = cover.image, d = new Vector3();
  for (let i = 3; i < data.length; i += 4) {
    let share = 1 - (1 - data[i] / 255) ** 2.6;
    if (field) {
      const k = i >> 2, x = (2 * (k % width + .5) / width - 1) * rim, z = (2 * (floor(k / width) + .5) / width - 1) * rim;
      if (x * x + z * z > rim * rim) continue;
      unchart(x, z, d);
      const here = temples(field, atan2(d.x, d.z)) * smoothstep(d.y, -.15, .05);
      if (!here) continue;
      share = lerp(data[i] / 255, max(share, smoothstep(inside(d), -.02, .13)), here);
    }
    data[i] = 255 * share;
  }
  cover.needsUpdate = true;
  if (!tint) return;
  // The gloss of a dull surface is white, and as bright as dark hair. That of a
  // metal has the colour of the surface. The short strands at the temples have that white gloss too.
  const fair = smoothstep(tint.getHSL({}).l, .03, .22);
  material.metalness = field ? 0 : 1 - fair;
  material.color.copy(tint).multiplyScalar(lerp(field ? 2 : 1.4, 1.5, fair)).lerp(new Color(1, 1, 1), .06 * fair);
}

// A tied style lets a few broad wisps fall over the forehead. Finer hairs take
// their place here.
function tame({ geometry, userData: { fine } }) {
  const { index, attributes: { position, uv } } = geometry, card = new Map();
  const find = i => {
    while (card.get(i) !== i) i = card.get(i);
    return i;
  };
  const inside = i => i >= fine.start && i < fine.strays, from = new Vector3(), to = new Vector3();
  for (let k = 0; k < index.count; k++) if (inside(index.getX(k))) card.set(index.getX(k), index.getX(k));
  for (let k = 0; k < index.count; k += 3) if (inside(index.getX(k))) for (const j of [1, 2]) card.set(find(index.getX(k + j)), find(index.getX(k)));
  const ends = new Map();
  for (const i of card.keys()) {
    const id = find(i), end = ends.get(id) ?? [i, i];
    if (uv.getY(i) < uv.getY(end[0])) end[0] = i;
    if (uv.getY(i) > uv.getY(end[1])) end[1] = i;
    ends.set(id, end);
  }
  const falls = new Set([...ends].filter(([, [root, tip]]) => {
    from.fromBufferAttribute(position, root);
    to.fromBufferAttribute(position, tip).sub(from);
    return from.z > 0 && to.y < -.3 * to.length();
  }).map(([id]) => id)), kept = [];
  for (let k = 0; k < index.count; k += 3) {
    const face = [0, 1, 2].map(j => index.getX(k + j));
    if (!inside(face[0]) || !falls.has(find(face[0]))) kept.push(...face);
  }
  geometry.setIndex(kept);
}

/**
 * Fine single hairs along the forehead and the temples, on top of any
 * hairstyle: `assembleHuman(base, recipe, { plugins: [babyHairs()] })`.
 * `comb` lays them `down`, to the `side` or `back`, by default as the style is worn.
 */
export function babyHairs(options) {
  const given = read(options);
  return definePlugin({
    id: 'baby_hairs',
    install({ figure, recipe, own, addMesh }) {
      adultsOnly(figure, 'babyHairs');
      const hair = recipe.hair, id = hair?.id ?? hair;
      if (!given.density || !id || hair.wig || id === 'shaved' || !figure.atLeast('hair', 'cards')) return;
      const body = figure.lod[0].find(mesh => mesh.material.name === contract.asset.materials.skin);
      const tint = new Color(given.color ?? hair.color ?? '#4d3025');
      // Light that passes from hair to hair makes a combed mass brighter and warmer
      // than one of its hairs, most of all a dark one.
      const { l } = tint.getHSL({}), glow = given.color ? [1, 1, 1] : [2, 1.6, 1.55].map(value => lerp(value, 1.1, smoothstep(l, .02, .3)));
      const fit = finish(measureScalp(figure)), field = finish(measureSkin(figure, fit));
      const mesh = new Mesh(own(new BufferGeometry()), own(hairMaterial('Human_baby_hairs', tint)));
      mesh.material.specularIntensity = .12;
      mesh.name = 'LOD0_baby_hairs';
      mesh.receiveShadow = true;
      mesh.userData.contact = false;
      addMesh(mesh, { bone: 'head', lod: 0, space: 'fitted' });
      let skin, trace;
      return { afterPose() {
        // The first pose runs after the skin has its final triangles.
        if (!trace) {
          skin = surface(body);
          const scalp = figure.lod[0].find(mesh => mesh.name === 'LOD0_scalp');
          const roots = figure.years?.grey > .01 || figure.skin?.white ? null : tint;
          if (scalp && tied.has(id) && !parted.has(id) && !figure.hairLoss) thicken(scalp, roots);
          for (const part of generatedHair(figure)) {
            if (!part.name.startsWith('LOD0')) continue;
            if (!part.userData.film && (clipped[id] || id === 'short')) {
              recede(part, fit, field);
              if (scalp && !figure.hairLoss) thicken(scalp, roots, field, edgeOf(figure, field));
            }
            if (part.userData.fine && tied.has(id)) tame(part);
          }
          const hairs = whiten(grow(figure, fit, field, given, glow, skin.anchor), tint, figure.years?.grey ?? 0, 7207), first = mesh.geometry;
          trace = hairs.length ? sweep(geometry => {
            mesh.geometry = own(geometry);
            first.dispose();
            return mesh;
          }, mesh.material, hairs, 3, 3) : () => {};
        }
        if (skin.refresh()) trace();
      } };
    },
  });
}
