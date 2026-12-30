# Missteps and suitcase heel-clips

The opt-in solver `parametric-human/solvers/misstep` models everyday pedestrian micro-incidents mid-stride: a clipped heel, toes that somebody treads on, a toe caught on a paving lip or curb, and a rolling suitcase clipping the trailing heel during a slowdown or turn. Nothing else imports it, so it adds zero bundle size until you import it.

```js
import { createTrolleyCase, moveAid, trolleyCase } from 'parametric-human/props/luggage';
import { createMisstepActor, evaluateMisstep, planMisstep } from 'parametric-human/solvers/misstep';

const suitcase = createTrolleyCase({ record: trolleyCase });
const actor = createMisstepActor(human, { kind: 'suitcase_clip', hand: 'right', suitcase: trolleyCase });

function draw(seconds) {
  const frame = actor.sample(seconds % actor.duration);
  if (frame.thing) moveAid(suitcase, frame.thing);
}

const plan = planMisstep({ human, kind: 'heel_clip', side: 'right' });
const sample = evaluateMisstep(human, plan, plan.at + 0.25);
```

All calls are for adult figures only. Lengths are in metres, times in seconds, and orientation angles in radians (`+Y` up, `+Z` forward, `+X` left, positive yaw right). `evaluateMisstep` and `actor.sample` are deterministic at any timestamp `t` in any call order.

## Incident kinds

`MISSTEP_KINDS` lists the four supported reactions:

| `kind` | What happens |
| --- | --- |
| `heel_clip` | A trailing step or misstep clips the back of the heel mid-stride: immediate ankle dorsiflexion catch, quick protective micro-hop and slightly shorter recovery stride, torso pitch-check, arm counter-swing, head glance back toward the heel, and smooth return to steady gait. |
| `toe_tread` | Somebody treads on the toes of a foot that is about to lift: the pinned foot is snatched up and held with the toes raised, the walk halts for about half a second on the other leg with both arms out, the person winces over the foot and looks down at it, then puts it down with a short step and walks on. |
| `toe_catch` | The swinging toe scuffs a lip or curb (`lipHeight`, 0.005–0.06 m): brief foot stall, rapid hip and knee lift over the lip, forward trunk lean check, contralateral arm flare, wider recovery step, and return to walk. |
| `suitcase_clip` | Pulling a wheeled suitcase (`trolleyCase`, `spinnerCase`, or a custom luggage record) during a slowdown or slight turn: the bag nose or wheel clips the trailing heel, triggering suitcase jolt and damped yaw wobble, pulling-arm tug with wrist compliance, a side-step clear of the bag, a glance back, and smooth re-alignment. |

## Options

`planMisstep(options)` and `createMisstepActor(human, options)` take:

| Option | Meaning | Default |
| --- | --- | --- |
| `kind` | `'heel_clip'`, `'toe_tread'`, `'toe_catch'`, or `'suitcase_clip'` | `'heel_clip'` |
| `side` | Affected foot (`'left'` or `'right'`) | `hand` for `suitcase_clip`, else `'right'` |
| `hand` | Pulling hand for `suitcase_clip` (`'left'` or `'right'`) | `'right'` |
| `role` | `'clipped'` (front/affected walker) or `'trailing'` (companion stride arrest, backward weight shift, bag swerve, and apologetic palm-up gesture). For `toe_tread`, `'trailing'` is whoever trod: the foot opposite `side` lands on the toes and comes straight back off them | `'clipped'` |
| `at` | Incident contact time in seconds within the walk. It moves to the nearest moment that suits the incident: a swing of `side`, the moment before one for `toe_tread`, or for `'trailing'` the double support before one | Mid-stride (~38% of walk) |
| `strength` | Reaction intensity above 0 up to 1.2 | `1` |
| `walk` | Existing plan from `planFootsteps` to layer onto | Planned automatically |
| `distance`, `speed`, `startPos`, `targetPos`, `startYaw`, `targetYaw`, `walker`, `mood` | Walk parameters used when `walk` is omitted | 6 m straight walk (gentle turn for `suitcase_clip`) |
| `suitcase` | Luggage record (`trolleyCase`, `spinnerCase`, or compatible object) | `trolleyCase` |
| `turn` | Subtle turn angle in radians for `suitcase_clip` | `-0.14 * sign(hand)` |
| `lipHeight` | Curb or lip height in metres for `toe_catch` | `0.025` |
| `settleToStance` | Stop soon after the recovery: the planned walk is 3.8 m unless you give `distance` | `false` |
| `surfaceY` | Floor height in metres | `0` |
| `seed` | Deterministic variation seed | `1` |

## Frame output and anatomical limits

`evaluateMisstep(human, plan, t, { pose })` and `actor.sample(t, { pose })` pose the figure in place. They call `setPose` themselves, so pass a face or gaze as `pose` instead of setting it first. Given a skeleton alone, they move only its bones. Both return:

- `time`, `incidentTime` (`t - plan.at`), `phase` (`'approach'`, `'contact'`, `'catch'`, `'recover'`, or `'steady'`), and `reactionWeight` (0–1).
- `feet.left` and `feet.right`: `ankle`, `yaw`, `pitch`, `toeBend`, `clearance` (metres above floor, always `>= 0`), `planted`, `kneeFlexion`, and `ankleAngle` (degrees).
- `pelvis`, `torso`, `head`, and `arms` (`elbowFlexion`, `wristBend`, `tug`, `wristCompliance`).
- `contact`: `{ active, kind, side, minGroundClearance }` plus `minSuitcaseClearance` (metres between suitcase shell/wheels and legs, always `>= 0`) for `suitcase_clip`.
- `thing` (for `suitcase_clip`): `{ position, quaternion, yaw, pitch, roll, jolt, wobbleYaw, clearance, wheels }` ready for `moveAid`.

`MISSTEP_LIMITS` holds the maximum joint angles in degrees: ankle dorsiflexion 32°, plantarflexion 45°, knee flexion 135°, hip flexion 115°, wrist flexion 70°, wrist extension 65°, wrist deviation 35°, and elbow flexion 140°.
