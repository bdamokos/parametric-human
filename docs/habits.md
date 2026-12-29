# Habits of the hands

`planHabit` gives a figure one of the small things that hands do without thinking: a look at the wristwatch, glasses off and on, an earbud in, out or pressed home, hair tucked behind an ear. It works with what the figure wears and runs over any pose, standing or seated, still or moving.

```js
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { planHabit } from 'parametric-human/solvers/habits';

const human = assembleHuman(await loadHuman('build/female_base.glb'), { hair: 'chignon', wardrobe: ['breton', 'jeans'], accessories: ['round_wire'] });
const habit = planHabit(human, { habit: 'glasses_off', hand: 'right', start: 1 });

habit.show(2.4); // any second, in any order
```

A plan measures the figure once and takes some seconds. After that it is a pure function of time.

| Result | Meaning |
| --- | --- |
| `show(t)` | Poses the figure at a second and puts the glasses or the earbud where they belong then, on the head or in the hand |
| `pose(t, entry)` | The [pose entry](../CONTRACT.md#pose-entries) alone, over `entry` or the pose the plan was made with. Without `show`, the figure keeps wearing what it holds. |
| `duration` | Seconds from zero until all is done |
| `tracks` | As in [touch](touch.md#a-touch): `start`, `contact`, `release`, `end` and `reached` |

The third argument takes `{ pose }`, the pose underneath, as a pose entry or a function of time. Without it the figure stands as it is. Plan again after a change of clothes, hair or accessories.

## The habits

| `habit` | What happens | Needs |
| --- | --- | --- |
| `watch` | The forearm comes up before the chest with the elbow a little out. The dial turns to the eyes with twelve o’clock on top, the cuff stays clear of it, the head bows and the eyes read the time. | A wristwatch. The hand is the one that wears it. |
| `glasses_off` | Thumb and index finger take the temple behind its hinge, slide the glasses forward until the ends are clear of the ears, the temples giving outwards a little, and hold them before the chest. The lids half close as the frame goes past. | Glasses, not on a chain |
| `glasses_on` | The same way back, from before the chest to the nose | Glasses |
| `glasses_push` | One finger pushes the bridge up the nose | Glasses |
| `earbud_out`, `earbud_in` | Thumb and index finger take the bud by its stem or rim, out of the ear with a small turn, and keep it before the chest. In is the same way back. | An earbud in the ear on the side of the hand |
| `earbud_adjust` | The bud is pressed in and turned to and fro where it sits | The same |
| `hair_tuck` | Index and middle finger take the front edge of the hair at the temple, lead it over the ear and lay it down behind. The hair stays there and shows the ear. | Loose hair beside the ear, such as `long_straight` or `lob` |

A figure without what a habit needs gets a `RangeError` that says so. `HABITS` lists the names.

## Options

| Option | Meaning |
| --- | --- |
| `hand` | `'right'` (default) or `'left'`. For the watch it is found from the wrist. |
| `start` | Seconds before the hand sets out, default 0 |
| `reach` | Seconds to get there, about 0.8 |
| `hold` | Seconds at the watch, on the ear, or with the glasses or the bud in hand. For `glasses_off`, `glasses_on`, `earbud_out` and `earbud_in` the default is `true`: off ends with the thing held before the chest, on begins with it there. With a number the arm also comes up from below before, or goes down after, and keeps what it holds. |
| `leave` | Seconds for the arm to go back, about 0.8 |
| `keep` | Only for `hair_tuck`: seconds that the hair stays behind the ear before it falls forward again. Without it the hair stays. |

## One after the other

Every plan starts from what the figure wears, wherever the last `show` left it. To take glasses off, talk, and put them on again, make both plans and show the one whose time it is:

```js
const off = planHabit(human, { habit: 'glasses_off' }), on = planHabit(human, { habit: 'glasses_on', start: 6 });
const show = t => (t < 6 ? off : on).show(t);
```

The last `show` decides: what its habit does not hold is worn.
