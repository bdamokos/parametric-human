// MIT code · CC0 1.0 procedural geometry. Dimensions in metres.
import {
  BoxGeometry, BufferAttribute, BufferGeometry, DynamicDrawUsage, Group, Mesh, Quaternion, Vector3,
} from 'three';
import { bikeJoints, brakeLever } from '../shared/bicycle.mjs';
import { builder, DETAIL, dress, v } from './parts.mjs';

const detail = DETAIL.live;
const up = v(0, 1, 0), forward = v(0, 0, 1);

function prop(group, materials, update) {
  const geometries = new Set();
  group.traverse(object => { if (object.isMesh) geometries.add(object.geometry); });
  let disposed = false;
  return { group, update, dispose() {
    if (disposed) return;
    disposed = true;
    group.removeFromParent();
    for (const geometry of geometries) geometry.dispose();
    for (const material of Object.values(materials)) material.dispose();
  } };
}

function block(parts, material, size, center, bevel = 0) {
  const geometry = bevel ? roundedBlock(size, bevel) : new BoxGeometry(...size);
  parts.put(material, geometry.translate(...center));
}

function roundedBlock(size, bevel) {
  const geometry = new BoxGeometry(1, 1, 1, 6, 6, 6);
  const { position, normal } = geometry.attributes;
  const half = size.map(n => n / 2);
  const inset = half.map(n => n - bevel);
  const radii = [0, 0, bevel / 2, bevel];
  const direction = new Vector3(), core = new Vector3();
  for (let i = 0; i < position.count; i++) {
    for (let j = 0; j < 3; j++) {
      const value = position.getComponent(i, j), sign = Math.sign(value);
      core.setComponent(j, sign * inset[j]);
      direction.setComponent(j, sign * radii[Math.round(Math.abs(value) * 6)]);
    }
    direction.normalize();
    normal.setXYZ(i, direction.x, direction.y, direction.z);
    core.addScaledVector(direction, bevel);
    position.setXYZ(i, core.x, core.y, core.z);
  }
  return geometry;
}

/** The box's local origin is at the centre of its cardboard shell. */
export function createCarryBox(plan) {
  const { x: width, y: height, z: depth } = plan.size;
  const edge = Math.min(width, height, depth) * .009;
  const top = height / 2, front = depth / 2, tape = width * .135;
  const parts = builder(detail);
  block(parts, 'kraft', [width, height - edge * .3, depth], [0, -edge * .15, 0], edge);
  // Two outer flaps meet under the packing tape. The tape folds over both ends.
  for (const side of [-1, 1]) {
    block(parts, side < 0 ? 'flap' : 'kraft', [width / 2 - edge * 1.4, edge * .5, depth - edge * 1.7],
      [side * (width / 4 - edge * .25), top - edge * .26, 0], edge * .23);
    block(parts, 'tape', [tape, height * .22, edge * .37], [0, top - height * .11 - edge * .5, side * (front - edge * .09)], edge * .16);
    block(parts, 'fold', [width * .94, edge * .36, edge * .15], [0, top - edge * 2.45, side * (front + edge * .05)]);
  }
  block(parts, 'tape', [tape, edge * .42, depth - edge * 1.05], [0, top - edge * .16, 0], edge * .2);
  // A small shipping label on one end, clear of the palms on the sides.
  const labelX = width * .265, labelY = height * .095, labelZ = front + edge * .055;
  block(parts, 'label', [width * .25, height * .22, edge * .3], [labelX, labelY, labelZ], edge * .14);
  for (const [i, weight] of [1, 2, 1, 1, 3, 1, 2, 1, 3, 2, 1].entries()) {
    block(parts, 'print', [width * .0046 * weight, height * .079, edge * .13],
      [labelX + (i - 5) * width * .0175, labelY - height * .037, labelZ + edge * .18]);
  }
  block(parts, 'print', [width * .132, height * .012, edge * .13],
    [labelX - width * .022, labelY + height * .06, labelZ + edge * .18]);
  const materials = dress({}, {
    kraft: { color: '#b18759', roughness: .88 }, flap: { color: '#ba9366', roughness: .9 },
    tape: { color: '#d3b382', roughness: .36 }, fold: { color: '#9e744f', roughness: .94 },
    label: { color: '#ece6d8', roughness: .78 }, print: { color: '#3e3934', roughness: .84 },
  });
  const group = parts.group(materials, 'carry-box');
  return prop(group, materials, ({ center, orientation }) => {
    group.position.copy(center);
    group.quaternion.copy(orientation);
  });
}

// The leash solver supplies 25 evenly sampled points, including both ends.
const ropePoints = 25, ropeSides = 8;
function leashRope(material, radius) {
  const positions = new BufferAttribute(new Float32Array(ropePoints * ropeSides * 3), 3).setUsage(DynamicDrawUsage);
  const normals = positions.clone().setUsage(DynamicDrawUsage);
  const indices = [];
  for (let i = 0; i < ropePoints - 1; i++) {
    for (let j = 0; j < ropeSides; j++) {
      const a = i * ropeSides + j, b = i * ropeSides + (j + 1) % ropeSides;
      indices.push(a, b, a + ropeSides, b, b + ropeSides, a + ropeSides);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', positions).setAttribute('normal', normals).setIndex(indices);
  const mesh = new Mesh(geometry, material);
  mesh.name = 'leash-rope';
  mesh.castShadow = true;
  mesh.visible = false;
  const tangent = new Vector3(), lastTangent = new Vector3();
  const normal = new Vector3(), binormal = new Vector3(), radial = new Vector3();
  const turn = new Quaternion();
  const ring = Array.from({ length: ropeSides }, (_, i) => {
    const angle = 2 * Math.PI * i / ropeSides;
    return [Math.cos(angle), Math.sin(angle)];
  });
  return { mesh, update(points) {
    lastTangent.copy(forward);
    normal.copy(up);
    for (const [i, point] of points.entries()) {
      tangent.subVectors(points[Math.min(i + 1, points.length - 1)], points[Math.max(0, i - 1)]);
      if (tangent.lengthSq() < 1e-14) tangent.copy(lastTangent);
      tangent.normalize();
      // Carry the ring orientation along the curve without changing its twist.
      normal.applyQuaternion(turn.setFromUnitVectors(lastTangent, tangent));
      binormal.crossVectors(tangent, normal);
      lastTangent.copy(tangent);
      for (const [j, [cos, sin]] of ring.entries()) {
        radial.copy(normal).multiplyScalar(cos).addScaledVector(binormal, sin);
        const index = i * ropeSides + j;
        normals.setXYZ(index, radial.x, radial.y, radial.z);
        positions.setXYZ(index, point.x + radius * radial.x, point.y + radius * radial.y, point.z + radius * radial.z);
      }
    }
    positions.needsUpdate = normals.needsUpdate = true;
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    mesh.visible = true;
  } };
}

/** A D-shaped handle in the hand's local frame, with a rope to the collar. */
export function createDogLeash(plan) {
  const { gripRadius } = plan;
  const materials = dress({}, {
    grip: { color: '#262f31', roughness: .83 }, webbing: { color: '#1a6f6a', roughness: .82 },
    binding: { color: '#2a9990', roughness: .73 }, metal: { color: '#afbdc1', metalness: .74, roughness: .35 },
  });
  const parts = builder(detail);
  parts.rod('grip', [-.060, 0, 0], [.060, 0, 0], gripRadius);
  for (const side of [-1, 1]) {
    parts.rod('grip', [side * .055, 0, 0], [side * .064, 0, 0], gripRadius * 1.07);
    parts.tube('webbing', [[side * .060, 0, .003], [side * .064, 0, .031],
      [side * .050, 0, .077], [side * .025, 0, .097], [0, 0, .105]], .0053, { fillet: .013 });
    parts.rod('binding', [side * .060, 0, .011], [side * .061, 0, .020], .006);
  }
  parts.rod('binding', [0, 0, .090], [0, 0, .109], .0067);
  const group = parts.group(materials, 'dog-leash');
  const clipParts = builder(detail);
  clipParts.rod('metal', [0, 0, -.047], [0, 0, -.030], .0062, .0052);
  clipParts.tube('metal', [[0, 0, -.041], [.012, 0, -.033], [.014, 0, -.008],
    [.008, 0, .002], [-.004, 0, .002], [-.011, 0, -.007], [-.009, 0, -.016]], .0032, { fillet: .007 });
  clipParts.rod('metal', [-.009, 0, -.016], [.003, 0, -.031], .0024);
  const clip = clipParts.group(materials, 'leash-clip');
  const rope = leashRope(materials.webbing, .0043);
  group.add(rope.mesh, clip);
  clip.visible = false;
  const inverse = new Quaternion(), direction = new Vector3();
  const points = Array.from({ length: ropePoints }, () => new Vector3());
  return prop(group, materials, ({ handle, gripTurn, line, anchor }) => {
    group.position.copy(handle);
    group.quaternion.copy(gripTurn);
    inverse.copy(gripTurn).invert();
    points.forEach((point, i) => point.copy(line[i]).sub(handle).applyQuaternion(inverse));
    clip.position.copy(anchor).sub(handle).applyQuaternion(inverse);
    direction.subVectors(clip.position, points.at(-3)).normalize();
    clip.quaternion.setFromUnitVectors(forward, direction);
    clip.visible = true;
    rope.update(points);
  });
}

const sides = [['left', 1], ['right', -1]];
const circle = (x, radius, angle) => v(x, radius * Math.cos(angle), radius * Math.sin(angle));

function bikeWheel(radius, rear, materials) {
  const b = builder(detail), half = radius * .058;
  b.lathe('tyre', [[-half * .63, radius - .031], [-half, radius - .020], [-half * .96, radius - .010],
    [-half * .66, radius - .003], [-half * .3, radius], [half * .3, radius], [half * .66, radius - .003],
    [half * .96, radius - .010], [half, radius - .020], [half * .63, radius - .031], [-half * .63, radius - .031]], [0, 0, 0], 96);
  const lip = half * .67, seat = radius - .027;
  b.lathe('rim', [[-lip, seat - .018], [-lip, seat], [lip, seat], [lip, seat - .018], [-lip, seat - .018]], [0, 0, 0], 72);
  for (const sign of [-1, 1]) {
    const wall = sign * half * .975;
    b.lathe('pinstripe', [[wall - .0003, radius - .017], [wall, radius - .015],
      [wall + .00025, radius - .014], [wall, radius - .013]], [0, 0, 0], 80);
  }
  const flange = rear ? .039 : .034;
  b.rod('metal', [-flange, 0, 0], [flange, 0, 0], .014);
  b.rod('darkMetal', [-.065, 0, 0], [.065, 0, 0], .006);
  for (const sign of [-1, 1]) {
    b.rod('rim', [sign * (flange - .004), 0, 0], [sign * (flange + .004), 0, 0], .023);
    for (let i = 0; i < 16; i++) {
      const angle = 2 * Math.PI * (i + (sign + 1) / 4) / 16;
      const hub = circle(sign * flange, .018, angle + (i % 2 ? .67 : -.67));
      const rim = circle(sign * lip * .68, seat - .013, angle);
      b.rod('metal', hub.toArray(), rim.toArray(), .00115);
      b.rod('darkMetal', rim.clone().multiplyScalar(.978).toArray(), rim.toArray(), .0016);
    }
    const reflector = circle(sign * .009, radius * .7, .77);
    const geometry = new BoxGeometry(.018, .032, .065).rotateX(.77);
    b.put('amber', geometry.translate(...reflector.toArray()));
  }
  return b.group(materials, rear ? 'rear-wheel' : 'front-wheel');
}

function mudguard(parts, axle, radius, first, last) {
  const profile = [[.020, -.004], [.020, 0], [.015, .005], [0, .008], [-.015, .005],
    [-.020, 0], [-.020, -.004], [-.013, .001], [0, .0045], [.013, .001]];
  const rows = Array.from({ length: 41 }, (_, i) => {
    const angle = first + (last - first) * i / 40;
    return profile.map(([x, lift]) => circle(x, radius + .010 + lift, angle).add(axle));
  });
  parts.loft('fender', rows);
}

function bikeFrame(bike, materials) {
  const { rear, front, saddle, grips, gripRadius, wheelRadius } = bike;
  // `fixed` stays with the frame, and `b` turns with the bar.
  const fixed = builder(detail), turning = builder(detail);
  const { grip, headTop, headBottom, seatTube, saddlePost, low, top, bend, axis } = bikeJoints(bike);
  const crank = [0, 0, 0];
  let b = fixed;
  const tube = (material, a, end, radius, tip = radius) => b.rod(material, a.toArray(), end.toArray(), radius, tip);
  b.rod('paint', crank, seatTube.toArray(), .022, .017);
  if (bend) b.tube('paint', [v(0, 0, 0), bend, headBottom], .027, { fillet: .16 });
  else b.rod('paint', crank, headBottom.toArray(), .025, .019);
  if (!bend) tube('paint', low, top, .018);
  tube('paint', headBottom, headTop, .024);
  tube('metal', seatTube, saddlePost, .013);
  tube('darkMetal', seatTube, seatTube.clone().add(v(0, .017, -.005)), .020, .018);
  for (const name of [headTop, headBottom, seatTube]) b.ball('paint', name, .018);
  b.rod('paint', [-.041, 0, 0], [.041, 0, 0], .028);
  b.rod('metal', [-.051, 0, 0], [.051, 0, 0], .012);
  for (const [, sign] of sides) {
    const dropout = rear.clone().add(v(sign * .063, 0, 0));
    tube('paint', dropout, seatTube, .0105, .012);
    tube('paint', dropout, v(sign * .026, 0, 0), .011, .013);
    tube('darkMetal', dropout, circle(sign * .020, wheelRadius + .011, -1.20).add(rear), .0027);
    b.ball('metal', dropout, .0105);
  }
  mudguard(b, rear, wheelRadius, -1.53, 1.10);
  const tail = circle(0, wheelRadius + .022, -1.37).add(rear);
  block(b, 'darkMetal', [.050, .028, .016], tail.toArray(), .006);
  block(b, 'red', [.043, .020, .005], tail.clone().add(v(0, 0, -.009)).toArray(), .002);
  saddleShell(b, saddle, saddlePost);
  b = turning;
  for (const [, sign] of sides) {
    const forkEnd = front.clone().add(v(sign * .058, 0, 0));
    const forkTop = headBottom.clone().addScaledVector(axis, -.020).add(v(sign * .040, 0, 0));
    b.tube('paint', [forkTop, forkTop.clone().lerp(forkEnd, .64).add(v(0, 0, -.014)), forkEnd], .012, { fillet: .06 });
    tube('paint', forkTop, forkTop.clone().setX(0), .012);
    tube('darkMetal', forkEnd, circle(sign * .020, wheelRadius + .011, -1.02).add(front), .0027);
    b.ball('metal', forkEnd, .0105);
  }
  mudguard(b, front, wheelRadius, -1.10, 1.17);
  const lamp = headBottom.clone().add(v(0, -.060, .040));
  tube('darkMetal', headBottom, lamp, .006);
  tube('darkMetal', lamp, lamp.clone().add(v(0, 0, .032)), .023, .020);
  tube('lamp', lamp.clone().add(v(0, 0, .031)), lamp.clone().add(v(0, 0, .036)), .018);

  const stem = grip.clone().add(v(0, -.049, .001)), bar = grip.clone().add(v(0, -.025, .046));
  tube('metal', headTop, stem, .015, .012);
  tube('metal', stem, bar, .014);
  for (const [side, sign] of sides) {
    const center = grips[side];
    const inside = center.clone().add(v(-sign * .056, 0, 0));
    const outer = center.clone().add(v(sign * .056, 0, 0));
    b.tube('metal', [bar, bar.clone().lerp(inside, .57), inside, center], .011, { fillet: .060 });
    tube('grip', inside, outer, gripRadius);
    for (const offset of [-.055, -.045, .045, .055]) {
      const collar = center.clone().add(v(sign * offset, 0, 0));
      tube('grip', collar, collar.clone().add(v(sign * .002, 0, 0)), gripRadius * 1.07);
    }
    tube('darkMetal', inside.clone().add(v(0, 0, .003)), inside.clone().add(v(0, 0, .028)), .013);
    const mount = inside.clone().add(v(0, 0, .021));
    const brake = side === 'left' ? front.clone().lerp(headBottom, .73) : rear.clone().lerp(seatTube, .48);
    const cable = [mount, bar.clone().add(v(sign * .055, .004, .064)),
      headTop.clone().add(v(sign * .038, -.045, .050))];
    if (side === 'left') cable.push(brake.add(v(sign * .012, 0, 0)));
    else {
      // The rear cable goes into the head tube, which it leaves within the frame.
      const entry = headTop.clone().lerp(headBottom, .6).add(v(-.022, 0, 0));
      cable.push(entry);
      fixed.tube('darkMetal', [entry, ...bend ? [headBottom.clone().lerp(bend, .3).add(v(-.029, 0, 0)), bend.clone().add(v(-.029, .012, 0)), v(-.032, .03, .02)] : [top.clone().lerp(low, .5).add(v(-.020, 0, 0)), low.clone().add(v(-.021, .006, 0))], brake.add(v(-.012, 0, 0))], .0024, { fillet: .07 });
    }
    b.tube('darkMetal', cable, .0024, { fillet: .05 });
  }
  return { frame: fixed.group(materials, 'bicycle-frame'), steering: turning.group(materials, 'bicycle-steering') };
}

// The blade of a brake lever, about its own pivot.
function bikeLever(bike, side, materials) {
  const b = builder(detail), { a, b: end, radius, pivot } = brakeLever(side), [from, to] = [a, end].map(p => p.clone().sub(pivot));
  b.tube('metal', [v(0, 0, 0), from, from.clone().lerp(to, .5), to], radius, { fillet: .02 });
  b.ball('metal', to, radius * 1.25);
  b.rod('darkMetal', [0, -.008, 0], [0, .008, 0], .006);
  const lever = b.group(materials, 'bicycle-brake-' + side);
  lever.position.copy(bike.grips[side]).add(pivot);
  return lever;
}

function saddleShell(b, saddle, post) {
  for (const sign of [-1, 1]) {
    const rail = post.clone().add(v(sign * .023, -.004, 0));
    b.tube('metal', [saddle.clone().add(v(sign * .033, -.019, -.082)), rail,
      saddle.clone().add(v(sign * .012, -.021, .100))], .0034, { fillet: .020 });
  }
  const shape = [[.022, .128], [.036, .107], [.032, .045], [.046, -.021], [.079, -.072],
    [.081, -.105], [.065, -.128], [0, -.140], [-.065, -.128], [-.081, -.105],
    [-.079, -.072], [-.046, -.021], [-.032, .045], [-.036, .107], [-.022, .128], [0, .135]];
  const path = (scale, height) => shape.map(([x, z]) => saddle.clone().add(v(x * scale, height, z * scale)));
  b.loft('saddle', [path(.01, -.024), path(.89, -.025), path(1, -.016), path(.94, -.006), path(.64, -.0015), path(.01, 0)]);
  b.cord('binding', path(.99, -.016), .00115, { closed: true });
}

function toothedRing(parts, x, r, count, material) {
  const w = .0024, inner = r - .009;
  parts.lathe(material, [[x - w, inner], [x - w, r], [x + w, r], [x + w, inner], [x - w, inner]], [0, 0, 0], count * 2);
  for (let i = 0; i < count; i++) {
    const angle = 2 * Math.PI * i / count, tooth = circle(x, r + .0013, angle);
    parts.put(material, new BoxGeometry(.004, .0044, r * .085).rotateX(angle).translate(...tooth.toArray()));
  }
}

function drivetrain(bike, materials) {
  const { rear, pedalOffset, crankLength } = bike;
  const ringX = -Math.min(.060, pedalOffset * .6), chainring = .078, cog = .032;
  const b = builder(detail), rearRing = builder(detail);
  toothedRing(rearRing, ringX, cog, 20, 'darkMetal');
  const teeth = rearRing.group(materials, 'rear-cog');
  const axis = rear.clone().setX(0).normalize(), normal = v(0, -axis.z, axis.y);
  const slope = (chainring - cog) / Math.hypot(rear.y, rear.z);
  for (const sign of [-1, 1]) {
    const run = axis.clone().multiplyScalar(slope).addScaledVector(normal, sign * Math.sqrt(1 - slope * slope));
    const front = run.clone().multiplyScalar(chainring + .002).setX(ringX);
    const back = rear.clone().addScaledVector(run, cog + .002).setX(ringX);
    b.rod('darkMetal', front.toArray(), back.toArray(), .0036);
    for (let d = .010; d < front.distanceTo(back); d += .0127) {
      const pin = front.clone().lerp(back, d / front.distanceTo(back));
      b.rod('chain', pin.clone().add(v(-.004, 0, 0)).toArray(), pin.clone().add(v(.004, 0, 0)).toArray(), .0025);
    }
  }
  const chain = b.group(materials, 'bicycle-chain');
  const crankParts = builder(detail);
  toothedRing(crankParts, ringX, chainring, 44, 'darkMetal');
  for (let i = 0; i < 5; i++) {
    const angle = i * 2 * Math.PI / 5;
    crankParts.rod('darkMetal', circle(ringX, .011, angle).toArray(), circle(ringX, chainring - .004, angle + .13).toArray(), .007);
  }
  for (const [, sign] of sides) {
    const shoulder = sign * pedalOffset * .54, end = sign * (pedalOffset - .053);
    crankParts.rod('metal', [sign * .043, 0, 0], [shoulder, 0, 0], .015);
    crankParts.rod('metal', [shoulder, 0, 0], [end, sign * crankLength, 0], .012, .008);
    crankParts.rod('darkMetal', [end, sign * crankLength, 0], [sign * pedalOffset, sign * crankLength, 0], .0048);
  }
  return { chain, teeth, cranks: crankParts.group(materials, 'bicycle-cranks') };
}

function bikePedal(materials, name) {
  const b = builder(detail);
  block(b, 'pedal', [.087, .016, .075], [0, -.010, 0], .005);
  for (const z of [-.028, -.010, .010, .028]) {
    block(b, 'grip', [.075, .004, .006], [0, -.002, z], .001);
  }
  for (const z of [-.038, .038]) block(b, 'amber', [.061, .008, .003], [0, -.011, z], .0013);
  return b.group(materials, name + '-pedal');
}

/** A touring bicycle with its origin at the crank axle and +Z forward. */
export function createBicycle(plan) {
  const { bike } = plan;
  const materials = dress({}, {
    paint: { color: '#347d82', roughness: .34, metalness: .42 },
    metal: { color: '#bec7c9', roughness: .36, metalness: .77 },
    rim: { color: '#b5c5c6', roughness: .33, metalness: .64 },
    darkMetal: { color: '#373f42', roughness: .42, metalness: .58 },
    fender: { color: '#405858', roughness: .38, metalness: .36 },
    pinstripe: { color: '#9b9b80', roughness: .79 },
    chain: { color: '#686a62', roughness: .51, metalness: .58 },
    tyre: { color: '#25282a', roughness: .86 },
    grip: { color: '#2c2928', roughness: .84 }, pedal: { color: '#353637', roughness: .69 },
    saddle: { color: '#4d3025', roughness: .67 }, binding: { color: '#9c6a50', roughness: .7 },
    amber: { color: '#cf7d2a', roughness: .32 }, red: { color: '#a82e30', roughness: .36 },
    lamp: { color: '#e5e5d6', roughness: .22 },
  });
  const group = new Group();
  group.name = 'bicycle';
  const front = bikeWheel(bike.wheelRadius, false, materials);
  const rear = bikeWheel(bike.wheelRadius, true, materials);
  front.position.copy(bike.front);
  rear.position.copy(bike.rear);
  const { chain, teeth, cranks } = drivetrain(bike, materials);
  rear.add(teeth);
  const pedals = { left: bikePedal(materials, 'left'), right: bikePedal(materials, 'right') };
  const { frame, steering } = bikeFrame(bike, materials), { axis, headTop } = bikeJoints(bike);
  const levers = { left: bikeLever(bike, 'left', materials), right: bikeLever(bike, 'right', materials) };
  steering.add(front, levers.left, levers.right);
  group.add(frame, steering, rear, chain, cranks, pedals.left, pedals.right);
  return prop(group, materials, frame => {
    group.position.copy(frame.origin);
    group.quaternion.copy(frame.orientation);
    steering.quaternion.setFromAxisAngle(axis, -(frame.steer ?? 0));
    steering.position.copy(headTop).sub(headTop.clone().applyQuaternion(steering.quaternion));
    front.rotation.x = rear.rotation.x = frame.wheelAngle;
    cranks.rotation.x = frame.angle;
    for (const [side] of sides) {
      levers[side].rotation.y = brakeLever(side, frame.brake?.[side] ?? frame.brake).turn;
      pedals[side].position.copy(frame.pedals[side]);
      pedals[side].rotation.x = -(frame.pedalPitch?.[side] ?? frame.feet[side].pitch);
    }
  });
}
