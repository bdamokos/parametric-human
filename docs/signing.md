# Finger-spelling and signs

`createSigner` spells words with the hands of a figure, and signs that you describe. A pack holds data only: which part of one hand meets which part of the other or of the body, how the hands are shaped and which way they face. The signer solves each contact on the figure it is given, so the fingertips meet on every build, in every sleeve.

```js
import { assembleHuman } from 'parametric-human';
import { createSigner } from 'parametric-human/solvers';
import bsl from 'parametric-human/signs/bsl';

const human = assembleHuman(bases.female, { wardrobe: ['oxford_shirt', 'chinos'] });
const signer = createSigner(human, bsl);
const word = signer.spell('hi', { rate: 2.4 });

human.setPose(word.pose(1.5)); // any second, in any order
```

## Packs

| Import | Language | Holds | Licence |
| --- | --- | --- | --- |
| `signs/bsl` | British Sign Language | Two-handed alphabet, A to Z | CC0 |
| `signs/dgs` | German Sign Language | One-handed alphabet with Ä, Ö, Ü, ß, CH and SCH | CC0 |
| `signs/lsf` | French Sign Language | One-handed alphabet, A to Z | CC0 |

No deaf signer has reviewed these alphabets yet. They follow the published charts under [Sources](#sources), so have a signer look at the result before you publish it. Every pack names its `sources`, and `reviewed` is the person or body that checked it, or `null` as in all three.

Nothing in the kit loads a pack by itself.

## Spell

`signer.spell(text, options)` returns a plan with `pose(t, entry)`, `duration` and `stations`, one for each letter with its `label`, `start` and `end` in seconds. The lips say each word while the hand spells it, in full and a little more clearly than in [speech](speech.md).

| Option | Meaning |
| --- | --- |
| `rate` | Letters a second, up to 8 (2.4). Letters that move, such as H and J in BSL, take the time of their movement, and long ways and large changes of the fingers take longer than a beat |
| `holdShare` | Share of a beat that a letter stands still (0.32) |
| `gap` | Seconds between words (0.35) |
| `mouth` | What the lips say: `{ language }`, `{ ipa }` with one word for each spelled word, or `false`. By default English for BSL and French for LSF. The [spelling rules](speech.md#where-the-sounds-come-from) know no German, so DGS takes `{ ipa }` |
| `pose` | The pose underneath, or a function of time, for example [idle life](life.md) |
| `start`, `raise`, `lower` | Seconds before the hands come up, to bring them up and to lower them. By default at least 0.85, and longer for a long way |

Fluent signers of American Sign Language may spell 5 to 8 letters a second, as [Leannah and others (2022)](https://doi.org/10.1371/journal.pone.0272838) quote. The default of 2.4 is slower and easier to read. We found no measured speed for the three alphabets here.

While a letter or a sign is held, the arms sway by a millimetre or two and fingers and wrists drift by up to about a degree. Hands that touch sway as one, and fingers that rest on something keep still, so the contact holds. The drift follows from the time alone: the same second always gives the same pose. At the end the fingers let go of the last shape as the hands go down.

A second equal letter touches again in the British alphabet. In the German and the French one the hand slides a little to its own side. Accents that a pack does not list fall back to the plain letter. A character without a letter is an error.

`createSigner(human, pack, { dominant: 'left' })` signs left-handed. Everything is mirrored.

## Sign

Describe a sign by its handshape, its place and its movement. This one starts with the fingertips on the chin and brings the flat hand forward and down. The other lays the hand on the chest:

```js
const mine = {
  id: 'mine', name: 'My signs',
  shapes: { flat: { fingers: 'straight', spread: 'together', thumb: 'beside' } },
  signs: {
    chin: { time: .5, strong: { shape: 'flat', place: 'chin', patch: 'middle.tip', along: [-.45, .85, -.3], palm: [-.2, -.1, -1], turn: 16, path: [{ by: [.02, -.08, .14] }] } },
    chest: { time: .4, strong: { shape: 'flat', place: 'chest', patch: 'palm', along: [-.9, .3, 0], palm: [0, 0, -1], turn: 16 } },
  },
};
const plan = createSigner(human, mine).sign(['chin', { sign: 'chest', brows: 'raise', head: { pitch: 6 } }, { pause: .3 }, 'chin']);
```

`signer.sign(items, options)` signs in a row. An item is a name in `pack.signs`, or an object:

| Field | Meaning |
| --- | --- |
| `mouth` | The word on the lips as `{ ipa }` or `{ text, language }`, or `{ gesture }` with [expression targets](facial-expression.md) such as `{ expr_cheek_puff_l: 1 }` |
| `brows` | `'raise'` or `'furrow'`. They stay up from one sign to the next if both ask for it |
| `head` | `yaw`, `pitch` and `tilt` in degrees, added to the pose underneath |
| `eyes`, `gaze` | A direction in degrees or a point `[x, y, z]` to look at, as in a [pose](../CONTRACT.md#pose-entries) |

`rate` runs from slow to 3 times as fast. The order of signs is yours: the signer does not know the grammar of a language.

## Plan between frames

A word takes seconds to plan, because every touch and every way is solved on this figure. On a page that is already drawing, make the same plan in slices:

```js
const word = await signer.prepareSpelling('hi', { rate: 2.4 });
const answer = await createSigner(human, mine).prepareSigning(['chest']);
```

`budget` is the length of a slice in milliseconds (10). Most slices take as long as two or three frames of the figure, and the solution of a touch longer, so the page runs less smoothly meanwhile and the plan is ready about three times later than with `spell`. The figure keeps its pose and may be posed anew in every frame. `signal` takes an `AbortSignal`; the promise then rejects with its reason. Letters, signs and ways that a signer has solved once come at once the next time.

## Share the figure

`plan.pose(t, entry)` lays the signs over any pose. To let signs, moods, breathing and other movement share one figure, give them to a [channel mixer](life.md#share-the-figure-between-layers). `claimSigning` reserves the hands for the whole plan, and mouth, brows, head and eyes only while a sign needs them:

```js
import { claimSigning, createChannelMixer, createIdleLife } from 'parametric-human/solvers';

const mixer = createChannelMixer({ layers: { signs: { priority: 1 } } }), idle = createIdleLife();
const signs = claimSigning(mixer, word, { at: 2 }); // starts at second 2 of the scene

function frame(seconds) {
  human.setPose(idle.sample(seconds, { mixer, layers: { signs: signs.frame } }).pose);
}
```

`signs.release(seconds)` ends it early.

## Write a pack

A letter or a sign is `{ strong, weak, time }`, and may bring its own `mouth`, `brows`, `head`, `eyes` or `gaze`. There `yaw` and `tilt` are positive to the side of the dominant hand. `strong` is the dominant hand. A shortened mouthing or a mouth gesture that belongs to a sign goes into its `mouth` with a `source` next to it. A pack with `slide: [x, y, z]` shows double letters by that movement, in metres. `lift` keeps the dominant hand that many metres further off while it leaves the letter and the other hand turns over. A posture takes:

| Field | Meaning |
| --- | --- |
| `shape` | A name in the `shapes` of the pack |
| `place` | [A place to touch](touch.md#places) on the body, or on the other hand: `<digit>.<link>.<face>` or `palm@<along>,<across>` |
| `patch` | The part of this hand that meets it, in the same words |
| `space` | Instead of `place`: `[to the hand’s own side, up, forward]` in metres from the breastbone |
| `along`, `palm` | Where the fingers point and the palm faces, `[to the hand’s own side, up, forward]` |
| `turn` | Degrees that the hand may turn away from these to suit wrist and arm |
| `lie` | More parts of this hand that touch: `[{ patch, on, weight, slide }]`. Each settles on the skin under it, or with `on` at a place of its own on the other hand, as when two rings meet at both ends for a B |
| `shift` | Metres that the contact moves over the skin, `[to the hand’s own side, up]` |
| `by` | Metres that the hand stands off the contact, `[to the hand’s own side, up, forward]` |
| `path` | More postures to pass through. Each repeats only what changes. With `stop: true` the hand comes to rest there |

`shapes` describe a hand as signers do, close to [HamNoSys](https://www.sign-lang.uni-hamburg.de/dgs-korpus/hamnosys-97.html): `fingers` and each finger take a bend (`straight`, `lean`, `bent`, `round`, `ring`, `hooked`, `double_bent`, `closed`), `spread` is `together`, `natural` or `apart`, and `thumb` is `across`, `tucked`, `beside`, `out`, `up`, `forward`, `opposed` or `round`. `contacts` close a ring or a pinch. Crossed fingers say with `via` where they start from and with `squeeze` how far, in metres, they may press into each other at their roots.

The signer solves the shapes of your pack on the figure the first time it needs them.

## Sources

- BSL: [British Deaf Association](https://bda.org.uk/wp-content/uploads/2023/04/BSL-Fingerspelling-Chart.pdf) and [Signature](https://www.signature.org.uk/docs/Signature_Fingerspelling_Chart.pdf) charts, both drawn from the signer’s own view.
- DGS: [DGS-Korpus working paper AP03-2018-01](https://www.sign-lang.uni-hamburg.de/dgs-korpus/arbeitspapiere/DGS-Korpus_AP03-2018-01v04.1_en.pdf#page=25) and the [chart on Wikimedia Commons](https://commons.wikimedia.org/wiki/File:German_sign_language_alphabet.svg).
- LSF: the [chart on Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Alphabet_LSF.gif).

## Letters for signers to check

No signer has reviewed the alphabets (`reviewed: null`). They follow drawings, which leave these points open:

| Letter | What the pack does | What a signer should tell us |
| --- | --- | --- |
| BSL B | Two rings side by side, index fingers and thumbs touch. The other fingers are round behind the index finger | Whether they are round, straight or loosely open |
| BSL M, N | Three or two fingertips on the palm, side by side. From the front they are the closest pair of the alphabet | Whether the fingers should lie flatter, so that their number shows sooner |
| BSL S | The little fingers hook, the palm of the base hand faces the signer | How the base hand is turned, and whether a loose crossing is the usual form |
| BSL W | The fingers take turns down to their middle links, tilted to the front | How deep they go in quick spelling |
| BSL Z | Three fingertips on the palm of a base hand that leans 40° | Whether the base hand has to stand upright, as drawn |
| DGS K | The middle finger points half forward, the thumb lies between it and the index finger | How far the middle finger bends |
| DGS P | The K turned down, with a middle finger that is bent more | Whether both should have the same hand |
| DGS T | The index finger points from a bent knuckle, the thumb crosses it | Which of the forms in use to show. The thumb between index and middle finger is another |
| LSF F, T | The index finger passes in front of the thumb for an F and behind it for a T | Whether that alone tells them apart, and how far the index finger bends. They are the closest pair of the alphabet |
| LSF K, P | The middle finger points to the side of the reader, the thumb touches it | How far the hand turns to the side |

The chart of DGS on Wikimedia Commons has U and Ü, and S and SCH, the other way round. The pack follows the DGS-Korpus.
