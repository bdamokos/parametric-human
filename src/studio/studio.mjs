// A photographic studio around one or more figures: five setups of light that
// follow the camera, a seamless backdrop, and stills that refine themselves while
// nothing moves.
import { Color, Matrix3, Matrix4, Vector2, Vector3, Vector4 } from 'three';
import { createStudioLights } from '../studio.mjs';
import { needWebGL } from '../shared/shader-edit.mjs';
import { dress } from './surfaces.mjs';
import { entryMap, ENTRY_BYTES } from './entry.mjs';
import { PausedRefinement } from './refinement.mjs';
import { closeShadow } from './shadows.mjs';
import { buildStage, FLOOR, hangBlind, lampWay } from './stage.mjs';
import { studioPresets } from './presets.mjs';
import { MiB } from './sampling.mjs';

const AWAY = 3.2, HEIGHT = 1.15, rad = Math.PI / 180;

/**
 * Light `humans` in `scene` for photographs.
 *
 * Call `studio.render(now)` in place of `renderer.render(scene, camera)`, and
 * `studio.moved()` whenever something other than the camera moves. After a third of
 * a second of rest the picture starts to refine itself.
 *
 * - `preset`: 'studio', 'window', 'blinds', 'sunset' or 'dusk'.
 * - `follow`: turn the lights with the camera (default), or leave them in the room.
 * - `floor`: height of the floor in metres. `backdrop: false` keeps your own room.
 * - `stills: false` never refines. The other options are those of PausedRefinement.
 */
export function createPhotoStudio({ renderer, scene, camera, humans = [], preset = 'studio', follow = true, floor = 0, backdrop = true, stills = true, ...options }) {
  needWebGL(renderer, 'createPhotoStudio');
  const rig = createStudioLights(), [key, fill, rim] = ['Key', 'Fill', 'Rim'].map(name => rig.getObjectByName(name)), sky = rig.children.find(light => light.isHemisphereLight);
  const stage = buildStage(renderer), before = { background: scene.background, environment: scene.environment, intensity: scene.environmentIntensity, turn: scene.environmentRotation.y };
  const uniforms = {
    studioStill: { value: 0 }, studioTurn: { value: 0 }, studioGrain: { value: 1 },
    studioEntry: { value: null }, studioEntryView: { value: new Matrix4() }, studioEntrySize: { value: new Vector3(0, 1, 0) },
    studioKey: { value: new Vector3() }, studioRim: { value: new Vector3() }, studioBox: { value: new Matrix3() }, studioStrip: { value: new Matrix3() },
    studioBoxSize: { value: new Vector4(1, 1, 1, 1) }, studioStripSize: { value: new Vector2(.10, .42) },
    studioTop: { value: new Color() }, studioGround: { value: new Color() }, studioWall: { value: new Color() }, studioLamp: { value: new Color() }, studioWay: { value: new Vector3() },
  };
  const view = new Matrix4(), cast = new Map(), middle = new Vector3(0, floor, 0), seen = new Matrix4(), lamps = [{ light: key, size: 0 }, { light: rim, size: 0 }];
  let setup, name, heading = 0, entry = null, disposed = false;
  rig.name = 'Photo_studio';
  scene.add(rig);
  if (backdrop) {
    scene.add(stage.wall, stage.floor);
    scene.background = null;
    stage.floor.position.y = floor;
  }
  scene.add(stage.slats);

  const things = () => [...cast.keys()].flatMap(human => {
    const list = [];
    human.root.traverseVisible(object => { if (object.isMesh && object.castShadow && object.geometry.attributes.position) list.push(object); });
    return list;
  });
  // Where a lamp hangs, seen from the middle of the group.
  const hang = (lamp, { angle, lift, color, power }) => {
    lamp.position.set(Math.sin(angle * rad) * Math.cos(lift * rad), Math.sin(lift * rad), Math.cos(angle * rad) * Math.cos(lift * rad)).multiplyScalar(AWAY);
    lamp.position.y += HEIGHT;
    lamp.target.position.set(0, HEIGHT, 0);
    lamp.color.set(color);
    lamp.intensity = power;
  };
  // Directions of the lamps as the shaders see them, in the space of the camera.
  const direct = (at, lamp, box) => {
    const way = new Vector3().setFromMatrixPosition(lamp.matrixWorld).sub(new Vector3().setFromMatrixPosition(lamp.target.matrixWorld)).normalize();
    at.value.copy(way).transformDirection(camera.matrixWorldInverse);
    if (!box) return;
    const side = new Vector3(0, 1, 0).cross(way).normalize(), up = way.clone().cross(side), list = [side, up, way].map(v => v.transformDirection(camera.matrixWorldInverse));
    box.value.set(list[0].x, list[1].x, list[2].x, list[0].y, list[1].y, list[2].y, list[0].z, list[1].z, list[2].z);
  };

  function aim() {
    camera.updateMatrixWorld();
    const back = new Vector3(0, 0, -1).transformDirection(camera.matrixWorld), flat = Math.hypot(back.x, back.z);
    middle.set(0, 0, 0);
    for (const { root } of cast.keys()) middle.add(new Vector3().setFromMatrixPosition(root.matrixWorld));
    middle.divideScalar(cast.size || 1).setY(floor);
    if (flat > .05) heading = Math.atan2(-back.x, -back.z);
    rig.position.copy(middle);
    rig.rotation.y = heading;
    rig.updateMatrixWorld(true);
    stage.floor.position.copy(middle);
    scene.environmentRotation.y = heading;
    lampWay(setup.key.angle * rad + heading, uniforms.studioWay.value);
    const own = stage.uniforms;
    own.stageMiddle.value.copy(middle);
    own.stageBack.value.set(-Math.sin(heading), 0, -Math.cos(heading));
    // The slats hang so that an eye lies in the light, whoever stands there.
    const face = middle.clone();
    face.y += 1.6;
    for (const { bones } of cast.keys()) if (bones?.eye_l) {
      bones.eye_l.getWorldPosition(face);
      break;
    }
    const slats = hangBlind(stage.slats, key, face, setup.slats);
    if (slats) {
      own.stageSlats.value.copy(slats);
      // Half an opening down from the edge of a slat.
      own.stageSlat.value.set(1, setup.slats.open, 0, 0);
    } else own.stageSlat.value.set(0, 1, 0, 0);
    direct(uniforms.studioKey, key, uniforms.studioBox);
    direct(uniforms.studioRim, rim, uniforms.studioStrip);
  }

  const still = stills ? new PausedRefinement(renderer, scene, camera, { budget: 192 * MiB, ...options, lamps, stage: {
    bytes: ENTRY_BYTES,
    begin({ extras }) {
      // The pose holds, so its own corrections for stills pay off.
      for (const human of cast.keys()) human.refinePaused?.();
      if (backdrop) stage.print(things(), middle, floor);
      entry = extras && !renderer.capabilities.reversedDepthBuffer ? entryMap(scene, uniforms) : null;
      if (!entry) return;
      // A close picture gives its ears and fingers more of the map.
      const near = Math.max(.02, new Vector3().setFromMatrixPosition(camera.matrixWorld).distanceTo(focus()));
      this.span = Math.min(3, Math.max(.45, 2.2 * near * Math.tan((camera.fov ?? 30) * rad / 2) * Math.max(1, camera.aspect ?? 1) + .3));
      this.at = focus();
    },
    fit: light => light === key && !setup.slats ? closeShadow(light, camera, things(), { floor: backdrop ? { centre: middle, level: floor, radius: FLOOR } : null }) : null,
    sample(k) {
      uniforms.studioTurn.value = (.5 + .618033988749895 * k) % 1;
      rig.updateMatrixWorld(true);
      camera.updateMatrixWorld();
      entry?.draw(renderer, rim, this.at, this.span);
      direct(uniforms.studioKey, key);
      direct(uniforms.studioRim, rim);
      uniforms.studioStill.value = 1;
    },
    sampled() { uniforms.studioStill.value = 0; },
    settle() {
      entry?.dispose();
      entry = null;
    },
    end() {
      this.settle();
      if (backdrop) stage.unprint();
    },
  } }) : null;

  // The nearest surface in the middle of the picture would need a ray through every
  // triangle. The joint closest to the line of sight does as well.
  function focus() {
    const eye = new Vector3().setFromMatrixPosition(camera.matrixWorld), way = new Vector3(0, 0, -1).transformDirection(camera.matrixWorld), at = new Vector3(), best = new Vector3(middle.x, middle.y + 1.2, middle.z);
    let least = Infinity;
    for (const human of cast.keys()) for (const bone of Object.values(human.bones ?? {})) {
      const along = at.setFromMatrixPosition(bone.matrixWorld).sub(eye).dot(way), off = at.addScaledVector(way, -along).length();
      if (along <= 0 || off >= least) continue;
      least = off;
      best.copy(eye).addScaledVector(way, along);
    }
    return best;
  }

  const studio = {
    rig, still,
    /** The setup of light in use. */
    get preset() { return name; },
    get status() { return still?.status ?? { phase: 'live' }; },
    /** Change the light. `changes` replace parts of the preset, such as { key: { angle: 20 } }. */
    setPreset(next, changes = {}) {
      if (!Object.hasOwn(studioPresets, next)) throw new RangeError(`Unknown preset ${next}, not one of ${Object.keys(studioPresets).join(', ')}`);
      const preset = { ...studioPresets[next] };
      for (const [part, value] of Object.entries(changes)) {
        if (!Object.hasOwn(preset, part) && part !== 'slats') throw new RangeError(`Unknown part ${part} of a preset, not one of ${Object.keys(preset).join(', ')}`);
        preset[part] = value && typeof value === 'object' && !Array.isArray(value) ? { ...preset[part], ...value } : value;
      }
      setup = Object.keys(changes).length ? preset : studioPresets[next];
      name = next;
      studio.moved();
      hang(key, setup.key);
      hang(fill, setup.fill);
      hang(rim, setup.rim);
      sky.color.set(setup.sky.top);
      sky.groundColor.set(setup.sky.ground);
      sky.intensity = .45 * setup.sky.power;
      lamps[0].size = setup.key.size;
      lamps[1].size = setup.rim.size;
      uniforms.studioBoxSize.value.set(...setup.box, ...setup.panes);
      uniforms.studioTop.value.set(setup.sky.top);
      uniforms.studioGround.value.set(setup.sky.ground);
      uniforms.studioWall.value.set(setup.wall[1]);
      uniforms.studioLamp.value.set(setup.key.color);
      scene.environment = stage.paint(setup);
      scene.environmentIntensity = setup.sky.power;
      aim();
    },
    /** Light another figure as well. */
    add(human) {
      if (cast.has(human)) return;
      studio.moved();
      cast.set(human, dress(human.lod.flat(), uniforms));
      aim();
    },
    /** Take a figure out of the studio, with its own materials back. Do so before you dispose of it. */
    remove(human) {
      studio.moved();
      cast.get(human)?.();
      cast.delete(human);
      aim();
    },
    /** Turn the lights to the camera as it stands now. */
    aim,
    /** Something moved: drop the still. Cheap enough for every frame. */
    moved(now) { still?.reset(now); },
    /** Draw the scene, or take the next sample of its still. Returns the status. */
    render(now) {
      if (disposed) return studio.status;
      camera.updateMatrixWorld();
      const same = seen.elements.every((v, i) => Math.abs(v - view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).elements[i]) < 1e-7);
      if (!same) {
        seen.copy(view);
        studio.moved(now);
        if (follow) aim();
      }
      if (!still?.render(now)) {
        direct(uniforms.studioKey, key, uniforms.studioBox);
        direct(uniforms.studioRim, rim, uniforms.studioStrip);
        renderer.render(scene, camera);
      }
      return studio.status;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      still?.dispose();
      for (const undo of cast.values()) undo();
      cast.clear();
      rig.dispose();
      stage.dispose();
      Object.assign(scene, { background: before.background, environment: before.environment, environmentIntensity: before.intensity });
      scene.environmentRotation.y = before.turn;
    },
  };
  studio.setPreset(preset);
  for (const human of [humans].flat()) studio.add(human);
  return studio;
}
