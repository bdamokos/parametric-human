// A short-lived correction to a posed, skinned outfit. setPose always
// starts with the original panels, even between two simulation steps.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { motionStates } from '../shared/cloth.mjs';
import { cordMotion } from './garment-cords.mjs';
import { skirtMotion } from './garment-skirt.mjs';
import { trouserMotion } from './garment-trousers.mjs';
import { sleeveMotion } from './garment-sleeves.mjs';
import { lapelMotion } from './garment-lapels.mjs';
import { buttonAction } from './garment-buttons.mjs';
import { tailMotion } from './garment-tails.mjs';

const factories = { lapels: lapelMotion, cords: cordMotion, skirt: skirtMotion, tails: tailMotion, trousers: trouserMotion, sleeve: sleeveMotion };

// Measure in world space first. Differentiating a local position instead
// would miss braking and the centripetal acceleration in a turn.
function motionFrame({ root, bones, skeleton }, controls) {
  // A walk moves the pelvis inside the figure. Follow its full transform
  // so a change of heading or path origin cannot pull on the garment.
  const pelvis = new Matrix4(), toPattern = new Matrix4();
  const bind = skeleton.boneInverses[skeleton.bones.indexOf(bones.pelvis)];
  const centre = new Vector3(), previous = new Vector3();
  const speed = new Vector3(), lastSpeed = new Vector3(), filtered = new Vector3();
  const inverse = new Quaternion(), lastRotation = new Quaternion(), delta = new Quaternion();
  const axis = new Vector3(), scale = new Vector3(), acceleration = new Vector3(), gravity = new Vector3();
  const frame = { dt: 0, toPattern, acceleration, gravity, turn: 0, stride: 0, settle: true, controls, hidden: false };
  let elapsed = 0;
  return (dt, settle) => {
    // A render may not have run since the root or its parent moved.
    // SkinnedMesh refreshes bindMatrixInverse in updateMatrixWorld.
    root.parent?.updateWorldMatrix(true, false);
    root.updateMatrixWorld(true);
    pelvis.multiplyMatrices(bones.pelvis.matrixWorld, bind);
    toPattern.copy(pelvis).invert();
    pelvis.decompose(centre, inverse, scale);
    inverse.invert();
    centre.setFromMatrixPosition(bones.spine_01.matrixWorld);
    frame.dt = dt;
    frame.settle = settle;
    if (settle) {
      filtered.setScalar(0);
      lastSpeed.setScalar(0);
      frame.turn = elapsed = 0;
    } else if (dt) {
      speed.subVectors(centre, previous).divideScalar(dt);
      const alpha = -Math.expm1(-dt * 26);
      // The first pair of samples measures velocity. Wait for a third
      // before differentiating it, to avoid a kick on a moving start.
      if (elapsed) {
        acceleration.subVectors(speed, lastSpeed).multiplyScalar(2 / (elapsed + dt)).clampLength(0, 30);
        filtered.lerp(acceleration, alpha);
      }
      lastSpeed.copy(speed);
      elapsed = dt;
      delta.multiplyQuaternions(inverse, lastRotation);
      const turn = -2 * Math.atan2(delta.y * Math.sign(delta.w), Math.abs(delta.w)) / dt;
      frame.turn += alpha * (Math.max(-10, Math.min(10, turn)) - frame.turn);
    }
    // A redraw takes no time, so the next step still sees the whole move.
    if (settle || dt) {
      previous.copy(centre);
      lastRotation.copy(inverse).invert();
    }
    gravity.set(0, -9.81, 0).applyQuaternion(inverse);
    acceleration.copy(filtered).applyQuaternion(inverse);
    axis.setFromMatrixPosition(bones.calf_l.matrixWorld);
    centre.setFromMatrixPosition(bones.calf_r.matrixWorld);
    frame.stride = axis.sub(centre).applyQuaternion(inverse).z / scale.z;
    return frame;
  };
}

// Where a stitch goes from one limb to the next, its blend stretches and turns
// the cloth in a way that its pattern does not show. Lay the stitches out as
// they are skinned, and take a normal found there back through the blend.
function laidOut(cloth, { skeleton, geometry: { attributes: { position: { array: p }, skinIndex: { array: joints }, skinWeight: { array: weights } } } }) {
  const used = [...new Set(joints.filter((_, k) => weights[k]))], blends = new Float64Array(12 * skeleton.bones.length), m = new Matrix4();
  const places = new Float32Array(p.length), turns = new Float32Array(3 * p.length);
  // Above the part that swings it goes from the pelvis to the thighs.
  const between = new Uint8Array(p.length / 3);
  for (const { id } of cloth) between[id] = +(Math.max(...weights.subarray(4 * id, 4 * id + 4)) < .98);
  return {
    places, between,
    lay(touched, toPattern) {
      for (const j of used) {
        const { elements: e } = m.multiplyMatrices(toPattern, skeleton.bones[j].matrixWorld).multiply(skeleton.boneInverses[j]);
        for (let c = 0, k = 12 * j; c < 16; c += 4) for (let i = c; i < c + 3; i++) blends[k++] = e[i];
      }
      for (let i = 0; i < touched.length; i++) {
        if (!touched[i]) continue;
        let a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0, l = 0, X = 0, Y = 0, Z = 0;
        for (let n = 4 * i; n < 4 * i + 4; n++) {
          const w = weights[n], k = 12 * joints[n];
          if (!w) continue;
          a += w * blends[k]; b += w * blends[k + 1]; c += w * blends[k + 2];
          d += w * blends[k + 3]; e += w * blends[k + 4]; f += w * blends[k + 5];
          g += w * blends[k + 6]; h += w * blends[k + 7]; l += w * blends[k + 8];
          X += w * blends[k + 9]; Y += w * blends[k + 10]; Z += w * blends[k + 11];
        }
        const k = 3 * i, t = 9 * i, x = p[k], y = p[k + 1], z = p[k + 2];
        places[k] = a * x + d * y + g * z + X; places[k + 1] = b * x + e * y + h * z + Y; places[k + 2] = c * x + f * y + l * z + Z;
        // The inverse up to its length, which a normal has no use for.
        const A = e * l - f * h, B = f * g - d * l, C = d * h - e * g, s = Math.sign(a * A + b * B + c * C) || 1;
        turns[t] = s * A; turns[t + 1] = s * B; turns[t + 2] = s * C;
        turns[t + 3] = s * (c * h - b * l); turns[t + 4] = s * (a * l - c * g); turns[t + 5] = s * (b * g - a * h);
        turns[t + 6] = s * (b * f - c * e); turns[t + 7] = s * (c * d - a * f); turns[t + 8] = s * (a * e - b * d);
      }
    },
    back(i, sums) {
      const k = 3 * i, t = 9 * i, x = sums[k], y = sums[k + 1], z = sums[k + 2];
      sums[k] = turns[t] * x + turns[t + 1] * y + turns[t + 2] * z;
      sums[k + 1] = turns[t + 3] * x + turns[t + 4] * y + turns[t + 5] * z;
      sums[k + 2] = turns[t + 6] * x + turns[t + 7] * y + turns[t + 8] * z;
    },
  };
}

// Save the moving patches (e.g. just the laces on a shoe) and their
// immediate neighbours. Each neighbour's normal also needs the stationary
// faces on the far side of the boundary.
function surface({ index, userData: { sewnIndex }, attributes: { position, normal } }, moving, skinned) {
  const shaded = skinned ? moving.map((moves, i) => moves | skinned.between[i]) : moving.slice(), triangles = (sewnIndex ?? index).array, offsets = [];
  for (let i = 0; i < triangles.length; i += 3) {
    const a = triangles[i], b = triangles[i + 1], c = triangles[i + 2];
    if (moving[a] || moving[b] || moving[c]) shaded[a] = shaded[b] = shaded[c] = 1;
  }
  for (let i = 0; i < triangles.length; i += 3) {
    const a = triangles[i], b = triangles[i + 1], c = triangles[i + 2];
    if (shaded[a] || shaded[b] || shaded[c]) offsets.push(3 * a, 3 * b, 3 * c);
  }
  const faces = Uint32Array.from(offsets), p = position.array, n = normal.array;
  const sums = new Float32Array(n.length), touched = new Uint8Array(shaded.length), patches = [];
  for (let i = 0; i < shaded.length; i++) {
    if (!shaded[i]) continue;
    const start = 3 * i;
    while (shaded[i + 1]) i++;
    const end = 3 * (i + 1);
    patches.push({ start, end, points: p.subarray(start, end), normals: n.subarray(start, end),
      base: new Float32Array(end - start), shading: new Float32Array(end - start) });
  }
  return {
    save() {
      for (const patch of patches) {
        patch.base.set(patch.points);
        patch.shading.set(patch.normals);
      }
    },
    restore() {
      for (const patch of patches) {
        patch.points.set(patch.base);
        patch.normals.set(patch.shading);
      }
      position.needsUpdate = normal.needsUpdate = true;
    },
    // Shade only where something moved. Cloth that another fit has posed keeps
    // its shading, which the shape of the pattern says nothing about.
    update(toPattern) {
      const q = skinned ? skinned.places : p;
      sums.fill(0);
      touched.fill(0);
      let any = false;
      for (const { start, points, base } of patches) for (let i = 0; i < points.length; i += 3) {
        if (points[i] !== base[i] || points[i + 1] !== base[i + 1] || points[i + 2] !== base[i + 2]) any = touched[(start + i) / 3] = 1;
      }
      if (skinned && any) for (let i = 0; i < touched.length; i++) touched[i] |= skinned.between[i];
      for (let i = 0; i < faces.length; i += 3) {
        const a = faces[i] / 3, b = faces[i + 1] / 3, c = faces[i + 2] / 3;
        if (touched[a] & 1 || touched[b] & 1 || touched[c] & 1) { touched[a] |= 2; touched[b] |= 2; touched[c] |= 2; }
      }
      if (skinned) {
        // The faces of a stitch reach one further.
        for (let i = 0; i < faces.length; i += 3) {
          const a = faces[i] / 3, b = faces[i + 1] / 3, c = faces[i + 2] / 3;
          if ((touched[a] | touched[b] | touched[c]) & 3) { touched[a] |= 4; touched[b] |= 4; touched[c] |= 4; }
        }
        skinned.lay(touched, toPattern);
      }
      for (let i = 0; i < faces.length; i += 3) {
        const a = faces[i], b = faces[i + 1], c = faces[i + 2];
        if (!((touched[a / 3] | touched[b / 3] | touched[c / 3]) & 3)) continue;
        const ax = q[a] - q[b], ay = q[a + 1] - q[b + 1], az = q[a + 2] - q[b + 2];
        const cx = q[c] - q[b], cy = q[c + 1] - q[b + 1], cz = q[c + 2] - q[b + 2];
        const x = cy * az - cz * ay, y = cz * ax - cx * az, z = cx * ay - cy * ax;
        sums[a] += x; sums[a + 1] += y; sums[a + 2] += z;
        sums[b] += x; sums[b + 1] += y; sums[b + 2] += z;
        sums[c] += x; sums[c + 1] += y; sums[c + 2] += z;
      }
      for (const { start, end } of patches) for (let i = start; i < end; i += 3) {
        if (!(touched[i / 3] & 3)) continue;
        if (skinned) skinned.back(i / 3, sums);
        const x = sums[i], y = sums[i + 1], z = sums[i + 2];
        const scale = 1 / (Math.sqrt(x * x + y * y + z * z) || 1);
        n[i] = x * scale; n[i + 1] = y * scale; n[i + 2] = z * scale;
      }
      position.needsUpdate = normal.needsUpdate = true;
    },
  };
}

function prepare(figure, registered, stitches) {
  const pieces = [];
  for (const [mesh, panels] of Map.groupBy(registered, panel => panel.mesh)) {
    const moving = new Uint8Array(mesh.geometry.attributes.position.count);
    const apply = panels.map(({ kind, data }) => factories[kind](figure, mesh, data, moving));
    stitches.set(mesh, moving);
    const skirt = panels.find(p => p.kind === 'skirt');
    if (moving.includes(1)) pieces.push({ mesh, apply, surface: surface(mesh.geometry, moving, skirt && laidOut(skirt.data.cloth, mesh)) });
  }
  // The animated skirt supports the coat and moving laces support the
  // trouser cuffs. Resolve both inner surfaces first in either recipe order.
  const inner = new Set(registered.filter(p => p.kind === 'skirt' || p.mesh.material.name === 'Garment_feet')
    .map(p => p.mesh));
  return pieces.sort((a, b) => inner.has(b.mesh) - inner.has(a.mesh));
}

export function createGarmentMotion(figure) {
  if (!figure?.bones?.spine_01 || !figure.root) throw new TypeError('Expected an assembled figure');
  let state = motionStates.get(figure);
  if (!state) throw new Error('This figure has been disposed');
  if (state.owner) throw new Error('This figure already has garment motion');
  let sample = motionFrame(figure, state.controls), fresh = true;
  let pieces = [], stitches = new Map(), panelCount = 0;
  const active = [], still = state.layers, layers = still.again();
  let button, progress = 0, moved = false;
  const quiet = work => (...values) => state ? state.quietly(() => work(...values)) : work(...values);

  function restore() {
    if (!moved) return false;
    moved = false;
    layers.restore();
    for (const patch of active) patch.restore();
    active.length = 0;
    button?.restore();
    still.resume();
    return true;
  }
  function reset() {
    restore();
    progress = 0;
    fresh = true;
  }
  function dispose() {
    if (!state) return;
    reset();
    pieces.length = 0;
    state.owner = null;
    state = sample = figure = button = null;
  }
  function step(seconds) {
    if (!state) throw new Error('Garment motion has been disposed');
    if (!Number.isFinite(seconds) || seconds < 0) throw new RangeError('Expected nonnegative seconds');
    restore();
    // Explicit plugins can start motion before the wardrobe is installed.
    // Panels are appended during assembly, sometimes to an existing mesh.
    if (panelCount !== state.panels.length) {
      pieces = prepare(figure, state.panels, stitches = new Map());
      panelCount = state.panels.length;
      fresh = true;
    }
    // Differentiate over the actual sample interval. The springs integrate
    // it analytically, and a long pause invalidates the history altogether.
    const settle = fresh || seconds > .25;
    const frame = sample(seconds, settle);
    const level = state.level();
    state.follow(level);
    // Where nothing swings near the layers, those of the still pose stand.
    const stands = !progress && still.stands(level, stitches);
    if (!stands) still.hold(level);
    moved = true;
    const fastening = progress ? button.apply(progress) : null;
    for (const piece of pieces) {
      // Advance the springs at both levels, but only deform the visible mesh.
      frame.hidden = !piece.mesh.visible;
      if (!frame.hidden) {
        piece.surface.save();
        active.push(piece.surface);
      }
      for (const apply of piece.apply) apply(frame);
      if (!frame.hidden) {
        piece.surface.update(frame.toPattern);
        for (const apply of piece.apply) apply.shade?.();
      }
    }
    // Halfway through the action the fronts no longer overlap.
    if (!stands) layers.settle(level, stitches, fastening?.open > .5 ? button.part : state.pockets?.part(level));
    state.pockets?.show(level);
    fresh = false;
    return fastening;
  }
  // Sample an explicit, reversible dressing action. A pose change never
  // operates the button. The released state survives sitting and rising.
  function dressing(t, closing) {
    if (!state) throw new Error('Garment motion has been disposed');
    if (!Number.isFinite(t) || t < 0 || t > 1) throw new RangeError('Expected button progress in [0, 1]');
    button ??= buttonAction(figure, state.panels, surface);
    progress = closing ? 1 - t : t;
    return step(0);
  }
  function settle() {
    fresh = true;
    return step(0);
  }
  state.owner = { restore, redraw: () => step(0), dispose };
  return { step: quiet(step), settle: quiet(settle), unbutton: quiet(t => dressing(t, false)), fasten: quiet(t => dressing(t, true)), reset: quiet(reset), dispose: quiet(dispose) };
}
