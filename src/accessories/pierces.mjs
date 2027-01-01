// The one way to put a piercing on an adult figure. It finds the holes on the drawn
// skin, fits the metal to them and keeps it there through poses and expressions.
import { BufferGeometry, Float32BufferAttribute, Matrix4, Mesh, MeshStandardMaterial, Object3D, Vector3 } from 'three';
import { attachMesh } from '../attach.mjs';
import { contract } from '../contract.mjs';
import { adultsOnly as grownUp } from '../shared/grown.mjs';
import { holdOn } from '../shared/held.mjs';
import { clearLight } from './clear-stone.mjs';
import { mirrorSkin } from './polished.mjs';
import { isClear, readHardware, ringBalls, shapesOf } from './piercing-hardware.mjs';
import { markOf } from './piercing-marks.mjs';
import { ringFrom, ringPath, ringThrough, skinField, wireAlong } from './ring-path.mjs';
import { createHug, drape, hangRing, sectionOf, snug } from './ring-rest.mjs';
import { cast, createAnchor, skinOf, slope } from './skin-anchor.mjs';

const mm = .001, { skin } = contract.asset.materials;
// How far the skin may be from where a site says, in metres.
const NEAR = .005;

/** Piercings are for adults. Throws a RangeError for anybody else. */
export const adultsOnly = figure => grownUp(figure, 'A piercing', [], 18);

const FIELDS = ['position', 'normal', 'tangent', 'biteMm', 'bone', 'edge', 'hollow', 'way', 'sink', 'dark', 'overhung', 'shared'];
function readSite(figure, given) {
  if (!given || typeof given !== 'object') throw new TypeError('Expected a site as { position, normal, tangent, biteMm, bone }');
  for (const name of Object.keys(given)) if (!FIELDS.includes(name)) throw new RangeError('Unknown site field ' + name);
  const vector = name => {
    const value = given[name], v = value?.isVector3 ? value.clone() : Array.isArray(value) && value.length === 3 ? new Vector3().fromArray(value) : null;
    if (!v || ![v.x, v.y, v.z].every(Number.isFinite)) throw new TypeError('Expected site.' + name + ' as three numbers or a Vector3');
    return v;
  };
  const unit = name => {
    const v = vector(name);
    if (Math.abs(v.length() - 1) > .01) throw new RangeError('Expected site.' + name + ' as a unit vector, and its length is ' + v.length().toFixed(3));
    return v.normalize();
  };
  const { biteMm, bone, edge = false, dark = false, overhung = false, shared = false, hollow, way, sink } = given, position = vector('position'), normal = unit('normal'), tangent = unit('tangent');
  if (Math.abs(normal.dot(tangent)) > .9) throw new RangeError('Expected site.tangent across site.normal, and they lie along each other');
  if (!(biteMm >= 1 && biteMm <= 20)) throw new RangeError('Expected site.biteMm from 1 to 20 millimetres');
  if (typeof bone !== 'string' || !Object.hasOwn(figure.bones, bone)) throw new RangeError('Unknown joint ' + bone + ' in site.bone');
  // Built-in places may say where a ring has its middle. With a way to `sink` it goes round
  // the edge of a fold, in at the front and out at the back.
  const ring = { way: way ? unit('way') : normal.clone(), sink: sink ? unit('sink') : null, dark, shared: !!shared };
  // Square to the way from hole to hole.
  normal.addScaledVector(tangent, -normal.dot(tangent)).normalize();
  return { position, normal, tangent, bite: biteMm * mm, bone, edge, hollow, overhung, ring };
}

// The unposed skin with the face that the recipe has at rest, whatever expression is
// on it now. The pieces of a figure in the making share it. Between the paint and the
// pieces the skin gets its last vertices, so the paint has a copy of its own.
const skins = new WeakMap();
function restingSkin(figure, painting = false) {
  const mesh = figure.lod[0].find(object => object.material.name === skin), known = skins.get(figure);
  if (known?.geometry === mesh.geometry && known.painting === painting) return known.surfaces;
  const moving = new Set(figure.meta.targets.expression), surfaces = [0, 1].map(level => skinOf(figure, level, (name, now) => moving.has(name) ? figure.recipe.morphs?.[name] ?? 0 : now));
  skins.set(figure, { geometry: mesh.geometry, painting, surfaces });
  return surfaces;
}

/**
 * The two holes of a site on the skin, and the frame of the piece. A hole `through` a
 * fold, such as a lobe or a lip, has skin across its ends: the piece holds on to the
 * first, with Z out of it and Y to the free edge. Otherwise it lies under the skin,
 * holds on to both, and has X from the second hole to the first and Z out. `single` says
 * that only the first hole counts, as for a stud.
 */
function holesOf({ near }, { position, normal, tangent, bite, edge }, single = false) {
  const faces = near(position, bite / 2 + .02);
  const find = (sign, straight = false) => {
    const q = position.clone().addScaledVector(tangent, sign * bite / 2);
    let best = null;
    for (const way of [tangent.clone().multiplyScalar(sign), ...straight ? [] : [normal]]) {
      for (const { point, face } of cast(faces, q.clone().addScaledVector(way, NEAR), way.clone().negate(), 2 * NEAR)) {
        const far = point.distanceTo(q);
        if (face.normal.dot(way) > 0 && far < (best?.far ?? NEAR)) best = { point, face, far };
      }
    }
    return best ? { point: best.point, normal: best.face.normal, face: best.face, found: true } : { point: q, normal, found: false };
  };
  const upright = (z, y, at) => {
    const up = y.clone().addScaledVector(z, -y.dot(z)).normalize();
    return new Matrix4().makeBasis(up.clone().cross(z), up, z).setPosition(at);
  };
  if (edge) {
    // Holes out of sight. The skin at the edge below them carries the piece.
    const holes = [1, -1].map(sign => ({ point: position.clone().addScaledVector(tangent, sign * bite / 2), normal: tangent.clone().multiplyScalar(sign), found: true }));
    const from = position.clone().addScaledVector(normal, -.001), hit = cast(faces, from, normal, .008)[0], at = hit?.point ?? position;
    return { faces, holes, across: true, frame: upright(tangent, normal, at), ends: hit ? [{ point: at, normal: slope(faces, at, hit.face.normal) }] : null };
  }
  const smooth = hole => Object.assign(hole, hole.found && { normal: slope(faces, hole.point, hole.normal) });
  const first = smooth(find(1)), through = first.found && (single || first.normal.dot(tangent) > first.normal.dot(normal));
  // Through a fold the channel goes straight, and not to the edge nearby.
  const second = smooth(find(-1, through)), holes = [first, second];
  if (through) {
    if (!second.found) {
      second.point = first.point.clone().addScaledVector(first.normal, -bite);
      second.normal = first.normal.clone().negate();
    }
    return { faces, holes, across: true, frame: upright(first.normal, normal, first.point), ends: [first] };
  }
  const middle = first.point.clone().lerp(second.point, .5), x = first.point.clone().sub(second.point).normalize(), z = normal.clone().addScaledVector(x, -normal.dot(x)).normalize();
  return { faces, holes, across: false, frame: new Matrix4().makeBasis(x, z.clone().cross(x), z).setPosition(middle), ends: first.found && second.found ? holes : null };
}

// The linear colour of the skin on a face, without the fine marks of its picture.
function toneOf({ meta }, { geometry, material: { color, map } }, face) {
  const { color: tint } = geometry.attributes, scale = map ? meta.appearance?.albedoReference ?? 1 : 1;
  return color.toArray().map((c, k) => c * scale * (tint && face ? face.ids.reduce((sum, i) => sum + tint.getComponent(i, k) / 3, 0) : 1));
}
// From the unposed skin to a joint in its bind pose.
function toJoint({ skeleton, bones, lod }, bone) {
  return skeleton.boneInverses[skeleton.bones.indexOf(bones[bone])].clone().multiply(lod[0].find(mesh => mesh.material.name === skin).bindMatrix);
}
// Where there is no skin near enough, the joint carries the piece.
function onJoint(figure, bone, name, frame) {
  const object = new Object3D();
  object.name = name;
  object.matrixAutoUpdate = false;
  object.matrix.multiplyMatrices(toJoint(figure, bone), frame);
  figure.bones[bone].add(object);
  object.updateMatrixWorld(true);
  return { object, levels: null, follow() {} };
}

function merge(geometry, shapes) {
  const positions = [], normals = [], colors = [], indices = [];
  for (const shape of shapes) {
    const base = positions.length / 3;
    for (const i of shape.index.array) indices.push(base + i);
    for (const v of shape.attributes.position.array) positions.push(v * mm);
    for (const v of shape.attributes.normal.array) normals.push(v);
    // Shapes without colours of their own are fully lit.
    for (const v of shape.attributes.color?.array ?? new Float32Array(shape.attributes.position.array.length).fill(1)) colors.push(v);
    shape.dispose();
  }
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  return geometry;
}

const marks = new WeakMap();
// The paint that was asked for nearest to these holes, for one piece only.
function claim(figure, holes) {
  const list = marks.get(figure) ?? [];
  let best = -1, least = .012;
  list.forEach(({ spots: [[x, y, z]] }, i) => {
    const far = Math.hypot(holes[0].point.x - x, holes[0].point.y - y, holes[0].point.z - z);
    if (far < least) [best, least] = [i, far];
  });
  return best < 0 ? null : list.splice(best, 1)[0];
}

/**
 * Pierce an adult figure. `site` is { position, normal, tangent, biteMm, bone }:
 * `position` lies halfway between the two holes, in metres and axes of the figure in its
 * bind pose, `normal` points out of the skin (for a fold: to its free edge), `tangent`
 * goes from the second hole to the first, the one that shows, `biteMm` is the flesh
 * between them and `bone` the joint that carries it. It may be a function that returns
 * this, called with { skin } once the skin is finished: `skin.near(centre, reach)` gives
 * its faces round a point. `hardware` is { kind, gauge,
 * diameter, length, ball, flat, metal, gem }. A ring hangs within `swing`, degrees in its
 * plane and out of it, or lies on the edge of a lip with `rest: 'hug'`.
 * Returns { object, holes, rings, mark, remove() }.
 */
export function pierces(figure, { site, hardware, rest = 'hang', swing = [15, 15], name = 'piercing', ...others }) {
  adultsOnly(figure);
  for (const key of Object.keys(others)) throw new RangeError('Unknown field ' + key + ' of a piercing');
  const wanted = readHardware(hardware);
  if (!['hang', 'hug'].includes(rest)) throw new RangeError('Expected rest as hang or hug');
  if (rest === 'hug' && wanted.kind === 'horseshoe') throw new RangeError('Expected a closed ring for rest hug');
  if (!Array.isArray(swing) || swing.length !== 2 || !swing.every(v => v > 0 && v <= 180)) throw new RangeError('Expected swing as two angles up to 180 degrees');
  // A wrong site fails here and not when the skin is ready.
  const known = typeof site === 'function' ? null : readSite(figure, site);
  const made = [], handle = { object: null, bone: null, anchor: null, holes: [], rings: [], mark: null, room: null };
  let hanging = null, hug = null, wire = null;

  const mesh = (part, shapes, look, kind) => {
    const label = 'Accessory_' + name.replace(/@.*/, '') + '_' + part, one = new Mesh(merge(new BufferGeometry(), shapes), new MeshStandardMaterial({ name: label, vertexColors: true, ...look }));
    one.name = 'Accessory_' + name.replace('@', '_' + part + '_');
    if (!name.includes('@')) one.name = label;
    if (kind) one.material.userData.finish = kind;
    one.castShadow = one.receiveShadow = true;
    attachMesh(figure, one, { bone: handle.bone, space: 'fitted' });
    handle.object.add(one);
    one.position.set(0, 0, 0);
    one.quaternion.identity();
    one.scale.set(1, 1, 1);
    one.updateMatrix();
    one.updateMatrixWorld(true);
    made.push(one);
    return one;
  };
  handle.remove = holdOn(figure, {
    * ready() {
      const surfaces = restingSkin(figure);
      yield;
      const at = known ?? readSite(figure, site({ skin: surfaces[0] })), { faces, holes, across, frame, ends } = holesOf(surfaces[0], at, wanted.kind === 'stud');
      yield;
      const back = frame.clone().invert(), inside = p => p.clone().applyMatrix4(back).multiplyScalar(1000), turned = v => v.clone().transformDirection(back);
      const [first, second] = holes.map(({ point, normal, face }) => ({ at: inside(point), normal: turned(normal), face })), label = 'socket_' + name.replace('@', '_');
      const towards = across ? new Vector3(0, 1, 0) : new Vector3(0, 0, 1), { gauge, diameter } = wanted;
      handle.bone = at.bone;
      const anchor = handle.anchor = ends ? createAnchor(figure.bones[at.bone], label, { ends, frame }, surfaces) : onJoint(figure, at.bone, label, frame);
      handle.object = anchor.object;
      anchor.follow(0);
      let loop = null, path = null;
      if (wanted.ring) {
        const [least, most = least] = diameter === 'fit' ? [Math.max(5, Math.ceil(2.2 * at.bite / mm) / 2), 20] : [diameter].flat();
        const sizes = Array.from({ length: Math.floor((most - least) / .5 + 1e-6) + 1 }, (_, i) => least + .5 * i), round = sizes.filter(d => .97 * d > first.at.distanceTo(second.at)), field = skinField(faces, frame), { ring } = at;
        const held = rest === 'hug' && ends && createHug({ mesh: surfaces[0].mesh, line: sectionOf(surfaces[0], frame), anchor: anchor.object, up: towards, thick: gauge });
        if (held?.long) {
          const edge = held.still(), size = sizes.find(d => held.solve(d / 2, edge).room >= -.05) ?? sizes.at(-1), { points, turn, room } = held.follow(size / 2, true);
          const centre = new Vector3(0, Math.sin(turn), Math.cos(turn)).multiplyScalar(size / 2), way = centre.clone().normalize();
          loop = { pivot: new Vector3(), centre, way, lead: new Vector3(0, -way.z, way.y), across: new Vector3(1, 0, 0), radius: size / 2, balls: [] };
          // The number of places stays the same while the lip moves.
          path = { points, holes: [{ at: new Vector3(), dark: false, sign: 1 }], count: 128 };
          handle.room = room;
          hug = () => {
            const now = held.follow(loop.radius);
            if (!now) return;
            handle.room = now.room;
            handle.rings[0].path = now.points.map(p => p.toArray());
            wireAlong(now.points, gauge, path.holes, path.count, wire);
            const { position, normal } = made[0].geometry.attributes;
            for (let i = 0; i < wire.position.length; i++) {
              position.array[i] = wire.position[i] * mm;
              normal.array[i] = wire.normal[i];
            }
            position.needsUpdate = normal.needsUpdate = true;
            made[0].geometry.computeBoundingSphere();
          };
        } else {
          // From one hole a ring hangs on the side of the edge. Two in the open share it, and so
          // do those on both sides of the wall between the nostrils.
          const way = turned(ring.way), lead = first.normal, one = across && !at.edge && !ring.shared;
          loop = ring.sink ? drape({ field, thick: gauge, sizes: round.length ? round : sizes.slice(-1), way, sink: turned(ring.sink), make: (d, way) => Object.assign(ringThrough(first.at, second.at, way, d / 2), { balls: [] }) }) : snug({ field, thick: gauge, sizes: one ? sizes : round.length ? round : sizes.slice(-1), make: d => {
            const loop = one ? ringFrom(first.at, way, lead, d / 2) : ringThrough(first.at, second.at, towards, d / 2);
            return Object.assign(loop, { balls: ringBalls(wanted, loop) });
          } });
          path = ringPath({ field, ring: loop, thick: gauge, first, second: across && !ring.sink && !ring.shared ? null : { ...second, open: true, thin: !!ring.sink, shared: ring.shared }, hidden: at.edge, dark: ring.dark });
        }
        handle.rings.push({ path: path.points.map(p => p.toArray()), pivot: loop.pivot.toArray(), centre: loop.centre.toArray(), across: loop.across.toArray(), length: loop.pivot.distanceTo(loop.centre), radius: loop.radius, wire: gauge });
      }
      yield;
      const hollow = at.hollow && { at: inside(at.hollow.position), normal: turned(at.hollow.normal), under: inside(at.hollow.under) };
      const shapes = shapesOf(wanted, { first, second, towards, loop, path, hollow });
      wire = shapes.wire;
      const metal = mesh('metal', shapes.metal, { color: wanted.color, metalness: 1, roughness: wanted.roughness });
      mirrorSkin(metal.material, shapes.balls.map(({ at, front, radius }) => ({ at: at.clone().multiplyScalar(mm), front, radius: radius * mm })), { color: toneOf(figure, surfaces[0].mesh, first.face), down: turned(new Vector3(0, -1, 0)), under: at.overhung });
      if (shapes.stones.length) {
        const clear = isClear(wanted.gem), stone = mesh('stone', shapes.stones, { color: wanted.gem, metalness: clear ? .6 : .5, roughness: .03 }, clear ? null : 'gem');
        if (clear) clearLight(stone.material, new Matrix4().makeScale(mm, mm, mm).multiply(shapes.clear[0]));
      }
      if (loop && !hug) hanging = hangRing(figure, { joint: figure.bones[at.bone], bind: toJoint(figure, at.bone), frame, anchor: anchor.object, surface: surfaces[0], meshes: made, ring: loop, line: path.points, holes: path.holes, thick: gauge, balls: loop.balls, along: swing[0], across: swing[1] });
      metal.userData.ring = handle.rings[0];
      // The holes that can be seen: not the far end of a stud, nor one in a hollow.
      const shown = wanted.kind === 'stud' || hollow || hug ? holes.slice(0, 1) : holes.filter(hole => hole.found);
      handle.holes = shown.map(({ point, normal }) => ({ point: point.toArray(), normal: normal.toArray() }));
      handle.mark = claim(figure, holes);
      if (handle.mark) {
        // The paint went on before the lips and the navel got their last shape. The flat
        // map is the same in both, so it tells where the holes are on that skin.
        const { place, spots } = handle.mark, outside = p => p.clone().multiplyScalar(mm).applyMatrix4(frame);
        // A wire leaves its mark where it goes through the skin that is drawn.
        const wide = !!at.ring.sink, all = path && !hug ? path.holes.map(({ at, out, face, dark }) => ({ point: outside(at), normal: out.clone().transformDirection(frame), face, dark, wide })) : shown;
        const known = all.map(({ face, ...hole }, i) => ({ ...hole, fold: !!hollow, foot: path ? 0 : shapes.feet[i] ?? 0, wire: path || !shapes.feet[i] ? gauge : 0 })), { near, mesh } = surfaces[0];
        handle.mark.settle(known, near, mesh.geometry.attributes.uv, wanted.kind === 'curved_barbell' && !hollow);
        const mine = all.map(({ point, normal, face, dark = false, wide = false }, i) => ({ point, normal, ...face && place(surfaces[0].flat(face, point)), foot: path ? 0 : shapes.feet[i] ?? 0, wire: path || !shapes.feet[i] ? gauge : 0, dark, wide }));
        const painted = mine.filter(({ point, foot }) => spots.some(([x, y, z, reach]) => Math.hypot(point.x - x, point.y - y, point.z - z) < reach - .001 * (foot + 2.4)));
        handle.mark.holes = painted.length ? painted : mine.slice(0, 1);
        handle.mark.place = null;
      }
    },
    follow(level) {
      if (!handle.anchor) return;
      // The light skin has another edge, so there the ring keeps its turn.
      handle.anchor.follow(hug && !level ? 0 : level);
      if (hug && !level) hug();
      // Once the figure is posed nobody else needs the skin as it was.
      if (figure.state) skins.delete(figure);
    },
    dispose() {
      hanging?.remove();
      handle.object?.removeFromParent();
      for (const one of made.splice(0)) {
        for (const list of figure.lod) if (list.includes(one)) list.splice(list.indexOf(one), 1);
        one.geometry.dispose();
        one.material.dispose();
      }
      handle.anchor = handle.object = hug = null;
    },
  });
  return handle;
}

/**
 * What a piercing leaves on the skin, for the `paint` of a plugin. The skin is painted
 * once, while the figure is made. `pierces` with the same site then finds it. `reach` is how
 * far from the holes there may be paint, in metres, if the skin still gets another shape.
 */
pierces.paint = ({ figure, tone }, { site, reach }) => {
  adultsOnly(figure);
  const [surface] = restingSkin(figure, true), { holes } = holesOf(surface, readSite(figure, typeof site === 'function' ? site({ skin: surface }) : site)), item = markOf(holes.map(({ point }) => point), tone, reach);
  const faces = holes.flatMap(({ point }) => surface.near(point, .012));
  item.place = flat => surface.unfold(faces, flat);
  if (!marks.has(figure)) marks.set(figure, []);
  marks.get(figure).push(item);
  return [item];
};
