# Crowds

Turn any dressed figure into a light double and draw hundreds of them at once. Everybody keeps their own body, clothes, hair and accessories, and a full figure can take over when somebody comes close.

![Three hundred different people on a square, near ones with folds in their clothes and far ones a few pixels tall](media/crowd.webp)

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

Each person walks and stands. For your own motion, bake in code:

```js
import { bakePerson, packPeople, walkClip } from 'parametric-human/crowd';

const wave = {
  duration: 2,
  frames: 16,
  pose: (human, seconds) => human.setPose({ surfaceY: 0, joints: { shoulder_r: { abduct: 140 + 15 * Math.sin(Math.PI * seconds) } } }),
};
const ada = bakePerson(human, { clips: { walk: walkClip, wave } });
writeFileSync('people.bin', packPeople([ada]));
```

`pose` may call `setPose` or any [solver](solvers.md). The bake records where the surface goes, so foot contact, swinging hair and loose cloth stay in the clip.

A bake needs no list of parts. It reads the finished meshes, including those added by plugins:

1. The visible outside of the figure becomes one surface, open at the hems.
2. It is simplified to 3,500, 900 and 300 triangles, with more of them on the face and hands.
3. Colour and relief are traced from the real materials into one texture per level.
4. Joints that move little of the surface merge into their parents. A few free joints follow skirts and long hair.

Somebody with a stick, a pram or a trolley becomes one double together with it. Pass the objects as `things` and let `pose` move them too, wherever they are in your scene:

```js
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
const ada = bakePerson(human, { things: [trolley], clips: { walk: pull } });
```

Each thing keeps a joint of its own, so it stays where `pose` puts it. The bake leaves the figure and the things as they were.

The bake reads colours, maps and vertex colours. When your plugin paints in a shader, tell it the result per vertex with `mesh.userData.colorAt = index => color`.

The coarsest of the three levels is meant for people of 60 pixels and less, the finest for up to 420. For people who fill the picture, put a closer level in front:

```js
import { closeLevel, crowdLevels } from 'parametric-human/crowd';

const ada = bakePerson(human, { levels: [closeLevel, ...crowdLevels], clips: { walk: walkClip } });
```

It has 14,000 triangles and a texture of 1024 pixels, keeps thin things such as spectacle frames, and holds up to about 900 pixels. It adds 1.4 MB per person to the file. Add `close` to the command above to bake a whole list with it. Everybody in one crowd needs the same levels, so give passers-by who come close a crowd of their own.

## Draw them

```js
import { createCrowd, unpackPeople } from 'parametric-human/crowd';

const people = unpackPeople(await (await fetch('people.bin')).arrayBuffer());
const crowd = createCrowd(people, { members: 300 });
scene.add(crowd.root);

for (let i = 0; i < 300; i++) {
  crowd.add(people[i % people.length], { position: [x(i), 0, z(i)], heading: turn(i), clip: 'walk', phase: i / 300 });
}

renderer.setAnimationLoop(ms => {
  crowd.update(camera, ms / 1000, { height: renderer.domElement.height });
  renderer.render(scene, camera);
});
```

`add` returns a member. Set its `position`, `heading`, `clip`, `rate` and `visible` whenever you like. Clips play in place, and `person.clips.walk.speed` holds the metres per second that keep the feet from sliding.

| Option | Default | Meaning |
| --- | --- | --- |
| `members` | number of people, at least 64 | Room in the crowd |
| `switches` | `[200, 60]`, or `[420, 200, 60]` with `closeLevel` | Heights on screen in pixels at which a person moves to the next lighter level |
| `overlap` | `.16` | Share of that height over which both levels blend |
| `slots` | `[64, 192]`, or `[16, 64, 192]` | Different people held at each level but the last. The smallest on screen wait when there are more |
| `loads` | `4` | People uploaded per frame. `crowd.preload()` uploads everybody |
| `shadows` | `true` | Cast and receive shadows |
| `blocks` | what the device reads | Compressed textures (S3TC and RGTC). Most phones lack them: there the textures are unpacked and take nearly seven times the memory |

What a member shows depends on the camera and the time only, so any frame can be drawn alone.

300 different people, all baked with their own clothes, hair and accessories, on integrated graphics (Intel Arc, Core Ultra 9 laptop chip) at 1920 × 1080 with one shadow map of 2048 pixels:

| | 100 people | 300 people |
| --- | --- | --- |
| Graphics time per frame | 3 to 5 ms | 3 to 5 ms |
| `crowd.update` | 1 ms | 2 to 2.5 ms |
| Draw calls, shadows included | 6 to 8 | 6 to 8 |
| Triangles on screen | 0.3 million | 0.6 million |
| Graphics memory for 300 different people | 84 MB | 84 MB |

Time depends more on how much of the picture people fill than on how many there are. A person takes 0.6 MB in the file and needs 5 to 25 seconds to bake on one processor core.

## Walk up to somebody

```js
const human = assembleHuman(base, { ...recipe, level: 'live' });
const release = crowd.promote(member, human, { clip: walkClip });
```

Once the member stands taller than `at` pixels (420, or 900 with `closeLevel`), the full figure is drawn behind the double, and the double fades out over it. `clip` must be the one the member was baked with. Both then share the same pose at every moment.

To drive the figure yourself, keep `read` from the bake. The member then copies the pose of the figure, whatever moved it:

```js
const { read } = bakePerson(human);
crowd.promote(member, human, { read });
```

`release()` hands the member back to the crowd. Assembling a dressed figure takes a few seconds, and the page waits for it, so do it ahead of time.

The picture stops for one to two seconds when a figure with moving clothes or long hair takes over, and again each time its walk repeats, because cloth and hair settle within one frame. A clip that only poses the figure runs without a stop.
