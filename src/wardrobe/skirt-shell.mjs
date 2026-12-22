import { garmentGrain } from './grain.mjs';
import { BufferGeometry, Float32BufferAttribute, MathUtils, Uint16BufferAttribute, Vector3 } from 'three';
import { bindGarment, cutGarment, fittedPositions, hideCovered, posedWriter, skinBlender } from '../garment.mjs';
import { worldPoint } from '../math.mjs';
import { motionPanel } from '../shared/cloth.mjs';
import { relaxSkirt } from './cloth-settle.mjs';
import { armTest, waist } from './patterns.mjs';
import { panelGrain } from './textiles.mjs';

const { abs, sin, cos, PI, max, min } = Math;
const { lerp, clamp, smoothstep } = MathUtils;
const turn = 2 * PI;
// Keep the halfway line below even the long edges on the coarse lower
// back. Otherwise the other cut changes interpolation at the waist seam.
const yoke = .12;

// Cut both edges of the yoke on the actual body. In particular, keep *all*
// the corners of the top edge, with the same offset and weights as the shirt.
function waistline(body, belt, arm) {
  const { geometry, inset } = cutGarment(body, (p, i) => arm(i) ? -1 : min(belt - p.y, p.y - belt + yoke),
    { thickness: .008 });
  const { position } = geometry.attributes, blend = skinBlender(geometry.attributes);
  const top = [], bottom = [];
  inset.forEach((depth, i) => {
    if (depth !== 0) return;
    const p = new Vector3().fromBufferAttribute(position, i);
    (p.y > belt - yoke / 2 ? top : bottom).push({ p, i });
  });
  for (const ring of [top, bottom]) {
    const front = max(...ring.map(v => v.p.z)), back = min(...ring.map(v => v.p.z));
    const width = max(...ring.map(v => abs(v.p.x)));
    for (const v of ring) v.a = Math.atan2(v.p.x / width, (2 * v.p.z - front - back) / (front - back));
    ring.sort((a, b) => a.a - b.a);
  }
  function sample(ring, a) {
    let j = ring.findIndex(v => v.a > a);
    if (j < 0) j = 0;
    const b = ring[j], c = ring.at(j - 1);
    const t = (a - c.a + (a < c.a ? turn : 0)) / (b.a - c.a + (j ? 0 : turn));
    return { p: c.p.clone().lerp(b.p, t), parts: [[c.i, 1 - t], [b.i, t]] };
  }
  geometry.dispose();
  return {
    edge: top.map(({ a, p, i }) => ({ a, p, skin: blend([[i, 1]]) })),
    at(a, d) {
      const start = sample(top, a), end = sample(bottom, a), t = min(1, d / yoke);
      const parts = [...start.parts.map(([i, w]) => [i, w * (1 - t)]), ...end.parts.map(([i, w]) => [i, w * t])];
      const p = start.p.lerp(end.p, t);
      p.y -= max(0, d - yoke);
      return { p, skin: blend(parts) };
    },
  };
}

// The bind pose has splayed feet. Measure each side relative to its leg
// axis, so straightening the legs leaves enough cloth at both knees.
function measure(figure, points, arm, pattern, waistRise) {
  const belt = waist(figure) + waistRise, hip = worldPoint(figure.bones.thigh_l);
  const knee = worldPoint(figure.bones.calf_l), ankle = worldPoint(figure.bones.foot_l);
  const rise = belt - hip.y, thigh = hip.distanceTo(knee), shin = knee.distanceTo(ankle);
  const length = rise + thigh * min(1, pattern.length) + shin * max(0, pattern.length - 1);
  const axis = (p, q, d) => clamp((p.y - d) / (p.y - q.y), 0, 1);
  let seat = 0, leg = 0, front = 0, back = 0;
  for (let i = 0; i < points.length / 3; i++) {
    const y = points[3 * i + 1], d = belt - y;
    if (d < yoke || d > length + .035 || arm(i)) continue;
    const t = axis(hip, knee, y), u = axis(knee, ankle, y);
    const x = abs(points[3 * i]) - t * (knee.x - hip.x) - u * (ankle.x - knee.x);
    const z = points[3 * i + 2] - lerp(hip.z, knee.z, t) - u * (ankle.z - knee.z);
    if (d < .32 + waistRise) seat = max(seat, x);
    if (d > .33 + waistRise) leg = max(leg, x);
    front = max(front, z);
    back = max(back, -z);
  }
  const width = clamp(seat + .013, leg + .022, leg + .032);
  const clearance = worldPoint(figure.bones.upperarm_l).x + .044;
  return { hip, knee, ankle, rise, thigh, shin, belt, length, width, leg, clearance,
    front: max(.126, front + .021), back: max(.115, back + .018) };
}

// Blend continuously from left to right across the cloth bridge. A nearest
// skin transfer here would tear the centre into two independent trouser legs.
function legFit(figure, fit) {
  const { hip, knee, ankle, rise, thigh, shin } = fit;
  const pair = name => ['r', 'l'].map(s => figure.skeleton.bones.indexOf(figure.bones[name + '_' + s]));
  const upper = pair('thigh'), lower = pair('calf');
  return (v, anchor) => {
    const { x, z, d } = v, side = 2 * smoothstep(x, -hip.x, hip.x) - 1;
    const s = d - rise, t = clamp(s / thigh, 0, 1), u = max(0, (s - thigh) / shin);
    const shinWeight = smoothstep(s, thigh - .115, thigh + .115);
    const free = smoothstep(d, yoke, .238);
    const dx = lerp((knee.x - hip.x) / thigh, (ankle.x - knee.x) / shin, shinWeight);
    const dz = lerp((knee.z - hip.z) / thigh, (ankle.z - knee.z) / shin, shinWeight);
    const p = new Vector3(
      x + side * (t * (knee.x - hip.x) + u * (ankle.x - knee.x)),
      hip.y - s + (x * side - hip.x) * dx + z * dz,
      lerp(hip.z, knee.z, t) + u * (ankle.z - knee.z) + z,
    );
    if (anchor) p.lerp(anchor.p, 1 - free);
    const weights = new Map();
    const add = (i, w) => { if (w > 0) weights.set(i, (weights.get(i) ?? 0) + w); };
    for (const [i, w] of anchor?.skin ?? []) add(i, w * (1 - free));
    for (const j of [0, 1]) {
      const amount = free * (j ? 1 + side : 1 - side) / 2;
      add(upper[j], amount * (1 - shinWeight));
      add(lower[j], amount * shinWeight);
    }
    const skin = [...weights].sort((a, b) => b[1] - a[1]).slice(0, 4);
    const sum = skin.reduce((total, [, w]) => total + w, 0);
    for (const joint of skin) joint[1] /= sum;
    return { p, skin };
  };
}

// Linear skinning loses volume at a right-angle bend. Sweep the free
// fabric along the lap and shin, with a tighter turn over the kneecap
// and a longer bridge across the hollow behind it. Work in mesh space.
function lapFit(figure, mesh, fit, cloth, wrap) {
  const { geometry } = mesh, { position, normal } = geometry.attributes;
  const original = position.array.slice(), normals = normal.array.slice();
  const local = bone => worldPoint(bone).applyMatrix4(mesh.bindMatrixInverse);
  function centre(name) {
    return local(figure.bones[name + '_l']).lerp(local(figure.bones[name + '_r']), .5);
  }
  const p = new Vector3(), q = new Vector3();
  let active = false;
  return {
    update() {
      if (!active) return;
      position.array.set(original);
      normal.array.set(normals);
      position.needsUpdate = normal.needsUpdate = true;
      active = false;
    },
    afterPose({ pose }) {
      if (!globalThis.OLD_LAP) return;
      const { joints = {} } = pose;
      const lift = min(joints.hip_l?.raise ?? 0, joints.hip_r?.raise ?? 0);
      const flex = min(joints.knee_l?.flex ?? 0, joints.knee_r?.flex ?? 0);
      const strength = smoothstep(lift, 32, 82) * smoothstep(flex, 35, 83);
      if (!strength) return;
      active = true;
      const knee = centre('calf'), thigh = knee.clone().sub(centre('thigh')).normalize();
      const shin = centre('foot').sub(knee).normalize();
      const front = new Vector3(0, thigh.z, -thigh.y), out = new Vector3(0, shin.z, -shin.y);
      const bisect = front.clone().add(out).divideScalar(max(.43, 1 + thigh.dot(shin)));
      const write = posedWriter(mesh);
      for (const { id, d, x, z, flare } of cloth) {
        const lap = smoothstep(z, -.075, .075);
        const weight = strength * smoothstep(d, lerp(.156, .063, lap), lerp(.266, .19, lap));
        if (!weight) continue;
        const kneeDrop = d - fit.rise - fit.thigh;
        const relax = smoothstep(kneeDrop, .03, .32);
        // The narrow bias skirt spends its free overlap rounding the
        // seated calves. Release the taper on the back of the knee,
        // where the inside of the bend compresses the most.
        const release = wrap ? smoothstep(kneeDrop, -.20, -.015) * (1 - smoothstep(z, -.035, .105)) : 0;
        const depth = z * (1 - .63 * flare / (fit.front + flare) * (1 - relax)) - release * .023;
        const offset = depth * (depth > 0 ? 1.28 : .56) * (1 - smoothstep(d, .08, .44));
        const s = d - fit.rise - fit.thigh + offset;
        const span = .083 + 1.42 * max(0, -depth);
        p.copy(knee);
        if (s <= -span) p.addScaledVector(thigh, s).addScaledVector(front, depth);
        else if (s >= span) p.addScaledVector(shin, s).addScaledVector(out, depth);
        else {
          const t = .5 + .5 * s / span, a = (1 - t) ** 2, b = t * t;
          p.addScaledVector(thigh, -span * a).addScaledVector(front, depth * a)
            .addScaledVector(bisect, depth * 2 * t * (1 - t))
            .addScaledVector(shin, span * b).addScaledVector(out, depth * b);
        }
        p.x += x * lerp(1 - .84 * flare / (fit.width + flare) * (1 - relax), 1.095, release);
        if (weight < 1) p.lerp(mesh.getVertexPosition(id, q), 1 - weight);
        write(id, p, .42);
      }
      position.needsUpdate = true;
      geometry.computeVertexNormals();
    },
  };
}

// Join two circular rows, including the irregular triangulated waist.
// Both lists run from the back seam through centre front and back again.
function join(a, b, indices) {
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    const nextA = i < a.length ? a[i].a : Infinity;
    const nextB = j < b.length ? b[j].a : Infinity;
    indices.push(a.at(i - 1).id, b.at(j - 1).id, nextA <= nextB ? a[i++].id : b[j++].id);
  }
}

// Turn the actual settled edge back into the skirt. The bend is tangent
// to the falling grain, and its diameter follows the local fabric normal
// even on the steep side of a fold. The facing shares the panel's motion.
function turnHem(grid, { roll, facing, finish }) {
  const hem = grid.pop(), count = hem.length, steps = 8;
  // Refine the border only after settling. Keep the coarse mass grid
  // uniform right to the edge, with no overlapping or doubled-back rows.
  while (hem[0].d - grid.at(-1)[0].d < (finish[0]?.[0] ?? 0) + .002) grid.pop();
  const above = grid.at(-1), profile = [...finish, [0, 0, hem[0].color]];
  for (let j = 1; j <= steps; j++) {
    const angle = PI * j / steps;
    profile.push([-roll * sin(angle), roll * (cos(angle) - 1), j > steps / 2 ? facing : hem[0].color]);
  }
  profile.push([.022, -2 * roll, facing]);
  const rows = profile.map(() => []);
  const position = v => new Vector3(v.x, v.d, v.z);
  for (const [i, v] of hem.entries()) {
    const along = position(v).sub(position(above[i])).normalize();
    const out = position(hem[(i + 1) % count]).sub(position(hem.at(i - 1))).cross(along).normalize();
    for (const [j, [height, lift, color]] of profile.entries()) {
      const p = position(v).addScaledVector(out, lift).addScaledVector(along, -height);
      rows[j].push({ ...v, x: p.x, d: p.y, z: p.z, lift: v.lift + lift, color });
    }
  }
  grid.push(...rows);
}

// Work in the straightened frame of the legs. Only the top edge of the
// band follows the irregular body cut exactly. Fair the lower seam while
// it is still supported, then hang one continuous panel from that seam.
function hangSkirt(figure, draft, waist, fit, pattern) {
  const { columns, start, panel, edge } = draft;
  const band = draft.waist.map(() => []);
  const anchors = columns.map(({ a }) => waist.at(a, start));
  const n = anchors.length, radius = Math.round(n / 16);
  const pelvis = figure.skeleton.bones.indexOf(figure.bones.pelvis);
  for (const column of columns) {
    const { a, i } = column, top = waist.at(a, 0).p;
    const seam = new Vector3();
    // Keep the smoothing arc the same at both resolutions. The cosine
    // weights taper to zero at either end and sum to twice the radius.
    for (let k = 1 - radius; k < radius; k++) {
      seam.addScaledVector(anchors[(i + k + n) % n].p, (1 + cos(PI * k / radius)) / (2 * radius));
    }
    seam.y = fit.belt - start;
    column.seam = { x: seam.x + .002 * sin(a), z: seam.z - fit.hip.z + .002 * cos(a) };
    draft.waist.forEach(([d, lift, color], j) => {
      const t = d / start, p = top.clone().lerp(seam, t);
      p.x += lift * sin(a);
      p.z += lift * cos(a);
      band[j].push({ a, d, x: p.x, z: p.z - fit.hip.z, lift, flare: 0, color,
        anchor: { p, skin: t < .5 ? waist.at(a, d).skin : anchors[i].skin } });
    });
  }
  const grid = Array.from({ length: draft.rows + 1 }, (_, j) => columns.map(c => panel(c, j / draft.rows)));
  relaxSkirt(grid, fit, pattern, .022 + PI * draft.roll);
  turnHem(grid, draft);
  const rows = [...band, ...grid];
  function point({ i }, row) {
    const v = row[i];
    if (!v.anchor && v.d < .238) {
      // Hand over to the pelvis before the two leg weights enter. This
      // keeps the four-influence limit from dropping a different waist
      // joint on each side of a stitch in the middle of the back.
      const t = smoothstep(v.d, start, yoke);
      const skin = anchors[i].skin.map(([bone, w]) => [bone, w * (1 - t)]);
      skin.push([pelvis, t]);
      v.anchor = { p: new Vector3(v.x, fit.belt - v.d, fit.hip.z + v.z), skin };
    }
    return v;
  }
  return { rows, columns, point, edge, details() {} };
}

export function skirtShell(figure, body, level, material, own, paired, pattern, design, waistRise = 0) {
  const points = fittedPositions(body), arm = armTest(figure, body);
  const fit = measure(figure, points, arm, pattern, waistRise), { belt, length } = fit;
  const waist = waistline(body, belt, arm), bind = legFit(figure, fit);
  const positions = [], colors = [], uv = [], joints = [], weights = [], indices = [], cloth = [];
  function vertex({ p, skin }, color) {
    const id = positions.length / 3;
    positions.push(p.x, p.y, p.z);
    uv.push((p.x + .68 * p.z) / .064, (p.y - .37 * p.z) / .064);
    colors.push(color.r, color.g, color.b);
    for (let j = 0; j < 4; j++) {
      joints.push(skin[j]?.[0] ?? 0);
      weights.push(skin[j]?.[1] ?? 0);
    }
    return id;
  }
  const draft = design(fit, level);
  const { rows, columns, point, edge, details } = draft.panel ? hangSkirt(figure, draft, waist, fit, pattern) : draft;
  function stitch(v) {
    const { a, d, color, lift } = v;
    let anchor = v.anchor;
    if (!anchor && d < .238) {
      anchor = waist.at(a, d);
      anchor.p.x += lift * sin(a);
      anchor.p.z += lift * cos(a);
    }
    const id = vertex(bind(v, anchor), color);
    if (d > .063) cloth.push({ id, a, d, lift, x: v.x, z: v.z, flare: v.flare });
    return id;
  }
  const rim = waist.edge.map(v => ({ a: v.a, id: vertex(v, edge) }));
  // Sew to one waist. Below the sash the two fronts have independent
  // free edges. Share their final pinned stitch, then overlap the panels.
  let previous;
  for (const row of rows) {
    const current = [];
    for (const column of columns) {
      if (column.split && row.d <= pattern.band) current.push(current.at(-1));
      else {
        const v = point(column, row);
        current.push({ a: v.a, id: stitch(v) });
      }
    }
    if (!previous) join(rim, current.filter((_, i) => !columns[i].split), indices);
    else for (let i = 0; i < columns.length; i++) {
      if (columns[i].split) continue;
      const a = previous.at(i - 1).id, b = previous[i].id;
      const c = current.at(i - 1).id, d = current[i].id;
      if (pattern.cut === 'wrap' && row.d > yoke) indices.push(a, c, d, a, d, b);
      else indices.push(a, c, b, b, c, d);
    }
    previous = current;
  }
  // Fastenings and appliqués share the panel's fit and pose corrections.
  const wrap = pattern.cut === 'wrap', ties = [], tails = [];
  details((cols, rows, at, tailLength) => {
    const start = positions.length / 3;
    if (wrap && figure.detail.cloth !== 'simple') ties.push([start, cols, rows]);
    if (tailLength) tails.push({ start, cols, rows, length: tailLength });
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
      const [a, d, lift, color] = at(i / cols, j / rows);
      const id = stitch(point({ a }, { d, lift, color }));
      if (i && j) indices.push(id - cols - 2, id - 1, id, id - cols - 2, id, id - cols - 1);
    }
  });
  const geometry = own(new BufferGeometry());
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute(joints, 4));
  geometry.setAttribute('skinWeight', new Float32BufferAttribute(weights, 4));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = bindGarment(figure, geometry, material, { lod: level });
  garmentGrain(figure, mesh, 'skirt');
  // The sash turns back on itself. Unroll the knot and its ends along
  // their own cutting lines so the grain follows the folds.
  for (const grid of ties) panelGrain(positions, geometry.attributes.uv.array, ...grid);
  motionPanel(figure, mesh, 'skirt', { fit, cloth, tails, flare: pattern.flare, flared: Boolean(draft.panel) });
  const depth = i => belt - points[3 * i + 1];
  // Keep the legs a little way up inside the opening for low camera angles.
  const opening = length - (wrap ? .19 : .085);
  const restore = hideCovered(body, i => !arm(i) && depth(i) > (paired ? -.08 : 0) && depth(i) < opening, {
    tuck: i => clamp(depth(i) * .5, 0, .012),
  });
  return { ...lapFit(figure, mesh, fit, cloth, wrap), dispose: restore };
}
