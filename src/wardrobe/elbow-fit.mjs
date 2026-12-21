import { MathUtils, Matrix4, Vector3, Vector4 } from 'three';

const { smoothstep } = MathUtils;

// Gather the vertices on the facing panels, followed by those on
// the back seam. The sign selects the side of the bend. All lengths
// here are metres along or across the fitted pattern.
function patch(mesh, cut, { side, elbow, frame, upperLength, cuff }) {
  const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
  const limb = mesh.skeleton.bones.map(b => b.name.endsWith('_' + side) &&
    /^(clavicle|upperarm|lowerarm)_/.test(b.name));
  const lower = mesh.skeleton.bones.findIndex(b => b.name === 'lowerarm_' + side);
  const p = new Vector3(), along = new Vector3(), across = new Vector3(), front = new Vector3();
  const ids = [], weights = [], ends = [], joints = new Set();
  const back = [], shifts = [], forearm = [], stations = [];
  for (let i = 0; i < position.count; i++) {
    p.fromArray(cut, 3 * i).sub(elbow);
    if (p.lengthSq() > .40 ** 2) continue;
    let turn = 0, influence = 0;
    for (let j = 0; j < 4; j++) {
      const bone = skinIndex.getComponent(i, j), weight = skinWeight.getComponent(i, j);
      if (bone === lower) turn += weight;
      if (limb[bone]) influence += weight;
    }
    if (!influence) continue;
    frame(turn, along, across, front);
    const t = p.dot(along), z = p.dot(front), x = Math.abs(p.dot(across));
    const u = Math.abs(t), sleeve = smoothstep(influence, 0, .48);
    const spread = smoothstep(u, .027, .093) * (1 - smoothstep(u, .132, Math.min(.202, cuff - .025)));
    if (spread && z < -.010 && x < .083 && z > -.100) {
      back.push(i);
      forearm.push(t > 0);
      const release = .58 * spread * sleeve * smoothstep(-z, .010, .055);
      front.multiplyScalar(-release).toArray(shifts, shifts.length);
    }
    const free = sleeve * smoothstep(t, -upperLength - .077, -upperLength + .010) * (1 - smoothstep(x, .060, .078)) *
      (1 - smoothstep(t, cuff - .050, cuff - .004)) * smoothstep(z, -.010, .020) * smoothstep(u, 0, .020);
    if (!free) continue;
    ids.push(i);
    stations.push(spread);
    weights.push(Math.sign(t) * free);
    ends.push(t < 0 ? smoothstep(-t, .56 * cuff, .90 * cuff) : smoothstep(t, .70 * cuff, cuff));
    for (let j = 0; j < 4; j++) if (skinWeight.getComponent(i, j)) joints.add(skinIndex.getComponent(i, j));
  }
  const planes = [];
  for (const id of joints) planes[id] = new Vector4();
  return {
    ids: Uint32Array.from(ids.concat(back)), weights: Float32Array.from(weights),
    ends: Float32Array.from(ends), stations: Float32Array.from(stations),
    shifts: Float32Array.from(shifts), forearm: Uint8Array.from(forearm), joints, planes,
  };
}

export function elbowFit({ bones }, panel) {
  const { mesh } = panel, { position, normal, skinIndex, skinWeight } = mesh.geometry.attributes;
  const { boneInverses } = mesh.skeleton;
  const a = new Vector3(), b = new Vector3(), joint = new Vector3();
  const transform = new Matrix4(), plane = new Vector4(), blend = new Vector4();
  const at = (out, name) => out.setFromMatrixPosition(bones[name].matrixWorld).applyMatrix4(transform);
  // The cut belongs to the pattern. The state immediately before
  // compression can already include a seated lap or a raised shoulder.
  const cut = position.array.slice();
  let normals, active = false;
  function fit(arm) {
    const { side } = arm, pressed = [];
    let shape;
    const region = () => shape ??= patch(mesh, cut, arm);
    function press(save = false) {
      if (save) pressed.length = 0;
      transform.copy(mesh.matrixWorld).invert();
      at(joint, 'lowerarm_' + side);
      at(a, 'upperarm_' + side).sub(joint).normalize();
      at(b, 'hand_' + side).sub(joint).normalize();
      const angle = a.dot(b), bend = smoothstep(angle, .48, .68);
      if (!bend || !region().weights.length) return;
      const { ids, weights, ends, joints, planes, stations, shifts, forearm } = region();
      // The wrist band is stiffer than the upper sleeve. Let the
      // biceps take more pressure as the wrist approaches the shoulder.
      const bias = (.016 + .012 * (1 - smoothstep(arm.cuff, .193, .22))) * smoothstep(angle, .85, .95);
      const dir = b.sub(a).normalize();
      plane.set(dir.x, dir.y, dir.z, -dir.dot(joint));
      // Pull the bisecting plane back through each skinning matrix.
      // Blending those planes gives the signed posed distance directly
      // in pattern coordinates, without inverting a blend at the joint.
      for (const j of joints) {
        transform.multiplyMatrices(mesh.skeleton.bones[j].matrixWorld, boneInverses[j])
          .premultiply(mesh.bindMatrixInverse).multiply(mesh.bindMatrix).transpose();
        planes[j].copy(plane).applyMatrix4(transform);
      }
      const p = position.array;
      let upper = 0, lower = 0;
      for (let j = 0; j < weights.length; j++) {
        const i = ids[j], k = 3 * i, w = weights[j];
        blend.set(0, 0, 0, 0);
        for (let c = 0; c < 4; c++) {
          const weight = skinWeight.getComponent(i, c);
          if (weight) blend.addScaledVector(planes[skinIndex.getComponent(i, c)], weight);
        }
        const { x, y, z } = blend;
        const distance = x * p[k] + y * p[k + 1] + z * p[k + 2] + blend.w + bias * ends[j];
        const d = .002 - Math.sign(w) * distance;
        if (d <= -.008) continue;
        if (save && !active) {
          normals ??= new Float32Array(normal.array.length);
          normals.set(normal.array);
          active = true;
        }
        if (save) pressed.push(k, p[k], p[k + 1], p[k + 2]);
        // Ease the last few millimetres of clearance into contact.
        const push = d > .008 ? d : (d + .008) ** 2 / .032;
        const pressure = Math.abs(w) * push * bend * stations[j];
        if (w < 0) upper = Math.max(upper, pressure);
        else lower = Math.max(lower, pressure);
        const amount = w * bend * push / Math.max(.04, x * x + y * y + z * z);
        p[k] += amount * x;
        p[k + 1] += amount * y;
        p[k + 2] += amount * z;
      }
      // Displaced volume rounds the back of each section independently.
      if (upper || lower) for (let j = weights.length; j < ids.length; j++) {
        const k = 3 * ids[j], l = 3 * (j - weights.length);
        const pressure = forearm[j - weights.length] ? lower : upper;
        if (!pressure) continue;
        if (save) pressed.push(k, p[k], p[k + 1], p[k + 2]);
        p[k] += shifts[l] * pressure;
        p[k + 1] += shifts[l + 1] * pressure;
        p[k + 2] += shifts[l + 2] * pressure;
      }
    }
    // Motion adds folds and slides the cuff before resolving contact
    // again. Undo only the fitted correction, including when a skeleton
    // driver changed the bend without calling setPose.
    function release() {
      if (!active) return;
      const p = position.array;
      for (let j = 0; j < pressed.length; j += 4) {
        const k = pressed[j];
        p[k] = pressed[j + 1];
        p[k + 1] = pressed[j + 2];
        p[k + 2] = pressed[j + 3];
      }
    }
    return {
      ...arm, cut, press, release,
      get contact() { return region().ids; },
    };
  }
  panel.data = panel.data.map(fit);
  return {
    update() {
      if (!active) return;
      for (const arm of panel.data) arm.release();
      normal.array.set(normals);
      position.needsUpdate = normal.needsUpdate = true;
      active = false;
    },
    afterPose() {
      for (const arm of panel.data) arm.press(true);
      if (active) {
        position.needsUpdate = true;
        mesh.geometry.computeVertexNormals();
      }
    },
  };
}
