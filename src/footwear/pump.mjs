import { Color, MathUtils, Vector3 } from 'three';
import { contract } from '../contract.mjs';
import { setHeels } from '../shared/heels.mjs';
import { bindGarment, fittedPositions } from '../garment.mjs';
import { textileInSteps } from '../wardrobe/textiles.mjs';
import { pair } from './construction.mjs';
import { trodden } from './soles.mjs';
import { fitFoot, pumpLast } from './pump-last.mjs';

const { lerp, smoothstep } = MathUtils;
const { PI, sin, cos } = Math;
const tau = 2 * PI;
const skin = meshes => meshes.find(mesh => mesh.material.name === contract.asset.materials.skin);
const shade = (dye, value) => dye.clone().multiplyScalar(value);

function palette(options) {
  const main = new Color(options.color ?? '#201e23'), trim = new Color(options.trim ?? '#1a181d');
  return {
    main, trim, sole: new Color('#302020'), edge: new Color('#754e39'), rubber: new Color('#19161a'),
    thread: trim.clone().lerp(new Color('#a48a7a'), .072), lining: new Color('#2e2226'),
  };
}

// The heel follows the entire rear arc of this shoe, then sweeps into
// a narrow stem under the heel bone. Each row moves the breast and
// back independently so the heel leans in without a cantilevered tip.
function kittenHeel({ last, simple, vertex, strip, face }, { trim, rubber }) {
  const { ground, drop, ring } = last;
  const arc = simple ? 16 : 36, start = PI * .69, seat = [];
  for (let i = 0; i <= arc; i++) {
    const theta = lerp(start, tau - start, i / arc);
    seat.push({ theta, p: ring(theta, 0) });
  }
  const left = seat.at(-1), right = seat[0];
  const centre = right.p.clone().lerp(left.p, .5).lerp(seat[arc / 2].p, .52);
  for (let i = 1; i < arc / 2; i++) {
    const t = 2 * i / arc, p = left.p.clone().lerp(right.p, t);
    p.z += .004 * sin(PI * t);
    seat.push({ theta: PI, p });
  }
  const shadow = shade(trim, .46);
  // Height above ground, transverse and longitudinal scale, rake and dye.
  const profile = [
    [0, .166, .161, .003, trodden(rubber)], [.0005, .18, .174, .003, rubber],
    [.0028, .18, .174, .003, rubber], [.0031, .166, .16, .003, shadow],
    [.0035, .165, .16, .003, trim], [.006, .155, .15, .003, trim],
    [.009, .158, .158, .0029, trim], [.012, .18, .19, .0027, trim],
    [.015, .224, .249, .0023, trim], [.018, .304, .344, .0019, trim],
    [.021, .422, .473, .0014, trim], [.024, .612, .66, .0008, trim],
    [.026, .79, .824, .0003, trim], [.0274, .947, .951, 0, trim],
    [drop + .0007, .978, .982, 0, shadow],
  ];
  let previous;
  for (const [y, width, length, rake, color] of profile) {
    const loop = seat.map(({ theta, p }) => {
      const q = new Vector3(lerp(centre.x, p.x, width), ground + y, lerp(centre.z, p.z, length) + rake);
      return vertex(q, color, [theta, 0], color === trim);
    });
    if (previous) strip(previous, loop, true);
    else {
      const middle = vertex(centre.clone().setY(ground), trodden(rubber), [PI, 0]);
      loop.forEach((v, i) => face(middle, loop[(i + 1) % loop.length], v));
    }
    previous = loop;
  }
}

// A close-cut sole with a burnished, bevelled edge. Join the underside
// across the foot at equal z so both the arch and the spring stay curved.
function soleEdge(ctx, colors, count) {
  const { vertex, strip, face, last } = ctx;
  const { sole, edge, rubber, trim } = colors;
  const profile = Array.from({ length: count }, (_, i) => {
    const a = i * tau / count, p = last.ring(a, 0);
    const tangent = last.ring(a + .001, 0).sub(last.ring(a - .001, 0));
    const n = new Vector3(-tangent.z, 0, tangent.x).normalize();
    return { a, p, n };
  });
  let previous;
  for (const [height, offset, dye] of [
    [0, -.0009, trodden(sole)], [.00026, .0001, sole], [.00075, .0006, edge],
    [.0021, .00065, edge], [.0024, .00056, rubber], [.0038, .00051, trim],
    [.00425, .00028, trim], [.00445, -.00032, rubber],
  ]) {
    const loop = profile.map(({ a, p, n }) => {
      const q = p.clone().addScaledVector(n, offset);
      q.y += height - .005;
      return vertex(q, dye, [a, 0]);
    });
    if (previous) strip(previous, loop, true);
    else for (let i = 0; i < count / 2; i++) {
      if (i) face(loop[i], loop[count - i], loop[i + 1]);
      if (i + 1 < count / 2) face(loop[(count - i) % count], loop[count - i - 1], loop[i + 1]);
    }
    previous = loop;
  }
  kittenHeel(ctx, colors);
  return previous;
}

// Space punctures by arc length. The pitch stays constant through the
// scoop and the final stitch closes the loop without an uneven gap.
function topstitch({ stitch }, path, color) {
  const lengths = [0];
  for (let i = 0; i < path.length; i++) {
    lengths.push(lengths[i] + path[i].p.distanceTo(path[(i + 1) % path.length].p));
  }
  const count = Math.round(lengths.at(-1) / .00275), pitch = lengths.at(-1) / count;
  let i = 0;
  function at(distance) {
    while (lengths[i + 1] < distance) i++;
    const a = path[i], b = path[(i + 1) % path.length];
    const t = (distance - lengths[i]) / (lengths[i + 1] - lengths[i]);
    const n = a.n.clone().lerp(b.n, t).normalize();
    const p = a.p.clone().lerp(b.p, t).addScaledVector(n, .00013);
    const theta = tau * (i + t) / path.length;
    return { p, n, point: [theta, lerp(a.point[1], b.point[1], t)] };
  }
  for (let j = 0; j < count; j++) stitch(at((j + .11) * pitch), at((j + .89) * pitch), color, .00022);
}

function courtShoe(ctx, colors) {
  const { last, vertex, strip, frame, simple, panel, stitches } = ctx;
  const { main, trim, thread, lining } = colors;
  const { rows } = last, count = simple ? 52 : 130;
  let previous = soleEdge(ctx, colors, count);
  function course(make) {
    const loop = Array.from({ length: count }, (_, i) => make(tau * i / count, i));
    strip(previous, loop, true);
    previous = loop;
  }
  for (let j = 0; j <= rows; j += simple ? 2 : 1) {
    course(a => {
      const p = last.ring(a, j);
      const polish = smoothstep(last.station(p.z), .83, 1.15);
      const dye = shade(main, 1 - .25 * polish - .35 * (1 - smoothstep(j, 0, 3)));
      return vertex(p, dye, [a, j], true);
    });
  }

  // Fold a fine strip of leather over the raw edge. The local tangent
  // turns from almost vertical at the heel to horizontal at the throat.
  const rim = Array.from({ length: count }, (_, i) => {
    const a = tau * i / count, { p, n, u } = frame([a, rows], 0);
    const along = n.clone().cross(u);
    const step = p.clone().sub(last.ring(a, rows - 1)).dot(along);
    return { p, n, along, step };
  });
  for (const [out, up, dye] of [
    [.00022, .00028, trim], [.00016, .00079, trim], [-.00034, .00112, trim],
    [-.00113, .00103, trim], [-.00168, .00039, lining], [-.0017, -.00081, lining],
  ]) {
    course((a, i) => {
      const { p, n, along } = rim[i];
      return vertex(p.clone().addScaledVector(n, out).addScaledVector(along, up), dye, [a, rows], true);
    });
  }
  const dark = shade(lining, .23);
  course((a, i) => {
    const row = rows - .009 / rim[i].step;
    return vertex(frame([a, row], -.0015).p, dark, [a, row], true);
  });
  if (simple) return;
  topstitch(ctx, rim.map(({ step }, i) => {
    const point = [tau * i / count, rows - .0021 / step];
    return { point, ...frame(point, 0) };
  }), thread);
  // A skived closing seam, with two fine rows of matching thread.
  const back = (u, t) => [PI + (u - .5) * .092, lerp(.12, rows - .72, t)];
  panel(back, 6, rows, main, .00067);
  for (const u of [.19, .81]) stitches(t => back(u, t), 21, thread, .00082, .00021);
}

export const eveningPump = {
  slots: ['feet'], options: ['color', 'trim'],
  * install({ figure, options, own }) {
    const body = skin(figure.lod[0]), points = fittedPositions(body);
    const simple = !figure.atLeast('cloth', 'woven'), build = pair(body, simple);
    const colors = palette(options);
    const index = body.geometry.userData.fullIndex ?? body.geometry.index;
    const lasts = ['l', 'r'].map(side => pumpLast(figure, points, index.array, side));
    const forget = setHeels(figure.skeleton, lasts[0].drop);
    for (const last of lasts) {
      yield;
      courtShoe(build.shoe(last, colors), colors);
    }
    bindGarment(figure, own(yield* build.finish()), yield* textileInSteps('feet', own, simple, 'calfskin'));
    yield;
    const restore = figure.lod.map(meshes => {
      const mesh = skin(meshes);
      return fitFoot(mesh, mesh === body ? points : fittedPositions(mesh), lasts);
    });
    return { dispose() { for (const undo of [...restore, forget]) undo(); } };
  },
};
