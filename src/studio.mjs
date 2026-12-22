// A small lighting rig for a figure facing +Z. Position and rotate the group
// as one object. No renderer, environment texture or global scene is needed.
import {
  BufferAttribute, DirectionalLight, Group, HemisphereLight, MathUtils, ShaderChunk, Vector3,
} from 'three';
import { releaseShared, shareGeometry } from './geometry.mjs';
import { posedWriter } from './garment.mjs';
import { upload } from './shared/upload.mjs';

export function createStudioLights({ shadows = true } = {}) {
  const rig = new Group();
  rig.name = 'Studio';
  function light(name, tint, power, x, y, z) {
    const lamp = new DirectionalLight(tint, power);
    lamp.name = name;
    lamp.position.set(x, y + 1, z);
    lamp.target.position.y = 1;
    rig.add(lamp, lamp.target);
    return lamp;
  }
  const key = light('Key', 0xffecdf, 2.45, -2.1, 2.4, 1.4);
  key.castShadow = shadows;
  Object.assign(key.shadow.camera, { left: -1.6, right: 1.6, bottom: -1.6, top: 1.6, near: .1, far: 7 });
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.mapSize.set(2048, 2048);
  // Two texels of the 3.2 m frustum. Cloth is a double-sided sheet and needs it.
  key.shadow.normalBias = .0032;
  // A lamp of some size: the shadow of the nose or the jaw ends in a few
  // millimetres of half light, not in a line across the cheek.
  key.shadow.radius = 3;
  light('Fill', 0xd4eafa, 1.1, 2, .6, 1.6);
  light('Rim', 0xe7f5ff, 2.15, 1.1, 1.35, -1.4);
  rig.add(new HemisphereLight(0xfff9f4, 0x726459, .83));
  rig.dispose = () => {
    rig.removeFromParent();
    for (const child of rig.children) child.shadow?.dispose();
  };
  return rig;
}

// A direct-light transmission approximation for WebGL. Use the same
// shadowed incident light as the physical material. The standard chunks
// still supply reflections, normal mapping and the diffuse light response.
export function backlight(shader) {
  shader.vertexShader = 'attribute float thinSkin; varying float vThinSkin;\n' +
    shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvThinSkin = thinSkin;');
  const end = 'reflectedLight.directDiffuse += irradiance * diffuseBRDF * ( 1.0 - F );';
  const direct = ShaderChunk.lights_physical_pars_fragment.replace(end, end + `
    float wrap = max(0.0, -dot(geometryNormal, directLight.direction));
    float glow = max(0.0, -dot(geometryViewDir, directLight.direction));
    reflectedLight.directDiffuse += vThinSkin * wrap * (0.25 + 0.75 * glow * glow)
      * directLight.color * material.diffuseColor * vec3(0.15, 0.030, 0.015);
  `);
  shader.fragmentShader = 'varying float vThinSkin;\n' +
    shader.fragmentShader.replace('#include <lights_physical_pars_fragment>', direct);
}

// Interpolate the thin areas with the skinned mesh rather than gating on
// world position. Tint the fingertips and ears, retaining the chosen tone.
export function tintSkin(mesh, meta) {
  const source = mesh.geometry, geometry = mesh.geometry = shareGeometry(source);
  const { position, skinIndex, skinWeight } = source.attributes;
  const thin = new BufferAttribute(new Float32Array(position.count), 1);
  const colors = new BufferAttribute(new Float32Array(3 * position.count), 3);
  const fingers = mesh.skeleton.bones.map(b => /^(thumb|index|middle|ring|pinky)_/.test(b.name));
  const ears = ['l', 'r'].map(side => new Vector3(...meta.landmarks['ear_' + side].position).add(new Vector3(0, .021, 0)));
  const p = new Vector3();
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i);
    let finger = 0;
    for (let j = 0; j < skinWeight.itemSize; j++) if (fingers[skinIndex.getComponent(i, j)]) finger += skinWeight.getComponent(i, j);
    const ear = 1 - MathUtils.smoothstep(p.distanceTo(ears[p.x > 0 ? 0 : 1]), .018, .044);
    thin.setX(i, .04 + .94 * ear + .56 * finger);
    colors.setXYZ(i, 1 + .07 * finger, 1 - .06 * finger - .03 * ear, 1 - .035 * finger);
  }
  geometry.setAttribute('thinSkin', thin);
  geometry.setAttribute('color', colors);
  mesh.material.vertexColors = true;
  mesh.material.onBeforeCompile = backlight;
  return () => {
    mesh.geometry = source;
    releaseShared(geometry, source);
  };
}

// A posed midpoint need not land halfway between the posed endpoints when
// the two have very different weights. Restore the curve once for a still.
// Corrections are capped, leave the original samples alone and unwind on
// the next pose. The face retains its lid and attachment clearances.
export function polishPose(mesh, edges, start, eyes) {
  const { position, color } = mesh.geometry.attributes;
  const original = position.array.slice(3 * start);
  // A midpoint can be the end of a later edge. By then it has been moved.
  const points = [], point = i => (points[i] ??= mesh.getVertexPosition(i, new Vector3()));
  const write = posedWriter(mesh), a = new Vector3(), b = new Vector3(), mid = new Vector3();
  const centre = new Vector3(), change = new Vector3(), left = new Vector3(...eyes.l), right = new Vector3(...eyes.r);
  const tint = color?.array.slice();
  for (const [k, [i, j]] of edges.entries()) {
    const id = start + k;
    if (mesh.geometry.userData.rounded?.has(id)) continue;
    mid.fromBufferAttribute(position, id);
    if (mid.distanceTo(mid.x > 0 ? left : right) < .13) continue;
    // Remove the bind-space curvature term before measuring the drift.
    centre.lerpVectors(a.fromBufferAttribute(position, i), b.fromBufferAttribute(position, j), .5);
    const rest = mesh.applyBoneTransform(id, centre);
    change.lerpVectors(point(i), point(j), .5).sub(mesh.getVertexPosition(id, a))
      .add(mesh.applyBoneTransform(id, mid)).sub(rest);
    if (change.lengthSq() > 1e-12) write(id, mid.add(change), .00045);
  }
  upload(position);
  if (color) contactShade(mesh, color);
  return () => {
    position.array.set(original, 3 * start);
    upload(position);
    if (tint) {
      color.array.set(tint);
      color.needsUpdate = true;
    }
  };
}

// Near-contact darkening across facing folds, including a bent elbow or
// fingers curled against the palm. Reject coplanar neighbours by testing
// both outward directions. Work in the figure's own metric frame.
function contactShade(mesh, color) {
  const geometry = mesh.geometry, { index } = geometry;
  const points = new Map(), grid = new Map(), size = .016;
  const key = (x, y, z) => (x * 1024 + y) * 1024 + z;
  const dir = new Vector3(), edge = new Vector3();
  function sample(i) {
    if (points.has(i)) return points.get(i);
    const p = mesh.getVertexPosition(i, new Vector3()), n = new Vector3();
    const cell = p.toArray().map(c => Math.floor(c / size)), k = key(...cell);
    const point = { i, p, n, cell };
    points.set(i, point);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(point);
    return point;
  }
  for (let i = 0; i < index.count; i += 3) {
    const a = sample(index.getX(i)), b = sample(index.getX(i + 1)), c = sample(index.getX(i + 2));
    dir.subVectors(b.p, a.p).cross(edge.subVectors(c.p, a.p));
    a.n.add(dir);
    b.n.add(dir);
    c.n.add(dir);
  }
  for (const { n } of points.values()) n.normalize();
  for (const { i, p, n, cell: [x, y, z] } of points.values()) {
    let shade = 0;
    for (let j = x - 1; j <= x + 1; j++) for (let k = y - 1; k <= y + 1; k++) for (let l = z - 1; l <= z + 1; l++) {
      const bucket = grid.get(key(j, k, l));
      if (!bucket) continue;
      for (const q of bucket) {
        const d = dir.subVectors(q.p, p).length();
        if (d >= size || d < .0001 || n.dot(q.n) > -.3) continue;
        const facing = Math.min(dir.dot(n), -dir.dot(q.n)) / d;
        shade = Math.max(shade, (1 - d / size) * MathUtils.smoothstep(facing, .38, 1));
      }
    }
    const gain = 1 - .19 * shade;
    color.setXYZ(i, gain * color.getX(i), gain * color.getY(i), gain * color.getZ(i));
  }
  color.needsUpdate = true;
}
