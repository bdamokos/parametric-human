# Yawns, coughs and other gestures of the body

`planGesture` lays a yawn, a cough, a sneeze, a stretch or rubbed eyes over any pose of an adult, standing or seated.

```js
import { planGesture } from 'parametric-human/solvers/gestures-physio';

const yawn = planGesture(human, { kind: 'yawn', hand: 'right', pose: { surfaceY: 0 } });
human.setPose(yawn.pose(2.4)); // any second, in any order
```

| Option | Meaning |
| --- | --- |
| `kind` | One of `PHYSIO_GESTURES`: `yawn`, `cough`, `sneeze`, `stretch`, `rub_eyes` |
| `hand` | `'right'` (default) or `'left'`: the hand or arm that covers the mouth or rubs. `'both'` for the eyes. A stretch reaches higher on that side. |
| `cover` | What comes before the mouth: `'hand'` (default for a yawn and a cough), `'elbow'` (default for a sneeze) or `false` |
| `start` | Second at which it begins, default 0 |
| `intensity` | How far the body goes, 0.3 to 1.2, default 1. A strong cough has more bursts. |
| `seed` | One person’s timing and tilt |
| `pose` | The [pose entry](../CONTRACT.md#pose-entries) underneath, or a function of time. Default: the one on show |

The result has `duration`, `events` (named moments in seconds) and `pose(t)`. Before the start and after `duration` the pose is the one underneath. With a hand at the face it also has `reached`, which is `false` when the arm does not get there. Plan again after a change of clothes.

The gestures are for adults. `planGesture` throws a `RangeError` for a child, a teenager or a baby, and their `setPose` refuses a pose that was planned for an adult, before anything on them moves.

## What happens

| Kind | Course | Events |
| --- | --- | --- |
| `yawn` | About 6 s. A long breath in, head back 13°, eyes narrowing and then shut, a second at the widest, a quicker breath out, lips pressed, a blink. With hand cover, the palm arrives before the jaw opens and stays over the opening until the lips close. | `inhale`, `peak`, `exhale`, `closed` |
| `cough` | A short breath in, the throat shut for a tenth of a second, one to three jerks of trunk and head, each weaker, into a loose fist | `inhale`, `burst`, `last` |
| `sneeze` | Two breaths that take the head back and wrinkle the nose, a moment of stillness, then trunk 20° and head 25° forward within a sixth of a second, eyes shut, the face turned into the sleeve at the bend of the elbow | `inhale`, `second`, `burst`, `relief` |
| `stretch` | Loose fists rise beside the head, the elbows open, the trunk bends back 7° and to one side, a hold with a slight tremble, then the arms drop | `rise`, `peak`, `release`, `dropped` |
| `rub_eyes` | The bent index finger circles on the shut lids, head bowed | `contact`, `release`, `open` |

A covered cough centres a loose fist over the lips. The rubbing finger follows the inner half of the closed eyelid. Hands go to the face with [`createTouch`](touch.md), so planning takes as long as one touch. An elbow and a stretch take about a second or less.

## Sources

- Length and course of a yawn: R. R. Provine, “Yawning as a stereotyped action pattern and releasing stimulus”, *Ethology* 72 (1986), 109–122.
- Phases of a cough (breath in, compression, expulsion): F. D. McCool, “Global physiology and pathophysiology of cough”, *Chest* 129 (2006), 48S–53S.
- Phases of a sneeze: M. Songu and C. Cingi, “Sneeze reflex: facts and fiction”, *Therapeutic Advances in Respiratory Disease* 3 (2009), 131–141.
- Stretching on waking: L. F. Bertolucci, “Pandiculation: nature’s way of maintaining the functional integrity of the myofascial system?”, *Journal of Bodywork and Movement Therapies* 15 (2011), 268–280.

The angles of head, trunk and arms and the timing within a phase are choices, set by eye.
