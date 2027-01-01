import { layGrain } from './grain.mjs';
import { BufferGeometry, Color, Float32BufferAttribute, MathUtils, Uint16BufferAttribute, Vector3 } from 'three';
import { bindGarment, cutting, clothedPositions, hideCovered, skinBlender } from '../garment.mjs';
import { worldPoint } from '../math.mjs';
import { motionPanel } from '../shared/cloth.mjs';
import { bump, dip, panelSeam } from './maternity.mjs';
import { relaxingSkirt } from './cloth-settle.mjs';
import { bareLegs } from './bare-legs.mjs';
import { letOut } from './cut.mjs';
import { armTest, waist } from './patterns.mjs';
import { styling } from './styling-hooks.mjs';
import { panelGrain } from './textiles.mjs';

const { abs, sin, cos, PI, max, min } = Math;
const { lerp, clamp, smoothstep } = MathUtils;
const turn = 2 * PI;
// Keep the halfway line below even the long edges on the coarse lower
// back. Otherwise the other cut changes interpolation at the waist seam.
const usualYoke = .12;

// Cut both edges of the yoke on the actual body. In particular, keep *all*
// the corners of the top edge, with the same offset and weights as the shirt.
function* waistline(body, belt, arm, yoke, pelvis, points, raise = 0) {
  const { geometry, inset } = yield* cutting(body, (p, i) => arm(i) ? -1 : min(belt - p.y, p.y - belt + yoke),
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
  if (points) {
    letOut(top, points, arm, belt - raise, -raise);
    letOut(bottom, points, arm, belt - raise, yoke - raise);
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
      // From a seam under the bust the cloth bridges the small of the back, and
      // from the waist down it goes with the hips, as in other skirts.
      const lift = yoke - usualYoke, share = min(1, lift / .19), held = min(1, d / (yoke - .10 * share));
      const parts = [...start.parts.map(([i, w]) => [i, w * (1 - held)]), ...end.parts.map(([i, w]) => [i, w * held])];
      const p = start.p.lerp(end.p, t);
      p.y -= max(0, d - yoke);
      const skin = blend(parts), seat = share * held * (1 - smoothstep(d - lift, .07, usualYoke));
      return { p, skin: seat ? [...skin.map(([i, w]) => [i, w * (1 - seat)]), [pelvis, seat]] : skin };
    },
  };
}

// The bind pose has splayed feet. Measure each side relative to its leg
// axis, so straightening the legs leaves enough cloth at both knees.
function measure(figure, points, arm, pattern, waistRise, lift) {
  const belt = waist(figure) + waistRise, hip = worldPoint(figure.bones.thigh_l);
  const knee = worldPoint(figure.bones.calf_l), ankle = worldPoint(figure.bones.foot_l);
  const rise = belt - hip.y, thigh = hip.distanceTo(knee), shin = knee.distanceTo(ankle);
  const length = rise + thigh * min(1, pattern.length) + shin * max(0, pattern.length - 1);
  const axis = (p, q, d) => clamp((p.y - d) / (p.y - q.y), 0, 1);
  // Below a seam under the bust the cloth lies on the back down to the same hips.
  const yoke = usualYoke + lift;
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
  const { shape = 0 } = pattern;
  const width = shape > 0 ? clamp(seat + .010, leg + .016, leg + .024) : shape < 0 ? max(seat + .018, leg + .022)
    : clamp(seat + .013, leg + .022, leg + .032);
  const clearance = worldPoint(figure.bones.upperarm_l).x + .044;
  return { hip, knee, ankle, rise, thigh, shin, belt, lift, yoke, length, width, leg, clearance,
    front: max(.126, front + .021), back: max(.115, back + .018) };
}

// Blend continuously from left to right across the cloth bridge. A nearest
// skin transfer here would tear the centre into two independent trouser legs.
function legFit(figure, fit) {
  const { hip, knee, ankle, rise, thigh, shin, yoke } = fit;
  const pair = name => ['r', 'l'].map(s => figure.skeleton.bones.indexOf(figure.bones[name + '_' + s]));
  const upper = pair('thigh'), lower = pair('calf');
  return (v, anchor) => {
    const { x, z, d } = v, side = 2 * smoothstep(x, -hip.x, hip.x) - 1;
    const s = d - rise, t = clamp(s / thigh, 0, 1), u = max(0, (s - thigh) / shin);
    const shinWeight = smoothstep(s, thigh - .115, thigh + .115);
    const free = smoothstep(d, yoke, yoke + .118);
    const dx = lerp((knee.x - hip.x) / thigh, (ankle.x - knee.x) / shin, shinWeight);
    const dz = lerp((knee.z - hip.z) / thigh, (ankle.z - knee.z) / shin, shinWeight);
    const p = new Vector3(
      x + side * (t * (knee.x - hip.x) + u * (ankle.x - knee.x)),
      hip.y - s + (x * side - hip.x) * dx + z * dz,
      lerp(hip.z, knee.z, t) + u * (ankle.z - knee.z) + z,
    );
    // Where it hangs over two legs side by side.
    const rest = new Vector3(x, hip.y - s, hip.z + z);
    if (anchor) for (const at of [p, rest]) at.lerp(anchor.p, 1 - free);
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
    return { p, skin, rest };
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
function* hangSkirt(figure, draft, waist, fit, pattern) {
  const { columns, start, panel, edge } = draft;
  const band = draft.waist.map(() => []);
  const anchors = columns.map(({ a }) => waist.at(a, start));
  const n = anchors.length, radius = Math.round(n / (draft.fair ?? 16));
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
    const { proud = .002 } = draft;
    column.seam = { x: seam.x + proud * sin(a), z: seam.z - fit.hip.z + proud * cos(a) };
    draft.waist.forEach(([d, lift, color], j) => {
      const t = d / start, p = top.clone().lerp(seam, t);
      p.x += lift * sin(a);
      p.z += lift * cos(a);
      band[j].push({ a, d, x: p.x, z: p.z - fit.hip.z, lift, flare: 0, color,
        anchor: { p, skin: t < .5 ? waist.at(a, d).skin : anchors[i].skin } });
    });
  }
  const grid = Array.from({ length: draft.rows + 1 }, (_, j) => columns.map(c => panel(c, j / draft.rows)));
  yield* relaxingSkirt(grid, fit, pattern, .022 + PI * draft.roll, figure.gravity);
  turnHem(grid, draft);
  const rows = [...band, ...grid];
  function point({ i }, row) {
    const v = row[i];
    if (!v.anchor && v.d < fit.yoke + .118) {
      // Hand over to the pelvis before the two leg weights enter. This
      // keeps the four-influence limit from dropping a different waist
      // joint on each side of a stitch in the middle of the back.
      const t = smoothstep(v.d, start, fit.yoke);
      const skin = anchors[i].skin.map(([bone, w]) => [bone, w * (1 - t)]);
      skin.push([pelvis, t]);
      v.anchor = { p: new Vector3(v.x, fit.belt - v.d, fit.hip.z + v.z), skin };
    }
    return v;
  }
  return { rows, columns, point, edge, details() {} };
}

// Cloth that is cut in one with the bodice shows no seam at the waist: let the
// light turn evenly from the hem of the bodice into the skirt.
const seamDepth = .07;
function evenSeam({ attributes: { position, normal } }, rim, rows, { geometry }) {
  const { position: cloth, normal: lit } = geometry.attributes, p = new Vector3(), q = new Vector3();
  const hem = rim.map(({ a, id }) => {
    p.fromBufferAttribute(position, id);
    let best = 0, least = Infinity;
    for (let i = 0; i < cloth.count; i++) {
      const d = abs(cloth.getY(i) - p.y) < .004 ? p.distanceToSquared(q.fromBufferAttribute(cloth, i)) : Infinity;
      if (d < least) { least = d; best = i; }
    }
    normal.copyAt(id, lit, best);
    return { a, n: new Vector3().fromBufferAttribute(lit, best) };
  });
  const even = hem.map(({ a }) => hem.reduce((sum, v) => sum.addScaledVector(v.n, max(0, .16 + cos(v.a - a) - 1)), new Vector3()).normalize());
  hem.forEach((v, k) => v.n = even[k]);
  const below = rows.pop();
  for (const [k, { a, id: last }] of below.entries()) {
    const j = hem.findIndex(v => v.a > a), b = hem[max(0, j)], c = hem.at(max(0, j) - 1), way = b.a - c.a + (b.a < c.a ? turn : 0);
    p.copy(c.n).lerp(b.n, way ? (a - c.a + (a < c.a ? turn : 0)) / way : 0);
    q.fromBufferAttribute(normal, last);
    for (const row of rows) normal.setXYZ(row[k].id, ...p.clone().lerp(q, smoothstep(row[k].d, 0, below[k].d)).normalize());
  }
}

const patternMain = rows => rows.flat().find(v => v.color)?.color ?? new Color('#777777');
const highest = points => points.reduce((y, v, k) => k % 3 === 1 && v > y ? v : y, -Infinity);

export function* skirtShell(figure, body, level, material, own, paired, pattern, design, waistRise = 0, worn = 'none', raised = 0, raise = 0, wear = 0) {
  const points = clothedPositions(body), arm = armTest(figure, body);
  const fit = measure(figure, points, arm, pattern, waistRise, raised * waistRise), { belt, length, yoke } = fit;
  yield;
  const loose = pattern.loose && pattern.shape < 0 && points, pelvis = figure.skeleton.bones.indexOf(figure.bones.pelvis);
  const waist = yield* waistline(body, belt, arm, yoke, pelvis, loose, raise), bind = legFit(figure, fit);
  const positions = [], colors = [], uv = [], joints = [], weights = [], indices = [], cloth = [], threads = [];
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
  // Below the belly the cloth falls from its foremost point and a little back in.
  const belly = bump(figure, { ease: .011, fall: pattern.cut === 'pencil' ? .5 : pattern.bodice ? .4 : .25, around: raised }), low = dip(figure, worn), panel = panelSeam(figure, worn, pattern.band);
  const dipped = (p, d) => low ? low(p) * (1 - smoothstep(d, 0, .26)) : 0;
  const draft = design(fit, level);
  const { rows, columns, point, edge, details } = draft.panel ? yield* hangSkirt(figure, draft, waist, fit, pattern) : draft;
  function stitch(v) {
    const { a, d, lift } = v, color = panel ? knit(v.color, panel(a) - d) : v.color;
    let anchor = v.anchor;
    if (!anchor && d < yoke + .118) {
      anchor = waist.at(a, d);
      anchor.p.x += lift * sin(a);
      anchor.p.z += lift * cos(a);
    }
    let { x, z } = v;
    if (belly) {
      const free = max(.1, smoothstep(d, 0, .03)), y = belt - d - dipped({ x, z: fit.hip.z + z }, d), p = belly.clear({ x, y, z: fit.hip.z + z }, lift, free);
      x = p.x;
      z = p.z - fit.hip.z;
      if (anchor) {
        const share = p => { p.y -= dipped(p, d); return belly.clear(p, lift, free); };
        anchor = { ...anchor, p: share(anchor.p.clone()) };
      }
    }
    const placed = bind(belly ? { ...v, x, z } : v, anchor);
    if (low && !anchor) for (const at of [placed.p, placed.rest]) at.y -= dipped(at, d);
    const id = vertex(placed, color);
    if (v.thread) threads.push([id, ...v.thread]);
    if (d > .063) cloth.push({ id, a, d, lift, x, z, rest: placed.rest.toArray(), flare: v.flare });
    return id;
  }
  // A soft knitted panel over the bump, sewn to the cloth below it.
  const soft = edge.clone().lerp(patternMain(rows), .5);
  // Its lower edge runs across the rows of stitches, so it blends from row to row.
  const knit = (cloth, above) => cloth.clone().lerp(soft, smoothstep(above, -.009, .009)).multiplyScalar(1 - .12 * smoothstep(above, -.009, .009));
  if (low) for (const v of waist.edge) {
    v.p.y -= low(v.p);
    belly.lay(v.p);
  }
  const rim = waist.edge.map(v => ({ a: v.a, id: vertex(v, edge) }));
  // Sew to one waist. Below the sash the two fronts have independent
  // free edges. Share their final pinned stitch, then overlap the panels.
  let previous;
  const seams = [];
  for (const [n, row] of rows.entries()) {
    if (n % 6 === 5) yield;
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
    if (draft.whole && row[0].d < seamDepth) seams.push(current.map(v => ({ ...v, d: row[0].d })));
  }
  yield;
  // Fastenings and appliqués share the panel's fit and pose corrections.
  const wrap = pattern.cut === 'wrap', ties = [], tails = [];
  details((cols, rows, at, tailLength) => {
    const start = positions.length / 3;
    if (wrap && figure.atLeast('cloth', 'woven')) ties.push([start, cols, rows]);
    if (tailLength) tails.push({ start, cols, rows, length: tailLength });
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
      const [a, d, lift, color] = at(i / cols, j / rows);
      const id = stitch(point({ a }, { d, lift, color }));
      if (i && j) indices.push(id - cols - 2, id - 1, id, id - cols - 2, id, id - cols - 1);
    }
  });
  yield;
  const geometry = own(new BufferGeometry());
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute(joints, 4));
  geometry.setAttribute('skinWeight', new Float32BufferAttribute(weights, 4));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  if (wear) styling.wearSkirt(figure, geometry, fit, pattern, wear);
  if (draft.whole) evenSeam(geometry, rim, seams, figure.lod[level].find(m => m.material.name === 'Garment_top'));
  const mesh = bindGarment(figure, geometry, material, { lod: level });
  yield;
  yield* layGrain(figure, mesh, 'skirt');
  // The hanging ends of a sash give way to an arm.
  mesh.userData.yields = tails.map(({ start, cols, rows }) => [start, start + (cols + 1) * (rows + 1)]);
  // The sash turns back on itself. Unroll the knot and its ends along
  // their own cutting lines so the grain follows the folds.
  for (const grid of ties) panelGrain(positions, geometry.attributes.uv.array, ...grid);
  // A woven pattern has its own place on the cloth.
  for (const [id, u, v] of threads) geometry.attributes.uv.setXY(id, u, v);
  const depth = i => belt - points[3 * i + 1] - (low ? low({ x: points[3 * i], z: points[3 * i + 2] }) : 0);
  // Keep the legs a little way up inside the opening for low camera angles.
  const opening = length - (wrap ? .19 : .085);
  // In free float, uncover only the strip the raised hem can reveal.
  // Leave the upper thighs covered where they may cross the skirt in flexion.
  const floatOpening = opening - .15;
  let shoes;
  // The skirt knows the corners the body had when it was cut. One that a finer knee adds
  // between two of them shows with both.
  const between = (i, of) => {
    if (i < points.length / 3) return of(i);
    const { sourceVertexCount, sourceEdges } = body.geometry.userData, [a, b] = sourceEdges[i - sourceVertexCount], shown = between(a, of);
    return shown && shown === between(b, of) ? shown : 0;
  };
  const bare = bareLegs(body, (corner, over) => between(corner, i => {
    shoes ??= Math.max(-Infinity, ...figure.lod[level].filter(m => m.material.name === 'Garment_feet').map(m => highest(m.geometry.attributes.position.array)));
    // The front of the upper one of two crossed thighs stays under the cloth, and would
    // stand out behind the band.
    const side = Math.sign(points[3 * i]), above = side === over && points[3 * i + 2] > fit.hip.z ? .18 : .22;
    return depth(i) > fit.rise + fit.thigh - above && points[3 * i + 1] > shoes && !arm(i) ? side : 0;
  }), corner => between(corner, i => depth(i) > floatOpening));
  yield;
  motionPanel(figure, mesh, 'skirt', { fit, cloth, tails, flare: pattern.flare, flared: Boolean(draft.panel), whole: draft.whole, bare });
  const restore = hideCovered(body, i => !arm(i) && depth(i) > (paired ? -.08 : 0) && depth(i) < opening, {
    tuck: i => clamp(depth(i) * .5, 0, .012),
  });
  return { dispose() { bare(0); restore(); } };
}
