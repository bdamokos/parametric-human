// Ready-made motions for bakeClip, played by the solvers on a figure.
import { Vector3 } from 'three';
import { motionStates } from '../shared/cloth.mjs';
import { createHelperDriver } from '../shared/helpers.mjs';
import { createChannelMixer } from '../solvers/channel-mixer.mjs';
import { evaluateLocomotionPose, planFootsteps } from '../solvers/footstep-pose.mjs';
import { createIdleLife } from '../solvers/idle-life.mjs';
import { planStanding } from '../solvers/ways-to-stand.mjs';
import { evaluateSitToStandPose, planSitToStand } from '../solvers/sit-to-stand.mjs';

// What follows the joints once a solver has turned them: the helper joints, and shoes, which bend with the toes.
const followers = human => {
  const drive = createHelperDriver(human);
  return () => { drive(); motionStates.get(human)?.tread(); };
};

/**
 * One stride at a steady pace, as a loop. `speed` in m/s defaults to the
 * figure's own, `walker` to somebody of its age and `carrying` to nothing, as for planFootsteps. The figure walks in place, over a root joint that stays at the
 * origin, and `extras.speed` says how fast the floor passes. With `travel` the
 * root joint carries it forward from the origin.
 */
export function walking(human, { name = 'walk', speed, walker, carrying, travel = false } = {}) {
  human.setPose({ surfaceY: 0 });
  const at = new Vector3(), { skeleton, root } = human, helpers = followers(human), carrier = skeleton.bones.find(bone => !bone.parent?.isBone);
  const { age } = human.recipe, able = age === undefined ? walker : { age, ...walker };
  const plan = planFootsteps({ skeleton, targetPos: { x: 0, z: 14 }, variability: 0, ...speed && { speed }, ...able && { walker: able }, ...carrying && { carrying } });
  const sample = t => { evaluateLocomotionPose(skeleton, plan, t); helpers(); root.updateMatrixWorld(true); };
  const put = (joint, place) => {
    joint.position.copy(joint.parent.worldToLocal(place));
    joint.updateMatrixWorld(true);
  };
  // Two steps of the same foot from the middle of the route.
  const lands = plan.steps.filter(step => step.side === plan.steps[0].side).map(step => step.land), middle = Math.floor(lands.length / 2), start = lands[middle], duration = lands[middle + 1] - start;
  const { pelvis } = human.bones, from = (sample(start), pelvis.getWorldPosition(at).z), stride = (sample(start + duration), pelvis.getWorldPosition(at).z) - from, pace = stride / duration;
  return { name, duration, loop: true, extras: { speed: pace, stride }, begin: () => human.setPose({ surfaceY: 0 }), pose(t) {
    put(carrier, at.set(0, 0, 0));
    sample(start + t);
    // The stride is far down the route, so bring the body back to its root.
    pelvis.getWorldPosition(at).z -= from + pace * t;
    put(pelvis, at);
    if (travel) put(carrier, at.set(0, 0, pace * t));
  } };
}

/**
 * Stand up from a seat, or sit down with `direction: 'sit'`. The options are
 * those of planSitToStand, with `walker` by default somebody of the figure's
 * age. `hold` seconds of stillness frame the move.
 */
export function chairTransfer(human, { name, direction = 'rise', hold = .3, walker, ...options } = {}) {
  human.setPose({ surfaceY: 0 });
  const { skeleton, recipe: { age } } = human, able = age >= 14 ? { age, ...walker } : walker;
  const helpers = followers(human), plan = planSitToStand({ skeleton, direction, ...able && { walker: able }, ...options });
  return { name: name ?? (direction === 'rise' ? 'stand_up' : 'sit_down'), duration: plan.duration + 2 * hold, extras: { seat: plan.seat }, begin: () => human.setPose({ surfaceY: 0 }), pose(t) {
    evaluateSitToStandPose(skeleton, plan, Math.max(0, Math.min(plan.duration, t - hold)));
    helpers();
  } };
}

/**
 * Hold and use a phone. `interaction` comes from createPhoneInteraction, so the
 * phone is in the hand before rigFigure copies the figure.
 */
export function phoneUse(human, interaction, { name, duration = 4, ...options } = {}) {
  const helpers = createHelperDriver(human);
  return { name: name ?? 'phone_' + (options.mode ?? 'read'), duration, pose(t) {
    interaction.sample(t, options);
    helpers();
  } };
}

/** Quiet standing with breath, blinks and small shifts of weight. `uses` as in planStanding. */
export function idling(human, { name = 'idle', duration = 8, seed = human.root.name || 1, uses = 0, pose = {} } = {}) {
  const idle = createIdleLife({ seed, standing: planStanding(human, { seed, uses }) });
  return { name, duration, pose: t => human.setPose(idle.sample(t, { pose: { surfaceY: 0, ...pose } }).pose) };
}

const swing = (t, hz) => Math.sin(2 * Math.PI * hz * t);

// Each gesture is a stretch of controls that the idle figure takes up and lets
// go of again. `r` stands for the hand that does it.
const gestures = {
  wave: { hold: 2.2, channels: ['arm_r', 'hand_r', 'head', 'mouth'], frame: t => ({
    joints: { shoulder_r: { abduct: 72, raise: 28, twist: 78 }, elbow_r: { flex: 98 + 5 * swing(t, 1.6) }, wrist_r: { abduct: 16 * swing(t, 1.6) }, head: { tilt: 4, yaw: -4 } },
    morphs: { expr_smile_duchenne: .55 } }) },
  point: { hold: 1.8, channels: ['arm_r', 'head'], frame: () => ({ joints: { shoulder_r: { raise: 78, abduct: 22 }, elbow_r: { flex: 8 }, head: { yaw: -22 } } }) },
  explain: { hold: 3.2, channels: ['arms', 'head'], frame: t => ({ joints: {
    shoulder_l: { raise: 22 + 5 * swing(t + .1, .8), abduct: 14, twist: -18 }, elbow_l: { flex: 84 + 9 * swing(t, .8) }, wrist_l: { twist: -46 },
    shoulder_r: { raise: 24 + 6 * swing(t, .8), abduct: 15, twist: -18 }, elbow_r: { flex: 88 + 11 * swing(t - .08, .8) }, wrist_r: { twist: -46 },
    head: { pitch: 2 * swing(t, 1.6), yaw: 5 * swing(t, .3) } } }) },
  nod: { hold: 1.2, channels: ['head'], frame: t => ({ joints: { head: { pitch: 5 + 7 * swing(t - .1, 1.7) } } }) },
};
export const gestureNames = Object.freeze(Object.keys(gestures));

/** A gesture out of quiet standing and back, with the right or the left hand. */
export function gesture(human, kind, { name = kind, side = 'right', seed = 1, hold, pose = {} } = {}) {
  if (!Object.hasOwn(gestures, kind)) throw new RangeError('Unknown gesture ' + kind);
  const { channels, frame, hold: usual } = gestures[kind], until = .3 + (hold ?? usual) + .5, idle = createIdleLife({ seed }), mixer = createChannelMixer({ layers: { gesture: { priority: 1 } } });
  const turned = side === 'right' ? n => n : n => n.replace(/_([lr])$/, (_, s) => (s === 'l' ? '_r' : '_l'));
  const mirror = side === 'right' ? f => f : ({ joints, ...rest }) => ({ ...rest, joints: Object.fromEntries(Object.entries(joints).map(([joint, own]) => [turned(joint), joint === 'head' ? { ...own, ...(own.yaw && { yaw: -own.yaw }), ...(own.tilt && { tilt: -own.tilt }) } : own])) });
  mixer.claim('gesture', { channels: channels.map(turned), at: .3, until });
  return { name, duration: until + 1.4, pose: t => human.setPose(idle.sample(t, { pose: { surfaceY: 0, ...pose }, mixer, layers: { gesture: s => mirror(frame(s - .3)) } }).pose) };
}
