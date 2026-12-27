# Corridor passing

Sample a pedestrian's response to nearby people and walls, then use it to shape a walk. Each snapshot gives a steering request, shoulder turn, arm tuck, stance adjustment, pace and optional social cue. Sample each walker from the same scene snapshot when two people pass.

```js
import { sampleCorridor } from 'parametric-human/solvers/corridor';

const response = sampleCorridor({
  self: { position: [-0.23, 0, 0], velocity: [0, 0, 1.15], yaw: 0 },
  neighbors: [{ position: [0.23, 0, 1.1], velocity: [0, 0, -1.05] }],
  clearance: { left: 0.66, right: 0.2 },
  passingSide: 'right',
  cue: 'nod',
});
```

Positions and velocities are Three.js vectors, objects with `x` and `z`, or XYZ arrays. Distances are in metres, speeds in metres per second and angles in radians. A yaw of zero faces +Z. Positive yaw turns towards anatomical right, which is −X at zero yaw. Positive `steer` and `pelvisShift` point left.

- Supply `shoulderHalfWidth` and `halfDepth` on either walker for a clothed body or one with a carried load. Defaults are 0.24 m and 0.13 m. Use the horizontal envelope of the part that must pass through the opening.
- `clearance.left` and `clearance.right` are distances from the centre of `self`. Their defaults are unbounded. For a doorway, pass `clearance.doorway` with its left and right clearances, signed forward `distance` to the entrance and optional `depth` along the route. The distance is negative after entry.
- `personalSpace` sets the desired extra lateral gap and defaults to 0.16 m. `horizon` is the maximum prediction time and defaults to 1.45 seconds. `maxYaw` caps shoulder turn and defaults to 58°. `cue` accepts `'avert'`, `'nod'` or `'none'`.
- `steer` is a requested lateral route offset. `follow`, `overtaking` and `yielding` are weights from zero to one. `clearanceDeficit` estimates missing space even with turned shoulders. Use these signals in route planning, especially when somebody has to wait to make room. The sampler uses a horizontal envelope and the supplied straight-line velocities.

The shoulder ellipse rotates to reduce its projected breadth. Close passing quiets the arm swing and narrows upcoming steps. A slower walker ahead shortens the follower's stride and lowers its pace. With an open side and a sufficient speed difference, it asks for room to overtake. The social cue rises briefly near the encounter and fades as the two people separate.

For a prescribed path, call `corridorWalkLoad(sampleByDistance)` and pass the result to `planFootsteps` as `load`. The callback takes distance along the route in metres. It can use previs or a traffic prediction. The load affects future footholds and timing, including the small lateral hip shift. A second argument can supply an existing walking load. For live traffic, plan from your current usable foothold and use `steer` when choosing the path ahead.

After `evaluateLocomotionPose`, call `applyCorridorPose(skeleton, response)` for the shoulder turn, arm tuck and head cue. Pass `{ hands: ['left'], head: false }` to tuck only the free left arm and leave the head to another task. The [motion composer](motion-composer.md) can apply these cues and resolve hand and gaze goals in the same frame.

The personal-space model follows Hall's account of proxemics. Relative velocity and projected encounter distance give earlier responses to approaching pedestrians, following the anticipatory steering observed by Karamouzas, Skinner and Guy. The corridor defaults are animation parameters. [Hall, The Hidden Dimension](https://www.cca.qc.ca/en/search/details/library/publication/00203769) · [Karamouzas et al., Physical Review Letters](https://doi.org/10.1103/PhysRevLett.113.238701)
