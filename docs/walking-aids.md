# Walking with a stick, crutches or a walker

A person walks with something in the hands that takes part of the weight: a walking stick, forearm or axillary crutches, or a pickup walker. The aid is set to the height of its user, stands where a real one stands, and stays there until it is lifted. Feet, trunk, shoulders and hands follow. Everything is a function of time, so you can seek to any frame.

```js
import { fitAid, planAided, evaluateAided } from 'parametric-human/solvers';
import { createAid } from 'parametric-human/props/aids';

const plan = planAided({ human, aid: 'forearm-crutch', pattern: 'three-point', weaker: { side: 'left' }, route: [[0, 0], [0, 5]] });
const crutches = { left: createAid(plan.aid, { side: 'left' }), right: createAid(plan.aid, { side: 'right' }) };
scene.add(crutches.left, crutches.right);

function draw(seconds) {
  const { aids } = evaluateAided(human, plan, seconds);
  for (const side in aids) {
    crutches[side].position.copy(aids[side].position);
    crutches[side].quaternion.copy(aids[side].quaternion);
  }
}
```

Lengths are in metres, forces in newtons, times in seconds and angles in radians.

## Aids and gaits

| `aid` | `pattern`, the usual one first |
|---|---|
| `'stick'` | `'with-weaker-leg'` |
| `'forearm-crutch'`, or `'crutches'` | `'two-point'`, `'four-point'`, `'three-point'`, `'swing-to'`, `'swing-through'` |
| `'axillary-crutch'` | `'three-point'`, `'swing-to'`, `'swing-through'`, `'two-point'`, `'four-point'` |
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
- `aid`: a name, the result of `fitAid`, or [your own record](#describe-another-aid).
- `pattern`: one from the table above.
- `weaker`: `{ side, strength }`, with `strength` as a share of the other leg. The default is the left leg at 0.6.
- `bearing`: the share of its normal load that the weaker leg takes in a three-point gait, 0.3 by default. 0 keeps the foot off the floor.
- `hand`: the hand that holds a single stick. The default is the side of the stronger leg.
- `route`: points on the floor as `[x, z]`. Corners are rounded to `turnRadius`, 0.7 m by default.
- `pace`: 1 is the usual speed of the gait.
- `ground`: a height function `(x, z) => y`, such as `groundSlope({ pitch: 5 })` from the same entry. Soles and tips lie on it. On a ramp crutch and walker steps get shorter and the trunk leans with the slope.
- `person`: `{ mass, strength }`.

`evaluateAided` poses the figure and returns:

- `aids`: `left` and `right`, or `frame` for a walker, each with `position`, `quaternion` and `planted`
- `hands` with elbow and wrist angles, and `feet`
- `force`: how much of the weight each hand carries
- `lean` of the trunk

## Set the height

`fitAid(human, 'stick')` measures the person and returns the aid with the right `support.length`, the height of the grip above its tip. The elbow then bends by about 27° when the person stands still. In [Reisman et al. 1985](https://doi.org/10.1093/ptj/65.5.601) a handle that bends the elbow further than 30° doubled the effort of the elbow. The grip comes to lie about 5 cm below the wrist crease of a straight hanging arm: the wrist is higher than the grip that it holds.

- `elbow`: another angle in degrees
- `length`: a height of your own
- `offset`: metres too long, or too short when negative. A grip that is too low makes the person stoop, with one stick to its side as well. One that is too high pushes the shoulders up and bends the elbows.

`support.crease` says how far the grip is above the wrist crease, and `support.bend` how far the elbow bends.

## Models

`createAid(aid, { side, quality, colors })` builds a light model at the fitted size: a wooden stick, a forearm crutch with an open cuff, an axillary crutch with its pad, or an aluminium walker. `quality` is `'film'`, `'high'` or `'low'`, with up to 7,300, 4,000 and 1,700 triangles. The geometry is CC0. The materials are named `Thing_wood`, `Thing_grip`, `Thing_metal` and so on.

A model of your own works too. Put its origin at the tip on the floor, +Y up through the middle of the grip and +Z forwards. A walker has its origin on the floor below the middle of its grips.

## Describe another aid

An aid is a plain object that fits in a JSON file, in metres and kilograms. Start from one of `walkingAids`:

```js
import { walkingAids } from 'parametric-human/props/aids';

const folding = { ...walkingAids.stick, id: 'folding-stick', label: 'Folding stick', mass: .28, model: 'stick',
  support: { ...walkingAids.stick.support, elbow: 22 } };
const plan = planAided({ human, aid: folding, route: [[0, 0], [0, 5]] });
```

- `schema` is the number of the format: 1.
- `id`, `label`, `mass`, `com` (centre of mass) and `size` (width, height, depth) describe the thing itself.
- `feet`: the radius `r` of the rubber tips, and `at`, where they stand.
- `support`: what it takes to lean on it.
  - `hands`: 1 for an aid per hand, 2 for a frame between both. `grip` has the `radius` and `length` of the handle, and `x` of the left one of a frame.
  - `elbow`: the bend that `fitAid` aims for, in degrees.
  - `beside`: where the tip rests, `out` from below the shoulder and `ahead` of the ankles.
  - `cuff` and `pad`: what a crutch holds the forearm or the armpit with.
  - `patterns`: the gaits it is used for.
- `model`: the light model to build, when it differs from `id`.
- `extensions`: anything of your own, by owner. It stays on the fitted aid and on the plan.

For many people with aids at once, see [Fill a street](pushing.md#fill-a-street).

## How it works

1. **Rhythm.** The stick and the two-point gait go along with the [walk](solvers.md): the tip lands and leaves with the foot on the other side. In the other gaits a timetable moves one support after the other.
2. **Body.** The hips travel over the supports that carry the weight at that moment and sink as far as the legs and arms need. The trunk goes down to the hands when a tip is far ahead.
3. **Aid.** Its tip is on the floor and its length is fixed. A cuff makes the crutch one lever with the forearm. The pad of an axillary crutch stays below the armpit. A stick leans freely, and the hand goes along with the tip part of the way.
4. **Hands.** The palm lies on the grip in every frame and the shoulders come up a little under the load.

Planning takes 30 to 300 ms and a frame 0.3 to 0.6 ms. With one stick a frame takes 3 ms, because the free arm keeps clear of the clothes.

### Compared with measurements

The two base bodies in the middle of an 8 m walk:

| | Speed | Load on one hand | Elbow with the tip on the floor |
|---|---|---|---|
| Stick | 0.96–0.99 m/s | 10 % of the weight | 18–36° |
| Two-point | 0.83–0.85 m/s | 22 % | 18–37° |
| Four-point | 0.32–0.34 m/s | 42 % | 23–38° |
| Three-point | 0.47–0.51 m/s | 44 % | 15–32° |
| Swing-to | 0.35–0.38 m/s | 50 % | 19–40° |
| Swing-through | 0.73–0.81 m/s | 50 % | 17–34° |
| Walker | 0.17–0.18 m/s | 45 % | 28–44° |

- People with a painful knee put 7.2 ± 2.5 % of their weight on a stick, and a quarter more after ten minutes of training ([Hart et al. 2019](https://doi.org/10.1016/j.gaitpost.2018.09.021)).
- The usual advice is an elbow bent by 30 ± 10° ([Camara et al. 2017](https://doi.org/10.1002/pri.1641)).
- With part of the weight on the weaker leg the body shifts towards the stronger one ([Li et al. 2001](https://doi.org/10.1053/apmr.2001.16347)), as it does here.
- Four-point walking is slow, with long periods of load on the crutches ([Crosbie and Nicol 1990](https://doi.org/10.1038/sc.1990.48)).

The timetables, the arcs of the tips and the sway of the trunk are modelled. The loads follow from which supports are on the floor.
