import { MathUtils, Vector3 } from 'three';
import { posedWriter } from '../garment.mjs';

const { abs, max, min } = Math;
const { clamp, lerp, smoothstep } = MathUtils;

// These panels always have tightly packed xyz attributes. Accumulating
// the area-weighted normals directly avoids going through BufferAttribute
// accessors for every corner of every stitch on each bent frame.
function bentNormals({ attributes, index }) {
  const p = attributes.position.array, n = attributes.normal.array, faces = index.array;
  n.fill(0);
  for (let i = 0; i < faces.length; i += 3) {
    const a = 3 * faces[i], b = 3 * faces[i + 1], c = 3 * faces[i + 2];
    const ax = p[a] - p[b], ay = p[a + 1] - p[b + 1], az = p[a + 2] - p[b + 2];
    const cx = p[c] - p[b], cy = p[c + 1] - p[b + 1], cz = p[c + 2] - p[b + 2];
    const x = cy * az - cz * ay, y = cz * ax - cx * az, z = cx * ay - cy * ax;
    n[a] += x; n[a + 1] += y; n[a + 2] += z;
    n[b] += x; n[b + 1] += y; n[b + 2] += z;
    n[c] += x; n[c + 1] += y; n[c + 2] += z;
  }
  for (let i = 0; i < n.length; i += 3) {
    const x = n[i], y = n[i + 1], z = n[i + 2];
    const scale = 1 / (Math.sqrt(x * x + y * y + z * z) || 1);
    n[i] *= scale; n[i + 1] *= scale; n[i + 2] *= scale;
  }
  attributes.normal.needsUpdate = true;
}

// Pack the four bend regions once. Most points on the cloth never
// need a posed correction and the weights depend only on the draft.
function bendRegions(fit, waist, rim, stitches) {
  const { legs, cap, rise, shorts } = fit, hip = legs[0].hip;
  const regions = [];
  for (const { id, x, d, z, relief, overlap } of stitches) {
    const s = d - cap, side = x < 0 ? 1 : 0;
    const lap = smoothstep(z, .008, .076) * smoothstep(d, .029, .085) * (1 - smoothstep(d, .259, .445));
    const inner = shorts ? 0 : smoothstep(-z, .008, .091) * (1 - smoothstep(abs(s), .076, .218)) * min(.094, -.82 * z);
    const hike = fit.hike * smoothstep(-z, -.004, .064) * smoothstep(d - rise, .135, .245);
    const separate = shorts ? 0 : smoothstep(d, .244, .367) * (1 - smoothstep(s, 0, .130))
      * (1 - smoothstep(abs(x), .022, .095)) * clamp(x / .004, -1, 1) * .013;
    if (!(lap || inner || separate || hike)) continue;
    const drop = d - waist, turn = smoothstep(drop, 0, shorts ? .169 : .238);
    const start = rim.front + .014 - .026 * (x / hip.x) ** 2, u = drop / (.445 - waist);
    // Let the inside of the saddle turn down before the thigh. Holding
    // it at full reach would fold adjacent rows back through each other.
    const inset = (1 - smoothstep(abs(x), .008, .076)) * smoothstep(d, .138, .249)
      * (1 - smoothstep(d, .249, .393));
    const forward = lerp(start, hip.z + .318, .48 * u + .52 * u * u) + relief * (1 - turn)
      - (shorts ? .016 * Math.sin(Math.PI * u) : .016 * inset);
    regions.push({ id, side, across: smoothstep(x, -.078, .078), z, d, turn, forward, overlap,
      lap, inner, hike, separate });
  }
  return regions;
}

// The front of a tapered hem rests just above the lacing. Feed it
// up the straight grain as the toe comes up.
function shoeBreak(position, { legs, contact }) {
  const p = new Vector3();
  const cuffs = legs.map(({ side, ankle, knee }) => {
    const up = knee.clone().sub(ankle).normalize();
    const front = new Vector3(0, -up.z, up.y);
    const points = [];
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i);
      if (p.x * ankle.x <= 0) continue;
      p.sub(ankle);
      const pull = smoothstep(p.dot(front), .006, .06) * (1 - smoothstep(p.dot(up), .028, .186));
      if (pull) points.push({ i, pull });
    }
    return { side, points, up };
  });
  return joints => {
    let lifted = false;
    for (const { side, points, up } of cuffs) {
      const angle = joints['ankle_' + side]?.flex ?? 0;
      if (angle >= 0) continue;
      const travel = min(contact, -.102 * Math.sin(angle * MathUtils.DEG2RAD));
      for (const { i, pull } of points) {
        p.fromBufferAttribute(position, i).addScaledVector(up, pull * travel);
        position.setXYZ(i, p.x, p.y, p.z);
      }
      lifted = true;
    }
    return lifted;
  };
}

// Linear blends pull the fly through the waistband when sitting and
// shorten the inside of a bent knee. Keep the standing draft immutable
// and reshape just those turns, including their topstitching.
export function bendFit(mesh, fit, waist, rim, stitches) {
  const { legs, rise } = fit, hip = legs[0].hip;
  const regions = bendRegions(fit, waist, rim, stitches);
  const { geometry } = mesh, { position, normal } = geometry.attributes;
  const instep = fit.followsShoe && shoeBreak(position, fit);
  const rest = position.array.slice(), normals = normal.array.slice();
  const p = new Vector3();
  let active = false;
  function update() {
    if (!active) return;
    position.array.set(rest);
    normal.array.set(normals);
    position.needsUpdate = normal.needsUpdate = true;
    active = false;
  }
  function afterPose({ pose }) {
    const { joints = {} } = pose;
    const angles = legs.map(({ side }) => (joints['hip_' + side]?.raise ?? 0) * MathUtils.DEG2RAD);
    const lift = angles.map(a => smoothstep(a, 35 * MathUtils.DEG2RAD, 83 * MathUtils.DEG2RAD));
    const lean = smoothstep(joints.spine?.lean ?? 0, 10, 34);
    const flex = legs.map(({ side }) => joints['knee_' + side]?.flex ?? 0);
    const bend = flex.map(a => smoothstep(a, 46, 103));
    if (!(instep && instep(joints)) && !max(...lift, ...bend)) return;
    active = true;
    const write = posedWriter(mesh);
    const bisect = angles.map((angle, i) => angle - .5 * flex[i] * MathUtils.DEG2RAD);
    for (const point of regions) {
      const { id, side, across } = point, raise = lerp(lift[1], lift[0], across);
      const lap = raise * point.lap, separate = raise * point.separate;
      const inner = bend[side] * point.inner, hike = bend[side] * point.hike;
      if (!(lap || inner || separate || hike)) continue;
      mesh.getVertexPosition(id, p);
      if (lap) {
        // Let the lap turn forward immediately below the belt. The
        // shortened front rises in a shallow arc to the top of the thigh.
        const { d, z, overlap, forward, turn } = point;
        p.x -= lap * overlap;
        p.z = lerp(p.z, forward, lap);
        const angle = lerp(angles[1], angles[0], across);
        const height = z * Math.sin(angle) - (d - rise) * Math.cos(angle) - .019 * lean;
        p.y = lerp(p.y, hip.y + lerp(rise - waist - .009, height, turn), lap);
      }
      if (inner) {
        // Keep the hollow open as the two panels fold together. Move
        // off the knee along the bisector of the thigh and shin normals.
        p.y -= inner * Math.sin(bisect[side]);
        p.z -= inner * Math.cos(bisect[side]);
      }
      if (hike) {
        // As the calf closes against the hamstring it pushes the back
        // of a short leg up along the thigh. The front hangs free.
        p.y += hike * Math.cos(angles[side]);
        p.z -= hike * Math.sin(angles[side]);
      }
      p.x += separate;
      write(id, p, .26);
    }
    position.needsUpdate = true;
    bentNormals(geometry);
  }
  return { update, afterPose, rest };
}
