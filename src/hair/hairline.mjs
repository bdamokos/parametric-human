// Baby hairs: the fine, short, single hairs that grow out of the forehead and
// the temples in front of any hairstyle. They root on the final skin, inside
// the hairline and past it, and follow it through every expression.
import { BufferGeometry, Color, MathUtils, Mesh, Triangle, Vector3 } from 'three';
import { contract } from '../contract.mjs';
import { finite } from '../math.mjs';
import { hairMaterial, sweep, whiten } from '../optics/fibres.mjs';
import { surface } from '../optics/lids.mjs';
import { definePlugin } from '../plugins.mjs';
import { finish } from '../shared/pose-grid.mjs';
import { generator } from '../strands.mjs';
import { coverFor, under } from './cover.mjs';
import { lineOf, measureScalp } from './kit.mjs';
import { scalpLoss } from './loss.mjs';
import { insideDistance } from './scalp.mjs';
import { measureSkin, styles as clipped } from './short.mjs';

const { abs, atan2, cos, floor, max, min, sin, sqrt, PI } = Math, { clamp, lerp, smoothstep } = MathUtils;
const tied = new Set(['ponytail', 'low_ponytail', 'pigtails', 'braid', 'twin_braids', 'side_braid', 'bun', 'chignon']);
const combs = ['down', 'side', 'back'];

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

function grow(figure, fit, field, { density, length, curl, comb, seed }, deep, anchor) {
  const { recipe } = figure, id = recipe.hair?.id ?? recipe.hair, random = generator(9311 + 71 * seed);
  const inside = clipped[id] || id === 'short' ? field.inside : insideDistance(lineOf(figure.meta)), reach = { buzz: 3, fade: 4 }[id] ?? Infinity;
  const back = comb ? comb === 'back' : tied.has(id), aside = comb === 'side' || !comb && !tied.has(id);
  const cover = coverFor(recipe), lost = scalpLoss(figure.hairLoss, lineOf(figure.meta)), male = figure.meta.family === 'male';
  // A receding hairline leaves few of them.
  const kept = density * (1 - .7 * (figure.years?.thinning ?? 0) * (male ? 1 : .5));
  const body = figure.lod[0].find(mesh => mesh.material.name === contract.asset.materials.skin);
  const { index, attributes: { position } } = body.geometry, faces = [], p = new Vector3(), d = new Vector3();
  const toward = (point, out) => out.copy(point).sub(fit.origin).multiplyScalar(1000).sub(fit.centre).divide(fit.radii).normalize();
  const last = field.ear.front - .2;
  for (let k = 0; k < index.count; k += 3) {
    const ids = [index.getX(k), index.getX(k + 1), index.getX(k + 2)];
    toward(p.fromBufferAttribute(position, ids[0]), d);
    if (abs(atan2(d.x, d.z)) > last + .25 || d.y < -.05 || d.y > (back ? .97 : .85)) continue;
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
    const count = floor(at.getArea() * 1e6 * kept * (back ? 1.6 : 1) + random());
    for (let i = 0; i < count; i++) {
      const s = sqrt(random()), t = random();
      root.copy(at.a).multiplyScalar(1 - s).addScaledVector(at.b, s * (1 - t)).addScaledVector(at.c, s * t);
      toward(root, d);
      const a = atan2(d.x, d.z), side = a < 0 ? -1 : 1, wide = abs(a), temple = smoothstep(wide, .45, .85);
      // Millimetres past the hairline. It wanders, and they reach further out at the temples.
      const past = -inside(d) * fit.radii.y + 1.8 * sin(9 * a + seed) + 1.3 * sin(23 * a - 2 * seed), far = clamp(past / lerp(7, 13, temple), -1, 1);
      const pick = random(), long = random(), stray = random() < .07, tone = random(), thin = random();
      // Neighbours lie in the same small lock.
      const lock = sin(31 * a + 47 * d.y + 3 * seed) * sin(58 * a - 39 * d.y + seed), turn = .5 * lock + .35 * (random() - .5);
      // Under hair that is tied back they bridge the gap to where the combed mass starts.
      const join = back ? smoothstep(-past, -2, 3) : 0;
      if (past < (back ? -20 : -5) || wide > last || pick > (past < 0 ? .8 : .8 * (1 - far) ** 1.5) * (back ? lerp(.6, 1, join) : 1)) continue;
      if (lost && random() < lost(d) || cover && (!cover.rim || under(root.clone().sub(fit.origin).multiplyScalar(1000), fit, cover) > .2)) continue;
      // Out of the forehead they grow forwards and down, and turn back towards the temples.
      if (back) heading.set(side * .35 * wide, .75, -.8);
      else heading.set(side * ((aside ? .55 : .1) + .3 * temple), -1, -.55 * temple);
      heading.addScaledVector(normal, -heading.dot(normal)).normalize();
      across.crossVectors(normal, heading);
      const angle = (stray ? 2 : .8) * turn * lerp(1, .3, join), short = lerp(4, 15, long ** 1.6) * lerp(1, .55, max(0, far)) * (stray ? 1.2 : 1);
      const size = .001 * min(reach, length * lerp(short, lerp(16, 24, long), join));
      const bend = (side * (back ? -.25 : .3) + .7 * (tone - .5) + 1.7 * curl * (lock > 0 ? 1 : -1)) * (1 - .85 * join);
      const step = (angle, far) => root.clone().addScaledVector(heading, far * cos(angle)).addScaledVector(across, far * sin(angle));
      // The middle knot pulls the curve and does not lie on it.
      const knots = [seat(root, -.00005), seat(step(angle, .55 * size), stray ? .0024 : .0009), seat(step(angle + bend, size * (1 - .3 * curl * (1 - join))), stray && !join ? .0022 : .00025 + .0004 * thin + .0016 * join)];
      if (knots.includes(null)) continue;
      const wideness = lerp(.000016, .00003, thin) * lerp(1, .7, max(0, far)) * lerp(1, 2, join);
      hairs.push({ tone: lerp(.8, 1.35, tone) * lerp(1, deep, join), radius: t => wideness * (1 - .9 * t ** 1.8), knots: knots.map(knot => anchor(...knot)) });
    }
  }
  return hairs;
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
      const hair = recipe.hair, id = hair?.id ?? hair;
      if (!given.density || !id || hair.wig || id === 'shaved' || !figure.atLeast('hair', 'cards')) return;
      const body = figure.lod[0].find(mesh => mesh.material.name === contract.asset.materials.skin);
      // They have less pigment than the hair behind them.
      const tint = new Color(given.color ?? hair.color ?? '#4d3025');
      const light = ({ r, g, b }) => .2126 * r + .7152 * g + .0722 * b, dark = light(tint);
      if (!given.color) tint.lerp(new Color('#a5805c'), .22);
      // Those that join the combed mass have its colour.
      const deep = given.color ? 1 : 1.15 * dark / light(tint);
      const fit = finish(measureScalp(figure)), field = finish(measureSkin(figure, fit));
      const mesh = new Mesh(own(new BufferGeometry()), own(hairMaterial('Human_baby_hairs', tint)));
      mesh.name = 'LOD0_baby_hairs';
      mesh.receiveShadow = true;
      mesh.userData.contact = false;
      addMesh(mesh, { bone: 'head', lod: 0, space: 'fitted' });
      let skin, trace;
      return { afterPose() {
        // The first pose runs after the skin has its final triangles.
        if (!trace) {
          skin = surface(body);
          const hairs = whiten(grow(figure, fit, field, given, deep, skin.anchor), tint, figure.years?.grey ?? 0, 7207), first = mesh.geometry;
          trace = hairs.length ? sweep(geometry => {
            mesh.geometry = own(geometry);
            first.dispose();
            return mesh;
          }, mesh.material, hairs, 5, 3) : () => {};
        }
        if (skin.refresh()) trace();
      } };
    },
  });
}
