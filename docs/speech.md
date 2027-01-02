# Lip-sync

Give a figure something to say and it moves its lips, jaw and tongue in time with the voice. You supply sounds with a start and an end in seconds, and get the mouth at any second. Sounds are written in the International Phonetic Alphabet (IPA), so one solver serves every language.

```js
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { assembleHuman } from 'parametric-human';
import { hearSpeech, planSpeech, sampleViseme, spell } from 'parametric-human/solvers';

const audioContext = new AudioContext();
const human = assembleHuman(await new GLTFLoader().loadAsync('female_base.glb'));
const recording = await audioContext.decodeAudioData(await (await fetch('hello.mp3')).arrayBuffer());

const sounds = hearSpeech(recording.getChannelData(0), {
  sampleRate: recording.sampleRate,
  ipa: spell('Hello, my friends. Welcome back.', 'en'),
});
const plan = planSpeech(sounds);

function draw(seconds) { // the second at which the recording plays
  human.setPose(sampleViseme(plan, seconds));
}
```

`sampleViseme` returns the `morphs` and `tongue` of a [pose](mouth.md). If your speech engine already reports times, `readSpeech` replaces `hearSpeech`. To speak with a smile, a blink or a gesture, see [Mood, head and hands](#mood-head-and-hands).

[`examples/speech.html`](../examples/speech.html) (in the repository, not in the npm package) is a page that speaks any recording: choose a sound file, type what is said, set the [manner](#manners) of the speaker and press **Speak**. Build the base meshes with `npm run build:bases`, start a static web server in the repository folder and open `/examples/speech.html`.

## Where the sounds come from

The lips can only close on time for a *p*, *b* or *m* whose time is known. Use the best source you have, in this order:

1. **Times from the speech engine or an aligner**, through `readSpeech`. Every contact lands on its sound.
2. **A recording and its text**, through [`hearSpeech`](#from-a-recording) with `ipa`. Nearly all contacts land, and a noisy or slurred passage may slip.
3. **A recording alone**, through `hearSpeech` without `ipa`. The mouth only moves roughly with the voice, and lips don't close for *p*, *b* and *m*.

`readSpeech(source, { format, language, start })` turns the output of common tools into timed sounds. `source` is their parsed or unparsed JSON or text, and `start` shifts the result in seconds.

```js
import { planSpeech, readSpeech } from 'parametric-human/solvers';

const fromElevenLabs = response => planSpeech(readSpeech(response.alignment, { format: 'elevenlabs', language: 'fr' }));
planSpeech(readSpeech('Jó napot!', { format: 'text', language: 'hu', duration: 1.1 }));
planSpeech([{ phoneme: 'm', start: 0, end: .08 }, { phoneme: 'a', start: .08, end: .3 }]);
```

| `format` | Source |
| --- | --- |
| `phonemes` | A list of `{ phoneme, start, end }` or `[phoneme, start, end]` in IPA. Stress, length marks and spaces may have times of their own |
| `piper` | The phoneme alignments of [Piper](https://github.com/OHF-Voice/piper1-gpl/blob/main/docs/ALIGNMENTS.md): `{ phoneme, num_samples }`, with `sampleRate` |
| `textgrid` | A Praat TextGrid with a phone tier, such as the output of the Montreal Forced Aligner, in IPA or ARPABET |
| `elevenlabs` | Character times of ElevenLabs from its web API, JavaScript library or live stream, with `language`. In the stream, each chunk counts from zero, so shift it with `start` |
| `words` | `{ word, start, end }` with `ipa` or `language`, as from a speech recogniser |
| `azure`, `polly` | Viseme events of [Azure](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/how-to-speech-synthesis-viseme) and speech marks of [Amazon Polly](https://docs.aws.amazon.com/polly/latest/dg/viseme.html) |
| `rhubarb` | JSON of [Rhubarb Lip Sync](https://github.com/DanielSWolf/rhubarb-lip-sync) |
| `oculus` | Frames `{ t, weights }` with the 15 Oculus visemes, as names or in their usual order |
| `ipa` | An IPA string with an optional `duration`. `notation` also accepts `arpabet` and `x-sampa` |
| `text` | Plain text with `language` `en`, `hu`, `fr` or `vi` and an optional `duration` |

Time that no sound claims is a pause, and the mouth rests.

### The burst of p, b and m

People see a *p*, *b* or *m* most clearly when the lips part, and that is the moment the sound bursts out. Engines and aligners put the end of these sounds up to 0.06 s later, and other sounds a few hundredths off too. If you have the sound as well as its times, let `hearSpeech` listen for them:

```js
import { hearSpeech, planSpeech, readSpeech } from 'parametric-human/solvers';

function planVoice({ alignment }, samples, sampleRate) {
  const segments = readSpeech(alignment, { format: 'elevenlabs', language: 'en' });
  return planSpeech(hearSpeech(samples, { sampleRate, segments }));
}
```

It returns the same segments with each border moved by up to 0.1 s to where the recording has it, and with a `burst` in seconds for each *p*, *b* and *m* whose release it can hear. Times that don't fit the recording at all come back unchanged. You can also set `burst` yourself. Without one, the lips part at 72% of a *p* or *b* and at 90% of an *m*. Both shares are set by hand. In five recordings of [BEAT](https://arxiv.org/abs/2203.05297) the burst came at 74% of *p* and *b* and at 95% of an *m* before an open sound, in the median of 190 bursts. A recording fitted to its text gets its bursts by itself.

`spell(text, language)` gives the IPA of a text by spelling rules. Write numbers and signs such as `&` and `%` as words. A word that the rules can't read, such as one in another script, throws an error that names it. In a list of timed words it gets plain syllables instead, so that one number doesn't stop a whole transcript. Hungarian and Vietnamese follow their spelling closely. English and French have many exceptions, so prefer the phonemes of your voice, or a tool such as [espeak-ng](https://github.com/espeak-ng/espeak-ng), which writes IPA for over a hundred languages.

### From a recording

`hearSpeech(samples, { sampleRate, ipa })` finds the sounds of a known sentence in a recording and returns them with their times, ready for `planSpeech`. It takes one channel of samples from −1 to 1, in the browser or in Node. Pass exactly the words that are spoken, and at most 90 s of sound at a time. Cut a longer recording in its pauses and give each part its own text and its `start` in seconds. A minute of speech takes about 2 s to fit, so in a live page do it in a [worker](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API).

Half of the sounds land within 0.02 s of the voice and nine in ten within 0.07 s. In about one sentence in four, some sounds slip by more than a tenth of a second, and the lips then close at the wrong moment. Watch the result once before you use it for a close-up.

Leave out `ipa` and it judges by loudness and colour alone. The mouth opens, spreads and rounds with the voice and rests in pauses. It never closes the lips on purpose or puts them to the teeth, since *p* cannot be told from *t* this way. That is enough for a figure in the background. For a face in view, let a speech recogniser write the text first.

## Sounds

A vowel is a point on the vowel chart: how open, how far back and how rounded. Jaw, lips and tongue follow from these three numbers, so Hungarian *ü* and *ö*, French *u* and Vietnamese *ư* and *ơ* each have a shape of their own. A consonant is its place and manner: which part of the lips or [tongue](mouth.md#tongue) has to touch what, how close the teeth come and how rounded it is.

Marks after a sound change these numbers. `ː` lengthens, `ʷ` rounds, `ʲ` lifts the tongue towards the palate and `̪` moves its tip to the teeth. A tie (`͡`) over two signs makes one sound with two contacts: in Vietnamese *không*, the final `ŋ͡m` closes the lips over the raised back of the tongue. Diphthongs and affricates such as `aɪ` and `tʃ` are two sounds in a row.

Some sounds look alike from outside and get the same pose: voiced and voiceless pairs such as *b* and *p*, nasal vowels and their oral partners, and everything made in the throat.

### Clicks

A click holds two closures at once, the back of the tongue against the roof of the mouth and a second one further forward. The front one lets go within a fiftieth of a second.

| Sound | Front closure | What shows | Also heard as |
| --- | --- | --- | --- |
| `ʘ` | Lips, pressed flat | The lips part without a pout | |
| `ǀ` | Tongue at the upper teeth | The tongue behind the teeth | *Tut-tut*, disapproval or pity |
| `ǃ` | Tongue behind the ridge | The jaw drops as the tongue comes down | A trotting horse |
| `ǂ` | Flat tongue on the palate | Little | |
| `ǁ` | As `ǃ`, released at one side | One corner of the mouth is drawn aside | Urging on a horse |

Clicks need no words around them. `readSpeech('ǀ ǀ', { format: 'ipa' })` is a *tut-tut*. A segment with `side: 'right'` uses the other corner of the mouth. Tied signs such as `ɡ͡ǃ` and `ŋ͡ǀ` count as one click. The flat lips and the quick release follow the video stills in [Miller et al. (2007)](https://zenodo.org/records/3731533).

`poseSound('ø')` returns a single sound as a still pose.

## Coarticulation

Sounds overlap in two ways.

**Vowels, rounding and the jaw** are weighted averages over neighbouring sounds, after [Cohen and Massaro (1993)](https://link.springer.com/chapter/10.1007/978-4-431-66911-1_13). Sounds that leave the lips free, such as *t* and *k*, take the lip shape of the vowels around them. Rounding begins up to 0.2 s ahead and fades as slowly. Speakers of English round less in a consonant between two rounded vowels ([Boyce, 1990](https://doi.org/10.1121/1.400349)), and so do *s* and *z* here, so the teeth show. Short vowels open less, and least an unstressed one between two closures, as the last one of *remember* before *my*. A stressed one still opens before the lips close for a *p*, *b* or *m*, as in *job* and *temple*. How far the mouth opens follows face captures of 12 people in [BEAT](https://arxiv.org/abs/2203.05297) (Liu et al., 2022) and the lips of ten French speakers measured by [Bonneau et al. (2009)](https://www.isca-archive.org/interspeech_2009/bonneau09_interspeech.pdf). In the middle of a stressed vowel, the two bases open their lips about 16 mm for *a*, 7 mm for *o*, 5 mm for *ee* and 3 mm for *ü*. People open 6.5 to 7.7 mm for a single *yi* in Mandarin ([Yang et al., 2021](https://doi.org/10.2147/CCID.S295149)). The upper lip lifts for *f* and *v*, so the edges of the two upper front teeth show above the lower lip. In *u* the lips leave an opening about 12 mm wide and 3 mm high in the middle and stay shut on both sides of it. The corners of the mouth come in to 71% of their distance at rest, and to 67% in clear speech.

**Contacts** are gestures of their own and never averaged. Lips close for *p*, *b* and *m*, the lower lip meets the teeth for *f* and *v*, the teeth come together for *s* and *sh* and nearly so for *t* (after [Mooshammer et al., 2007](https://doi.org/10.1177/00238309070500020101)), and the tongue reaches its place. Children and teenagers part their lips less in *sh* than adults. Each contact lasts at least 45 ms, longer than one frame at 24 frames a second. If two contacts would collide, they move apart by as little as possible. Lips part within a film frame of the [burst](#the-burst-of-p-b-and-m), at any tempo. The mouth is then open within the first third of the vowel. After *ng* or *l* the lips wait until that sound has ended. They stay open for the middle of a neighbouring vowel. After another consonant they come together along it, as in *has made*, so they do not snap shut at its end. The tongue has less time: in a short vowel between *t* and *n* its tip only dips. The [contact solver](mouth.md#contact) then closes the gap on the actual face, with its smile and its jaw opening. These are the articulation constraints of [JALI](https://dgp.toronto.edu/~elf/JALISIG16.pdf) (Edwards et al., 2016).

`node scripts/speech-contact.mjs <bases>` measures this on faces that mix every identity target at random, wear an emotion and speak English, French, Hungarian or Vietnamese at one to three times the usual tempo, drawn at 25 frames a second. It takes the best frame of each contact. On 40 faces from both bases:

| Contact | At 1× | At 2× | At 3× |
| --- | --- | --- | --- |
| *p*, *b*, *m* that close in at least one frame | 122 of 122 | 122 of 122 | 136 of 136 |
| Gap of lip and teeth in 95 % of *f*, *v* | up to 0.03 mm | up to 0.03 mm | up to 0.01 mm |
| Widest gap in *f*, *v* | 0.31 mm | 0.11 mm | 0.11 mm |

The lips usually enter the teeth by 0.1 mm, and by 0.4 mm at most.

`planSpeech(sounds, { effort })` sets how much the speaker articulates: `normal`, `clear`, `mumbled`, `loud` or `whispered`, or your own `{ jaw, lips, round, slow }`, each above 0 and up to 2, with 1 as normal. A `round` of 2 rounds the lips fully. Choose `clear` when viewers read the lips, as they do with a signing figure: neighbouring sounds blend less, vowels open wider, and *o*, *u*, *ü* and *sh* show their full rounding. The lips open a tenth further, as in the English words that 18 speakers said clearly for [Tang et al. (2015)](https://doi.org/10.1016/j.specom.2015.09.008): 5 to 15 % by word and sex. The jaw opens a quarter further, like that of the men in *cod* and *cud*. The women opened theirs no further. The rounding goes beyond what they measured, to be easy to read. Contacts are complete in every mode. A sound may carry a `level` from 0 to 2 that scales its opening, for example from the loudness of the voice.

## Manners

People who say the same words move differently. `speaking` describes one person, whatever they say. [Sampled people](anthropometry.md) have it in their recipe, drawn from the same seed as the face:

```js
const plan = planSpeech(sounds, { speaking: human.recipe.speaking, seed: 7 });
```

| `speaking` | Range | Typical | Low and high end |
| --- | --- | --- | --- |
| `jaw` | 0.6 to 1.6 | 1 | The jaw hardly drops, or drops far. The lips open 5 or 8 mm half of the time |
| `lips` | 0.7 to 1.4 | 1 | Lazy or busy lips, with the same jaw |
| `round` | 0.6 to 1.6 | 1 | *u* draws the corners of the lips from 46 mm apart to 37, or to 32 |
| `teeth` | 1 to 2 | 1 | The upper lip lifts and shows 0.7 mm more of the teeth on average, 1 mm in vowels |
| `side` | −1 to 1 | 0 | That half of the mouth opens about a quarter further than the other |
| `brows` | 0.4 to 2.2 | 1 | The brows rest, or stress many words |
| `tempo` | 0.85 to 1.2 | 1 | Slow or quick. It sets the pace where the text brings no times, in `readSpeech(text, { format: 'text', language: 'en', speaking })`. A recording keeps its own |

A name or a value outside the table throws an error. `SPEAKING` lists the ranges and `readSpeaking` fills in what is missing. The effort multiplies `jaw`, `lips` and `round`. Contacts are complete with every manner. `effort: 'clear'` takes no notice of manners, so that everybody is equally easy to lip-read.

The ranges and spreads of jaw, lips, rounding, teeth and brows are those between the 30 speakers of [BEAT](https://arxiv.org/abs/2203.05297), leaving out the outer tenth at each end. In their widest openings those speakers differ less than in the others, and so does `jaw`. Tempo follows 192 speakers in [Jacewicz et al. (2010)](https://doi.org/10.1121/1.3459842). Men open the right side further more often than the left ([Hausmann et al., 1998](https://www.bio.psy.ruhr-uni-bochum.de/bpsy/mam/content/papers/oral_asymmetry_1998mh_37794.pdf)).

## Time

`sampleViseme(plan, seconds)` depends on nothing but its arguments. Film, live and crowd figures share one plan, and frames can be drawn in any order. [Baked crowd people](crowd.md) move only the jaw and the lower lip, so use a full figure for a face in view. Curves have continuous speed and acceleration. The plan is plain JSON data.

For speech that arrives while it plays, call `planSpeech` again with all sounds so far and sample the new plan. Nothing jumps as long as you know the sounds 0.4 s ahead, because the mouth before that point stays the same. Brows and blinks look at whole phrases, so plan at least one phrase at a time.

## Mood, head and hands

The [channel mixer](life.md#share-the-figure-between-layers) decides which layer moves which part of the body. `claimSpeech` reserves only the mouth, and only while the plan talks. Brows and eyelids keep the mood and speak along on top of it; in a broad smile or a laugh the lower lids stay tight.

```js
import { claimSpeech, createChannelMixer, createEmotionTimeline, planSpeech } from 'parametric-human/solvers';

const mixer = createChannelMixer({ layers: { speech: { priority: 1, undertone: .2 } } });
const moods = createEmotionTimeline({ initial: 'contentment' });
const speech = claimSpeech(mixer, planSpeech(sounds), { at: 2 }); // starts at second 2 of the scene

function draw(seconds) {
  const mood = { morphs: moods.sample(seconds).expressions };
  human.setPose(mixer.mix(seconds, mood, { speech: speech.frame }));
}
```

With `undertone: .2`, a light smile fades over the first words, and a fifth of it stays in the cheeks and the corners of the mouth. Of a broad smile, a laugh, an angry lip or a chin before tears, [half stays](life.md#share-the-figure-between-layers). Ten speakers who smiled as they spoke kept their lips wider and the corners up in *ee*, *ah* and *oo*, and pushed the lips forward for *oo* as far as without a smile ([Keough et al., 2015](https://jcaa.caa-aca.ca/index.php/jcaa/article/view/2797)). Listeners hear such a smile ([Tartter, 1980](https://doi.org/10.3758/BF03199901)). How much of each feeling stays is our own choice. *p*, *b* and *m* still close. In pauses longer than `pause` (default 0.8 s) the mouth goes back to the mood. `speech.release(seconds)` ends it early.

The brows set off 0.06 s before a stressed vowel and take 0.3 s to rise. In the English dialogues of [Flecha-García (2006)](http://hdl.handle.net/1842/29103) they set off 0.06 s before the nearest pitch accent on average, but with a spread of 0.46 s. A typical speaker marks about half of the main words and few others. In every phrase the brows and the lower lids sit a little higher or lower than in the last one. The eyes blink where a phrase ends, in long phrases also before the main word, and otherwise after 2 to 4 s. These blinks take the place of those of idle life and make about 22 a minute (people in conversation blink 26 times, [Bentivoglio et al., 1997](https://pubmed.ncbi.nlm.nih.gov/9399231/)). Which words and phrases it is depends on the `seed` of the plan. `sampleUpperFace(plan, seconds)` returns these `morphs` for use without a mixer, and `claimSpeech(mixer, plan, { face: false })` leaves brows and eyelids alone, as a figure that signs needs them for grammar. [Conversations](conversation.md) plan brows, blinks and gaze themselves, so leave them to `claimConversation` there.

The gaze stays with [idle life](life.md) or with the layer that aims it. A speaker who looks at somebody all the time seems to stare. `claimSpeech(mixer, plan, { glances: true })` turns the eyes 8 to 15° aside about 15 times a minute, mostly from the end of one phrase into the next, and back to the listener for the last one. That is a fifth of the time, as with the speakers of BEAT. The turn adds to where the eyes look already, a target or idle life.

For nods and gestures of your own, `plan.beats` lists the stressed syllables as `{ t, strength, word, phrase }` and `plan.phrases` the phrases as `{ start, end, final }`. The last full stress of each phrase has strength 1. `sampleEmphasis(plan, seconds)` returns `{ stress, phrase, progress }`: `stress` peaks on the stressed vowel, `progress` runs from 0 to 1 through a phrase, and `phrase` is −1 in a pause.

## Breath

People who speak breathe in quickly through the open mouth and let the air out slowly as they talk. `breatheSpeech` from a subpath of its own adds these breaths to a plan. The lips part and the jaw drops a little before a phrase, and `sampleSpeechBreath` moves chest and belly along:

```js
import { createIdleLife, planSpeech, sampleViseme } from 'parametric-human/solvers';
import { breatheSpeech, sampleSpeechBreath } from 'parametric-human/solvers/speech-breath';

const plan = breatheSpeech(planSpeech(sounds));
const idle = createIdleLife({ seed: 4 });

function draw(seconds) {
  const breath = sampleSpeechBreath(plan, seconds);
  human.setPose(idle.sample(seconds, { pose: sampleViseme(plan, seconds), breath }).pose);
}
```

The plan works wherever the one before did, also with `claimSpeech`, which then takes the mouth from the breath on. With `claimSpeech(mixer, plan, { at: 2 })`, sample the breath at `seconds - 2`. To move chest and belly under a shirt as well, give [`createTissueMotion`](life.md#combine-a-facial-score-breathing-and-surface-motion) the meshes of the skin and the clothes, and `apply` the same `breath`.

- **When.** Before the first phrase, and in every pause of 0.4 s or more between phrases. After more than 3 s of speech on one breath, 0.3 s is enough. The sounds keep their times, so leave the pauses in the voice where a speaker would breathe, and about 0.8 s of silence before the first word.
- **How long.** 0.4 to 0.7 s, longer ahead of more speech, or as much as the pause leaves. Each breath ends 0.05 s before the first sound.
- **How deep.** Up to 1.7 times a breath at rest ahead of 5 s of speech. `exertion` and `arousal` in `sampleSpeechBreath(plan, seconds, { exertion: .4 })` deepen it further, as in [`sampleBreathing`](life.md#timing-and-units).
- **In the plan.** `plan.breaths` lists them as `{ from, until, open, size, phrase }`, for a breath in the sound at the same time.

Twelve German speakers took 0.52 s to breathe in before sentences of 14 syllables and 0.57 s before 24 ([Fuchs et al., 2013](https://doi.org/10.1016/j.wocn.2012.08.007)), and 26 took 0.68 s on average as they talked freely, for about 3.5 s of speech ([Rochet-Capellan and Fuchs, 2013](https://doi.org/10.21437/Interspeech.2013-478)). Most pauses hold an audible breath through the mouth of 0.2 to 0.6 s, with about 0.05 s of silence on either side ([Trouvain et al., 2020](https://doi.org/10.21437/SpeechProsody.2020-161)). The mouth opens at about the time the breath begins, and the first sound takes shape before it ends ([Rasskazova et al., 2019](https://doi.org/10.21437/Interspeech.2019-2876)). How deep the breaths are and how far the jaw drops is our own choice.

## Cost

On a desktop processor one sample takes about 3 µs, whatever the length of the plan, and planning a minute of speech about 4 ms.
