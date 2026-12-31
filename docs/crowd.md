# Crowds

Turn any dressed figure into a light double and draw hundreds of them at once. Everybody keeps their own body, clothes, hair and accessories, and a full figure can take over when somebody comes close.

![Three hundred different people cross a square, somebody with a pram in front, others with rollators and a wheelchair further back](media/crowd.webp)

## Bake people

```bash
HUMAN_BASES=build node scripts/ladder/bake-crowd.mjs people.json people.bin
```

`people.json` lists the recipes you already use:

```json
[
  { "base": "female", "name": "ada", "recipe": { "skinHex": "#8e6650", "hair": "bob", "wardrobe": ["pintuck_blouse", "pencil_skirt", "block_heel"] } },
  { "base": "male", "name": "tom", "recipe": { "build": "broad", "hair": "short", "wardrobe": ["hoodie", "jeans"], "accessories": ["backpack"] } }
]
```

Each person walks and stands. Pass a worker count from 1 to 8 after the output path to limit how many people bake at once. The default is 4. For a long bake, add a checkpoint directory:

```bash
HUMAN_BASES=build node scripts/ladder/bake-crowd.mjs people.json people.bin 2 close --resume people.parts
```

Run the same command after an interruption. Completed people are saved individually, and damaged or missing entries are baked again. The final file is replaced after every person is ready, in input order. Use a new checkpoint directory when the input list, bases, bake settings or source changes. The worker count can change between runs. Remove the checkpoint directory once you have the final file and no longer need to resume.

Lists from the population sampler can supply `person` (adult measurements) and `look` in place of a fitted `recipe`. Use `--recipes fitted.json` to save the resulting recipes for assembling the same people as full figures. Add `--more-clips` for two more ways to stand and a talking gesture for people without aids.

An `aid` entry such as `"aid": { "type": "wheelchair" }` includes the chair in both `walk` and `stand`. The rider waits seated. People with prams, rollators, sticks, crutches or pickup walkers keep their hands on the support while they wait.

For your own motion, bake in code:

```js
import { writeFileSync } from 'node:fs';
import { assembleHuman } from 'parametric-human';
import { bakePerson, packPeople, walkClip } from 'parametric-human/crowd';
import { loadHuman } from 'parametric-human/node';

const human = assembleHuman(await loadHuman('build/female_base.glb'), { hair: 'bob', wardrobe: ['pintuck_blouse', 'jeans', 'runner'] });
const wave = {
  duration: 2,
  frames: 16,
  pose: (human, seconds) => human.setPose({ surfaceY: 0, joints: { shoulder_r: { abduct: 140 + 15 * Math.sin(Math.PI * seconds) } } }),
};
const ada = bakePerson(human, { clips: { walk: walkClip, wave } });
writeFileSync('people.bin', packPeople([ada]));
```

`pose` may call `setPose` or any [solver](solvers.md). The bake records where the surface goes, so foot contact stays in the clip.

Add `settle: 1` to a clip and cloth and hair swing with it. They are worked out from that many seconds before each clip starts, so they are in full swing from its first frame. `walkClip` and `standClip` do this. Leave out `frames` where a skirt swings fast: the clip then gets 30 a second, and between two frames cloth goes in a straight line.

No two people walk alike. `manner` takes any seed, such as a name, and draws how far each arm swings, how much the chest turns against the hips, how upright somebody goes, how bent the elbows are and where the head points. The steps stay the same. You can also give what differs yourself:

```js
const clips = { walk: human => walkClip(human, { manner: 'ada' }) };
const hurried = human => walkClip(human, { speed: 1.7, manner: { left: 1.3, right: 1.3, elbows: 25, lean: 4 } });
```

`left`, `right` and `chest` are shares of the usual swing, `lean`, `elbows` and `head` are degrees. For people of other ages and abilities pass a [`walker`](walking.md), and for tired, hurried or cold ones a [`mood`](walking.md#moods).

`standClip(human, { seed, way })` stands the way of that seed. `way: 0` lets the arms hang, 1 and 2 give the hands [something to do](life.md#ordinary-ways-to-stand). Bake two or three of them for each person and nobody in the queue matches the next.

A bake needs no list of parts. It reads the finished meshes, including those added by plugins:

1. The visible outside of the figure becomes one surface, open at the hems. Hair, bag straps and coats that swing get their own.
2. It is simplified to 3,500, 900 and 300 triangles, with more of them on the face and hands.
3. Colour and relief are traced from the real materials into one texture per level. Atlases of 512 pixels and above give the eyes more texels within the same texture.
4. Joints that move little of the surface merge into their parents. A few free joints follow skirts and long hair.

[Open shoes](open-footwear.md) of `createFootwear` aren't part of the figure, so its double is barefoot. Bake people in shoes of the wardrobe.

Somebody with a stick, a pram or a trolley becomes one double together with it. Pass the objects as `things` and let `pose` move them too, wherever they are in your scene:

```js
import { Group, Vector3 } from 'three';

const trolley = new Group(); // your model goes in here
const pull = human => {
  const clip = walkClip(human);
  return {
    ...clip,
    pose(human, seconds) {
      clip.pose(human, seconds);
      const { x, z } = human.bones.hand_r.getWorldPosition(new Vector3());
      trolley.position.set(x, 0, z - .5);
    },
  };
};
const eve = bakePerson(human, { things: [trolley], clips: { walk: pull } });
```

Each thing keeps a joint of its own so it stays where `pose` puts it, and parts inside it that turn or slide (such as pram wheels) get their own joints found from the clip. The bake leaves the figure and the things as they were.

A double has the folds of the pose it was baked in, `reference`, which is standing with arms and legs a little apart. A long skirt on somebody who sits therefore bends without new folds.

Hair keeps a surface of its own where it lies on a collar, a scarf or the back, so it swings away from them. Its materials are those whose name starts with `Hair_`; name others that hang loose with `loose: material => …`.

A coat or a cardigan gets a surface of its own as well when the clips move it away from what it lies on by more than 25 millimetres. The bake finds such clothes by itself. Trousers and shirts go on a little way below them, so the hem can swing without pulling them along. Where its two fronts part below the last button, as those of a lab coat do in a stride, they get an edge each and open as they do on the full figure. Between the fronts of a coat worn [`open`](wardrobe.md#open-fronts) the double shows the top and what is below it, as the full figure does. On a man in an `oxford_shirt` under an open cardigan, a dark strip about 3 cm wide with a patch of skin shows beside one front when seen from nearby. On a woman in a `field_jacket` and jeans, a patch of the shirt of about 2 by 3 cm shows through the back of the jacket at the waist.

The bake reads colours, maps and vertex colours. When your plugin paints in a shader, tell it the result: per vertex with `mesh.userData.colorAt = index => color`, or as a texture for the mesh's `uv` with `mesh.userData.wholeColour = width => texture`.

The coarsest of the three levels is meant for people of 60 pixels and less, the finest for up to 420. For people who fill the picture, put a closer level in front:

```js
import { closeLevel, crowdLevels } from 'parametric-human/crowd';

const close = bakePerson(human, { levels: [closeLevel, ...crowdLevels], clips: { walk: walkClip } });
```

It has 14,000 triangles and a texture of 1024 pixels, keeps thin things such as spectacle frames, and holds up to about 900 pixels. It adds 1.5 MB per person to the file. Add `close` to the command above to bake a whole list with it. Everybody in one crowd needs the same levels, so give passers-by who come close a crowd of their own.

Bake people whom the camera meets as [full figures](#walk-up-to-somebody) with `cloth: true`:

```js
import { standClip } from 'parametric-human/crowd';

const met = bakePerson(human, { levels: [closeLevel, ...crowdLevels], clips: { walk: walkClip, stand: standClip }, cloth: true });
```

The folds and the swing of every clip with `settle` then come along in the file, for every corner of the clothes and to about a millimetre. The figure has no cloth to solve. With a walk, idle standing and a talk it adds 1 to 3 MB per person to the file, compressed. In a list for the command above, write `"cloth": true` beside the recipe of those people.

Leave `cloth` out for passers-by, who never show it, and for people whom you pose yourself, since only the clips of the bake have it. A bag over a lab coat or a vest comes along with it, turned to the back or the front where the arms swing past. A [charm](accessories.md) on that bag does not come along.

Without it a full figure works out its own cloth behind its double, a few milliseconds per picture, and takes over when that is done. A crossbody bag can still hang crooked on that figure after the person stops, with the strap sunk into the collar of a coat. See [a walk through a mixed crowd](#a-walk-through-a-mixed-crowd).

## Draw them

```js
import { createCrowd, unpackPeople } from 'parametric-human/crowd';

const people = unpackPeople(await (await fetch('people.bin')).arrayBuffer());
const crowd = createCrowd(people, { members: 300 });
scene.add(crowd.root);

const members = Array.from({ length: 300 }, (_, i) =>
  crowd.add(people[i % people.length], { position: [3 * (i % 20) - 30, 0, -3 * Math.floor(i / 20)], heading: i, clip: 'walk', phase: i / 300 }));
crowd.preload();
await renderer.compileAsync(scene, camera);

renderer.setAnimationLoop(ms => {
  crowd.update(camera, ms / 1000, { height: renderer.domElement.height });
  renderer.render(scene, camera);
});
```

`add` returns a member. Set its `position`, `heading`, `clip`, `rate` and `visible` whenever you like, and take it away with `crowd.remove(member)`. A new clip fades in over 0.2 seconds: a loop goes on from the same part of its round, anything else starts at its beginning. Clips play in place, and `person.clips.walk.speed` holds the metres per second that keep the feet from sliding.

Heads turn on their own. `member.look = [turn, nod]` holds two angles in radians, to the left and down, on top of whatever the clip does. Neck and hair come along, up to 69° to the side. `towards(member, point)` gives the angles that make somebody look at a point in the crowd and lets go of what is behind them, and `glance(seed, seconds)` those of somebody who walks along and looks about now and then:

```js
import { glance, towards } from 'parametric-human/crowd';

// In your loop, before `crowd.update`.
const [anna, ben] = members;
members.forEach((member, i) => { member.look = glance(i, performance.now() / 1000); });
anna.look = towards(anna, ben.position.clone().setY(1.6));
```

`crowd.root` can stand anywhere in the scene, at any scale.

| Option | Default | Meaning |
| --- | --- | --- |
| `members` | number of people, at least 64 | Room in the crowd |
| `switches` | `[200, 60]`, or `[420, 200, 60]` with `closeLevel` | Heights on screen in pixels at which a person moves to the next lighter level |
| `overlap` | `.16` | Share of that height over which both levels blend |
| `slots` | `[64, 192]`, or `[16, 64, 192]` | Different people held at each level but the last. The smallest on screen wait when there are more |
| `loads` | `4` | People uploaded per frame. Without `crowd.preload()`, somebody who comes into view shows a lighter level until it is their turn, and appears only then if none has been uploaded |
| `shadows` | `true` | Cast and receive shadows |
| `blocks` | what the device reads | Compressed textures (S3TC and RGTC). Most phones lack them: there the textures are unpacked and take nearly seven times the memory |

What a member shows depends on the camera and the time only, so any frame can be drawn alone. For pictures made one by one, call `crowd.update(camera, seconds, { height, wait: true })`: nothing is then left for a later frame.

300 different people, all baked with their own clothes, hair and accessories, on integrated graphics (Intel Arc, Core Ultra 9 laptop chip) at 1920 × 1080 with one shadow map of 2048 pixels:

| | 100 people | 300 people |
| --- | --- | --- |
| Graphics time per frame | 2 ms | 4 ms |
| `crowd.update` | 0.5 ms | 2 ms |
| Draw calls, shadows included | 6 to 8 | 6 to 8 |
| Triangles on screen | 0.2 million | 0.6 million |
| Graphics memory for 300 different people | 84 MB | 84 MB |

With five [full figures](#walk-up-to-somebody) among the 300, their cloth from the bake, a frame takes 8 to 10 ms on a laptop with Apple M3 at the same size, and 95 of 100 frames stay within 12 ms. Without them it takes 3 ms there. On the Intel Arc graphics of the table a frame with the five takes 16 to 17 ms, and 95 of 100 stay within 34 ms. Without them it takes 3 to 4 ms.

Time depends more on how much of the picture people fill than on how many there are. A person takes 0.7 MB in the file and needs 20 to 40 seconds to bake on one processor core.

## Walk up to somebody

```js
import { assembleHuman } from 'parametric-human';

const human = assembleHuman(base, { ...recipe, level: 'live' }); // the recipe the double was baked from
const release = crowd.promote(members[0], human);
```

Use the fitted recipe saved with `--recipes` when you baked a population draw. The double records its hair style, so `promote` can reject a figure with a different style before the switch.

Once the member stands taller than `at` pixels (420, or 700 with `closeLevel`), the full figure takes over from the double. For a second each pixel shows one or the other, more and more of them the figure. Both share the same pose at every moment, and the figure follows when you set `member.clip`.

The bake keeps every joint of a clip that has `settle`, so the figure goes through it again without solving a pose. Pass other clips once more as `clips: { wave }`, and those whose `pose` moves the face or pushes a bag aside.

The full figure blinks, looks about and turns its eyes ahead of its head. A clip in `clips` whose `pose` gives `setPose` a `gaze`, `eyes` or a `blink` decides that itself.

Pass `things: [trolley]` when the person was baked with them. They then travel with the figure, and go back to where they stood in your scene on `release()`.

As soon as the crowd is drawn, the buffers, textures and shaders of the figure go to the graphics card. That holds a few pictures up, so do it behind your loading screen. `crowd.update` says how many figures still have to go (`loading`), and how many of those without cloth from the bake still work theirs out (`preparing`):

```js
for (let stats; !stats || stats.loading || stats.preparing;) {
  stats = crowd.update(camera, 0, { height: renderer.domElement.height });
  renderer.render(scene, camera);
  await new Promise(requestAnimationFrame);
}
```

Leave out `preparing` and the walk can begin at once: the doubles stand in until their figures are ready. Whoever is promoted later sends everything while the member is still far away or out of view. From three quarters of that height on, cloth and hair swing in behind the double, one figure after the other and 4 ms per frame.

Cloth from the bake is shown as it was solved there. Without it the figure works out the folds and one round of each clip behind its double, 4 ms per frame. Whoever the camera is heading for comes first, however far away, people out of view last, and the clip that somebody plays now before the others. Then it shows that round, which takes a fraction of a millisecond. A new clip, a sharp turn or a sudden stop swings such cloth anew, but not cloth from the bake. Hair is worked out all the time.

The farther away a figure is, the fewer triangles it draws: no surface moves by more than half a pixel, and shadows take the lightest version. The shadow itself comes from the double, one mesh instead of some thirty, until the figure is one and a half times as tall as when it took over. With a sharp shadow map and a close camera, that shadow can leave a thin lit strip between sleeve and body: pass a smaller `at` to `promote`, and the figure casts its own sooner. The inside of the skin and the teeth behind shut lips are left out. A worker makes these versions in about a second after `promote`, and until then all triangles are drawn. A page that can't start a worker always draws all of them.

You can promote as many members as you like. Their cloth takes turns, and the nearest become full figures until together they take 50 ms per frame by the estimate of their [levels](levels.md), which is about six at `live`. Everybody else keeps the double and fades in when there is room. Set your own limit with `createCrowd(people, { full: 30 })`. The nearest always gets its turn, however low the limit, except at `full: 0`, which draws no full figures. We expect phones and simple laptops to need that, by estimate and not by measurement. With `closeLevel` in the bake, doubles hold up to about 900 pixels.

A lab coat, an apron and other [workwear](workwear.md) that goes over the clothes is laid on them for every moment of every clip, in the bake and on the full figure. That takes much longer than the cloth below, so bake people who wear it with `cloth: true`.

To drive the figure yourself, bake with `live: true` and keep `read`. The member then copies the pose of the figure, whatever moved it. Move it in the function that you hand over: while that runs the figure stands on its own, as `setPose` and the solvers expect, and then the crowd puts it in the place of its member. `read` holds on to the figure and to what the bake found out about it, about 100 MB, so ask for it only for people you drive:

```js
const ada = bakePerson(human, { live: true });
const crowd = createCrowd([ada]), member = crowd.add(ada);
crowd.promote(member, human, { read: () => { human.setPose({ surfaceY: 0 }); return ada.read(); } });
```

`release()` hands the member back to the crowd. `await prepareHuman(base, recipe)` assembles a dressed figure while the page goes on drawing. `promote` takes up to one more second, or several if it has to solve the poses of `clips`, and the page waits for it, so do it before the walk begins.

### A walk through a mixed crowd

The camera walks for 16 seconds through 300 people, 93 of them different: office clothes, coats, dresses and sportswear, two wheelchair users, a rollator, a stick, crutches, a pram and children. It ends in front of a woman who comes towards it and stops. She and ten people who pass close by are promoted, none of them with cloth from the bake, and the walk begins after a loading screen of 7 seconds, while most of them still work theirs out. Chrome 159 on integrated graphics (Intel Arc, Core Ultra 9 laptop chip) at 1920 × 1080 and 60 Hz, with one shadow map of 2048 pixels:

| | Median | 95th percentile | 99th percentile | Longest |
| --- | --- | --- | --- | --- |
| From one frame to the next | 16.7 ms | 16.7 ms | 16.7 ms | 16.7 ms |
| `crowd.update` | 6 ms | 10 ms | 14 ms | 22 ms |

No frame is dropped. With other programs busy on the same machine the longest gap was 50 to 100 ms in four more walks.

The woman and four of the others become full figures at 701 to 707 pixels, right after the change is due at 700. Six passers-by leave the picture before their turn comes and stay doubles. Bake such people with `cloth: true` if they should change as well.
