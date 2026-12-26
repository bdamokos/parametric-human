import { BufferGeometry, DynamicDrawUsage, Matrix3, Mesh, Quaternion, Vector3 } from 'three';
import { dents } from '../shared/own-geometry.mjs';
import { trunkLoad } from '../shared/trunk-load.mjs';
import { upload } from '../shared/upload.mjs';

// Approximate animation profiles. First two columns are layer depths in mm,
// followed by stiffness, front/back bias and an optional shallow landmark
// [along segment, angle around segment, half length, half angle].
const profiles = {
  head:     [4, 2, 3, 0],
  neck:     [6, 13, 1.5, 0, [.5, Math.PI, .65, .42]],
  shoulder: [8, 21, 1.4, 0, [.1, 1.1, .32, .8]],
  chest:    [12, 14, 1.3, 0, [.5, 0, .66, .35]],
  back:     [10, 21, 1.4, 0, [.5, Math.PI, 1, .26]],
  waist:    [24, 19, 1, .38, [.5, Math.PI, 1, .3]],
  hip:      [21, 36, 1, -.21, [.5, Math.PI / 2, .35, .63]],
  thigh:    [12, 42, 1.2, .08],
  knee:     [5, 6, 2, -.25, [.44, 0, .42, .88]],
  calf:     [7, 37, 1.5, -.43, [.5, -.22, .9, .56]],
  ankle:    [4, 5, 2.4, 0, [.5, Math.PI / 2, .48, .7]],
  foot:     [6, 8, 2, -.16],
  upperArm: [8, 25, 1.3, 0],
  forearm:  [5, 17, 1.6, 0, [0, Math.PI, .21, .94]],
  wrist:    [3, 4, 2.5, 0],
  hand:     [4, 7, 1.9, 0, [.78, Math.PI, .4, .94]],
};
export const SOFT_TISSUE_REGIONS = Object.freeze(Object.keys(profiles));

function finite(x) {
  if (!Number.isFinite(x)) throw TypeError('Expected a finite number');
  return x;
}
function unit(x) {
  if (finite(x) < 0 || x > 1) throw RangeError('Expected a value between 0 and 1');
  return x;
}
const falloff = d2 => Math.max(0, 1 - d2) ** 2;

export function sampleSoftTissue(region, { t = .5, angle = 0, bodyFat = .5, muscleTone = .5 } = {}) {
  if (!Object.hasOwn(profiles, region)) throw RangeError('Unknown tissue region ' + region);
  unit(t);
  finite(angle);
  const [outer, deep, stiffness, bias, landmark] = profiles[region];
  let bony = 0;
  if (landmark) {
    const [centre, direction, length, width] = landmark;
    const around = Math.atan2(Math.sin(angle - direction), Math.cos(angle - direction));
    bony = falloff(((t - centre) / length) ** 2 + (around / width) ** 2);
  }
  const bulk = (1 + bias * Math.cos(angle)) * (1 - bony);
  const fat = (outer * bulk + 2.5 * bony) * (.5 + unit(bodyFat));
  const muscle = (deep * bulk + .8 * bony) * (.8 + .4 * unit(muscleTone));
  const resistance = stiffness * (1 + 1.5 * bony), give = 1 - .55 * bony;
  const fatLimit = fat * .51 * give, muscleLimit = muscle * .76 * give;
  return { region, fat, muscle, thickness: fat + muscle, bony,
    fatPressure: 10 * resistance * (1.3 - .6 * bodyFat),
    musclePressure: 8 * resistance * (.6 + .8 * muscleTone),
    fatLimit, muscleLimit, limit: fatLimit + muscleLimit };
}

// Both layers experience the same pressure. Their responses saturate at
// different rates, so neither indentation nor recovery needs a hard clip.
export function compressSoftTissue(sample, pressure) {
  if (finite(pressure) < 0) throw RangeError('Expected nonnegative pressure in kPa');
  const fat = sample.fatLimit * -Math.expm1(-pressure / sample.fatPressure);
  const muscle = sample.muscleLimit * -Math.expm1(-pressure / sample.musclePressure);
  const indentation = fat + muscle;
  return { indentation, thickness: sample.thickness - indentation, strain: indentation / sample.thickness,
    fat: sample.fat - fat, muscle: sample.muscle - muscle };
}

export function pressureForIndentation(sample, mm) {
  if (finite(mm) < 0) throw RangeError('Expected nonnegative indentation in mm');
  if (mm === 0) return 0;
  if (mm >= sample.limit) return Infinity;
  // Even the slower of the two layers has reached the requested fraction here.
  let lo = 0, hi = -Math.log1p(-mm / sample.limit) * Math.max(sample.fatPressure, sample.musclePressure);
  for (let i = 0; i < 48; i++) {
    const p = (lo + hi) / 2;
    if (compressSoftTissue(sample, p).indentation < mm) lo = p;
    else hi = p;
  }
  return (lo + hi) / 2;
}

function bind(skeleton, name) {
  const bone = skeleton.getBoneByName(name);
  if (!bone) throw RangeError('Missing tissue joint ' + name);
  return skeleton.boneInverses[skeleton.bones.indexOf(bone)].clone().invert();
}

// Express gravity minus body acceleration in the torso's anatomical frame.
// Local joint axes alone include the arbitrary roll of the exported bone.
export function solveSoftTissue(skeleton, {
  bodyFat, muscleTone, acceleration = [0, 0, 0], previous,
} = {}, dt = 0) {
  if (finite(dt) < 0) throw RangeError('Expected nonnegative seconds');
  const rest = new Quaternion();
  bind(skeleton, 'spine_02').decompose(new Vector3(), rest, new Vector3());
  const current = skeleton.getBoneByName('spine_02').getWorldQuaternion(new Quaternion());
  const [x, y, z] = acceleration;
  const load = new Vector3(-finite(x), -9.81 - finite(y), -finite(z))
    .applyQuaternion(rest.normalize().multiply(current.invert())).multiplyScalar(1 / 9.81).clampLength(0, 2);
  const waist = sampleSoftTissue('waist', { bodyFat, muscleTone });
  const mobility = .00022 * compressSoftTissue(waist, 6).indentation;
  const target = load.multiplyScalar(mobility);
  if (!previous || dt === 0 || dt > 2) return { offset: target, velocity: new Vector3() };

  // Closed-form critical damping over a constant load. The caller owns
  // history, so two figures can share a skeleton in independent evaluations.
  const omega = 14 + 8 * (muscleTone ?? .5), decay = Math.exp(-omega * dt);
  finite(previous.offset.lengthSq());
  finite(previous.velocity.lengthSq());
  const error = previous.offset.clone().sub(target);
  const slope = previous.velocity.clone().addScaledVector(error, omega);
  const offset = error.addScaledVector(slope, dt).multiplyScalar(decay).add(target);
  const velocity = previous.velocity.clone().addScaledVector(slope, -omega * dt).multiplyScalar(decay);
  return { offset, velocity };
}

// The chest of an adult swings on the ribs: a mass on a damped spring in each axis
// of the trunk. `human.chest.swing` says how fast and how long, by its tissue and
// by what holds it. The result is the load that `human.chest.settle({ motion })`
// shows: gravity when all is still, and more or less of it after a jolt.
export function solveChestMotion(skeleton, { swing, acceleration = [0, 0, 0], previous } = {}, dt = 0) {
  if (finite(dt) < 0) throw RangeError('Expected nonnegative seconds');
  const { frequency, damping } = swing ?? {};
  if (!(finite(frequency) > 0) || !(finite(damping) > 0)) throw RangeError('Expected swing with a frequency and a damping above 0');
  const target = trunkLoad(skeleton, 'spine_03', acceleration).clampLength(0, 5);
  if (!previous || dt === 0 || dt > 2) return { load: target, velocity: new Vector3() };
  finite(previous.load.lengthSq());
  finite(previous.velocity.lengthSq());
  // In closed form over a constant load, so that long steps stay stable.
  const omega = 2 * Math.PI * frequency, share = Math.min(damping, .98), slow = share * omega, turn = omega * Math.sqrt(1 - share * share);
  const decay = Math.exp(-slow * dt), c = Math.cos(turn * dt), s = Math.sin(turn * dt);
  const error = previous.load.clone().sub(target), slope = previous.velocity.clone().addScaledVector(error, slow).divideScalar(turn);
  const load = error.clone().multiplyScalar(c).addScaledVector(slope, s).multiplyScalar(decay);
  const velocity = slope.multiplyScalar(c).addScaledVector(error, -s).multiplyScalar(turn * decay).addScaledVector(load, -slow);
  return { load: load.add(target), velocity };
}

// Precompute a sparse displacement field. Only positions need a separate
// buffer. Original indices, skin weights and morph attributes stay shared.
function surface(mesh) {
  dents.get(mesh)?.lift();
  const { skeleton, geometry: source, bindMatrix } = mesh;
  if (!mesh.isSkinnedMesh) throw TypeError('Expected skinned meshes');
  if (source.morphAttributes.position?.length && !source.morphTargetsRelative) {
    throw RangeError('Expected relative morph targets');
  }
  const { position, skinIndex, skinWeight } = source.attributes;
  const origin = new Vector3().setFromMatrixPosition(bind(skeleton, 'pelvis'));
  const span = bind(skeleton, 'neck_01').elements[13] - origin.y;
  if (!(span > 0)) throw RangeError('Expected an upright bind pose');
  const torso = skeleton.bones.map(b => /^(pelvis|spine_0[123])$/.test(b.name));
  const toLocal = new Matrix3().setFromMatrix4(bindMatrix).invert();
  const points = [], p = new Vector3();
  for (let i = 0; i < position.count; i++) {
    let share = 0;
    for (let k = 0; k < skinIndex.itemSize; k++) {
      if (torso[skinIndex.getComponent(i, k)]) share += skinWeight.getComponent(i, k);
    }
    if (!share) continue;
    // Locate the fitted surface after identity morphs but before skinning.
    Mesh.prototype.getVertexPosition.call(mesh, i, p).applyMatrix4(bindMatrix).sub(origin).divideScalar(span);
    if (p.y <= 0 || p.y >= 1) continue;
    const front = Math.max(0, Math.min(1, .46 + 3.8 * p.z));
    const abdomen = share * front * falloff(((p.y - .29) / .32) ** 2 + (p.x / .36) ** 2);
    const chest = share * falloff(((p.y - .65) / .35) ** 2);
    if (abdomen || chest) points.push({ i, abdomen, chest, front, lateral: Math.tanh(5 * p.x) });
  }
  if (!points.length) return null;
  const geometry = new BufferGeometry();
  geometry.name = source.name;
  geometry.userData = { ...source.userData };
  geometry.index = source.index;
  geometry.groups = source.groups.map(group => ({ ...group }));
  geometry.drawRange = { ...source.drawRange };
  const moved = position.clone().setUsage(DynamicDrawUsage);
  geometry.attributes = { ...source.attributes, position: moved };
  geometry.morphAttributes = source.morphAttributes;
  geometry.morphTargetsRelative = source.morphTargetsRelative;

  return {
    install() { mesh.geometry = geometry; },
    apply(breath, offset) {
      dents.get(mesh)?.lift();
      // A touch may have given the mesh a buffer of its own.
      const { position: moved } = mesh.geometry.attributes;
      for (const { i, abdomen, chest, front, lateral } of points) {
        const outward = chest * breath.chest;
        p.set(abdomen * offset.x + .64 * outward * lateral,
          abdomen * offset.y + chest * breath.lift,
          abdomen * (breath.abdomen + offset.z) + outward * front).applyMatrix3(toLocal);
        moved.setXYZ(i, position.getX(i) + p.x, position.getY(i) + p.y, position.getZ(i) + p.z);
      }
      upload(moved);
      dents.get(mesh)?.press();
    },
    dispose() {
      if (mesh.geometry === geometry) mesh.geometry = source;
      else {
        // A touch has given the mesh a buffer of its own. Put the points back there.
        dents.get(mesh)?.lift();
        const { position: moved } = mesh.geometry.attributes;
        for (const { i } of points) moved.setXYZ(i, position.getX(i), position.getY(i), position.getZ(i));
        upload(moved);
        dents.get(mesh)?.press();
      }
      geometry.index = null;
      geometry.attributes = { position: moved };
      geometry.morphAttributes = {};
      geometry.dispose();
    },
  };
}

export function createTissueMotion(meshes) {
  const surfaces = [...new Set(meshes)].map(surface).filter(Boolean);
  for (const s of surfaces) s.install();
  const still = new Vector3(), empty = { abdomen: 0, chest: 0, lift: 0 };
  return {
    apply(breath = empty, soft) {
      const offset = soft?.offset ?? still;
      [breath.abdomen, breath.chest, breath.lift, offset.x, offset.y, offset.z].forEach(finite);
      for (const s of surfaces) s.apply(breath, offset);
    },
    dispose() {
      for (const s of surfaces) s.dispose();
      surfaces.length = 0;
    },
  };
}
