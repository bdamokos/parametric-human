import { BufferGeometry, Float32BufferAttribute, Uint16BufferAttribute } from 'three';
import { bindGarment } from '../garment.mjs';
import { motionPanel } from '../shared/cloth.mjs';
import { waistEdge } from './pants-block.mjs';
import { courses, cutter } from './pants-cut.mjs';
import { bendFit } from './pants-fit.mjs';

// Satin galloon. The turned selvedges are slightly fuller than the face.
// Measure the width on every course so the braid doesn't flare at the hip.
const section = [[-8, .03, .48], [-7.8, 1.24, .81], [-7.2, 1.91, 1.14],
  [-6.4, 1.39, .87], [-4, 1.54, 1], [0, 1.75, 1.05], [4, 1.54, 1],
  [6.4, 1.39, .87], [7.2, 1.91, 1.14], [7.8, 1.24, .81], [8, .03, .48]];

export function* braid({ figure, body, fit, spec, level, simple, own, main, trim, satin }) {
  const rim = yield* waistEdge(figure, body, fit.belt, true), coarse = level || simple;
  const cut = cutter(figure, fit, rim, spec, main, trim);
  const rows = courses(fit, spec, coarse).filter(row => row.d > spec.waist).slice(0, -1);
  const profile = coarse ? section.filter((_, i) => [0, 2, 5, 8, 10].includes(i)) : section;
  const xyz = [], uv = [], rgb = [], joints = [], weights = [], indices = [], stitches = [], hem = [];
  function strip(leg, lines, crossSection) {
    for (const [j, row] of lines.entries()) {
      for (const [i, [x, h, light]] of crossSection.entries()) {
        const id = xyz.length / 3;
        const lift = row.lift + .001 * h;
        const { p, skin, hemData, stitchData } = cut(leg, 1 + .0001 * x / row.span, { d: row.d, lift });
        xyz.push(p.x, p.y, p.z);
        const shade = light * (row.shade ?? 1);
        rgb.push(trim.r * shade, trim.g * shade, trim.b * shade);
        uv.push(x / 64, -row.d / .064);
        if (hemData) hem.push({ id, ...hemData });
        if (stitchData) stitches.push({ id, ...stitchData });
        for (let k = 0; k < 4; k++) {
          joints.push(skin[k]?.[0] ?? 0);
          weights.push(skin[k]?.[1] ?? 0);
        }
        if (!i || !j) continue;
        const a = id - crossSection.length - 1, b = id - 1, c = a + 1;
        if (leg.sign > 0) indices.push(a, b, c, c, b, id);
        else indices.push(a, c, b, c, id, b);
      }
    }
  }
  for (const leg of fit.legs) {
    yield;
    for (const row of rows) row.span = cut(leg, .95, row).p.distanceTo(cut(leg, 1.05, row).p);
    strip(leg, rows, profile);
    if (coarse) continue;
    // Sink each end of a pick stitch into the groove beside the roll.
    // Follow the measured width all the way from the seat to the ankle.
    const thread = [];
    for (let j = 0, i = 1; ; j++) {
      const d = spec.waist + .005 + j * .0019;
      if (d > fit.hem - .006) break;
      while (rows[i].d < d) i++;
      const a = rows[i - 1], b = rows[i], f = (d - a.d) / (b.d - a.d);
      thread.push({ d, span: a.span + f * (b.span - a.span), lift: j % 2 ? .00178 : .00129,
        shade: j % 2 ? 1.26 : .74 });
    }
    for (const x of [-6, 6]) strip(leg, thread, [[x - .21, 0, 1], [x + .21, 0, 1]]);
  }
  const geometry = own(new BufferGeometry());
  geometry.setAttribute('position', new Float32BufferAttribute(xyz, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(rgb, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute(joints, 4));
  geometry.setAttribute('skinWeight', new Float32BufferAttribute(weights, 4));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = bindGarment(figure, geometry, satin, { lod: level });
  const bend = bendFit(mesh, fit, spec, rim, stitches, hem);
  motionPanel(figure, mesh, 'trousers', { legs: fit.legs, rest: bend.rest, cuffs: bend.cuffs, boots: fit.boots, contact: fit.contact });
  return { ...bend, * afterPose() { const raised = yield* bend.afterPose(); bend.light(); return raised; } };
}
