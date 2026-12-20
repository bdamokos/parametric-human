// In the straight shin frame the foot turns about one axis. Split each
// point on the fitted shoe (including the roll, lacing and pull tab) into
// a stationary calf component and a rotating foot component. No world
// transforms, per-frame skinning or assumptions about the wearer's scale.
import { MathUtils, Vector3 } from 'three';
import { motionPanels } from '../shared/cloth.mjs';

const { smoothstep } = MathUtils;
const { abs, max, min, sqrt } = Math;

function upper(figure, mesh, leg, fit) {
  const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
  const { sign, side, ankle, lower, rim } = leg;
  const calf = figure.skeleton.bones.indexOf(figure.bones['calf_' + side]);
  const inverse = lower.clone().invert(), p = new Vector3(), q = new Vector3(), list = [];
  const { x, z, profile } = rim;
  function sample(i, target, j) {
    p.fromBufferAttribute(position, i).sub(ankle);
    let w = 0;
    for (let k = 0; k < 4; k++) if (skinIndex.getComponent(i, k) === calf) w += skinWeight.getComponent(i, k);
    q.copy(p).applyQuaternion(inverse).multiplyScalar(w);
    p.multiplyScalar(1 - w);
    target[j] = p.x + q.x - x;
    target[j + 1] = p.y;
    target[j + 2] = p.z;
    target[j + 3] = q.y;
    target[j + 4] = q.z - z;
  }
  for (let i = 0; i < position.count; i++) {
    if (sign * position.getX(i) <= 0 || position.getZ(i) > ankle.z + .165 || position.getY(i) < ankle.y - .055) continue;
    sample(i, list, list.length);
  }
  const fixed = Float32Array.from(list);
  const height = leg.shin - leg.length;
  let s, c;
  function support(points) {
    let centre = -Infinity;
    for (let j = 0; j < points.length; j += 5) {
      const y = points[j + 1], f = points[j + 2];
      const dx = points[j], dz = s * y + c * f + points[j + 4];
      const radius = sqrt(dx * dx + dz * dz);
      if (radius < .026 || radius > .148) continue;
      const arc = direction(dx, dz), index = min(1023, Math.floor(arc)), t = arc - index;
      const k = 2 * index;
      // Include the turnback inside the visible edge. Fade support on
      // either side so individual lace crossings don't cause jumps.
      const distance = radius - MathUtils.lerp(profile[k], profile[k + 2], t);
      const inset = max(0, -distance - .0025);
      const gap = inset * (4 + 320 * inset) + max(0, distance - .002) * (fit.boots ? .2 : .9);
      const face = MathUtils.lerp(profile[k + 1], profile[k + 3], t);
      const rise = (fit.slope + leg.tip) * face - fit.drop * (1 - face * face);
      centre = max(centre, c * y - s * f + points[j + 3] - rise - gap);
    }
    return centre + (fit.boots ? .0026 : .0021) - height;
  }
  function pose(flex) {
    const angle = flex * MathUtils.DEG2RAD;
    s = Math.sin(angle);
    c = Math.cos(angle);
    // Let the front tip up with the vamp. A shaft bends much less.
    leg.tip = -(fit.boots ? .008 : .049) * s;
    leg.support = support(fixed);
  }
  // The bow also swings relative to the shoe. Only its free strands
  // need resampling on a motion step, including when the foot is still.
  const ids = [];
  for (const panel of motionPanels(figure)) {
    if (panel.mesh !== mesh || panel.kind !== 'cords') continue;
    for (const { foot, start, sides, rings } of panel.data) {
      if (foot === sign) for (let i = start; i < start + sides * rings; i++) ids.push(i);
    }
  }
  if (ids.length) {
    const lace = new Float32Array(ids.length * 5);
    leg.laceSupport = () => {
      for (let i = 0; i < ids.length; i++) sample(ids[i], lace, 5 * i);
      return support(lace);
    };
  }
  pose(0);
  leg.standing = Number.isFinite(leg.support) ? leg.support : 0;
  let previous = 0;
  return joints => {
    const flex = joints?.['ankle_' + side]?.flex ?? 0;
    if (flex !== previous) pose(flex);
    previous = flex;
  };
}

// The shoes may be installed after the trousers. Measure once, when
// both are present. Share the result across LODs, trims and motion.
export function shoeSupport(figure, fit) {
  let pair;
  return joints => {
    if (!pair) {
      const feet = figure.lod[0].find(m => m.material.name === 'Garment_feet');
      pair = fit.legs.map(leg => upper(figure, feet, leg, fit));
    }
    for (const apply of pair) apply(joints);
  };
}

// A diamond angle avoids a trigonometric lookup per shoe vertex.
// Sample the actual turned edge, including the narrow pressed crease.
function direction(x, z) {
  const d = z / (abs(x) + abs(z));
  return 256 * (x < 0 ? 1 + d : 3 - d);
}

function opening(points, rest, leg) {
  const inverse = leg.lower.clone().invert();
  const edge = points.filter(p => p.leg === leg && !p.h).map(({ id, v }) => {
    const p = new Vector3().fromArray(rest, 3 * id).sub(leg.ankle).applyQuaternion(inverse);
    return { x: p.x, z: p.z, v };
  });
  const front = edge.find(p => p.v === 1), back = edge.find(p => p.v === -1);
  const x = front.x, z = .5 * (front.z + back.z);
  for (const p of edge) {
    p.angle = direction(p.x - x, p.z - z);
    p.radius = Math.hypot(p.x - x, p.z - z);
  }
  edge.sort((a, b) => a.angle - b.angle);
  edge.unshift({ ...edge.at(-1), angle: edge.at(-1).angle - 1024 });
  edge.push({ ...edge[1], angle: edge[1].angle + 1024 });
  const profile = new Float32Array(2 * 1025);
  for (let k = 0, i = 1; k <= 1024; k++) {
    while (edge[i].angle < k) i++;
    const a = edge[i - 1], b = edge[i], t = (k - a.angle) / (b.angle - a.angle);
    profile[2 * k] = MathUtils.lerp(a.radius, b.radius, t);
    profile[2 * k + 1] = MathUtils.lerp(a.v, b.v, t);
  }
  return { x, z, profile };
}

export function fitCuffs(position, rest, fit, points) {
  return fit.legs.map(leg => {
    leg.rim ??= opening(points, rest, leg);
    const up = new Vector3(0, 1, 0).applyQuaternion(leg.lower);
    const list = [], out = new Vector3();
    for (const { id, leg: owner, h, u, v } of points) {
      if (owner !== leg) continue;
      // One oblique ridge, a compressed return and an unbroken back.
      // Carry every layer, including the hem stitches, on the same grain.
      const x = (h - leg.width - .031 - .026 * u * leg.sign + .006 * u * u) / .018;
      const ridge = (Math.exp(-x * x) - .42 * Math.exp(-(((x - 1.26) / .81) ** 2)))
        * smoothstep(v, .04, .95) * smoothstep(h, leg.width, leg.width + .014);
      out.set(leg.sign * u, 0, v).applyQuaternion(leg.lower).multiplyScalar(ridge);
      list.push(3 * id, v, 1 - smoothstep(h, leg.width, .185), out.x, out.y, out.z);
    }
    const weights = Float32Array.from(list);
    const buckle = compression => min(.021, .92 * max(0, compression));
    return {
      mark(moving) {
        for (let j = 0; j < weights.length; j += 6) moving[weights[j] / 3] = 1;
      },
      apply(lift, animated = false) {
        const { standing, tip, support } = leg;
        const contact = animated && leg.laceSupport ? max(support, leg.laceSupport()) : support;
        const free = standing - fit.slack;
        // A step starts with the posed fit. Only add the difference so
        // we preserve any knee correction on the same panel.
        const amplitude = buckle(contact + tip - free - lift) - (animated ? buckle(support + tip - free) : 0);
        const buffer = position.array;
        for (let j = 0; j < weights.length; j += 6) {
          const k = weights[j], pitch = tip * weights[j + 1];
          const base = animated ? max(free, support + pitch) : 0;
          const pull = (max(free + lift, contact + pitch) - base) * weights[j + 2];
          buffer[k] += up.x * pull + amplitude * weights[j + 3];
          buffer[k + 1] += up.y * pull + amplitude * weights[j + 4];
          buffer[k + 2] += up.z * pull + amplitude * weights[j + 5];
        }
      },
    };
  });
}
