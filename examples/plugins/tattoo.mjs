// Wrap a vector drawing around the fitted forearm. The skin needs no UVs.
import {
  Box3, BufferAttribute, BufferGeometry, DynamicDrawUsage, Matrix4, Mesh, MeshStandardMaterial,
  Quaternion, Triangle, Vector3,
} from 'three';
import { contract, fittedPositions } from 'parametric-human/core';
import { definePlugin } from 'parametric-human/plugin';

// A sprig with a cut-out midrib in each leaf. Draw in millimetres on a
// reference arm, with the elbow above the drawing and the wrist below.
function sprig() {
  const ink = [];
  function strip(steps, edges) {
    let [a, b] = edges(0);
    for (let i = 1; i <= steps; i++) {
      const [c, d] = edges(i / steps);
      for (const points of [[a, b, d], [a, d, c]]) {
        const [u, v, w] = points;
        const area = (v.x - u.x) * (w.y - u.y) - (v.y - u.y) * (w.x - u.x);
        if (Math.abs(area) < 1e-8) continue;
        if (area < 0) points.reverse();
        ink.push({ points, box: new Box3().setFromPoints(points) });
      }
      [a, b] = [c, d];
    }
  }
  const stem = y => 4 * Math.sin((y + 46) / 14);
  strip(50, t => {
    const y = -46 + 79 * t, x = stem(y), w = .95 - .48 * t;
    return [new Vector3(x - w, y), new Vector3(x + w, y)];
  });
  function leaf(y, x, top, bend, width) {
    const base = new Vector3(stem(y), y), tip = new Vector3(x, top);
    const normal = new Vector3(y - top, x - base.x).normalize();
    for (const side of [-1, 1]) strip(16, t => {
      const rib = base.clone().lerp(tip, t).addScaledVector(normal, bend * 4 * t * (1 - t));
      const w = Math.sin(Math.PI * t) * (1.3 - .6 * t);
      const vein = .56 * Math.max(0, Math.sin(Math.PI * (t - .12) / .70));
      return [rib.clone().addScaledVector(normal, side * vein), rib.addScaledVector(normal, side * w * width)];
    });
  }
  leaf(-36, -22, -19, 3, 3.7);
  leaf(-29, 21, -6, -2, 4.1);
  leaf(-18, -23, 8, 3.5, 5);
  leaf(-6, 24, 13, -3, 4.6);
  leaf(6, -23, 26, 2, 4.4);
  leaf(16, 16, 37, -2, 4);
  leaf(25, -19, 42, 2.2, 3.5);
  leaf(33, 2, 52, -1.6, 3.1);

  // A small sun above the leaves, a hollow diamond below the stem.
  function circle(x, y, radius, hole = 0) {
    strip(radius > 4 ? 48 : 16, t => [hole, radius].map(r =>
      new Vector3(x + r * Math.cos(2 * Math.PI * t), y + r * Math.sin(2 * Math.PI * t))));
  }
  circle(0, 65, 8, 6.8);
  circle(0, 65, 3.1);
  for (const side of [-1, 1]) {
    circle(side * 12, 65, 1.15);
    circle(side * 16, 65, .7);
  }
  strip(4, t => [1, .77].map(r =>
    new Vector3(r * 7 * Math.sin(2 * Math.PI * t), -57 + r * 11 * Math.cos(2 * Math.PI * t))));
  circle(0, -57, 1.65);
  circle(0, -72, 1.35);
  circle(0, -77, .85);
  return ink;
}

// Clip in the skin triangle's barycentric coordinates. Inside the triangle
// all three weights are nonnegative. Keep them to replay every bend exactly.
function clip(points, face) {
  let polygon = points.map(p => face.getBarycoord(p, new Vector3()));
  for (const axis of ['x', 'y', 'z']) {
    const next = [];
    let a = polygon.at(-1);
    for (const b of polygon) {
      if (a[axis] * b[axis] < 0) next.push(a.clone().lerp(b, a[axis] / (a[axis] - b[axis])));
      if (b[axis] >= 0) next.push(b);
      a = b;
    }
    if (next.length < 3) return [];
    polygon = next;
  }
  return polygon;
}

function wrap(body, mesh, bind, elbow, wrist, azimuth, ink) {
  // Straighten the fitted arm, then turn the chosen side towards +Z.
  // Angle and distance down the arm parameterise a 32 × 260 mm cylinder
  // (radius × length). Keep its seam on the back of the arm.
  const axis = wrist.clone().sub(elbow), length = axis.length();
  const align = new Quaternion().setFromUnitVectors(axis.normalize(), new Vector3(0, -1, 0));
  const arm = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), -azimuth).multiply(align);
  const fitted = fittedPositions(body), index = body.geometry.index;
  const patch = new Map(), p = new Vector3();
  for (let i = 0; i < fitted.length / 3; i++) {
    p.fromArray(fitted, 3 * i).applyMatrix4(bind).sub(elbow).applyQuaternion(arm);
    if (p.y > 0 || p.y < -length || Math.hypot(p.x, p.z) > .08 || p.z < -.02) continue;
    const uv = new Vector3(32 * Math.atan2(p.x, p.z), 260 * (.5 + p.y / length));
    patch.set(i, { uv, point: new Vector3(), normal: new Vector3() });
  }
  const faces = [], samples = [], indices = [], uv = [], vertices = new Map();
  const flat = new Triangle(), bounds = new Box3(), n = new Vector3();
  for (let k = 0; k < index.count; k += 3) {
    const a = patch.get(index.getX(k)), b = patch.get(index.getX(k + 1)), c = patch.get(index.getX(k + 2));
    if (!a || !b || !c) continue;
    flat.set(a.uv, b.uv, c.uv);
    if (flat.getNormal(n).z <= 0) continue;
    const face = { a, b, c };
    faces.push(face);
    bounds.setFromPoints([a.uv, b.uv, c.uv]);
    for (const { points, box } of ink) {
      if (!bounds.intersectsBox(box)) continue;
      // Share vertices along cuts, including across adjacent skin faces.
      const polygon = clip(points, flat).map(weight => {
        p.copy(a.uv).multiplyScalar(weight.x).addScaledVector(b.uv, weight.y).addScaledVector(c.uv, weight.z);
        const key = Math.round(p.x * 1e5) + ',' + Math.round(p.y * 1e5);
        if (!vertices.has(key)) {
          vertices.set(key, samples.push({ face, weight }) - 1);
          // A separate 64 × 160 mm pigment layer, independent of skin UV seams.
          uv.push(.5 + p.x / 64, .5 + p.y / 160);
        }
        return vertices.get(key);
      });
      for (let j = 2; j < polygon.length; j++) {
        const x = polygon[0], y = polygon[j - 1], z = polygon[j];
        // A cut almost tangent to a stroke can leave a submicron sliver.
        // Its normal can flip when converted to a float32 vertex buffer.
        const ax = uv[2 * y] - uv[2 * x], ay = uv[2 * y + 1] - uv[2 * x + 1];
        const bx = uv[2 * z] - uv[2 * x], by = uv[2 * z + 1] - uv[2 * x + 1];
        const span = Math.max(Math.abs(ax), Math.abs(ay), Math.abs(bx), Math.abs(by));
        if (Math.abs(ax * by - ay * bx) > 5e-6 * span) indices.push(x, y, z);
      }
    }
  }
  const attribute = () => new BufferAttribute(new Float32Array(samples.length * 3), 3).setUsage(DynamicDrawUsage);
  const position = attribute(), normal = attribute(), local = new Matrix4();
  mesh.geometry.setIndex(indices).setAttribute('position', position).setAttribute('normal', normal);
  mesh.geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  // A long sleeve can remove the entire patch from the visible skin.
  if (!indices.length) return () => {};
  return () => {
    // Skin the small patch once per pose and interpolate it in the ink
    // mesh's frame. Sharing smooth normals keeps the cuts joined.
    local.copy(mesh.matrixWorld).invert().multiply(body.matrixWorld);
    for (const [i, vertex] of patch) {
      body.getVertexPosition(i, vertex.point).applyMatrix4(local);
      vertex.normal.setScalar(0);
    }
    for (const { a, b, c } of faces) {
      Triangle.getNormal(a.point, b.point, c.point, n);
      a.normal.add(n);
      b.normal.add(n);
      c.normal.add(n);
    }
    for (const vertex of patch.values()) vertex.normal.normalize();
    for (let i = 0; i < samples.length; i++) {
      const { face: { a, b, c }, weight: w } = samples[i];
      n.copy(a.normal).multiplyScalar(w.x).addScaledVector(b.normal, w.y).addScaledVector(c.normal, w.z).normalize();
      p.copy(a.point).multiplyScalar(w.x).addScaledVector(b.point, w.y).addScaledVector(c.point, w.z);
      p.addScaledVector(n, .0001); // Separate the ink from the skin by 0.1 mm.
      position.setXYZ(i, p.x, p.y, p.z);
      normal.setXYZ(i, n.x, n.y, n.z);
    }
    position.needsUpdate = normal.needsUpdate = true;
    if (mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    mesh.geometry.computeBoundingSphere();
  };
}

export function tattoo(options = {}) {
  const { side = 'left', color = '#18343e', map = null } = options;
  if (side !== 'left' && side !== 'right') throw new RangeError('Expected tattoo side left or right');
  if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) throw new TypeError('Expected tattoo color as #rrggbb');
  if (map !== null && !map?.isTexture) throw new TypeError('Expected tattoo map to be a Three.js texture');
  const suffix = side === 'left' ? 'l' : 'r';
  return definePlugin({
    id: 'tattoo_' + suffix,
    families: ['female', 'male'],
    install({ figure, own, addMesh }) {
      const bone = 'lowerarm_' + suffix;
      const elbow = figure.bones[bone].getWorldPosition(new Vector3());
      const wrist = figure.bones['hand_' + suffix].getWorldPosition(new Vector3());
      const material = own(new MeshStandardMaterial({
        name: 'Tattoo', color, map, roughness: .8, polygonOffset: true, polygonOffsetUnits: -1,
      }));
      const azimuth = (side === 'left' ? 65 : -65) * Math.PI / 180;
      const layers = figure.lod.map((level, lod) => {
        const body = level.find(m => m.material.name === contract.asset.materials.skin);
        if (!body?.geometry.index) throw new TypeError('Expected indexed skin at LOD' + lod);
        const mesh = new Mesh(own(new BufferGeometry()), material);
        mesh.name = 'Tattoo_' + suffix + '_LOD' + lod;
        mesh.receiveShadow = true;
        addMesh(mesh, { bone, space: 'fitted', lod });
        return { body, mesh, bind: body.matrixWorld.clone() };
      });
      return {
        afterPose() {
          // Clothing and optional subdivision finish after plugin installation.
          let ink;
          for (const layer of layers) {
            const { body, mesh, bind } = layer;
            layer.update ??= wrap(body, mesh, bind, elbow, wrist, azimuth, ink ??= sprig());
            layer.update();
            if (!mesh.geometry.index.count) mesh.visible = false;
          }
        },
        setLOD() {
          for (const { mesh } of layers) if (mesh.geometry.index?.count === 0) mesh.visible = false;
        },
      };
    },
  });
}
