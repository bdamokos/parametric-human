// A continuous glucose sensor on the back of the upper arm: a rigid housing on
// its adhesive, and an overpatch of tape that copies the skin below it.
// Sizes in millimetres. Round sensors measure 35 by 5 mm (FreeStyle Libre 2
// user manual), oblong ones 24 by 27.3 by 4.6 mm (Dexcom G7 user guide), and
// both guides name the back of the upper arm.
import { Color, Matrix4, Vector3 } from 'three';
import { worldPoint } from '../math.mjs';
import { RAISED } from '../shared/raised-arm.mjs';
import { clamp, fittedSkin, flatMap, lerp, mixed, mod, noise, picture, reliefTile, sleevesOn, step, surface, wear, worn } from './medical-kit.mjs';

const { abs, atan2, cos, exp, hypot, max, min, PI, sin, sqrt } = Math, tau = 2 * PI;
// Half the width round the arm, half the length along it, the power of the
// outline (2 is an ellipse), the height and the round of the shoulder.
const models = {
  disc: { a: 17.5, b: 17.5, power: 2, height: 5, shoulder: 2.1, hole: .75, rim: 2.6 },
  capsule: { a: 12, b: 13.7, power: 2.7, height: 4.6, shoulder: 2.4, hole: 0, rim: 4.2 },
};
// The site lies this far round from the outside of the arm to its back.
const behind = 58 * PI / 180, furthest = 40;
const tape = { a: 32, b: 34, power: 3.1 };

// How far an outline is from its middle in the direction `turn`.
const reach = ({ a, b, power }, turn) => (abs(cos(turn) / a) ** power + abs(sin(turn) / b) ** power) ** (-1 / power);

// The site on the arm of `side`, with the frame of the skin there. `t` runs
// along the upper arm in millimetres.
function site({ figure, side }, model) {
  const s = side > 0 ? 'l' : 'r', [shoulder, elbow] = ['upperarm_', 'lowerarm_'].map(name => worldPoint(figure.bones[name + s]));
  const along = elbow.clone().sub(shoulder), length = 1000 * along.length();
  along.normalize();
  // In the pose of the base the arms hang aside with the palms facing in.
  const out = new Vector3(side, 0, 0).addScaledVector(along, -side * along.x).normalize(), back = new Vector3(0, 0, -1);
  back.addScaledVector(along, -back.dot(along)).addScaledVector(out, -back.dot(out)).normalize();
  const way = out.multiplyScalar(cos(behind)).addScaledVector(back, sin(behind)), p = new Vector3();
  // The hem of the longest sleeve on this arm, where it passes the site.
  let hem = -Infinity;
  for (const points of [0, 1].flatMap(level => sleevesOn(figure, level))) for (let i = 0; i < points.length; i += 3) {
    p.fromArray(points, i).sub(shoulder).multiplyScalar(1000);
    const t = p.dot(along);
    if (t > hem && t > 30 && p.addScaledVector(along, -t).length() < 130 && p.dot(way) > .5 * p.length()) hem = t;
  }
  // Below a short sleeve if that is near: the tape if it fits, or the housing.
  let t = .5 * length, covered = false;
  const room = [tape.b, model.b].map(half => hem + half + 4 - t);
  if (room[0] > 0) {
    if (room[1] <= furthest) t += min(room[0], furthest);
    else covered = true;
  }
  return { s, shoulder, along, way, t, covered };
}

// The skin round the site as a flat map: `u` round the arm, `v` along it.
function mapSkin(skin, { s, shoulder, along, way, t }) {
  const onArm = skin.carriedBy(new RegExp('^(upper|lower)arm_.*' + s + '$'));
  const p = new Vector3(), n = new Vector3(), centre = shoulder.clone().addScaledVector(along, t / 1000), { points, normals } = skin;
  // The middle of the arm there, from the skin on both sides of the joint line.
  const near = [];
  for (let i = 0; i < points.length / 3; i++) if (onArm(i) > .5) {
    p.fromArray(points, 3 * i).sub(centre).multiplyScalar(1000);
    const v = p.dot(along);
    if (abs(v) < 14 && p.addScaledVector(along, -v).length() < 90) near.push(p.clone());
  }
  const middle = near.reduce((sum, q) => sum.add(q), new Vector3()).divideScalar(near.length || 1);
  centre.addScaledVector(middle, .001);
  const face = way.clone();
  let radius = 0;
  for (const q of near) { q.sub(middle); radius += q.length() / near.length; }
  const across = along.clone().cross(face).normalize();
  const project = i => {
    p.fromArray(points, 3 * i).sub(centre).multiplyScalar(1000);
    const v = p.dot(along);
    if (abs(v) > 95 || onArm(i) < .5) return null;
    p.addScaledVector(along, -v);
    const far = p.length(), turn = atan2(p.dot(across), p.dot(face));
    if (abs(turn) > 1.5 || far > 2 * radius || n.fromArray(normals, 3 * i).dot(p) < .25 * far) return null;
    return [turn * radius, v, far];
  };
  const find = flatMap(skin, project), at = new Vector3(), up = new Vector3();
  const spot = (u, v) => {
    let parts = find(u, v);
    // Past the flank of a thin arm the last skin there will do.
    for (let share = .97; !parts && share > .3; share -= .03) parts = find(share * u, share * v);
    if (!parts) throw new RangeError('Expected skin around the glucose sensor');
    return { parts, p: mixed(points, parts, at), n: mixed(normals, parts, up).normalize() };
  };
  // An arm is not round. Walk along the skin to both sides of the middle, and
  // note the way over it and the way straight to the side at each step.
  const first = spot(0, 0), start = first.p.clone(), aside = along.clone().cross(first.n).normalize(), pace = 1.5, walks = [-1, 1].map(way => {
    const steps = [[0, 0]], last = start.clone();
    for (let k = 1; k <= 38 && find(way * pace * k, 0); k++) {
      const { p: next } = spot(way * pace * k, 0), [over, beside] = steps.at(-1);
      steps.push([over + 1000 * next.distanceTo(last), max(beside + .3, way * 1000 * p.copy(next).sub(start).dot(aside))]);
      last.copy(next);
    }
    return steps;
  });
  const walk = (u, kind) => {
    const steps = walks[+(u > 0)], far = abs(u);
    let k = 1;
    while (k < steps.length - 1 && steps[k][kind] < far) k++;
    return Math.sign(u) * pace * (k - 1 + (far - steps[k - 1][kind]) / (steps[k][kind] - steps[k - 1][kind]));
  };
  // `u` counts along the skin, or straight to the side below a flat plate.
  const place = (u, v) => spot(walk(u, 0), v);
  place.below = (u, v) => spot(walk(u, 1), v);
  return place;
}

const flat = { u: new Vector3(), v: new Vector3(), n: new Vector3(), p: new Vector3() };

// A sheet on the skin between two outlines. `lift(share, turn)` is how
// high it lies, where `share` runs from the inner to the outer one.
function sheet(skin, at, { along }, { from, to, rings, columns, lift, shade, scale, below }) {
  const out = surface(), { u: U, v: V, n: N, p: P } = flat, places = [];
  for (let i = 0; i < rings; i++) for (let j = 0; j < columns; j++) {
    const turn = tau * j / columns, share = i / (rings - 1), r = lerp(from(turn), to(turn), share), u = r * cos(turn), v = r * sin(turn);
    const { parts, p, n } = (below ? at.below : at)(u, v);
    U.copy(along).cross(n).normalize();
    V.copy(n).cross(U);
    // It is lit by its slope along the radius and round the sheet.
    const h = lift(share, turn), e = .4, ku = (lift(share - e / (to(turn) - from(turn)), turn) - h) / e, kt = (lift(share, turn + e / r) - h) / e;
    N.copy(n).addScaledVector(U, ku * cos(turn) + kt * sin(turn)).addScaledVector(V, ku * sin(turn) - kt * cos(turn)).normalize();
    places.push({ parts, high: h / 1000, to: [u, v] });
    out.add(P.copy(p).addScaledVector(n, h / 1000), N, skin.blend(parts), [.5 + u / scale, .5 + v / scale], shade?.(share, turn));
  }
  out.grid(0, rings, columns, { closed: true, flip: true });
  return Object.assign(out, { places });
}

// Tape that has been worn for some days: it follows the skin, gives way in
// fine creases at the rim and has let go of it in a few places.
function wornTape(seed) {
  const grain = noise(seed), loose = [[.62, .10, .9], [2.5, .07, .55], [3.75, .13, .75], [5.35, .06, .6]].map(([turn, wide, high], i) => [turn + .5 * (grain(i, 9) - .5), wide, high]);
  const gap = (a, b) => abs((a - b + 9 * PI) % tau - PI);
  return (share, turn) => {
    let high = .34 + .05 * grain(6 * cos(turn) + 20, 6 * sin(turn) + 20);
    const rim = step(share, .72, 1);
    for (const [at, wide, up] of loose) high += up * exp(-((gap(turn, at) / wide) ** 2)) * step(share, .80, 1) ** 1.4;
    // Creases run in from the rim, each as far as it likes.
    const crease = grain(37 * turn / tau, 3, 37), ridge = exp(-(((mod(27 * turn / tau, 1) - .5) / .16) ** 2));
    return high + .16 * rim * ridge * step(crease, .52, .8);
  };
}

function weave(seed) {
  const grain = noise(seed + 3), dust = noise(seed + 5);
  // Lint and skin oil collect along the rim, and the cloth is dyed unevenly.
  return picture('Accessory_glucose_sensor_patch', 256, 256, (x, y) => {
    const u = (x - .5) * 2, v = (y - .5) * 2, rim = (abs(u) ** 3.1 + abs(v) ** 3.1) ** (1 / 3.1);
    const worn = step(rim, .84, .97) * (.35 + .65 * dust(14 * x, 14 * y)), soft = grain(9 * x, 9 * y) - .5, thread = grain(110 * x, 30 * y) - .5;
    const light = 246 + 10 * soft + 13 * thread - 34 * worn;
    return [light, light - 2 * worn, light - 5 * worn];
  });
}
const cloth = (x, y) => {
  // Plain weave: each thread rises over its neighbour and dips under the next.
  const u = 8 * x, v = 8 * y, over = (Math.floor(u) + Math.floor(v)) % 2, a = sin(PI * (u % 1)), b = sin(PI * (v % 1));
  return over ? sqrt(a) * (.55 + .45 * b) : sqrt(b) * (.55 + .45 * a);
};

// Places in a circle below the plate, which show how it lies on the skin.
const plate = (at, model) => ({ middle: at(0, 0).parts, ring: Array.from({ length: 12 }, (_, k) => {
  const turn = tau * k / 12;
  return { turn, parts: at.below(.8 * model.a * cos(turn), .8 * model.b * sin(turn)).parts };
}) });
function stand({ middle, ring }, spot) {
  const centre = spot(middle), U = new Vector3(), V = new Vector3(), p = new Vector3();
  for (const { parts, turn } of ring) {
    p.copy(spot(parts)).sub(centre);
    U.addScaledVector(p, cos(turn));
    V.addScaledVector(p, sin(turn));
  }
  const up = U.cross(V).normalize().clone();
  V.normalize();
  return { centre, up, V, U: U.crossVectors(V, up) };
}

// Flesh gives way below the middle of a flat back and the rest shows as the
// side of the housing.
const sunk = feet => max(-2.2, .5 * min(0, ...feet));

// The housing, in one piece with the joints of its middle, so that no pose bends it.
function housing(skin, at, model) {
  const out = surface(), below = plate(at, model), carrier = skin.blend(below.middle), columns = 96, p = new Vector3();
  // It stands square to the skin that carries all of it.
  const { centre, up, U, V } = stand(below, parts => mixed(skin.points, parts, new Vector3()));
  const turns = Array.from({ length: columns }, (_, j) => tau * j / columns);
  const soles = [], feet = turns.map(turn => { const r = 1.012 * reach(model, turn); const place = at.below(r * cos(turn), r * sin(turn)); soles.push(place.parts); return 1000 * p.copy(place.p).sub(centre).dot(up); });
  const base = sunk(feet), { height, shoulder, hole } = model, flatHeight = height - shoulder;
  const outline = (turn, inset) => max(0, reach(model, turn) - inset);
  const normalAt = turn => {
    const e = .01, [a, b] = [turn - e, turn + e].map(x => { const r = reach(model, x); return [r * cos(x), r * sin(x)]; }), long = hypot(b[1] - a[1], b[0] - a[0]);
    return [(b[1] - a[1]) / long, (a[0] - b[0]) / long];
  };
  const sides = turns.map(normalAt), rows = [];
  // Rows from the foot to the middle: [inset, height, lean out, lean up, shade].
  const wall = (h, inset, lean, light) => rows.push({ inset, h, out: cos(lean), up: sin(lean), light });
  rows.push({ foot: true, inset: -.35, h: 0, out: 1, up: 0, light: .62 });
  wall(.35, -.25, .1, .84); wall(1.0, -.05, .22, .96);
  // The line where the two halves of the shell meet.
  const line = .40 * height;
  wall(line - .14, .02, .1, 1); wall(line - .05, .10, -.5, .78); wall(line, .17, 0, .60); wall(line + .05, .10, .5, .78); wall(line + .14, .02, .05, 1);
  for (let k = 0; k <= 9; k++) {
    const lean = .5 * PI * k / 9;
    rows.push({ inset: shoulder * (1 - cos(lean)) + .02, h: flatHeight + shoulder * sin(lean) - .12, out: cos(lean), up: sin(lean), light: 1 });
  }
  const least = min(model.a, model.b), crown = share => height - .12 + .12 * share;
  const top = (inset, extra = {}) => rows.push({ inset, h: crown(step(inset, shoulder, least)), out: 0, up: 1, light: 1, ...extra });
  top(shoulder + 1.2);
  if (!hole) {
    // A shallow step sets the lid of the oblong one apart.
    top(shoulder + 1.9); top(shoulder + 2.05, { h: height - .2, out: -.5, up: .85, light: .86 }); top(shoulder + 2.3, { h: height - .2 });
  }
  const circle = r => ({ round: r });
  for (const share of [.62, .4, .24]) top(lerp(0, least, 1 - share), circle(share * least));
  if (hole) {
    top(0, circle(hole + .32)); top(0, { ...circle(hole + .1), out: -.35, up: .94, light: .95 });
    top(0, { ...circle(hole), h: height - .12, out: -.8, up: .6, light: .5 }); top(0, { ...circle(hole * .92), h: height - .55, out: -1, up: 0, light: .10 });
    top(0, { ...circle(.01), h: height - .9, light: .05 });
  } else top(0, circle(.01));
  const normal = new Vector3(), q = new Vector3(), points = [];
  for (const row of rows) turns.forEach((turn, j) => {
    const r = row.round ?? outline(turn, row.inset), u = r * cos(turn), v = r * sin(turn), [a, b] = row.round === undefined ? sides[j] : [cos(turn), sin(turn)];
    let h = base + row.h;
    // The foot goes down to the skin on every side, and a little into it.
    if (row.foot) h = min(feet[j], h) - .45;
    points.push([u, v, h - base, a * row.out, b * row.out, row.up]);
    q.copy(centre).addScaledVector(U, u / 1000).addScaledVector(V, v / 1000).addScaledVector(up, h / 1000);
    normal.copy(U).multiplyScalar(a * row.out).addScaledVector(V, b * row.out).addScaledVector(up, row.up).normalize();
    out.add(q, normal, carrier, [.5 + u / 40, .5 + v / 40], [row.light, row.light, row.light]);
  });
  out.grid(0, rows.length, columns, { closed: true });
  return Object.assign(out, { points, soles, below });
}

// Between the corners of a wide triangle of skin the joints would carry a fine
// sheet a little off it. Once a pose is final, lay every point back on the skin.
// What sticks to a stiff plate keeps its outline there, however the skin stretches.
function follower(skin, laid, rigid, stiff) {
  const { mesh: body } = skin, corners = new Map(), names = body.morphTargetDictionary ?? {}, raised = Object.values(RAISED).map(name => names[name]).filter(k => k !== undefined);
  for (const { places } of laid) for (const { parts } of places) for (const [i] of parts) corners.set(i, null);
  const more = rigid ? [rigid.below.middle, ...rigid.soles, ...rigid.below.ring.map(place => place.parts)] : [];
  if (stiff) for (const { parts } of stiff.below.ring) more.push(parts);
  if (stiff) for (let u = -32; u <= 32; u += 4) for (let v = -32; v <= 32; v += 4) more.push(stiff.at.below(u, v).parts);
  for (const parts of more) for (const [i] of parts) corners.set(i, null);
  const own = laid.map(({ mesh }) => mesh.geometry.attributes.position.array.slice()), normals = new Map([...corners.keys()].map(i => [i, new Vector3()]));
  const a = new Vector3(), b = new Vector3(), p = new Vector3(), n = new Vector3(), bind = new Vector3(), { index } = skin, faces = [], blend = new Matrix4();
  for (let k = 0; k < index.length; k += 3) if (corners.has(index[k]) && corners.has(index[k + 1]) && corners.has(index[k + 2])) faces.push([index[k], index[k + 1], index[k + 2]]);
  for (const i of corners.keys()) corners.set(i, { bind: new Vector3().fromArray(skin.points, 3 * i), now: new Vector3() });
  return () => {
    // The skin as fitted, also where clothes tuck it in.
    const { bones, boneInverses } = body.skeleton, { skinIndex, skinWeight } = body.geometry.attributes, up = raised.filter(k => body.morphTargetInfluences[k]), matrices = new Map(), inverse = body.bindMatrixInverse;
    const joint = j => {
      if (!matrices.has(j)) matrices.set(j, new Matrix4().multiplyMatrices(bones[j].matrixWorld, boneInverses[j]).premultiply(inverse).multiply(body.bindMatrix));
      return matrices.get(j);
    };
    for (const [i, { bind: rest, now }] of corners) {
      bind.copy(rest);
      for (const k of up) bind.addScaledVector(p.fromBufferAttribute(body.geometry.morphAttributes.position[k], i), body.morphTargetInfluences[k]);
      now.set(0, 0, 0);
      for (let k = 0; k < 4; k++) if (skinWeight.getComponent(i, k)) now.addScaledVector(p.copy(bind).applyMatrix4(joint(skinIndex.getComponent(i, k))), skinWeight.getComponent(i, k));
      normals.get(i).set(0, 0, 0);
    }
    for (const face of faces) {
      const [x, y, z] = face.map(i => corners.get(i).now);
      a.subVectors(y, x).cross(b.subVectors(z, x));
      for (const i of face) normals.get(i).add(a);
    }
    for (const normal of normals.values()) normal.normalize();
    const spot = parts => {
      const at = new Vector3();
      for (const [i, share] of parts) at.addScaledVector(corners.get(i).now, share);
      return at;
    };
    const facing = parts => {
      const at = new Vector3();
      for (const [i, share] of parts) at.addScaledVector(normals.get(i), share);
      return at;
    };
    if (stiff) {
      const { centre, U, V } = stand(stiff.below, spot);
      for (const { places } of laid) for (const place of places) {
        const [x, y] = place.to;
        let [u, v] = place.last ?? place.to;
        for (let pass = 0; pass < 4; pass++) {
          const { parts } = stiff.at.below(u, v);
          if (!parts.every(([i]) => corners.has(i))) break;
          place.parts = parts;
          place.last = [u, v];
          p.copy(spot(parts)).sub(centre).multiplyScalar(1000);
          const [du, dv] = [x - p.dot(U), y - p.dot(V)];
          if (hypot(du, dv) < .05) break;
          u += clamp(du, -4, 4);
          v += clamp(dv, -4, 4);
        }
      }
    }
    laid.forEach(({ mesh, places }, s) => {
      const { position, skinIndex: at, skinWeight: by } = mesh.geometry.attributes;
      places.forEach(({ parts, high }, v) => {
        p.set(0, 0, 0);
        n.set(0, 0, 0);
        for (const [i, share] of parts) {
          p.addScaledVector(corners.get(i).now, share);
          n.addScaledVector(normals.get(i), share);
        }
        p.addScaledVector(n.normalize(), high);
        blend.elements.fill(0);
        for (let k = 0; k < 4; k++) {
          const w = by.getComponent(v, k);
          if (w) joint(at.getComponent(v, k)).elements.forEach((e, m) => { blend.elements[m] += w * e; });
        }
        if (abs(blend.determinant()) < .02) p.fromArray(own[s], 3 * v);
        else p.applyMatrix4(blend.invert());
        position.setXYZ(v, p.x, p.y, p.z);
      });
      position.needsUpdate = true;
    });
    if (rigid) seat(rigid, joint, spot, facing);
  };
}

// Set the housing down on the posed skin, as stiff as it is. Only the edge of
// its foot goes on into the skin on every side, wherever that has gone.
function seat({ mesh, points, soles, below }, joint, spot, facing) {
  const { centre, up, U, V } = stand(below, spot), p = new Vector3(), blend = new Matrix4();
  const { position, normal, skinIndex, skinWeight } = mesh.geometry.attributes, feet = soles.map(parts => 1000 * p.copy(spot(parts)).sub(centre).dot(up)), base = sunk(feet);
  blend.elements.fill(0);
  for (let k = 0; k < 4; k++) if (skinWeight.getComponent(0, k)) joint(skinIndex.getComponent(0, k)).elements.forEach((e, m) => { blend.elements[m] += skinWeight.getComponent(0, k) * e; });
  if (abs(blend.determinant()) < .02) return;
  blend.invert();
  points.forEach(([u, v, h, a, b, c], i) => {
    const high = h + base;
    if (i < feet.length) p.copy(spot(soles[i])).addScaledVector(facing(soles[i]).normalize(), -.00045);
    else p.copy(centre).addScaledVector(U, u / 1000).addScaledVector(V, v / 1000).addScaledVector(up, high / 1000);
    p.applyMatrix4(blend);
    position.setXYZ(i, p.x, p.y, p.z);
    p.set(0, 0, 0).addScaledVector(U, a).addScaledVector(V, b).addScaledVector(up, c).transformDirection(blend);
    normal.setXYZ(i, p.x, p.y, p.z);
  });
  position.needsUpdate = normal.needsUpdate = true;
}

function glucoseSensor(context) {
  const { options, figure, side, own } = context, { model: name = 'disc', patch = false, color = '#d9b594' } = options, id = 'glucose_sensor';
  if (!Object.hasOwn(models, name)) throw new RangeError('Expected the model of glucose_sensor as disc or capsule');
  if (typeof patch !== 'boolean') throw new TypeError('Expected a boolean for glucose_sensor.patch');
  const model = models[name], frame = site({ figure, side }, model), dye = new Color(color), seed = side > 0 ? 11 : 23;
  const adhesive = new Color('#efe9df'), under = turn => reach(model, turn) - (patch ? 7 : 4), lay = wornTape(seed);
  const rim = turn => patch ? reach(tape, turn) : reach(model, turn) + model.rim;
  const look = patch
    ? { color: dye, roughness: .88, metalness: 0, kind: 'fabric', map: weave(seed), normalMap: reliefTile('Accessory_glucose_sensor_weave', 64, cloth, .045, [23, 23]) }
    : { color: adhesive, roughness: .72, metalness: 0, kind: 'fabric' };
  // Cloth lies on the skin there. Nothing under it may show through.
  if (frame.covered) return;
  const follow = [], first = {};
  for (const level of [0, 1]) {
    const skin = fittedSkin(figure, level), at = mapSkin(skin, frame), rings = level ? patch ? 12 : 5 : patch ? 26 : 7, columns = level ? 64 : patch ? 168 : 72;
    // Seen from afar the sheet lies a little higher, over the edges of a coarser skin.
    const lift = patch ? (share, ...rest) => level ? .75 : lay(share, ...rest) : () => level ? .7 : .34;
    // The last two rings turn the edge down to the skin and show how thin it is.
    const body = sheet(skin, at, frame, {
      from: under, to: rim, rings, columns, scale: 2.12 * tape.b, below: !patch,
      lift: (share, ...rest) => (share > .9999 ? .8 : 1) * lift(share, ...rest),
      shade: (share, turn) => {
        const r = lerp(under(turn), rim(turn), share), near = 1 - .38 * exp(-max(0, r - reach(model, turn)) / .9), edge = share > .9999 ? .74 : 1;
        return [near * edge, near * edge, near * edge];
      },
    });
    const lower = wear(context, id, patch ? 'patch' : 'adhesive', body.build(), first.lower ? { like: first.lower.material } : { ...look, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 }, level);
    // The soft shade that a thin edge casts on the skin beside it.
    const shade = sheet(skin, at, frame, {
      from: turn => rim(turn) - .15, to: turn => rim(turn) + 2.6, rings: 5, columns: level ? 48 : 192, scale: 80, below: !patch, lift: () => .26,
      shade: share => [1, 1, 1, .27 * (1 - step(share, .12, 1)) ** 1.6],
    });
    const soft = wear(context, id, 'shade', shade.build(), first.soft ? { like: first.soft.material } : { color: '#3a1c12', roughness: 1, metalness: 0, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 }, level);
    soft.castShadow = false;
    if (!level) Object.assign(first, { lower, soft });
    let rigid;
    if (!level) {
      rigid = housing(skin, at, model);
      rigid.mesh = wear(context, id, 'housing', rigid.build(), { color: '#f0ede6', roughness: .45, metalness: 0 });
    }
    follow.push(follower(skin, [{ mesh: lower, places: body.places }, { mesh: soft, places: shade.places }], rigid, patch ? null : { at, below: plate(at, model) }));
  }
  return { afterPose() { for (const lay of follow) lay(); } };
}

export const parts = { glucose_sensor: worn('glucose_sensor', ['shoulder_l', 'shoulder_r'], glucoseSensor, { measure: () => false, options: ['model', 'patch'] }) };
export const catalog = [{ id: 'glucose_sensor', label: 'Glucose sensor', group: 'medical', family: 'female',
  shot: { at: 'upperarm_l', offset: [.06, -.12, -.04], span: .3, az: 150, el: 8, pose: { joints: { shoulder_l: { abduct: 25 }, shoulder_r: { abduct: 12 } } } } }];
