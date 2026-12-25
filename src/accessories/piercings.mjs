// Everyday piercings of the ear, the face and the navel, for adults. They sit on
// the skin and follow it. Sizes are in millimetres.
import { BufferGeometry, Float32BufferAttribute, Matrix4, Mesh, MeshStandardMaterial, TorusGeometry, Vector3 } from 'three';
import { contract } from '../contract.mjs';
import { ball, brilliant, place, turned } from './ears.mjs';
import { point, tau, tube } from './kit.mjs';
import { markOf } from './piercing-marks.mjs';
import { createSites } from './piercing-sites.mjs';
import { createHug, hangRing, sectionOf, snugRing } from './ring-rest.mjs';
import { createAnchor, skinOf } from './skin-anchor.mjs';

/** Metals by name: [colour, roughness]. A hex colour is polished. */
export const METALS = Object.freeze({ gold: ['#e0b478', .2], silver: ['#d3d6da', .17], titanium: ['#a9adb2', .3], black: ['#23252a', .32] });
const range = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const out = point(0, 0, 1), up = point(0, 1, 0), side = point(1, 0, 0);
const { skin } = contract.asset.materials;
// How deep a foot sits, so that no gap shows on a rounded place.
const SUNK = .15;

function metalOf(value) {
  if (Object.hasOwn(METALS, value)) return METALS[value];
  if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) throw new RangeError('Expected a metal from ' + Object.keys(METALS).join(', ') + ' or #rrggbb');
  return [value, .2];
}

/** Piercings are for adults. Throws a RangeError for anybody else. */
export function adultsOnly({ meta, recipe }) {
  if (meta.stage !== 'adult') throw new RangeError('Piercings are for adult figures only, and this one is a ' + meta.stage);
  if (recipe?.age < 18) throw new RangeError('Piercings are for adults only: age ' + recipe.age + ' is below 18');
}

const bar = (from, to, d) => tube([from, from.clone().lerp(to, .5), to], d / 2);
// A stone in a low bezel with four claws, or a ball on its collar, with its foot at
// `at`, facing `front`.
function head({ metal, stones, feet }, at, front, d, gem) {
  feet.push(d / 2);
  const r = d / 2, foot = at.clone().addScaledVector(front, -SUNK), above = Math.abs(front.y) > .9 ? out : up;
  if (!gem) {
    const neck = place(turned([[0, 0], [r * .62, 0], [r * .66, .06], [r * .66, .3], [r * .5, .42], [0, .42]], 32), foot, front, above);
    return void metal.push(neck, ball(at.clone().addScaledVector(front, r + .12), r, 36));
  }
  const inner = r * .84, girdle = inner * .62 + .12, across = front.clone().cross(above).normalize(), other = front.clone().cross(across), claw = (angle, out, high) => foot.clone().addScaledVector(across, out * Math.cos(angle)).addScaledVector(other, out * Math.sin(angle)).addScaledVector(front, high);
  // The claws bend in over the edge of the stone.
  for (let k = 0; k < 4; k++) {
    const a = tau * (k + .5) / 4, tip = claw(a, inner * .8, girdle + inner * .23);
    metal.push(tube([claw(a, r * .98, girdle - .3 * r), claw(a, r * 1.02, girdle + .02), claw(a, r * .95, girdle + inner * .14), tip], r * .1), ball(tip, r * .115, 12));
  }
  metal.push(place(turned([[0, 0], [r * .78, 0], [r * .92, .06], [r, girdle - .1], [r, girdle + .06], [r * .95, girdle + .12], [r * .87, girdle + .1], [r * .84, girdle - .06], [r * .5, .1], [0, .1]], 40), foot, front, above));
  stones.push(place(brilliant().scale(inner, inner, inner), foot.clone().addScaledVector(front, girdle), front, above));
}
// The circle of a ring through the hole and a second point, on the side of
// `towards`, as { pivot, centre, across }.
function circle(first, second, towards, radius) {
  const chord = second.clone().sub(first), half = Math.min(chord.length() / 2, radius * .97), pivot = first.clone().addScaledVector(chord.normalize(), half);
  const way = towards.clone().addScaledVector(chord, -towards.dot(chord)).normalize();
  return { pivot, centre: pivot.clone().addScaledVector(way, Math.sqrt(radius * radius - half * half)), across: chord.clone().cross(way).normalize(), way, radius };
}
const round = ({ centre, across, way, radius }, wire) => new TorusGeometry(radius, wire / 2, 14, 72).applyMatrix4(new Matrix4().makeBasis(across.clone().cross(way), way, across).setPosition(centre));
const inwards = (site, most) => point(0, 0, -Math.max(.8, Math.min(site.wall * 1000, most)));

const stud = (d, gem = false) => ({ size, gem: stone = gem }, parts) => {
  head(parts, point(0, 0, 0), out, size ?? d, stone);
  parts.metal.push(bar(point(0, 0, .2), point(0, 0, -2), .8));
};
const flat = d => ({ size, gem }, parts) => {
  const r = (size ?? d) / 2;
  if (gem) head(parts, point(0, 0, 0), out, 2 * r, gem);
  else parts.feet.push(r), parts.metal.push(turned([[0, -SUNK], [r * .96, -SUNK], [r, 0], [r, .35], [r * .94, .5], [r * .8, .58], [0, .64]], 48));
  parts.metal.push(bar(point(0, 0, .2), point(0, 0, -2), .8));
};
// Without a `size`, a ring is the smallest of `sizes` that goes round the flesh.
const ring = (sizes, wire, towards) => ({ size }, parts, site, way) => {
  const make = d => circle(point(0, 0, 0), inwards(site, 4.5), towards(way), d / 2), loop = site.snug?.(make, wire, size ? [size] : sizes) ?? make(size ?? sizes[0]);
  parts.metal.push(round(loop, wire));
  return Object.assign(loop, { wire, limits: [15, 15] });
};
// Through both walls of the septum, hanging in front of the lip.
const septum = (gap, wire) => ({ size = 8 }, parts, site) => {
  const half = Math.min(site.wall * 500, 3), height = site.height * 1000, loop = circle(point(half, height, 0), point(-half, height, 0), point(0, -1, 0), size / 2);
  if (!gap) parts.metal.push(round(loop, wire));
  else {
    loop.balls = [];
    const at = angle => point(loop.centre.x + loop.radius * Math.sin(angle), loop.centre.y - loop.radius * Math.cos(angle), 0);
    parts.metal.push(tube(range(33, i => at(gap + (tau - 2 * gap) * i / 32)), wire / 2), ...[gap, -gap].map(angle => {
      loop.balls.push({ at: at(angle), radius: 1.5 });
      return ball(at(angle), 1.5, 36);
    }));
  }
  // It turns about both holes, so it swings back and forth and hardly to the side.
  return Object.assign(loop, { wire, limits: [6, 40] });
};
// A curved bar with an end at each hole. `foot` gives the ends in the frame.
const barbell = (wire, sizes) => ({ size, gem }, parts, site, way, ends) => {
  const [top, low] = sizes;
  if (site.gem) {
    // Down behind the upper rim and out again under it.
    const [a] = ends, foot = site.gem.at, rear = foot.clone().addScaledVector(site.gem.normal, .3), down = site.under;
    parts.metal.push(tube([a.at.clone().addScaledVector(a.normal, .3), a.at.clone().addScaledVector(a.normal, -2.2), down, rear.clone().addScaledVector(site.gem.normal, -1.6), rear], wire / 2));
    head(parts, a.at, a.normal, top, false);
    head(parts, foot, site.gem.normal, low, gem);
    return;
  }
  const [a, b] = ends, long = size ? size / (a.at.distanceTo(b.at) + .001) : 1;
  const [p, q] = [a.at, b.at].map(e => e.clone().multiplyScalar(long)), mid = p.clone().lerp(q, .5).addScaledVector(out, -wire * 1.6);
  parts.metal.push(tube([p.clone().addScaledVector(a.normal, .3), p.clone().lerp(mid, .55).addScaledVector(out, -.7), mid, q.clone().lerp(mid, .55).addScaledVector(out, -.7), q.clone().addScaledVector(b.normal, .3)], wire / 2));
  head(parts, p, a.normal, top, false);
  head(parts, q, b.normal, low, gem);
};

const PIECES = {
  helix_stud: ['helix', stud(3, '#f7fafc')], helix_ring: ['helix', ring([6.5, 7, 7.5, 8, 8.5, 9, 10], 1, way => point(way, 0, 0)), true],
  tragus_stud: ['tragus', stud(2.5)], conch_stud: ['conch', flat(4)], lobe_stud: ['lobe', stud(3, '#f7fafc')],
  nostril_stud: ['nostril', stud(2, '#f7fafc')], nostril_ring: ['nostril', ring([6, 6.5, 7, 7.5, 8, 8.5, 9], .8, () => point(0, -1, 0)), true],
  septum_ring: ['septum', septum(0, 1.2)], septum_horseshoe: ['septum', septum(.55, 1.2)],
  eyebrow_barbell: ['eyebrow', barbell(1.2, [3, 3])],
  lip_stud: ['lip', stud(3)],
  lip_ring: ['lip', ({ size }, parts, site) => {
    // Straight out from the hole. The lip turns it to its place.
    const wire = .9, radius = (size ?? site.hug?.(wire) ?? 9) / 2, loop = { pivot: point(0, 0, 0), centre: point(0, 0, radius), way: out, across: side, radius, wire, hugs: true };
    parts.metal.push(round(loop, wire));
    return loop;
  }, true],
  navel_barbell: ['navel', (options, ...rest) => barbell(1.6, [4, 5])({ gem: '#f7fafc', ...options }, ...rest)],
};
const both = name => [name + '_l', name + '_r'], SOCKETS = { septum: ['septum'], navel: ['navel'], lobe: both('ear'), lip: ['lip', ...both('lip')] };

// The skin of a figure in the making, which its pieces share, and their marks on it.
const skins = new WeakMap(), marks = new WeakMap();
function sharedOf(figure) {
  const { geometry } = figure.lod[0].find(object => object.material.name === skin);
  if (skins.get(figure)?.geometry !== geometry) skins.set(figure, { geometry, surfaces: null, sites: null });
  return skins.get(figure);
}
const surfacesOf = figure => sharedOf(figure).surfaces ??= [0, 1].map(level => skinOf(figure, level));
const sitesOf = figure => sharedOf(figure).sites ??= createSites(figure, surfacesOf(figure)[0]);

function piercing(id, [place, make, loops = false]) {
  const lobe = place === 'lobe';
  const wayOf = socket => socket.endsWith('_r') ? -1 : socket.endsWith('_l') ? 1 : 0;
  const middleOf = (figure, way) => figure.meta.landmarks?.['ear_' + (way < 0 ? 'r' : 'l')] && figure.socket('ear_' + (way < 0 ? 'r' : 'l')).getWorldPosition(new Vector3());
  const keyOf = (socket, hole) => id + '@' + socket + '#' + hole;
  return {
    sockets: SOCKETS[place] ?? both(place), options: ['color', 'metal', 'gem', 'size', ...lobe ? ['hole'] : []],
    paint({ figure, socket, options, tone }) {
      // Installing says what is wrong with an entry.
      if (figure.meta.stage !== 'adult' || lobe && ![1, 2, 3].includes(options.hole ?? 2)) return [];
      const way = wayOf(socket), site = sitesOf(figure)[place](way, { ...options, ring: loops }, middleOf(figure, way)), item = markOf([...site.holes ?? site.ends].map(hole => hole.point), tone);
      if (!marks.has(figure)) marks.set(figure, new Map());
      marks.get(figure).set(keyOf(socket, options.hole ?? 2), item);
      return [item];
    },
    install({ figure, socket, options, addMesh, own }) {
      adultsOnly(figure);
      const { gem, size, hole = 2 } = options, [color, roughness] = metalOf(options.metal ?? options.color ?? 'titanium');
      if (gem && !/^#[0-9a-f]{6}$/i.test(gem)) throw new RangeError('Expected the gem of ' + id + ' as #rrggbb, or false for plain metal');
      if (size !== undefined && !(size >= 1 && size <= 20)) throw new RangeError('Expected the size of ' + id + ' from 1 to 20 millimetres');
      if (lobe && ![1, 2, 3].includes(hole)) throw new RangeError('Expected hole 1, 2 or 3 of the lobe');
      const way = wayOf(socket), middle = middleOf(figure, way);
      const mesh = (name, look, kind) => {
        const label = 'Accessory_' + id + '_' + name, material = own(new MeshStandardMaterial({ name: label, ...look }));
        if (kind) material.userData.finish = kind;
        const made = new Mesh(own(new BufferGeometry()), material);
        made.name = label + '_' + socket;
        made.castShadow = made.receiveShadow = true;
        addMesh(made);
        return made;
      };
      const metal = mesh('metal', { color, metalness: .95, roughness });
      // Which pieces have a stone unless asked otherwise is up to the piece.
      const trial = { metal: [], stones: [], feet: [] }, fake = { wall: .003, height: .003 };
      make(options, trial, fake, way || 1, [{ at: point(4, 0, 0), normal: out }, { at: point(-4, 0, 0), normal: out }]);
      const stone = trial.stones.length ? mesh('stone', { color: gem || '#f7fafc', metalness: .5, roughness: .03 }, 'gem') : null;
      let anchor, hug, shown = 0;
      const follow = () => {
        if (!anchor) return;
        // The light skin has another edge, so there the ring keeps its turn.
        if (hug && !shown) anchor.follow(0), hug();
        else anchor.follow(shown);
      };
      const hook = {
        rings: [],
        * ready() {
          const surfaces = surfacesOf(figure);
          yield;
          const site = sitesOf(figure)[place](way, { ...options, ring: loops }, middle);
          yield;
          const back = site.frame.clone().invert(), inFrame = p => p.clone().applyMatrix4(back).multiplyScalar(1000);
          const ends = site.ends.map(({ point: p, normal }) => ({ at: inFrame(p), normal: normal.clone().transformDirection(back) }));
          anchor = createAnchor(figure.socket(socket), 'socket_' + socket + '_' + id + (lobe ? '_' + hole : ''), site, surfaces);
          anchor.follow(0);
          const near = { figure, socket, anchor: anchor.object, surface: surfaces[0] };
          const held = loops && place === 'lip' && createHug({ mesh: surfaces[0].mesh, line: sectionOf(surfaces[0], site.frame), anchor: anchor.object, up: up.clone().transformDirection(back), thick: .9 });
          const parts = { metal: [], stones: [], feet: [] }, loop = make(options, parts, {
            ...site, gem: site.gem && { at: inFrame(site.gem.point), normal: site.gem.normal.clone().transformDirection(back) }, under: site.under && inFrame(site.under),
            snug: (make, thick, sizes) => snugRing(figure, { ...near, make, thick, sizes }).ring,
            hug: () => [8, 8.5, 9, 9.5].find(d => held.solve(d / 2, held.read()).room >= -.05) ?? 10,
          }, way || 1, ends);
          if (loop) hook.rings.push({ pivot: loop.pivot.toArray(), centre: loop.centre.toArray(), across: loop.across.toArray(), length: loop.pivot.distanceTo(loop.centre), radius: loop.radius, wire: loop.wire });
          for (const [target, shapes] of [[metal, parts.metal], [stone, parts.stones]]) if (target) merge(target.geometry, shapes);
          metal.userData.ring = hook.rings[0];
          for (const target of [metal, stone]) if (target) anchor.object.add(target);
          hook.anchor = anchor;
          if (loop?.hugs) hug = () => { hook.room = held.follow(loop.radius, [metal]); };
          else if (loop) hangRing(figure, { ...near, meshes: [metal], ring: loop, thick: loop.wire, balls: loop.balls, along: loop.limits[0], across: loop.limits[1] });
          const mark = marks.get(figure)?.get(keyOf(socket, hole));
          hook.mark = mark;
          if (mark) mark.holes = [...site.holes ?? site.ends, ...loop && site.back ? [{ point: site.back, normal: site.ends[0].normal.clone().negate() }] : []].map(({ point, normal }, i) => ({ point, normal, foot: parts.feet[i] ?? 0 }));
          follow();
        },
        // The gaze and the lids may bring an expression without a new pose.
        follow,
        update() { follow(); },
        afterPose() {
          skins.delete(figure);
          follow();
        },
        setLOD(level) {
          shown = level;
          follow();
        },
        dispose() { anchor?.object.removeFromParent(); },
      };
      return hook;
    },
  };
}

function merge(geometry, shapes) {
  const positions = [], normals = [], indices = [];
  for (const shape of shapes) {
    const base = positions.length / 3;
    for (const i of shape.index.array) indices.push(base + i);
    for (const v of shape.attributes.position.array) positions.push(v * .001);
    for (const v of shape.attributes.normal.array) normals.push(v);
  }
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  geometry.setIndex(indices);
}

export const parts = Object.fromEntries(Object.entries(PIECES).map(([id, piece]) => [id, piercing(id, piece)]));

const ear = { at: 'ear_l', offset: [0, .025, 0], az: 72, height: .1 };
const entry = (id, label, family, at, az = 25, height = .09) => ({ id, label, group: 'piercings', family, shot: typeof at === 'string' ? { at, az, height } : at });
export const catalog = [
  entry('helix_stud', 'Helix stud', 'female', ear), entry('helix_ring', 'Helix ring', 'female', ear),
  entry('tragus_stud', 'Tragus stud', 'female', ear), entry('conch_stud', 'Conch disc', 'male', ear), entry('lobe_stud', 'Upper lobe stud', 'female', ear),
  entry('nostril_stud', 'Nostril stud', 'female', 'nostril_l'), entry('nostril_ring', 'Nostril ring', 'female', 'nostril_l'),
  entry('septum_ring', 'Septum clicker', 'female', 'septum', 10), entry('septum_horseshoe', 'Septum horseshoe', 'male', 'septum', 10),
  entry('eyebrow_barbell', 'Eyebrow barbell', 'male', 'eyebrow_l'), entry('lip_stud', 'Labret stud', 'male', 'lip', 15), entry('lip_ring', 'Lip ring', 'female', 'lip_l'),
  entry('navel_barbell', 'Navel barbell', 'female', 'navel', 15, .16),
];
