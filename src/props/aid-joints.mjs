// MIT code · CC0 1.0 procedural geometry. Where the tubes of light aids meet, for
// close views: bolts, forks with their bearing, and pivots. Metres.
import { CatmullRomCurve3, LatheGeometry, Quaternion, Vector2 } from 'three';
import { outline, smoothNormals, v } from './parts.mjs';

const X = v(1, 0, 0), Y = v(0, 1, 0);

// Turned about the way from `from`: [distance along it, radius] pairs.
export function turned(b, material, from, way, profile, count = 2 * b.detail.tube) {
  const g = new LatheGeometry(profile.map(([d, r]) => new Vector2(r, d)), count).toNonIndexed();
  // Triangles on the axis have no area.
  const p = g.attributes.position, keep = [], c = [v(), v(), v()];
  for (let i = 0; i < p.count; i += 3) {
    c.forEach((q, k) => q.fromBufferAttribute(p, i + k));
    if (c[1].clone().sub(c[0]).cross(c[2].clone().sub(c[0])).length() > 1e-12) keep.push(...c.flatMap(q => q.toArray()));
  }
  g.deleteAttribute('uv'); g.setAttribute('position', new p.constructor(new Float32Array(keep), 3));
  g.applyQuaternion(new Quaternion().setFromUnitVectors(Y, way)).translate(from.x, from.y, from.z);
  smoothNormals(g);
  b.put(material, g);
}

// The head of a bolt on its washer.
export function bolt(b, p, way, r) {
  turned(b, 'metal', p, way, [[0, 1.45 * r], [.18 * r, 1.45 * r], [.22 * r, 1.4 * r], [.22 * r, 0]]);
  turned(b, 'metal', p, way, [[.2 * r, r], [.85 * r, r], [r, .86 * r], [r, 0]], 6);
}

// A moulded fork over a wheel of radius `r` that trails behind its pin. The
// crown turns below its housing, with a gap for the bearing.
export function fork(b, r, trail, width) {
  const x = width / 2 + .0098, end = .0115, top = 2 * r;
  const half = [[x, r - end, -trail - .001], [x, r, -trail], [x, r + .5 * (r - .02), -.72 * trail], [x, top - .014, -.26 * trail], [.9 * x, top + .008, -.08 * trail], [.55 * x, top + .0175, 0]].map(p => v(...p));
  const path = new CatmullRomCurve3([...half, v(0, top + .0195, 0), ...half.map(p => p.clone().setX(-p.x)).reverse()], false, 'centripetal'), long = path.getLength(), steps = 48;
  b.loft('plastic', Array.from({ length: steps + 1 }, (_, i) => {
    // Rounded ends, a slim middle and a broad crown.
    const u = .5 - .5 * Math.cos(Math.PI * i / steps), c = path.getPointAt(u), way = path.getTangentAt(u), d = long * Math.min(u, 1 - u), round = Math.max(.02, Math.sqrt(1 - Math.max(0, 1 - d / end) ** 2)), crown = Math.exp(-(((u - .5) / .13) ** 2));
    const across = v(0, 0, 1).addScaledVector(way, -way.z).normalize(), out = across.clone().cross(way);
    return outline(16, (.0112 - .0016 * Math.min(1, d / .05) + .0085 * crown) * round, (.0045 + .0017 * crown) * (round < .1 ? .1 : 1), 3.4, (p, q) => c.clone().addScaledVector(across, p).addScaledVector(out, q));
  }));
  b.rod('metal', [-x, r, -trail], [x, r, -trail], .0048);
  for (const k of [-1, 1]) bolt(b, v(k * (x + .0044), r, -trail), X.clone().multiplyScalar(k), .0062);
  turned(b, 'plastic', v(0, top + .016, 0), Y, [[0, .0185], [.0085, .0185], [.0100, .0172], [.0100, 0]]);
  b.rod('metal', [0, top + .02, 0], [0, top + .034, 0], .0095);
  turned(b, 'plastic', v(0, top + .0295, 0), Y, [[0, 0], [0, .0188], [.0014, .0205], [.0425, .0205], [.0430, .0197], [.0446, .0197], [.0451, .0205], [.0510, .0205], [.0545, .0190], [.0562, .0150], [.0570, .0080], [.0570, 0]]);
}

// The end of a frame tube of radius `r` in the housing of a fork, `way` up the tube.
export function forkSocket(b, end, way, r) {
  turned(b, 'plastic', end, way, [[0, 0], [0, r + .004], [.0500, r + .004], [.0525, r + .0026], [.0525, r - .001]]);
  const side = Y.clone().cross(way).normalize();
  for (const k of [-1, 1]) bolt(b, end.clone().addScaledVector(way, .038).addScaledVector(side, k * (r + .0034)), side.clone().multiplyScalar(k), .0036);
}

// A clamp round a tube of radius `r` through `c`, with two cheeks that hold a
// leg of radius `leg` on a pin. Returns the place of the pin, `out` from the tube.
export function pivot(b, c, along, out, r, leg) {
  const far = r + leg + .0075, inner = leg + .0018, thick = .0046, side = along.clone().cross(out).normalize(), pin = c.clone().addScaledVector(out, far);
  turned(b, 'plastic', c.clone().addScaledVector(along, -.03), along, [[0, r - .001], [0, r + .0028], [.0014, r + .0040], [.0586, r + .0040], [.06, r + .0028], [.06, r - .001]]);
  for (const k of [-1, 1]) {
    const middle = c.clone().addScaledVector(out, far / 2);
    b.loft('plastic', [[0, .02], [0, .95], [.0006, 1], [thick - .001, 1], [thick, .95], [thick, .02]].map(([d, s]) => outline(24, (far / 2 + .0155) * s, .0185 * s, 2.8, (p, q) => middle.clone().addScaledVector(out, p).addScaledVector(along, k * q).addScaledVector(side, k * (inner + d)))));
    bolt(b, pin.clone().addScaledVector(side, k * (inner + thick - .0002)), side.clone().multiplyScalar(k), .0062);
  }
  b.rod('metal', pin.clone().addScaledVector(side, -inner).toArray(), pin.clone().addScaledVector(side, inner).toArray(), .005);
  return pin;
}
