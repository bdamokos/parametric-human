# Lying down

`planLying` lays a figure on a bed, a floor or a raised backrest. The mattress and pillow give way under the figure's own skin and clothes. A resting hand can come to rest on its heel or side, with the fingers loosely curled.

```js
import { planLying } from 'parametric-human/solvers';

const night = planLying(human, { way: 'lateral', side: 'left', surface: .5, seed: 3 });
human.setPose(night.evaluate(12.5).pose); // any second, in any order
const { x, z } = night.pillow;
const height = night.pressed(x, z); // world height at the pillow centre
```

| Option | Meaning |
| --- | --- |
| `way` | `'supine'` (on the back, default), `'prone'` (on the front), `'lateral'` (on a side), `'curled'`, `'recovery'` (the first-aid position) or `'reclined'` |
| `side` | `'left'` (default) or `'right'`: the side someone lies on. For `prone`, the side the face looks to. |
| `seed` | Every seed lies a little differently and picks what the arms do |
| `surface` | Height of the mattress in metres, default 0 |
| `softness` | Metres that the mattress gives under the pelvis, 0 to 0.12, default 0.05. Lighter parts sink less. 0 is a floor. |
| `pillow` | `{ height, length, width }` in metres or `false`. On a side, a pillow without a `height` gets the one that keeps the neck straight. `recovery` has no pillow unless you give one. |
| `backrest` | `{ angle }` for `reclined`: 15 to 70 degrees from the horizontal, default 45 |
| `knees` | `true` for `supine` and `reclined`: knees up, soles on the mattress |
| `arms` | One of the arms below, instead of the seed's choice |
| `eyesClosed` | Default `true` |
| `root` | `{ x, z, yaw }` of the hips. Without a yaw (radians) the head points to −Z. |

| Way | `arms` |
| --- | --- |
| `supine` | `sides`, `belly`, `one_belly`, `one_up` (a hand beside the pillow), `up` |
| `prone` | `up`, `one_up`, `down` |
| `lateral` | `front` (lower hand near the chin or pillow, upper hand on the mattress in front of the torso), `along` (on the thigh) |
| `curled` | `front` |
| `recovery` | `raised` |
| `reclined` | `lap`, `one_lap`, `sides` |

## The result

| Field | Meaning |
| --- | --- |
| `pose` | [Pose entry](../CONTRACT.md#pose-entries) with its absolute place, to store and replay |
| `evaluate(t)` | `{ pose, breath }` at a second. Pass `breath` to [`createTissueMotion`](life.md), which moves chest and belly. Hands on the belly ride along. |
| `mattress(x, z)` | World height of the mattress or backrest, including the indentation under the body |
| `pressed(x, z)` | World height including the pillow, with rounded edges and a depression under the head |
| `pillow` | `{ x, z, yaw, angle, height, length, width }` of the untouched pillow, or `false` |
| `backrest` | `{ angle, x, z }`: where it starts to rise, or `false` |
| `support` | Metres between each part of the body and the untouched bed, negative where it sinks in |

Planning takes some seconds and leaves the figure lying. Plan again after a change of clothes.

## Sources

- Side lying is the most common way for adults to sleep: Skarpsno, Mork, Nilsen and Holtermann, “Sleep positions and nocturnal body movements based on free-living accelerometer recordings”, *Nature and Science of Sleep* 9, 2017, 267–275.
- The recovery pose is the variant with the lower arm raised: the head lies on that arm and stays in line with the back, the upper hand rests on the mat, the upper knee is drawn forward and the head tilts back slightly to keep the airway open. B. D. Gunn et al., “How should an unconscious person with a suspected neck injury be positioned?”, *Prehospital and Disaster Medicine* 10 (1995), 239–244.
- Joint angles, the share by which each part sinks, how much a pillow gives and how often each way with the arms occurs are choices, checked by eye.
