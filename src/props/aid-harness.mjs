// MIT code · CC0 1.0 procedural geometry. The harness of a pushchair: webbing out
// of slots in the seat, pads, slides and a buckle. It lies on the empty seat, or a
// rider wears it. Metres.
import { Bone, CatmullRomCurve3, Float32BufferAttribute, MathUtils, Matrix4, Skeleton, SkinnedMesh, Uint16BufferAttribute, Vector3 } from 'three';
import { contactSurfaces } from '../shared/cloth.mjs';
import { builder, outline, v } from './parts.mjs';

// Draws it from its parts: places { p, n } on the cloth with the way out of it.
// `shoulder` and `lap` are the straps of one side, `k` = 1 on the left, `crotch`
// comes up between the legs and the `buckle` holds them together.
export function harness(b, { buckle, shoulder, lap, crotch }) {
  const { close } = b.detail;
  // A flat band of cloth through places on the seat, `half` as wide as it is.
  // A `hem` is the folded end of webbing.
  const band = (material, places, half, { thick = .0008, count = close ? 26 : Math.max(8, places.length), round = false, hem = false } = {}) => {
    const line = new CatmullRomCurve3(places.map(q => q.p)), last = places.length - 1;
    b.loft(material, Array.from({ length: count + 1 }, (_, i) => {
      const k = i / count, p = line.getPoint(k), a = Math.min(last - 1, Math.floor(k * last)), n = places[a].n.clone().lerp(places[a + 1].n, k * last - a);
      const along = line.getTangent(k), across = along.clone().cross(n).normalize(), up = across.clone().cross(along).normalize();
      const end = round ? Math.max(.03, Math.sqrt(Math.max(0, 1 - Math.abs(2 * k - 1) ** 5))) : 1;
      return outline(close ? 12 : 6, half * end, thick * (round ? Math.sqrt(end) : hem && k > .84 ? 2.6 : 1), round ? 2.6 : 8, (x, y) => p.clone().addScaledVector(across, x).addScaledVector(up, y));
    }));
  };
  // A bound slot, `turn`ed from across to along the seat.
  const slot = ({ spot }, half, turn = 0) => {
    const ring = (k, up) => outline(20, half * k, .0032 * k, 3, (x, y) => spot(x * Math.cos(turn) + y * Math.sin(turn), x * Math.sin(turn) - y * Math.cos(turn), up));
    b.cord('lining', ring(1.12, .0006), .0019, { closed: true });
    b.loft('webbing', [ring(1, .0005), ring(.02, .0005)]);
  };
  // The buckle lies on the belly: x to the left, y down the seat, z out of it.
  const { down, left } = buckle, place = (x, y, z) => buckle.p.clone().addScaledVector(left, x).addScaledVector(down, y).addScaledVector(buckle.n, z), flat = (x, y, z) => ({ p: place(x, y, z), n: buckle.n });
  const plate = (material, x, y, z, a, c, high, power = 3.5) => b.loft(material, [[-1, .02], [-1, .9], [-.55, 1], [.5, 1], [.85, .95], [1, .84], [1, .02]].map(([h, k]) => outline(24, a * k, c * k, power, (p, q) => place(x - p, y + q, z + h * high))));
  // Webbing goes through a frame with a bar in its middle.
  const slide = (places, half) => {
    const [from, to] = places.map(q => q.p), along = to.clone().sub(from), n = places[0].n, across = along.clone().cross(n).normalize();
    const corner = (s, k) => from.clone().addScaledVector(along, k).addScaledVector(across, s * half);
    b.cord('plastic', [[-1, 0], [0, -.08], [1, 0], [1.05, .5], [1, 1], [0, 1.08], [-1, 1], [-1.05, .5]].map(([s, k]) => corner(s, k)), .0021, { closed: true });
    b.rod('plastic', corner(-1, .5).toArray(), corner(1, .5).toArray(), .0018);
  };

  const piping = (pad, half) => {
    const line = new CatmullRomCurve3(pad.map(q => q.p));
    for (const s of [-1, 1]) b.cord('fabric', Array.from({ length: 13 }, (_, i) => {
      const j = i / 12, side = line.getTangent(j).cross(pad[Math.round((pad.length - 1) * j)].n).normalize();
      return line.getPoint(j).addScaledVector(side, s * half * Math.sqrt(1 - Math.abs(2 * j - 1) ** 5));
    }), .0017);
  };

  plate('plastic', 0, 0, .002, .0235, .026, .0075, 2.8);
  if (close) plate('plastic', 0, 0, .0095, .0145, .0165, .0018, 2.4);
  for (const k of [-1, 1]) {
    if (close) plate('mark', k * .0192, 0, .0092, .0026, .0085, .0016, 2.6);
    // Over the shoulder: out of its slot, under a pad, through a slide to a tongue.
    const over = shoulder(k), across = lap(k);
    band('webbing', [...over.strap, flat(k * .0135, -.038, .001)], .0115);
    band('fabric', over.pad, .0225, { thick: .0062, round: true });
    // Across the lap.
    band('webbing', [...across.strap, flat(k * .052, .006, .0015)], .0115);
    if (!close) continue;
    slot(over, .0165);
    piping(over.pad, .0225);
    slide(over.slide, .0155);
    plate('plastic', k * .0125, -.029, .001, .0092, .0125, .0024);
    // The loose end of the webbing is folded and sewn.
    slot(across, .0165, Math.PI / 2 - k * .25);
    band('webbing', [flat(k * .053, .0065, .004), ...across.tail], .0112, { hem: true });
    slide([flat(k * .046, .006, .003), flat(k * .060, .0075, .003)], .0155);
    plate('plastic', k * .034, .004, .0015, .0125, .0105, .0024);
  }
  // Between the legs, with a pad behind the buckle.
  if (close) slot(crotch, .020);
  band('webbing', [...crotch.strap, flat(0, .034, 0), flat(0, .018, 0)], .015);
  band('fabric', [...crotch.pad, flat(0, .046, -.001)], .025, { thick: .0055, round: true });
}

// How it lies on an empty seat. `on(u, t, up)` is a point of the seat: `u` across
// from -1 to 1, `t` along it from the top, and `up` above its cloth. The seat is
// `long` and `w` wide each side.
export function lying({ on, w, long }) {
  const at = (u, t, up) => { const p = on(u, t, up); return { p, n: on(u, t, up + .01).sub(p).normalize() }; };
  const spot = (u, t) => (x, y, up) => on(u + x / w, t + y / long, up);
  const middle = at(0, .43, .026), down = on(0, .47, .026).sub(on(0, .39, .026)).normalize();
  return {
    buckle: { ...middle, down, left: down.clone().cross(middle.n).normalize() },
    shoulder: k => ({ spot: spot(k * .36, .125),
      strap: [at(k * .36, .125, -.004), at(k * .355, .134, .0022), at(k * .33, .18, .008), at(k * .28, .25, .010), at(k * .19, .32, .012), at(k * .115, .365, .018)],
      pad: [at(k * .35, .145, .0085), at(k * .32, .19, .011), at(k * .28, .24, .0125), at(k * .235, .285, .0135)],
      slide: [at(k * .165, .335, .0145), at(k * .14, .351, .0165)] }),
    lap: k => ({ spot: spot(k * .70, .475), strap: [at(k * .70, .475, -.004), at(k * .67, .472, .0022), at(k * .57, .461, .0065), at(k * .45, .447, .012)],
      tail: [at(k * .44, .4505, .0165), at(k * .51, .455, .0125), at(k * .59, .4635, .0095)] }),
    crotch: { spot: spot(0, .63), strap: [at(0, .632, -.004), at(0, .622, .0022), at(0, .57, .018), at(0, .52, .026)], pad: [at(0, .60, .0095), at(0, .56, .021), at(0, .52, .0275)] },
  };
}

const arm = /^(upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)/, head = /^(head|neck|jaw|eye|tongue|lid)/, leg = /^(thigh|calf|foot|ball)/;

// The clothes of a seated rider in the frame of the chair, without sleeves:
// points with the bones that carry them.
function clothes({ skeleton }, chair) {
  const into = chair.matrixWorld.clone().invert(), points = [], kinds = skeleton.bones.map(({ name }) => arm.test(name) ? 0 : head.test(name) ? 1 : leg.test(name) ? 2 : 3);
  for (const mesh of contactSurfaces.get(skeleton) ?? []) {
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
    if (mesh.skeleton !== skeleton || !skinIndex) continue;
    for (let i = 0; i < position.count; i++) {
      const parts = [0, 0, 0, 0], bones = [];
      for (let j = 0; j < 4; j++) {
        const bone = skinIndex.getComponent(i, j), share = skinWeight.getComponent(i, j);
        parts[kinds[bone]] += share;
        if (share > 0) bones.push([skeleton.bones[bone], share]);
      }
      if (parts[0] < .3 && parts[1] < .3) points.push({ p: mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld).applyMatrix4(into), bones, leg: parts[2] > .5 });
    }
  }
  return points;
}

const blend = (a, b, w) => {
  const sum = new Map(a.map(([bone, share]) => [bone, share * (1 - w)]));
  for (const [bone, share] of b) sum.set(bone, (sum.get(bone) ?? 0) + share * w);
  return [...sum];
};

// Webbing pulled tight from one end to the other over the points between: in the
// plane of both ends and `out`, it is the hull of what lies there. A strap is as
// wide as three such lines. Returns `count` places, `lift` above the cloth.
function taut(points, from, to, out, half, count, lift) {
  const x = to.p.clone().sub(from.p).normalize(), y = out.clone().addScaledVector(x, -out.dot(x)).normalize(), z = x.clone().cross(y), d = new Vector3(), long = to.p.distanceTo(from.p);
  const lines = [-half, 0, half].map(offset => {
    const near = [];
    for (const q of points) {
      d.subVectors(q.p, from.p);
      if (Math.abs(d.dot(z) - offset) < .006 && d.dot(y) > 0 && d.dot(x) < long) near.push({ x: d.dot(x), y: d.dot(y), q });
    }
    const ends = [from, to].map(q => ({ x: d.subVectors(q.p, from.p).dot(x), y: 0, q }));
    const hull = (a, b, list) => {
      const dx = b.x - a.x, dy = b.y - a.y, long = Math.hypot(dx, dy), above = q => (dx * (q.y - a.y) - dy * (q.x - a.x)) / long, over = list.filter(q => above(q) > 2e-4);
      if (!over.length) return [];
      const top = over.reduce((most, q) => above(q) > above(most) ? q : most);
      return [...hull(a, top, over), top, ...hull(top, b, over)];
    };
    const path = [ends[0], ...hull(...ends, near), ends[1]], length = [0];
    for (let i = 1; i < path.length; i++) length.push(length[i - 1] + Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y));
    return Array.from({ length: count }, (_, i) => {
      const at = length.at(-1) * i / (count - 1), k = Math.max(1, length.findIndex(l => l >= at - 1e-9)), [a, b] = [path[k - 1], path[k]], w = (at - length[k - 1]) / (length[k] - length[k - 1] || 1);
      return { x: MathUtils.lerp(a.x, b.x, w), y: MathUtils.lerp(a.y, b.y, w), bones: blend(a.q.bones, b.q.bones, w) };
    });
  });
  // Webbing is stiff across and bends in a small radius along.
  const rows = lines[1].map((middle, i) => ({ ...middle, y: Math.max(...lines.map(line => line[i].y)), x: middle.x }));
  const soft = rows.map((row, i) => i && i < count - 1 ? { ...row, x: (rows[i - 1].x + 2 * row.x + rows[i + 1].x) / 4, y: Math.max(row.y, (rows[i - 1].y + 2 * row.y + rows[i + 1].y) / 4) } : row);
  return soft.map((row, i) => {
    const a = soft[Math.max(0, i - 1)], b = soft[Math.min(count - 1, i + 1)], n = y.clone().multiplyScalar(b.x - a.x).addScaledVector(x, a.y - b.y).normalize();
    return { p: from.p.clone().addScaledVector(x, row.x).addScaledVector(y, row.y).addScaledVector(n, i && i < count - 1 ? lift : 0), n, bones: row.bones };
  });
}

// A part of such a line, from one share of it to another, `up` above it.
const piece = (line, from, to, count, up) => Array.from({ length: count }, (_, i) => {
  const at = (from + (to - from) * i / (count - 1)) * (line.length - 1), k = Math.min(line.length - 2, Math.floor(at)), [a, b] = [line[k], line[k + 1]], n = a.n.clone().lerp(b.n, at - k).normalize();
  return { p: a.p.clone().lerp(b.p, at - k).addScaledVector(n, up), n };
});

// How a rider wears it. Every place has the bones that carry it, or the `seat`.
function worn({ on, w, long }, rider, chair, seat) {
  const points = clothes(rider, chair), fixed = [[seat, 1]], into = chair.matrixWorld.clone().invert();
  if (!points.length) throw TypeError('Expected a rider with clothes on, from `assembleChild` or `assembleHuman`');
  const joint = name => rider.bones[name].getWorldPosition(new Vector3()).applyMatrix4(into), pelvis = joint('pelvis'), neck = joint('neck_01');
  const spot = (u, t) => (x, y, up) => on(u + x / w, t + y / long, up), along = (u, stop) => { let t = .06; while (t < .74 && !stop(on(u, t, 0))) t += .004; return t; };
  const middle = pelvis.clone().lerp(neck, .24), front = y => points.reduce((most, { p, leg }) => !leg && Math.abs(p.x - middle.x) < .022 && Math.abs(p.y - y) < .012 ? Math.max(most, p.z) : most, -Infinity);
  const [high, low] = [front(middle.y + .028), front(middle.y - .028)].map(z => Number.isFinite(z) ? z : front(middle.y)), z = Math.max(front(middle.y), (high + low) / 2) + .003;
  const down = v(0, -.056, low - high).normalize(), n = v(1, 0, 0).cross(down).negate().normalize(), p = v(middle.x, middle.y, z);
  if (n.z < 0) n.negate();
  const close = points.filter(q => q.p.distanceTo(p) < .03), bones = close.reduce((sum, q, i) => blend(sum, q.bones, 1 / (i + 1)), close[0]?.bones ?? fixed);
  const buckle = { p, n, down, left: down.clone().cross(n).normalize(), bones }, end = (x, y) => ({ p: p.clone().addScaledVector(buckle.left, x).addScaledVector(down, y), bones });
  const places = [buckle, null], keep = line => { places.push(...line, null); return line; };
  const trunk = points.filter(q => !q.leg), hips = points.filter(q => q.p.z < p.z), straps = k => {
    const top = neck.clone().lerp(joint(k > 0 ? 'upperarm_r' : 'upperarm_l'), .68), above = trunk.reduce((most, { p }) => Math.hypot(p.x - top.x, p.z - top.z) < .015 ? Math.max(most, p.y) : most, top.y);
    const u = -top.x / w, t = along(u, p => p.y < above + .012), from = { p: on(u, t, 0), bones: fixed };
    const line = keep(taut(trunk, from, end(k * .0135, -.045), top.setY(above).sub(from.p), .0105, 22, .0018));
    const side = k * .70, crease = along(side, p => p.y < pelvis.y - .01), hip = { p: on(side, crease, 0), bones: fixed };
    const round = keep(taut(hips, hip, end(k * .062, .006), hip.p.clone().lerp(p, .5).sub(pelvis), .0105, 18, .0018));
    return { shoulder: { spot: spot(u, t), strap: line, pad: piece(line, .30, .72, 7, .0045), slide: piece(line, .84, .90, 2, .0025) },
      lap: { spot: spot(side, crease), strap: round, tail: piece(round, .93, .68, 4, .004) } };
  };
  // It comes up in front of whatever hangs over the lap.
  const lane = points.filter(q => !q.leg && Math.abs(q.p.x - middle.x) < .02 && q.p.y < p.y), hem = lane.reduce((most, q) => Math.max(most, q.p.z), p.z), t = along(0, q => q.y < pelvis.y && q.z > hem + .008);
  const up = keep(taut(lane, { p: on(0, t, 0), bones: fixed }, end(0, .05), v(0, 0, 1), .014, 12, .0018)), sides = { 1: straps(1), '-1': straps(-1) };
  return { places, parts: { buckle, shoulder: k => sides[k].shoulder, lap: k => sides[k].lap, crotch: { spot: spot(0, t), strap: up, pad: piece(up, .45, .95, 4, -.001) } } };
}

// Hangs every point on the bones of the nearest place.
function hang(mesh, places, bones) {
  const { position } = mesh.geometry.attributes, index = new Uint16Array(4 * position.count), weight = new Float32Array(4 * position.count), p = new Vector3(), d = new Vector3(), e = new Vector3();
  for (let i = 0; i < position.count; i++) {
    let near = Infinity, found;
    p.fromBufferAttribute(position, i);
    places.forEach((a, j) => {
      if (!a) return;
      const b = places[j + 1] ?? a, long = e.subVectors(b.p, a.p).lengthSq(), share = long ? MathUtils.clamp(d.subVectors(p, a.p).dot(e) / long, 0, 1) : 0, far = d.copy(a.p).addScaledVector(e, share).distanceToSquared(p);
      if (far < near) { near = far; found = [a, b, share]; }
    });
    found = blend(found[0].bones, found[1].bones, found[2]);
    const most = found.sort((a, b) => b[1] - a[1]).slice(0, 4), sum = most.reduce((s, [, share]) => s + share, 0);
    most.forEach(([bone, share], j) => { index[4 * i + j] = bones(bone); weight[4 * i + j] = share / sum; });
  }
  mesh.geometry.setAttribute('skinIndex', new Uint16BufferAttribute(index, 4)).setAttribute('skinWeight', new Float32BufferAttribute(weight, 4));
}

// Puts the harness round a rider as both are now. It follows the rider's clothes
// from then on, and the slots stay in the seat.
export function wearHarness(chair, seat, rider, detail, materials) {
  rider.root.updateMatrixWorld(true);
  chair.updateWorldMatrix(true, true);
  const anchor = new Bone(), { places, parts } = worn(seat, rider, chair, anchor), b = builder(detail);
  harness(b, parts);
  const group = b.group(materials, 'harness_worn'), bones = [anchor], number = bone => { let i = bones.indexOf(bone); if (i < 0) i = bones.push(bone) - 1; return i; };
  const meshes = [...group.children].map(({ geometry, material, name }) => Object.assign(new SkinnedMesh(geometry, material), { name, castShadow: true, receiveShadow: true }));
  for (const mesh of meshes) hang(mesh, places, number);
  group.clear().add(anchor, ...meshes);
  chair.add(group);
  group.updateMatrixWorld(true);
  const skeleton = new Skeleton(bones, bones.map(bone => new Matrix4().copy(bone.matrixWorld).invert()));
  for (const mesh of meshes) mesh.bind(skeleton, group.matrixWorld);
  return group;
}
