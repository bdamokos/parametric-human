// In the straight shin frame, split each point on the shoe upper into
// a stationary calf component and a rotating foot component. This keeps
// the roll, lacing and pull tab in the fit without skinning the shoe twice.
import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { worldRotation } from '../math.mjs';
import { motionPanels } from '../shared/cloth.mjs';

const { smoothstep } = MathUtils;
const { abs, max, min, sqrt } = Math;

// Take up just the missing ease around the shaft, including its elastic
// gores and rear pull loop. Spread each tight point around a quadrant,
// so a seam in the boot cannot print a ridge into the cloth.
function shaftEase(position, leg, inverse, slack) {
  const { ankle, sign, rim: { x, z, profile } } = leg;
  const p = new Vector3(), bins = new Float32Array(64);
  for (let i = 0; i < position.count; i++) {
    if (sign * position.getX(i) <= 0 || position.getY(i) < ankle.y + .035) continue;
    p.fromBufferAttribute(position, i).sub(ankle).applyQuaternion(inverse);
    const dx = p.x - x, dz = p.z - z;
    const k = Math.round(direction(dx, dz));
    const j = Math.round(k / 16) % 64;
    bins[j] = max(bins[j], Math.hypot(dx, dz) + .011 - profile[2 * k]);
  }
  const pad = bins.map((_, j) => {
    let extra = 0;
    for (let d = -15; d <= 15; d++) {
      extra = max(extra, bins[(j + d + 64) % 64] * Math.cos(d * Math.PI / 32) ** 2);
    }
    return extra;
  });
  const ease = new Float32Array(1025);
  for (let k = 0; k <= 1024; k++) {
    const j = Math.floor(k / 16), v = profile[2 * k + 1];
    // Longer hems ride farther down the instep and flare slightly
    // around the counter as it widens towards the welt.
    ease[k] = MathUtils.lerp(pad[j % 64], pad[(j + 1) % 64], k % 16 / 16)
      + slack * (.48 * smoothstep(v, .2, 1) + .32 * smoothstep(-v, .35, 1));
    profile[2 * k] += ease[k];
  }
  return ease;
}

function upper(figure, mesh, leg, fit, rotation) {
  const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
  const { sign, side, ankle, lower, rim } = leg;
  const calf = figure.skeleton.bones.indexOf(figure.bones['calf_' + side]);
  const inverse = lower.clone().invert(), p = new Vector3(), q = new Vector3(), list = [];
  const { x, z, profile } = rim;
  if (fit.shaft) rim.ease = shaftEase(position, leg, inverse, fit.slack);
  function sample(i, target, j) {
    p.fromBufferAttribute(position, i).sub(ankle);
    let w = 0;
    for (let k = 0; k < 4; k++) if (skinIndex.getComponent(i, k) === calf) w += skinWeight.getComponent(i, k);
    q.copy(p).applyQuaternion(inverse).multiplyScalar(w);
    p.multiplyScalar(1 - w);
    target[j] = p.x;
    target[j + 1] = p.y;
    target[j + 2] = p.z;
    target[j + 3] = q.x - x;
    target[j + 4] = q.y;
    target[j + 5] = q.z - z;
  }
  for (let i = 0; i < position.count; i++) {
    if (sign * position.getX(i) <= 0 || position.getZ(i) > ankle.z + .165) continue;
    // A wide leg can pass the counter and land on the projecting welt.
    if (!fit.shaft && position.getY(i) < ankle.y - .055) continue;
    sample(i, list, list.length);
  }
  const fixed = Float32Array.from(list);
  const height = leg.shin - leg.length;
  const matrix = new Matrix4(), m = matrix.elements;
  const contact = { tip: 0, support: 0 };
  function support(points) {
    let centre = -Infinity;
    for (let j = 0; j < points.length; j += 6) {
      const x = points[j], y = points[j + 1], f = points[j + 2];
      const dx = m[0] * x + m[4] * y + m[8] * f + points[j + 3];
      const dz = m[2] * x + m[6] * y + m[10] * f + points[j + 5];
      const radius = sqrt(dx * dx + dz * dz);
      if (radius < .026 || radius > .148) continue;
      const arc = direction(dx, dz), index = min(1023, Math.floor(arc)), t = arc - index;
      const k = 2 * index;
      // Include the turnback inside the visible edge. Fade support on
      // either side so individual lace crossings don't cause jumps.
      const distance = radius - MathUtils.lerp(profile[k], profile[k + 2], t);
      const yShoe = m[1] * x + m[5] * y + m[9] * f + points[j + 4];
      // The collar passes inside the hem. A high sample on its inner
      // side cannot support the turnback the way the sloping vamp can.
      const shaft = fit.shaft ? smoothstep(yShoe, .025, .055) : 0;
      const counter = fit.shaft && dz < 0 ? .002 * (1 - shaft) : 0;
      const inset = max(0, -distance - .0025 - counter);
      const gap = inset * (4 + 320 * inset + 36 * shaft) + max(0, distance - .002) * (fit.boots ? .2 : .9);
      const face = MathUtils.lerp(profile[k + 1], profile[k + 3], t);
      const rise = (fit.slope + contact.tip) * face - fit.drop * (1 - face * face);
      centre = max(centre, yShoe - rise - gap);
    }
    return centre + (fit.boots ? .0026 : .0021) - height;
  }
  const last = new Quaternion();
  let fixedHeight = support(fixed);
  leg.standing = Number.isFinite(fixedHeight) ? fixedHeight : 0;
  // The bow also swings relative to the shoe. Only its free strands
  // need resampling on a motion step, including when the foot is still.
  const ids = [];
  for (const panel of motionPanels(figure)) {
    if (panel.mesh !== mesh || panel.kind !== 'cords') continue;
    for (const { foot, start, sides, rings } of panel.data) {
      if (foot === sign) for (let i = start; i < start + sides * rings; i++) ids.push(i);
    }
  }
  const lace = new Float32Array(ids.length * 6);
  leg.sampleShoe = animated => {
    const turn = rotation();
    if (1 - abs(last.dot(turn)) > 1e-13) {
      last.copy(turn);
      matrix.makeRotationFromQuaternion(turn);
      // Let the front tip up with the vamp. A shaft bends much less.
      contact.tip = (fit.boots ? .008 : .049) * m[9];
      fixedHeight = support(fixed);
    }
    contact.support = fixedHeight;
    if (animated && ids.length) {
      for (let i = 0; i < ids.length; i++) sample(ids[i], lace, 6 * i);
      contact.support = max(fixedHeight, support(lace));
    }
    return contact;
  };
}

// Read the foot relative to the straightened shin. Locomotion and IK
// can move both after setPose, independently of the joint controls.
function footRotation({ bones }, { side, lower }) {
  const shin = bones['calf_' + side], foot = bones['foot_' + side];
  const bind = lower.clone().invert().multiply(worldRotation(shin));
  const inverse = worldRotation(foot).invert(), q = new Quaternion(), r = new Quaternion();
  return () => shin.getWorldQuaternion(q).invert().premultiply(bind)
    .multiply(foot.getWorldQuaternion(r)).multiply(inverse).normalize();
}

// Capture the bind frames at installation, but wait until both pieces
// exist to measure the shoe. Share the result across LODs and trims.
export function shoeSupport(figure, fit) {
  const frames = fit.legs.map(leg => footRotation(figure, leg));
  return () => {
    const feet = figure.lod[0].find(m => m.material.name === 'Garment_feet');
    for (const [i, leg] of fit.legs.entries()) {
      if (!leg.sampleShoe) upper(figure, feet, leg, fit, frames[i]);
      const { tip, support } = leg.sampleShoe(false);
      leg.tip = tip;
      leg.support = support;
    }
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

function easeCuff(position, rest, leg, points) {
  const { x, z, ease } = leg.rim;
  const inverse = leg.lower.clone().invert(), p = new Vector3();
  for (const { id, leg: owner, h } of points) {
    if (owner !== leg) continue;
    p.fromArray(rest, 3 * id).sub(leg.ankle).applyQuaternion(inverse);
    p.set(p.x - x, 0, p.z - z);
    const extra = ease[Math.round(direction(p.x, p.z))];
    p.setLength(extra * (1 - smoothstep(h, .056, .185))).applyQuaternion(leg.lower);
    const k = 3 * id;
    rest[k] += p.x;
    rest[k + 1] += p.y;
    rest[k + 2] += p.z;
    position.setXYZ(id, rest[k], rest[k + 1], rest[k + 2]);
  }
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
    let pending = fit.shaft && points;
    const weights = Float32Array.from(list);
    const buckle = compression => min(.021, .92 * max(0, compression));
    return {
      mark(moving) {
        for (let j = 0; j < weights.length; j += 6) moving[weights[j] / 3] = 1;
      },
      apply(lift, animated = false) {
        const { standing, tip, support } = leg;
        const current = animated ? leg.sampleShoe(true) : leg;
        // The shoe may have been installed after the trousers. Cut the
        // extra room into the standing pattern once, before the first bend.
        if (pending) {
          easeCuff(position, rest, leg, pending);
          pending = null;
        }
        const free = standing - fit.slack;
        // A step starts with the posed fit. Only add the difference so
        // we preserve any knee correction on the same panel.
        const amplitude = buckle(current.support + current.tip - free - lift) - (animated ? buckle(support + tip - free) : 0);
        const buffer = position.array;
        for (let j = 0; j < weights.length; j += 6) {
          const k = weights[j], face = weights[j + 1];
          const base = animated ? max(free, support + tip * face) : 0;
          const pull = (max(free + lift, current.support + current.tip * face) - base) * weights[j + 2];
          buffer[k] += up.x * pull + amplitude * weights[j + 3];
          buffer[k + 1] += up.y * pull + amplitude * weights[j + 4];
          buffer[k + 2] += up.z * pull + amplitude * weights[j + 5];
        }
      },
    };
  });
}
