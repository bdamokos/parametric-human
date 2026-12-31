# Whole-body motion composition

Compose a grounded walk with simultaneous torso, head, gaze and hand goals. A task provides a goal and a time window. The composer applies the active goals in priority order and solves the grips after positioning the body.

```js
import { Vector3 } from 'three';
import { planFootsteps } from 'parametric-human/solvers';
import { createMotionComposer } from 'parametric-human/solvers/composer';

const walk = planFootsteps({ skeleton: human.skeleton, targetPos: { x: 0, z: 5 } });
const target = new Vector3(-0.2, 1.15, 2.4);
const motion = createMotionComposer(human, {
  locomotion: walk,
  tasks: [
    { channel: 'leftHand', start: 0.5, end: 3.2, contact: true,
      goal: frame => ({
        position: frame.point([0.28, 0.015, 0.06]),
        fingerDir: new Vector3(0, -1, 0),
        palmNormal: new Vector3(-1, 0, 0),
        grasp: { type: 'cylinder', radius: 0.012 },
      }) },
    { channel: 'gaze', start: 1.3, end: 2.8, goal: { target } },
    { channel: 'head', start: 2.2, end: 3.0, mode: 'add', goal: { pitch: 0.08 } },
  ],
});
motion.pose(2.4);
```

`motion.pose(seconds, { bones: true })` leaves the clothes where they are. It is much quicker for a search over many poses that only reads joints.

Pass a footstep plan built on flat ground or with `groundStairs`, `groundSlope` or another walking ground provider. A callback can return `{ plan, time }` for a caller-controlled clock. Keep it continuous at the same planted feet. An array of consecutive footstep plans inserts a 0.28-second transition at each common standing stance. Give an entry as `{ plan, rest }` to stand for `rest` more seconds after it. Build the next route from the preceding route's final `feet` and `targetYaw`, on a surface that supports the same stance. During the transition the hips and upper body can move while the feet hold. A mismatched seam raises an error. For stationary work, omit `locomotion` and provide an optional `base` pose or a function that returns one.

| Channel | Goal |
| --- | --- |
| `lowerBody` | `{ lateral }` shifts the pelvis left in metres above the current walk. The composer bounds the shift and re-solves the legs on their ankle, rocker and toe targets. |
| `torso` | `{ yaw, pitch, roll }` offset in radians. |
| `head` | `{ yaw, pitch }` offset in radians. Positive pitch nods down. |
| `gaze` | `{ target, weight?, headWeight? }` aims at a world point. The target can come from `sampleOcularGaze(plan, time).pose.gaze`. |
| `leftHand`, `rightHand` | A target with world-space Three.js `position`, optional `quaternion` or `palmNormal` and `fingerDir`, and an optional `grasp` supported by `solveHandChain`, or `{ grip, transform }` from `solveGrip` and the prop's world transform. An `elbowPole` guides the elbow away from an obstacle or around a load. |

Every goal can be a function of the current frame. The frame supplies `time`, `human`, `walking` and `point(offset)`. The last converts a pelvis-relative XYZ offset in the direction of travel to world space. For fixed contacts such as a handrail, use a stationary world point. For a moving prop, supply a world `transform` with XYZ `position` and XYZW `rotation` arrays. A full contact returns the prop's corresponding `hands[side].transform` attached to the solved wrist. Use that transform to draw the prop when it should move with the hand. For a fixed fixture, keep drawing it at the original transform. Read `hands.left` and `hands.right` from the returned frame for actual wrist positions, orientation and residual errors. A target outside the arm's reach or at a joint limit can have a residual even during a hold.

`start` and `end` are the outer bounds of a task, in seconds. They default to the whole timeline. `fadeIn` and `fadeOut` default to 0.35 and 0.45 seconds. The quintic ramps have zero speed and acceleration at their endpoints. Use smooth target functions to get smooth motion between the endpoints. Higher priorities and later starts take precedence. `mode: 'add'` also lets a pelvis, torso or head task contribute to the current goal. `contact: true` reserves a hand over its full-weight interval, with the approach and release inside the window. Schedule separate grip windows for the same hand.

For a body that does more than walk, pass `body(seconds, entry)` in place of `locomotion`. It poses the whole figure and returns at least its facing as `yaw`. [`planChain`](motion-chain.md) builds one from solvers in a row and settles which task gets a hand. A hand task can have `solve(frame, { side, weight })` in place of a goal, for a solver that poses the arm itself. It runs after torso, head and gaze and before the goals of the other hand, and its result is in `frame.solved[side]`.

Pass a `corridor` record or frame callback that returns `sampleCorridor(...)` to use the pelvis shift, shoulder turn, arm tuck and social cues as the initial task goals. Plan the stride and width changes with [corridor walking loads](corridor-passing.md). Grip and gaze tasks can take precedence while the walker turns through the gap.
