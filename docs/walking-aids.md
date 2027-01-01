# Walking with a stick, crutches or a walker

A person walks with something in the hands that takes part of the weight: a walking stick, forearm or axillary crutches, or a pickup walker. The aid is set to the height of its user, stands where a real one stands, and stays there until it is lifted. Feet, trunk, shoulders and hands follow. Everything is a function of time, so you can seek to any frame.

```js
import { fitAid, planAided, evaluateAided } from 'parametric-human/solvers';
import { createAid, moveAid } from 'parametric-human/props/aids';

const plan = planAided({ human, aid: 'crutches', pattern: 'three-point', weaker: { side: 'left' }, route: [[0, 0], [0, 5]] });
const crutches = { left: createAid(plan.aid, { side: 'left' }), right: createAid(plan.aid, { side: 'right' }) };
scene.add(crutches.left, crutches.right);

function draw(seconds) {
  const { aids } = evaluateAided(human, plan, seconds);
  for (const side in aids) moveAid(crutches[side], aids[side]);
}
```

Lengths are in metres, forces in newtons, times in seconds and angles in radians.

## Aids and gaits

| `aid` | `pattern`, the usual one first |
|---|---|
| `'stick'` | `'with-weaker-leg'` |
| `'crutches'`, on the forearm | `'two-point'`, `'four-point'`, `'three-point'`, `'swing-to'`, `'swing-through'` |
| `'axillary_crutches'` | `'three-point'`, `'swing-to'`, `'swing-through'`, `'two-point'`, `'four-point'` |
| `'walker'` | `'step-to'` |

| `pattern` | What moves together | For whom |
|---|---|---|
| `'with-weaker-leg'` | the stick and the leg on the other side | a leg that needs a little help |
| `'two-point'` | each crutch and the opposite leg | both legs carry, with help |
| `'four-point'` | one at a time: crutch, opposite foot, other crutch, other foot | the steadiest, with three points on the floor |
| `'three-point'` | both crutches and the weaker leg, then the stronger leg | a leg that may carry part of the weight |
| `'swing-to'` | both crutches, then the stronger leg up to them | a leg that stays off the floor |
| `'swing-through'` | both crutches, then the stronger leg past them | the same, faster |
| `'step-to'` | the walker, the weaker leg, the stronger leg | |

For a rollator, which rolls along, use [`planPush`](pushing.md).

## Plan a walk

`planAided` options:

- `human`: the assembled figure.
- `aid`: a name, the result of `fitAid`, or [your own record](aids.md#describe-your-own).
- `pattern`: one from the table above.
- `weaker`: `{ side, strength }`, with `strength` as a share of the other leg. The default is the left leg at 0.6.
- `bearing`: the share of its normal load that the weaker leg takes, from 0 to 1, in the gaits that move one support after the other. The arms take the rest. The default is 0.3 in a three-point gait and `weaker.strength` in the others. At 1 the arms only help to balance, and 0 keeps the foot off the floor.
- `hand`: the hand that holds a single stick. The default is the side of the stronger leg. On stairs with crutches it leaves one crutch in this hand and the other hand free for a rail.
- `route`: points on the floor as `[x, z]`. Corners are rounded to `turnRadius`, 0.7 m by default.
- `pace`: 1 is the usual speed of the gait.
- `ground`: a height function `(x, z) => y`, such as `groundSlope({ pitch: 5 })` from the same entry. Soles and tips lie on it, on a slope across the way as well. On a ramp crutch and walker steps get shorter and the trunk leans with the slope. A stick and crutches also take [stairs and kerbs](#stairs). With a walker they are an error.
- `person`: `{ mass, strength }`.

`evaluateAided` poses the figure and returns:

- `aids`: `left` and `right`, or `frame` for a walker, each with `position`, `quaternion` and `planted`
- `hands` with elbow and wrist angles, and `feet`
- `force`: how much of the weight each hand carries, and `load`: how much each foot carries
- `lean` of the trunk
- `rail`: what the other hand has to carry on the rail, on stairs with one crutch

## Stairs

Give `planAided` a `ground` with steps, such as `groundStairs({ rise: .17, run: .29, count: 5, start: 1 })`. The person takes one step at a time, and both feet come on to every step:

| | First | Then |
|---|---|---|
| Up | the stronger leg | the weaker leg, with the stick or the crutches |
| Down | the stick or the crutches, and the weaker leg right after | the stronger leg |

This is what patients are taught: "up with the good, down with the bad" ([MedlinePlus](https://medlineplus.gov/ency/patientinstructions/000343.htm) and [American Family Physician](https://www.aafp.org/afp/2011/0815/p412) for a stick, [UW Medicine](https://healthonline.washington.edu/sites/default/files/record_pdfs/How-Use-Crutches.pdf) and [NHS Fife](https://www.nhsfife.org/media/g6u4slpa/using_elbow_crutches_v7.pdf) for crutches). Some of them bring the crutches up after the weaker leg and not with it. The tips stand clear of the edges and the shafts clear of the next step.

A stick is in the hand on the side of the stronger leg. Crutches of both kinds go up and down in the three-point gait, one in each hand, and `bearing` says how much the weaker leg takes. At 0 its foot stays off the steps: it hangs behind on the way up and is held out in front on the way down.

```js
import { groundStairs, planAided } from 'parametric-human/solvers';

const ground = groundStairs({ rise: .17, run: .29, count: 5, start: 1 }), route = [[0, 0], [0, 3.2]];
const pair = planAided({ human, aid: 'crutches', weaker: { side: 'left' }, bearing: 0, route, ground });
const withRail = planAided({ human, aid: 'crutches', weaker: { side: 'left' }, hand: 'left', route, ground });
```

For a rail in the free hand, call [`planHandrail`](walking.md#a-hand-on-the-rail) with `route: plan.walk` and `body: t => evaluateAided(human, plan, t)`, and `evaluateHandrail` after `evaluateAided`. The second crutch, which people carry in the hand with the first one, is not in the result.

A pickup walker stands on level ground or a ramp only, and `planAided` refuses steps with it. Take the stairs with a stick or crutches.

## Set the height

`fitAid(human, 'stick')` measures the person and returns the aid with the right `support.length`, the height of the grip above its tip. The elbow then bends by about 30° when the person stands still. In [Reisman et al. 1985](https://doi.org/10.1093/ptj/65.5.601) a handle that bends the elbow further than 30° doubled the effort of the elbow. The grip comes to lie about 5 cm below the wrist crease of a straight hanging arm: the wrist is higher than the grip that it holds.

- `elbow`: another angle in degrees
- `length`: a height of your own
- `offset`: metres too long, or too short when negative. A grip that is too low makes the person stoop, with one stick to its side as well. One that is too high pushes the shoulders up and bends the elbows.

A crutch also stands wide enough to pass hips and clothes: `fitAid` measures how far the dressed figure comes out to the side, and how thick the sleeve in the cuff is. Fit again after a change of clothes or build.

`support.crease` says how far the grip is above the wrist crease, and `support.bend` how far the elbow bends.

## Models

[`createAid`](aids.md#models) builds a light model at the fitted size: a wooden stick, a forearm crutch with an open cuff, an axillary crutch with its pad, or an aluminium walker. At the [levels](levels.md) `'preview'`, `'live'` and `'crowd'` it has up to 7,300, 4,000 and 1,700 triangles.

A model of your own works too. Put its origin at the tip on the floor, +Y up through the middle of the grip and +Z forwards. A walker has its origin on the floor below the middle of its grips.

For many people with aids at once, see [Fill a street](pushing.md#fill-a-street).

## How it works

1. **Rhythm.** The stick and the two-point gait go along with the [walk](solvers.md): the tip lands and leaves with the foot on the other side. In the other gaits a timetable moves one support after the other.
2. **Body.** The hips travel over the supports that carry the weight at that moment and sink as far as the legs and arms need. The trunk goes down to the hands when a tip is far ahead. With both hands on crutches or a walker the shoulders turn 5 to 7° against the hips within a stride, or 3° with a walker, instead of 16 to 17°. In the four-point gait three of the four supports stand on the floor at any moment, in corners and on slopes too.
3. **Aid.** Each tip gets a place where the arm reaches it for as long as it stands there, beside the shoes and on the floor as it is at that spot. In a corner and on a slope across the way that is not the usual place, and the trunk bows a little to the hand that has farther to go. The length of the aid is fixed. A cuff makes the crutch one lever with the forearm. The pad of an axillary crutch stays below the armpit. A stick leans freely, and the hand goes along with the tip part of the way.
4. **Hands.** The palm lies on the grip in every frame and the shoulders come up a little under the load.

Planning takes 30 to 300 ms and a frame 0.3 to 0.6 ms. With one stick a frame takes 3 ms, because the free arm keeps clear of the clothes.

### Compared with measurements

The two base bodies in the middle of an 8 m walk:

| | Speed | Load on one hand | Elbow with the tip on the floor |
|---|---|---|---|
| Stick | 0.96–0.97 m/s | 10 % of the weight | 20–41° |
| Two-point | 0.82–0.84 m/s | 22 % | 21–40° |
| Four-point | 0.29–0.30 m/s | 37 % | 31–48° |
| Three-point | 0.46–0.50 m/s | 35 % | 23–42° |
| Swing-to | 0.36 m/s | 50 % | 25–53° |
| Swing-through | 0.73–0.80 m/s | 50 % | 25–49° |
| Walker | 0.17–0.19 m/s | 20 % | 29–54° |

- People with a painful knee put 7.2 ± 2.5 % of their weight on a stick, and a quarter more after ten minutes of training ([Hart et al. 2019](https://doi.org/10.1016/j.gaitpost.2018.09.021)).
- The usual advice is an elbow bent by 30 ± 10° ([Camara et al. 2017](https://doi.org/10.1002/pri.1641)).
- With part of the weight on the weaker leg the body shifts towards the stronger one ([Li et al. 2001](https://doi.org/10.1053/apmr.2001.16347)), as it does here.
- Holding on to something with both hands stills the trunk. Walking with forearm crutches the pelvis turned 5.7 ± 4.2° and with a walker 4.6 ± 2.9° ([measurements](https://pmc.ncbi.nlm.nih.gov/articles/PMC8015543/)). Here it turns 3 to 5° and 2°.
- Four-point walking is slow, with long periods of load on the crutches ([Crosbie and Nicol 1990](https://doi.org/10.1038/sc.1990.48)).

The timetables, the arcs of the tips and the sway of the trunk are modelled. The loads follow from which supports are on the floor.
