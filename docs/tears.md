# Crying

The `crying` plugin fills the eyes with tears, lets them run down the cheeks and reddens the lids, the nose and the eyes. It works on adult figures of both families.

```js
import { assembleHuman } from 'parametric-human';
import { crying } from 'parametric-human/tears';
import { planFacialExpression, sampleFacialExpression } from 'parametric-human/solvers/facial-expression';

const human = assembleHuman(base, { hair: { id: 'short' } }, { plugins: [crying()] });
const { expressions } = sampleFacialExpression(planFacialExpression('holding_back_tears'), 2);
// Brows up on the inside, tight lids and a tense chin, with the mouth pulled wide and down.
const morphs = { ...expressions, expr_inner_brow_raise: 1, expr_chin_frown: 1, expr_lip_stretch: .55, expr_lower_lip_depress: .4 };

human.setPose({ morphs, tears: { level: .3 } });          // wet, red eyes
human.setPose({ morphs, tears: { level: 1, time: 2.4 } }); // tears run down both cheeks
```

## The `tears` entry of a pose

| Field | Meaning | Left out |
| --- | --- | --- |
| `level` | How hard the person cries, from 0 to 1 | 0 |
| `pool` | Tears standing on the lower lid | rises first with `level`, full at .6 |
| `redness` | Blood in the lids, the nose, the cheeks and the white of the eyes | rises with `level`, full at .75 |
| `tracks` | Tears on the cheeks | starts at a level of about .4 |
| `time` | Seconds, which move the drops | 0 |

Set a part by itself for another moment of the story: `{ level: 0, redness: .7 }` is a face that has just stopped crying, and `{ level: .6, tracks: 0 }` one that holds the tears back.

Full eyes mirror a lamp as one soft pane of a window, as they do with `eyeConditions()`.

The entry alone decides what shows, so a timeline can jump to any second. Raise `time` with each frame to let the drops slide, stick and slide on. `crying({ seed })` changes the way they take over the skin and which eye runs over first.

`holding_back_tears`, `quiet_melancholy` and `bittersweet` in [facial expressions](facial-expression.md) suit a crying face.

## How it works

The tears run where water would: from the inner corner and the outer half of each lower lid down the steepest slope of this person's own face, and along the fold beside the mouth. No two are alike: one runs down a cheek, a shorter one down the other, and two are only a glint under the lid. Each is a thin film, from a hair to 2 mm wide, that breaks up in places. Only a drop has thickness: it gathers at the lid, hangs there and runs, and leaves the film behind it. Wet lashes stick together in fine points of two to five, with dry ones between. Water is clear, so the film shows by its glitter, most on the two that run far, where a lamp or a window in the environment map falls on it; in even light it stays quiet.

Under more melanin the redness turns to a slightly deeper brown, and shows mostly in the eyes and along the rims of the lids.

Tracks are drawn on the detailed skin (`setLOD(0)`, levels from `live`). Files written by the exporters hold the full eyes, not the tracks.
