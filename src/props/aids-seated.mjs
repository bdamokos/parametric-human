// MIT code · CC0 1.0 procedural geometry. Light bodies of a wheelchair, a power
// chair and scooters, drawn from their records. Metres.
import { Matrix4, MeshStandardMaterial, Quaternion } from 'three';
import { turned } from './aid-joints.mjs';
import { builder, DETAIL, outline, v } from './parts.mjs';

const X = v(1, 0, 0), both = [1, -1];

// A cushion or a panel with rounded edges. `half` is its half width, thickness
// and length; `tilt` leans it back about X.
export function slab(b, material, centre, half, { tilt = 0, power = 4, count = 28 } = {}) {
  const turn = new Quaternion().setFromAxisAngle(X, tilt), c = v(...centre), [w, h, l] = half, edge = Math.min(h, .03, .9 * w, .9 * l);
  b.loft(material, [[-1, 0], [-1, -edge], [-.6, -.25 * edge], [0, 0], [.6, -.25 * edge], [1, -edge], [1, 0]].map(([y, inset], i) => {
    const end = i === 0 || i === 6;
    return outline(count, end ? .001 : w + inset, end ? .001 : l + inset, power, (x, z) => v(x, y * h, z).applyQuaternion(turn).add(c));
  }));
  // Piping where the cover of a cushion is sewn together.
  if (material === 'fabric' && w > .1 && b.detail.close) for (const y of h > .025 ? [-.6, .6] : [0])
    b.cord('fabric', outline(count, w - .25 * edge * Math.abs(y / .6), l - .25 * edge * Math.abs(y / .6), power, (x, z) => v(x, y * h, z).applyQuaternion(turn).add(c)), .0024, { closed: true });
}

// A flat plate that stands along the chair, with rounded corners.
const plate = (b, material, [x, y, z], [w, h, l]) => b.loft(material, [[-1, .01], [-1, 1], [1, 1], [1, .01]].map(([side, k]) => outline(40, l * k, h * k, 9, (c, a) => v(x + side * w, y + a, z + c))));

// Upright bodywork: [height, half width, half length, middle] from the bottom up.
const shell = (b, material, rows, power = 4) => b.loft(material, [[rows[0][0], .001, .001, rows[0][3]], ...rows, [rows.at(-1)[0], .001, .001, rows.at(-1)[3]]]
  .map(([y, w, l, z]) => outline(32, w, l, power, (x, e) => v(x, y, z + e))));

// A mudguard over a wheel, from one angle to another with 0 at the top.
function guard(b, material, x, [y, z], r, w, from, to) {
  const rows = [], n = b.detail.bend * 2;
  for (let i = 0; i <= n; i++) {
    const a = from + (to - from) * i / n, s = Math.sin(a), c = Math.cos(a);
    rows.push([[-w, -.035], [-w, .0], [-w * .75, .012], [w * .75, .012], [w, 0], [w, -.035]].map(([dx, dr]) => v(x + dx, y + (r + dr) * c, z + (r + dr) * s)));
  }
  b.loft(material, rows, { close: false, both: true });
}

const lean = ([, seat], [, y, z], height) => ({ tilt: -.1, at: up => [0, seat + up, z - .1 * (seat + up - y)], height });

// What holds the armrest, the guard and the leg support, and the parking brake.
function joints(b, k, { contacts: { seat, feet: { left: foot } }, seat: { arms }, wheels: { fixed } }, { rail, rear, front, x }) {
  const s = seat[1], at = (px, y, z) => [k * px, y, z];
  b.rod('plastic', at(x, s + .02, rear), at(arms.x + .004, s + .02, rear + .01), .014);
  b.rod('plastic', at(x, rail, front - .1), at(arms.x - .01, rail + .02, front - .1), .014);
  for (const [y, z] of [[s + .035, -.375], [s + .035, -.2], [arms.y - .06, -.375], [arms.y - .06, -.2]]) b.ball('metal', v(...at(arms.x - .013, y, front + z)), .0055, [.4, 1, 1]);
  const top = [x, rail, front + .09], end = [x * .95, foot[1], foot[2] + .012], down = t => at(...top.map((p, i) => p + t * (end[i] - p)));
  b.rod('plastic', down(.72), down(.9), .0148);
  b.ball('metal', v(...down(.8)).add(v(k * .014, 0, 0)), .007, [.6, 1, 1]);
  b.rod('plastic', at(x, rail, front + .012), at(x, rail, front + .045), .0165);
  // The shoe stands just off the tyre while the brake is released.
  const y = rail + .032, z = fixed.z + Math.sqrt((fixed.r + .018) ** 2 - (y - fixed.r) ** 2);
  b.rod('plastic', at(x - .015, rail, z + .02), at(x + .022, rail, z + .02), .018);
  b.tube('metal', [at(x + .02, rail + .004, z + .024), at(x + .024, y, z), at(fixed.x + .016, y, z)], .0055, { fillet: .012 });
  b.tube('metal', [at(x + .022, rail, z + .02), at(x + .026, rail + .05, z + .05), at(x + .03, rail + .115, z + .06)], .005, { fillet: .03 });
  b.rod('tyre', at(x + .03, rail + .1, z + .058), at(x + .032, rail + .15, z + .066), .0095, .011);
}

function wheelchair(b, thing) {
  const { contacts: { seat, back, feet }, seat: { width, arms }, handles, wheels: { fixed, casters } } = thing, w = width / 2, s = seat[1];
  const x = handles.x, rail = s - .07, low = .24, rear = back[2] + .005, front = .206, top = back[2] - .1 * (handles.y - back[1]) - .01, foot = feet.left;
  for (const k of both) {
    b.tube('frame', [[k * x, rail, rear - .01], [k * x, rail, front], [k * x, low, front], [k * x, low, rear - .03]], .0125);
    b.tube('frame', [[k * x, low, rear], [k * x, s - .04, rear], [k * x, handles.y, top], [k * x, handles.y, handles.z]], .0115, { fillet: .035 });
    b.rod('tyre', [k * x, handles.y, handles.z + .055], [k * x, handles.y, handles.z - .06], handles.radius);
    // Leg support and footplate.
    b.tube('frame', [[k * x, rail, front], [k * x, rail, front + .09], [k * x * .95, foot[1], foot[2] + .012]], .0115, { fillet: .045 });
    slab(b, 'plastic', [k * foot[0], foot[1] - .008, foot[2] + .005], [.075, .008, .1]);
    b.rod('plastic', [k * x * .95, foot[1] + .002, foot[2]], [k * (foot[0] + .06), foot[1] - .006, foot[2]], .009);
    // Armrest with a clothes guard.
    b.tube('frame', [[k * arms.x, s + .02, rear + .01], [k * arms.x, arms.y - .035, rear + .03], [k * arms.x, arms.y - .035, front - .17], [k * (arms.x - .015), rail + .02, front - .1]], .0085);
    slab(b, 'fabric', [k * arms.x, arms.y - .014, arms.z - .13], [.026, .014, .135]);
    plate(b, 'plastic', [k * (arms.x - .011), (s + arms.y) / 2 - .015, front - .285], [.002, (arms.y - s) / 2 - .03, .105]);
    b.rod('plastic', [k * x, fixed.r, fixed.z], [k * (fixed.x - .02), fixed.r, fixed.z], .015);
    b.rod('plastic', [k * x, s - .19, fixed.z], [k * x, fixed.r - .02, fixed.z], .02);
    // Close by, the frame's part of the head sits on the housing of the fork.
    if (b.detail.close) turned(b, 'plastic', v(k * casters.x, 2 * casters.r + .0744, casters.z), v(0, 1, 0), [[0, 0], [0, .0197], [.0006, .0207], [.0320, .0207], [.0350, .0190], [.0366, .0145], [.0372, .0080], [.0372, 0]]);
    else b.rod('plastic', [k * casters.x, low - .05, casters.z], [k * casters.x, low + .02, casters.z], .017);
    b.rod('plastic', [k * x, low, casters.z], [k * casters.x, low, casters.z], .014);
    if (thing.lever) b.rod('tyre', [k * thing.lever.x, thing.lever.y - .012, rear - .03], [k * thing.lever.x, thing.lever.y - .012, thing.lever.z - .02], .0145);
    b.rod('frame', [k * x, low, .02 * k], [-k * x, rail, .02 * k], .012);
    b.rod('metal', [k * x, rail + .03, rear + .015], [k * x, rail + .03, front - .005], .0115);
    if (b.detail.close) joints(b, k, thing, { rail, rear, front, x });
  }
  slab(b, 'fabric', [0, s - .02, 0], [w, .02, .21], { power: 7 });
  const { tilt, at } = lean(seat, back), h = handles.y - .05 - s;
  const [bx, by, bz] = at(h / 2 + .01);
  slab(b, 'fabric', [bx, by, bz - .016], [w - .005, .015, h / 2], { tilt: -Math.PI / 2 + tilt, power: 6 });
}

// A removable rubber block with a rounded tread and a recessed seam.
// The back corners fit between the two posts of the built chair's heel loop.
function riser(root, side, resting) {
  const b = builder(DETAIL.live), tyre = root.userData.materials?.tyre;
  const rubber = tyre?.isMaterial ? tyre : new MeshStandardMaterial({ name: 'rubber', color: '#1d1e20', roughness: .92 });
  const rings = [[0, .001, .001], [0, .056, .082], [.003, .061, .087], [.031, .061, .087], [.034, .058, .084], [.034, .001, .001]];
  b.loft('rubber', rings.map(([y, w, l]) => outline(32, w, l, 5, (x, z) => v(x, y, z + .009))));
  slab(b, 'rubber', [0, .037, .009], [.063, .003, .089], { power: 5 });
  const [part] = b.group({ rubber }, 'riser_' + side).children;
  // On a GLB the insert owns its material. The light chair owns its rubber.
  const geometry = part.geometry;
  if (rubber !== tyre) geometry.addEventListener('dispose', () => rubber.dispose());
  const plate = root.getObjectByName('footplate_' + side) ?? root;
  // The target is in chair coordinates. Take out all the transforms leading
  // to the hinge, using its resting rotation even on a seek to a folded plate.
  const frame = new Matrix4(), local = new Matrix4();
  for (let o = plate; o !== root; o = o.parent)
    frame.premultiply(o.matrixAutoUpdate ? local.compose(o.position, resting.get(o) ?? o.quaternion, o.scale) : o.matrix);
  plate.add(part);
  part.matrixAutoUpdate = false;
  return { part, geometry, toPlate: frame.invert() };
}

// The light plates are in the frame. Built ones pivot at their own origins.
// Keep the inserts on the boards as they fold, and remove them on an empty seat.
const inserts = new WeakMap();
export function fitRisers(root, risers, resting) {
  if (!risers && !root.userData.footplateRisers) return;
  let pair = inserts.get(root);
  // Object3D.clone copies the children and serializes userData. The original
  // chair still owns the copied meshes' shared geometry and material.
  if (!pair && root.userData.footplateRisers)
    for (const side of ['left', 'right']) root.getObjectByName('riser_' + side + '_rubber')?.removeFromParent();
  pair ??= {};
  for (const side of ['left', 'right']) {
    const lift = risers?.[side];
    if (lift) {
      const { part, toPlate } = pair[side] ??= riser(root, side, resting);
      part.matrix.makeScale(1, lift.height / .04, 1).setPosition(...lift.at).premultiply(toPlate);
      part.matrix.decompose(part.position, part.quaternion, part.scale);
      part.matrixWorldNeedsUpdate = true;
    } else if (pair[side]) {
      const { part, geometry } = pair[side];
      part.removeFromParent();
      geometry.dispose();
      delete pair[side];
    }
  }
  if (risers) { inserts.set(root, pair); root.userData.footplateRisers = true; }
  else { inserts.delete(root); delete root.userData.footplateRisers; }
}

// Seat and back cushions, with bolsters where the person leans in.
function captain(b, thing, { height, head }) {
  const { contacts: { seat, back }, seat: { width } } = thing, w = width / 2, s = seat[1], { tilt, at } = lean(seat, back);
  slab(b, 'fabric', [0, s - .045, 0], [w - .01, .045, w - .02], { power: 5 });
  const [, y, z] = at(height / 2 + .02);
  slab(b, 'fabric', [0, y, z - .04], [w - .015, .04, height / 2], { tilt: -Math.PI / 2 + tilt, power: 5 });
  for (const k of both) slab(b, 'fabric', [k * (w - .06), y, z - .02], [.04, .035, height / 2 - .05], { tilt: -Math.PI / 2 + tilt, power: 3 });
  slab(b, 'plastic', [0, y - .01, z - .085], [w - .06, .015, height / 2 - .05], { tilt: -Math.PI / 2 + tilt });
  const [, , low] = at(0);
  for (const k of both) b.tube('plastic', [[k * .13, s - .085, 0], [k * .13, s - .085, low - .1], [k * .13, y, z - .1]], .016, { fillet: .05 });
  if (head) {
    const [, hy, hz] = at(height + .13);
    slab(b, 'fabric', [0, hy, hz - .05], [.14, .04, .065], { tilt: -Math.PI / 2, power: 3 });
    for (const k of both) b.rod('metal', [k * .05, hy - .16, hz - .055], [k * .05, hy, hz - .055], .008);
  }
}

function armrest(b, k, x, y, z, length, foot) {
  slab(b, 'fabric', [k * x, y - .018, z], [.033, .018, length / 2]);
  b.tube('plastic', [[k * x, y - .045, z + length * .3], [k * x, y - .045, z - length * .25], [k * x * .93, foot, z - length * .3]], .013);
}

function powerChair(b, thing) {
  const { contacts: { seat, feet }, wheels: { fixed, casters, rear } } = thing, foot = feet.left, s = seat[1];
  shell(b, 'plastic', [[.07, .13, .22, -.045], [.11, .15, .26, -.045], [.3, .16, .29, -.045]]);
  shell(b, 'paint', [[.3, .18, .3, -.045], [.33, .2, .305, -.045], [.36, .2, .285, -.045], [.37, .18, .26, -.045]]);
  shell(b, 'plastic', [[.37, .12, .13, -.02], [s - .09, .1, .11, 0]]);
  for (const k of both) {
    guard(b, 'paint', k * fixed.x, [fixed.r, fixed.z], fixed.r + .012, .036, -1.0, .95);
    b.tube('plastic', [[k * .15, .22, 0], [k * .2, .22, .16], [k * casters.x, .2, casters.z]], .017);
    b.tube('plastic', [[k * .13, .2, fixed.z - .15], [k * rear.x, .2, rear.z]], .02);
    b.rod('plastic', [k * .1, fixed.r, fixed.z], [k * (fixed.x - .03), fixed.r, fixed.z], .045);
    for (const [w, d] of [[casters, 1], [rear, 1]]) b.rod('plastic', [k * w.x, .18 * d, w.z], [k * w.x, .25, w.z], .024);
    slab(b, 'plastic', [k * foot[0], foot[1] - .009, foot[2]], [.072, .009, .12]);
    slab(b, 'fabric', [k * .1, .33, .305], [.06, .02, .08], { tilt: Math.PI / 2 + .25 });
  }
  b.tube('plastic', [[0, s - .1, .2], [0, .4, .24], [0, foot[1] - .005, foot[2] - .13]], .024, { fillet: .06 });
  b.rod('plastic', [-foot[0], foot[1] - .012, foot[2] - .11], [foot[0], foot[1] - .012, foot[2] - .11], .011);
  slab(b, 'plastic', [0, s - .1, 0], [.21, .012, .2]);
  captain(b, thing, { height: .53, head: true });
}

function scooter(b, thing) {
  const { contacts: { seat, feet }, wheels: { fixed, steered }, tiller, seat: { arms } } = thing, s = seat[1], floor = feet.left[1], single = steered.x === 0;
  const w = fixed.x - .03, tail = fixed.z, nose = steered.z, axle = fixed.r;
  // Deck, rear body and the post of the seat.
  slab(b, 'plastic', [0, floor - .018, (nose + tail) / 2 - .02], [single ? .2 : .235, .018, (nose - tail) / 2 - .1], { power: 5 });
  shell(b, 'plastic', [[.08, w - .12, .19, tail], [axle, w - .07, .22, tail + .02], [fixed.r * 2 + .02, w - .08, .2, tail + .03]]);
  shell(b, 'paint', [[fixed.r * 2 + .02, w - .06, .21, tail + .03], [fixed.r * 2 + .05, w - .07, .2, tail + .03]]);
  b.rod('metal', [0, fixed.r * 2, 0], [0, s - .08, 0], .028);
  for (const k of both) {
    guard(b, 'paint', k * fixed.x, [axle, fixed.z], fixed.r + .022, .052 * (single ? .75 : 1), -1.35, 1.1);
    armrest(b, k, arms.x, arms.y, arms.z - .16, .32, s - .05);
    b.ball('mark', v(k * (w - .11), axle + .06, tail - .2), .02, [1.4, .7, .4]);
  }
  captain(b, thing, { height: single ? .37 : .47, head: !single });
  if (single) {
    guard(b, 'paint', 0, [steered.r, nose], steered.r + .02, .045, -.9, 1.1);
    b.tube('plastic', [[0, floor - .02, nose - .2], [0, .23, nose - .1], [0, tiller.at[1] + .01, tiller.at[2]]], .035, { fillet: .06 });
  } else {
    shell(b, 'paint', [[.13, .09, .13, nose - .01], [.2, .11, .16, nose], [.3, .16, .13, nose], [.345, .1, .08, nose]], 3.2);
    slab(b, 'plastic', [0, .16, nose + .14], [.12, .035, .025]);
    for (const k of both) {
      guard(b, 'paint', k * (steered.x - .02), [steered.r, nose], steered.r + .025, .055, -1.25, 1.15);
      b.ball('mark', v(k * .045, .255, nose + .135), .026, [1, 1, .4]);
      b.rod('plastic', [0, steered.r, nose], [k * (steered.x - .04), steered.r, nose], .018);
    }
  }
}

// The part that turns with the hands: column, dash, bars and basket. Its Y axis
// is the one that it turns about.
function tillerOf(thing, detail, materials) {
  const { at, rake, grips: { x, y, z, radius } } = thing.tiller, b = builder(detail), single = thing.wheels.steered.x === 0;
  const pivot = v(...at), turn = new Quaternion().setFromAxisAngle(X, -rake * Math.PI / 180), back = turn.clone().invert();
  const local = (px, py, pz) => v(px, py, pz).sub(pivot).applyQuaternion(back), up = Math.hypot(y - at[1], z - at[2]), k = single ? .85 : 1;
  b.rod('plastic', [0, .02, 0], [0, up - .05, 0], single ? .021 : .05, single ? .021 : .055);
  const dash = [];
  for (const [h, w, l] of [[-.07, .06, .05], [-.02, .1, .09], [.02, .11, .1], [.035, .1, .09], [.036, .001, .001]])
    dash.push(outline(28, w * k, l * k, 3, (px, pz) => v(px, up + h, pz + .035)));
  b.loft('plastic', [dash[0].map(() => dash[0][0].clone().setX(0).setZ(.035)), ...dash]);
  for (const s of both) {
    // A closed loop out from the dash, back along the grip and in again.
    b.tube('tyre', [local(s * .07, y + .005, z + .13), local(s * x, y, z + .11), local(s * x, y - radius, z - .1), local(s * .08, y - .02, z - .05)], radius * .85, { fillet: .045 });
    b.rod('tyre', local(s * x, y - radius, z + .055).toArray(), local(s * x, y - radius, z - .055).toArray(), radius);
    b.rod('metal', local(s * .1 * k, y - .04, z + .02).toArray(), local(s * (x - .05), y - .035, z + .01).toArray(), .005);
  }
  const g = single ? { y0: .45, y1: .645, w: .14, z: at[2] + .02, l: .08 } : { y0: .53, y1: .75, w: .175, z: at[2] + .04, l: .09 };
  const net = [[g.y1, 1], [g.y1 - .008, 1.02], [g.y0 + .02, .84], [g.y0, .78], [g.y0, .02]].map(([h, q]) => outline(28, g.w * q, g.l * q, 6, (px, pz) => local(px, h, g.z + pz + g.l * .2)));
  b.loft('metal', net, { both: true });
  const group = b.group(materials, 'tiller');
  group.position.copy(pivot);
  group.quaternion.copy(turn);
  return group;
}

// Armrests that move up and down, one with the box that carries the stick.
function armrestsOf(thing, detail, materials) {
  const { seat: { arms }, contacts: { seat }, joystick } = thing;
  return both.map(k => {
    const b = builder(detail), side = k > 0 ? 'left' : 'right', stick = joystick?.at[0] * k > 0;
    armrest(b, k, arms.x, arms.y, arms.z - .12, .34, seat[1] - .06);
    if (stick) { const [x, y, z] = joystick.at; slab(b, 'plastic', [x, y - .046, z], [.036, .026, .048]); }
    const group = b.group(materials, 'armrest_' + side);
    if (stick) group.add(stickOf(thing, detail, materials));
    return group;
  });
}

function stickOf({ joystick: { at, height } }, detail, materials) {
  const b = builder(detail);
  b.ball('tyre', v(0, -.004, 0), .02, [1, .7, 1]);
  b.rod('plastic', [0, 0, 0], [0, height * .5, 0], .008);
  b.ball('plastic', v(0, height * .74, 0), height * .26, [.95, 1, .95]);
  const group = b.group(materials, 'joystick');
  group.position.set(...at);
  return group;
}

export const bodies = { wheelchair, power_chair: powerChair, scooter };

export function controls(thing, detail, materials) {
  return [thing.tiller && tillerOf(thing, detail, materials), ...thing.joystick && thing.seat?.arms ? armrestsOf(thing, detail, materials) : [thing.joystick && stickOf(thing, detail, materials)]].filter(Boolean);
}
