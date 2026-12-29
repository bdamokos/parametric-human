# Driving a wheelchair

A seated figure drives a manual chair by its handrims. Both hands take hold of the rims, push, let go and swing back for the next stroke, while the trunk leans against the push. Corners are pivots on the spot, a ramp takes short quick strokes, a long one also rests on the way, and downhill the rims run through the hands. Everything is a function of time, so you can seek to any frame.

Save this as `drive.mjs` in the repository root, with a [base in `build/`](../README.md#quickstart), and run `node drive.mjs`:

```js
import { Scene } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createAid, moveAid } from 'parametric-human/props/aids';
import { createIdleLife, evaluatePropel, planPropel } from 'parametric-human/solvers';

const human = assembleHuman(await loadHuman('build/female_base.glb'), { wardrobe: ['breton', 'jeans', 'derby'] });
const chair = createAid('wheelchair'), scene = new Scene();
scene.add(human.root, chair);

const plan = planPropel({ rider: human, chair: 'wheelchair', route: [[0, 0], [0, 4], [3, 4]] });
const life = createIdleLife({ seed: 4, seekable: true });

function draw(seconds) {
  const state = evaluatePropel(human, plan, seconds, { life });
  moveAid(chair, state.thing);
  return state;
}

for (let t = 0; t < plan.duration; t += .5) {
  const { phase, thing, force } = draw(t);
  console.log(`${t.toFixed(1)} s  ${phase.padEnd(8)}  ${thing.speed.toFixed(2)} m/s  ${force.left.toFixed(0)} N in the left hand`);
}
```

In a browser, load the base with `GLTFLoader` and call `draw` before each `renderer.render(scene, camera)`.

Lengths are in metres, forces in newtons, times in seconds and angles in radians. `'wheelchair'` is a manual chair with 610 mm wheels. `createAid` builds a light model of it, and `moveAid` moves [a model of your own](aids.md#models) just as well. For a chair of another size, pass a [record of your own](aids.md#describe-your-own) with `seat` and `rims`. When the rims are out of reach from its seat, `planPropel` says by how much.

## Plan a drive

`planPropel` options:

- `rider`: the assembled figure. The plan measures its arms.
- `chair`: `'wheelchair'` or a record.
- `route`: the points that the middle of the big wheels passes, as `[x, z]`. `startYaw` starts it with a turn.
- `ground`: a height function, such as `groundSlope({ pitch: 4 })`. Give a route point where the slope changes.
- `speed`: requested cruise speed, 1.07 m/s on level ground and 0.9 m/s on a slope by default. The chair slows between strokes and where the rider needs a shorter stroke or has less room to brake. A climb also limits speed by the rider's power.
- `recovery`: [the way back of the hands](#four-ways-back).
- `person`: `{ mass, strength }`, and `load` for luggage in kilograms.
- `risers`: fit rubber inserts under the soles of riders with short lower legs. Defaults to `true` for the standard manual chair and `false` for a custom record.
- `seed`: a number that varies the strokes in time, reach and speed, and between left and right, with a longer glide after every few of them. `null` makes them all alike.
- `stroke`: any option of `pushCycle`.

`evaluatePropel` returns:

- `thing`, in the form that [`evaluatePush`](pushing.md#plan-a-push) returns, and `hands` with elbow and wrist angles.
- `phase` of the left hand: `rest`, `grasp`, `push`, `release`, `recovery`, `catch`, `brake`, `slide`.
- `lean` of the trunk from upright, and `force`: `push` at the tyres, `left` and `right` round the rims.

`samplePropelled(plan, seconds)` gives the chair alone. Both chair states carry any fitted risers. Pass the state to `moveAid` to place the inserts on the light or built wheelchair. `plan.reach.elbow` is the bend of the elbow with the hand on top of the rim. A chair that fits its user has 60 to 80°.

## Fit the chair to the rider

The female base in this example bends its elbow about 76° on top of the rim. The rider catches about 20° behind the top on level ground and travels at about 1 m/s during steady strokes. The seat is 4 cm lower and 4 cm narrower, and the rear axle sits 4 cm farther forward than on the default model. Continue from the example above to try this fit.

```js
import { readAid } from 'parametric-human/props/aids';

const standard = readAid('wheelchair');
const fitted = {
  ...standard,
  wheels: { ...standard.wheels, fixed: { ...standard.wheels.fixed, x: .249, z: -.135 } },
  rims: { ...standard.rims, x: .2845 },
  seat: { ...standard.seat, width: .40, arms: { ...standard.seat.arms, x: .234 } },
  contacts: { ...standard.contacts, seat: [0, .45, 0], back: [0, .60, -.22] },
};
const fittedChair = createAid(fitted);
const fittedPlan = planPropel({ rider: human, chair: fitted, route: [[0, 0], [0, 10]] });
```

## Four ways back

`recovery` names the path of the hands between two pushes, after [Boninger et al. 2002](https://doi.org/10.1053/apmr.2002.32455):

| `recovery` | Path of the hand | When |
|---|---|---|
| `'semicircular'` | drops below the rim, 2 to 7 cm as the arms allow | the default on the level |
| `'arc'` | back along the rim, 2 cm above it | the default on ramps |
| `'single-loop'` | up over the rim | |
| `'double-loop'` | over the rim, then below it | |

The pattern changes the way of the hands only. The strokes, their number and their force stay the same.

## Strokes without a figure

`pushCycle(chair, { signedLength, dyaw }, options)` plans the strokes of one stretch, straight or a pivot on the spot. `sample(u)`, with `u` from 0 to 1, returns the `progress` along the stretch, the `speed`, and for both hands `L` and `R`:

- `angle` on the rim from its top, positive ahead, `lift` off the rim and `out` to the side
- `contact`, `grip` from 0 to 1, `phase`, and the `point` in the frame of the chair

A gripping hand turns exactly with its wheel, and the wheel gains speed only under a gripping hand. Every stretch starts and ends with both hands on top of a stopped rim, so stretches follow each other without a jump. `{ hold: true }` moves one hand after the other while the chair stands, so that it cannot roll away on a slope. `planPropel` does so there. `{ reverse: true }` drives the stretch backwards. `seed` makes every stroke a little different. `limits: { back, front }` says how far behind and ahead of the top the hands reach. `PUSH_DEFAULTS` lists the other options.

## How it works

1. **Reach.** The contact on the rim starts as far back, and ends as far ahead, as the arms of this figure allow. With short arms the trunk stays further ahead, up to 18° from upright.
2. **Strokes.** Each push speeds the wheels up smoothly, and the chair loses speed in between: about 15 % on the level and half of it on a ramp of 5°. After about 30 strokes up a slope, 20 to 30 seconds, the rider rests for 2 to 3.5 seconds with the hands holding the rims. The number of strokes and the last glide are solved so that the chair stops where the route ends. In a turn on the spot one hand pushes while the other pulls, grip after grip, and the chair hardly rolls on in between.
3. **Force.** The mass, the rolling resistance and the slope give the force that the hands supply. The trunk leans forward against it, and much further on a ramp. When starting uphill from rest, the lean builds over 0.9 seconds from the first reach. The trunk dips with every push, from just before the hands take hold, and comes up while they go back. The hips lead and the chest follows a little later. It is upright before a corner, where the shoulders turn ahead of the chair, and the hands go straight to where the next stretch begins. The neck brings the gaze up again as far as it bends, and the head nods with the strokes.
4. **Hands.** The rim lies across the palm. Both wrists are solved onto it during contact. The hands swing farther out as they pass the tyres on the way back. The elbows point back and out, far enough for the forearms to pass the armrests.
5. **Casters.** They run along with the frame and swing round to trail.

Planning takes 20 to 150 ms and a frame about 0.7 ms.

### Compared with measurements

The two base bodies, against people who use a wheelchair every day:

| | Model | Measured |
|---|---|---|
| Strokes per second, level | 1.06 and 0.88 | about 1 (Boninger 2002) |
| Contact ends ahead of the top, level | 30° and 46° | 46 ± 9° (Gagnon 2014) |
| Contact ends ahead of the top, 4.8° ramp | 46° and 44° | 58 ± 12° (Gagnon 2014) |
| Hands off the rim, 4.8° ramp | 0.29 s and 0.28 s | 0.22 ± 0.08 s (Gagnon 2014) |
| Peak force in each hand, 4.8° ramp | 103 N and 96 N | 138 N on 5° (Nagy 2012) |
| Trunk lean from upright, level | 11–19° for both | 13–19° (Gagnon 2015) |
| Trunk lean, 4.8° ramp | 30–45° and 30–43° | 28–46° (Gagnon 2015) |
| Trunk lean, 7.1° ramp | 38–59° and 38–57° | 39–61° (Gagnon 2015) |

Model cadence is averaged across the run. The other model values are means over steady strokes. The first of two belongs to the female base and the second to the male one. A range of the lean runs from its least to its most within a stroke, from table 4 of [Gagnon et al. 2015](https://doi.org/10.1155/2015/636319). Gagnon 2014 and Nagy 2012 are quoted from the [SCIRE review](https://scireproject.com/wp-content/uploads/2024/01/Table-3.-Kinetics-and-Kinematics-of-Wheelchair-Propulsion-on-Non-Level-Surfaces.pdf).

Other sources: hands touch the rim a little before and after the push itself ([Kwarciak et al. 2009](https://doi.org/10.1016/j.apmr.2008.07.013)); the first strokes from rest differ from the steady ones ([Koontz et al. 2009](https://doi.org/10.1016/j.apmr.2009.05.022)); the position of the axle sets the contact ([Boninger et al. 2000](https://doi.org/10.1016/s0003-9993(00)90043-1)); training brings longer and slower strokes ([Rice et al. 2014](https://doi.org/10.1016/j.apmr.2013.06.028)). The height of the loops, the braking contact and the rhythm of the trunk are modelled.
