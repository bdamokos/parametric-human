import { BufferGeometry, Color, Float32BufferAttribute, MathUtils, Uint16BufferAttribute, Vector3 } from 'three';
import { bindGarment, clothedPositions, hideCovered } from '../garment.mjs';
import { motionPanel } from '../shared/cloth.mjs';
import { armTest, has, outsideThigh } from './patterns.mjs';
import { waistEdge } from './pants-block.mjs';
import { beltAngle, beltTurn, columns, courses, cutter } from './pants-cut.mjs';
import { finishBlock, frontPocket } from './pants-trim.mjs';
import { declarePocket } from '../shared/pocket-cloth.mjs';
import { draftLeg } from './pants-break.mjs';
import { followKnees } from './knee-fit.mjs';
import { bendFit } from './pants-fit.mjs';

// Match the irregular top edge to the regular waistband. Both rings are
// sorted from the centre back through the front, then back to the start.
function waistband(edge, band, indices) {
  edge.sort((a, b) => a.a - b.a);
  band.sort((a, b) => a.a - b.a);
  let i = 0, j = 0;
  while (i < edge.length || j < band.length) {
    const next = (edge[i]?.a ?? Infinity) < (band[j]?.a ?? Infinity);
    indices.push(edge.at(i - 1).id, band.at(j - 1).id, next ? edge[i++].id : band[j++].id);
  }
}

export function* pantsShell({ figure, body, fit, spec, level, simple, own, main, trim, material, paired }) {
  // A soft facing above the dipped front meets even a tucked top.
  const rise = spec.riseAt && (z => spec.riseAt(z - fit.legs[0].hip.z));
  const tucked = rise && has(figure.recipe, 'western_shirt', 'pintuck_blouse');
  const edgeRise = tucked ? undefined : rise && paired ? z => Math.max(0, rise(z)) : rise;
  const rim = yield* waistEdge(figure, body, fit.belt, spec.style !== 'denim', edgeRise, tucked);
  const coarse = simple || level, cut = cutter(figure, fit, rim, spec, main, trim);
  if (fit.stack) draftLeg(fit, cut);
  const positions = [], colors = [], uv = [], indices = [], weights = [], joints = [], metalness = [];
  const stitches = [], belt = [], hem = [];
  function vertex({ p, skin, hemData, stitchData, beltData, color, uv: coords }, metal = 0) {
    const id = positions.length / 3;
    positions.push(p.x, p.y, p.z);
    colors.push(color.r, color.g, color.b);
    metalness.push(metal);
    if (hemData) hem.push({ id, ...hemData });
    if (stitchData) stitches.push({ id, ...stitchData });
    if (beltData) belt.push({ id, ...beltData });
    uv.push(...coords);
    for (let j = 0; j < 4; j++) {
      joints.push(skin[j]?.[0] ?? 0);
      weights.push(skin[j]?.[1] ?? 0);
    }
    return id;
  }
  if (tucked) for (const { p } of rim.edge) p.y = fit.belt + rise(p.z);
  if (fit.dip) for (const { p } of rim.edge) {
    p.y -= fit.dip(p);
    fit.belly.lay(p);
  }
  const edge = rim.edge.map(v => ({
    a: v.a, id: vertex({ ...v, beltData: { x: v.a, d: 0, t: beltTurn(v.a) }, color: main, uv: [Math.abs(v.a) * .145 / .064, 0] }),
  }));
  if (spec.band && paired && !tucked) spec.band(rim.edge, rise, figure.recipe);
  function quad(a, b, c, d, reverse) {
    if (reverse) indices.push(a, c, b, c, d, b);
    else indices.push(a, b, c, c, b, d);
  }

  const band = [], rows = courses(fit, spec, coarse), turns = columns(coarse, spec.pressed);
  const upper = turns.filter(t => t >= -.5 && t <= 2.5);
  const seam = new Map(), outseam = turns.filter(t => Math.abs(t - 1) < .03);
  for (const leg of fit.legs) {
    let last;
    leg.outseam = outseam.map(() => []);
    for (const [n, row] of rows.entries()) {
      if (!(n % 24)) yield;
      const current = new Map(), split = row.d >= fit.fork;
      for (const t of split ? turns : upper) {
        const shared = row.d <= fit.fork && (t <= -.5 || t >= 2.5);
        const key = shared && row.d + '/' + t;
        if (shared && seam.has(key)) {
          current.set(t, seam.get(key));
          continue;
        }
        const id = vertex(cut(leg, t, row));
        if (shared) seam.set(key, id);
        leg.outseam[outseam.indexOf(t)]?.push(positions.slice(-3));
        if (!last) band.push({ id, a: leg.sign * beltAngle(t) });
        current.set(t, id);
      }
      if (last) {
        const loop = last.size === turns.length, list = loop ? turns : upper;
        for (let i = 0; i < list.length - (loop ? 0 : 1); i++) {
          const a = list[i], b = list[(i + 1) % list.length];
          quad(last.get(a), current.get(a), last.get(b), current.get(b), leg.sign < 0);
        }
      }
      last = current;
    }
  }
  waistband(edge, band, indices);
  const shellFaces = indices.length;
  const cords = [];
  function grid(cols, count, at, reverse = false, cord = false) {
    const start = positions.length / 3;
    for (let j = 0; j <= count; j++) for (let i = 0; i <= cols; i++) {
      const [leg, t, d, lift, color, metal] = at(i / cols, j / count);
      const id = vertex(cut(leg, t, { d, lift }, color), metal);
      if (i && j) quad(id - cols - 2, id - 1, id - cols - 1, id, reverse);
    }
    if (cord) {
      const end = start + count * (cols + 1);
      for (let i = 2; i < cols; i++) indices.push(end, end + i - 1, end + i);
      cords.push({ start, sides: cols + 1, rings: count + 1 });
    }
    return [start, positions.length / 3];
  }
  yield;
  yield* finishBlock({ fit, spec, coarse, main, trim, grid, fitted: fit.fitted, waistWidth: rim.width, paired });
  yield;
  const geometry = own(new BufferGeometry());
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.setAttribute('metalness', new Float32BufferAttribute(metalness, 1));
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute(joints, 4));
  geometry.setAttribute('skinWeight', new Float32BufferAttribute(weights, 4));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = bindGarment(figure, geometry, material, { lod: level });
  if (spec.style === 'denim') mesh.userData.scaleCut = true;
  const front = frontPocket(spec);
  if (front) for (const leg of fit.legs) declarePocket(figure, {
    ...front, side: leg.side, slot: 'bottom', level, shells: [{ mesh, faces: shellFaces }], inner: leg.watch, lining: main.clone().lerp(new Color('#8d8778'), .4),
    axis: { x: .55 * leg.hip.x, z: leg.hip.z - .005 }, top: fit.belt - .004,
    mouth: front.mouth.map(([t, d]) => cut(leg, t, { d }).p.toArray()),
    grain: front.grain?.map(([t, d]) => cut(leg, t, { d }).p.toArray()),
    seams: leg.outseam, low: spec.shorts ? Math.max(...[.2, .6, 1, 1.4].map(t => cut(leg, t, { d: fit.hem - spec.cuff }).p.y)) + .008 : undefined,
  });
  yield;
  const { update, afterPose, sit, light, rest, cuffs } = bendFit(mesh, fit, spec, rim, stitches, hem, belt);
  if (!spec.shorts) motionPanel(figure, mesh, 'trousers', { legs: fit.legs, rest, cuffs, boots: fit.boots, contact: fit.contact });
  if (cords.length) motionPanel(figure, mesh, 'cords', cords.map(cord => ({ ...cord, rest })));
  yield;

  // Retain a continuous strip of calf well inside the opening even at
  // maximum pull, including on the higher and shorter boot patterns.
  const arm = armTest(figure, body), points = clothedPositions(body), p = new Vector3();
  const axes = fit.legs.map(({ hip, knee, ankle }) => spec.shorts
    ? knee.clone().sub(hip).normalize() : ankle.clone().sub(knee).normalize());
  const depth = i => fit.belt + (edgeRise ? edgeRise(points[3 * i + 2]) : 0) - points[3 * i + 1] - (fit.dip ? fit.dip({ x: points[3 * i], z: points[3 * i + 2] }) : 0);
  const legOf = i => fit.legs[points[3 * i] < 0 ? 1 : 0], axisOf = leg => axes[fit.legs.indexOf(leg)];
  // How far the skin of a leg in shorts goes on above the hem, from the end up.
  const within = i => {
    const { hip, length } = legOf(i);
    p.fromArray(points, 3 * i).sub(hip);
    const raised = spec.elastic ? MathUtils.smoothstep(Math.abs(p.x), .058, .085)
      * (1 - MathUtils.smoothstep(Math.abs(p.z - .015), .020, .068)) * (.028 + .028 * MathUtils.smoothstep(Math.abs(points[3 * i]), .05, .1))
      : MathUtils.smoothstep(-p.z, -.016, .074) * .07;
    const pull = fit.hike * MathUtils.smoothstep(-p.z, -.015, .048);
    // The wide opening of a sitter shows the top and the outside of the thigh further up,
    // but what is under the lap of a soft one who leans forward comes through at the waistband,
    // and the inside of a thigh that is raised and drawn in comes through above the hem.
    const x = points[3 * i], [up, from] = spec.elastic ? [.035, .08] : [MathUtils.lerp(.028, .055, MathUtils.smoothstep(Math.abs(x) - Math.abs(hip.x), -.035, 0)), .04], outside = spec.elastic ? 0 : .09 * outsideThigh(x, points[3 * i + 2], hip);
    const seen = Math.max(outside, up * MathUtils.smoothstep(p.z, -.05, .01) * MathUtils.smoothstep(Math.abs(x), from, from + .04));
    return length - .010 - raised - pull - seen - p.dot(axisOf(legOf(i)));
  };
  const dispose = hideCovered(body, i => {
    if (arm(i) || depth(i) <= (paired ? -.08 : 0)) return false;
    if (spec.shorts) return within(i) > 0;
    const leg = legOf(i);
    return p.fromArray(points, 3 * i).sub(leg.knee).dot(axisOf(leg)) < leg.length - (fit.boots || spec.elastic ? .048 : .087);
  }, { tuck: i => MathUtils.clamp(depth(i) * .5, 0, .014), line: spec.shorts && ((i, at) => {
    const over = within(i);
    if (over < .09) at.addScaledVector(axisOf(legOf(i)), over);
  }) });
  if (figure.meta.stage !== 'adult') return { update, * afterPose() { const raised = yield* afterPose(); light(); return raised; }, sit, dispose };
  return { ...followKnees(mesh, { update, afterPose, sit, light }, !spec.shorts), dispose };
}
