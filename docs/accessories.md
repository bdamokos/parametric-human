# Accessories

Each `accessories` entry takes a part ID or `{ id, socket, color, ...options }`. Omit `socket` to use the default. An unsupported [socket](../CONTRACT.md#sockets) throws.

```js
import { assembleHuman } from 'parametric-human';

const human = assembleHuman(base, {
  hair: { id: 'low_ponytail', color: '#2e1d19' },
  wardrobe: ['basic_top', 'trousers'],
  pose: { surfaceY: 0 },
  accessories: [
    'round_wire', 'pendant', 'huggie', { id: 'huggie', socket: 'ear_r' },
    { id: 'dress_watch', color: '#563222', time: '16:42' },
    { id: 'chain_bracelet', socket: 'wrist_r' },
    { id: 'signet_ring', socket: 'finger_index_r', color: '#cdd2d7' },
  ],
});
```

`library.accessories.ids()` lists every ID and `library.accessories.get(id).sockets` the sockets of a part, default first. A part can appear once per socket. For earrings, earbuds and hearing devices, add one entry per ear.

## Catalog

The last column names what `color` tints. [Options](#options) lists the other settings.

### Eyewear

Socket `head`.

| ID | Piece | `color` |
| --- | --- | --- |
| `glasses` | Panto frames | Frame and temples |
| `round_wire` | Round wire frames | Metal frame |
| `rectangle_acetate` | Tortoise rectangle frames | Frame and temples |
| `cat_eye` | Cat-eye frames in clear acetate | Frame and temples |
| `aviator` | Aviator sunglasses | Metal frame |
| `browline` | Browline frames | Brow bar and temple tips |
| `bold_acetate` | Bold acetate sunglasses | Frame and temples |
| `rimless` | Rimless frames | Bridge and temples |
| `glasses_chain` | Chain that hangs from the temples | Chain |

List `glasses_chain` after the glasses it hangs from, so that its loops fit their temples.

### Hats

Socket `head`.

| ID | Piece | `color` |
| --- | --- | --- |
| `beanie` | Ribbed beanie | Knit |
| `baseball_cap` | Baseball cap | Panels, bill and strap |
| `fedora` | Felt fedora | Felt |
| `sun_hat` | Straw sun hat | Straw |
| `bucket_hat` | Bucket hat | Cotton |
| `flat_cap` | Tweed flat cap | Tweed |
| `headscarf` | Headscarf tied at the nape | Cotton |
| `hijab` | Headscarf closed under the chin | Scarf |
| `turban` | Turns of cloth crossed at the brow, or one of [three other styles](world-dress.md#turbans) | Cloth |
| `kippah` | Small round cap on the crown, knitted with a patterned rim or sewn from four velvet panels | Cloth |
| `kufi` | Upright brimless cap with an embroidered band | Cloth |

Set `fabric` to `twill`, `tweed`, `knit`, `felt` or `straw` for the main cloth. The seams, lining and hardware keep their own finishes. Use `trim` for the cap bill, beanie label, bucket brim or hat ribbon. The beanie takes `slouch` from 0 (fitted) to 1 (loose), with a default of 0.5.

A high `ponytail` comes through the opening of a forward cap. Set `backward: true` to put the strap over the forehead and tie the hair below the bill.

```js
const skater = assembleHuman(base, {
  hair: 'ponytail', wardrobe: ['basic_top', 'basic_shorts', 'shoes'],
  accessories: [{ id: 'baseball_cap', backward: true, color: '#496980', trim: '#21384b', fabric: 'tweed' }, 'glasses'],
});
```

For a picker, `parametric-human/accessories/headwear` exports the `headwearCatalog` of hats and the list of `headwearFabrics`.

### Hair accessories

Socket `head`.

| ID | Piece | `color` |
| --- | --- | --- |
| `headband` | Headband | Band |
| `barrette` | French barrette | Plate |
| `snap_clips` | Pair of snap clips | Clips |
| `hair_pins` | Three hair pins | Wire |
| `bandana` | Tied bandana | Ground of the print |

### Earrings

Default socket `ear_l`, alternative `ear_r`.

| ID | Piece | `color` |
| --- | --- | --- |
| `stud` | Gem stud | Stone |
| `hoop_large` | Slim hoop | Metal |
| `huggie` | Pavé huggie | Metal |
| `pearl_drop` | Pearl drop | Pearl |
| `ear_cuff` | Beaded ear cuff | Metal |
| `ear_climber` | Stone climber | Stones |

### Necklaces

| ID | Piece | Socket | `color` |
| --- | --- | --- | --- |
| `collar` | Ribbon collar with an oval stone | `neck` | Ribbon |
| `choker` | Omega choker | `neck` | Metal |
| `chain` | Curb chain | `chest` | Metal |
| `pendant` | Bezel pendant | `chest` | Metal |
| `locket` | Engraved locket | `chest` | Metal |
| `pearl_strand` | Pearl strand | `chest` | Clasp |
| `layered_chains` | Layered chains | `chest` | Metal |
| `bar_necklace` | Bar necklace | `chest` | Metal |

### Bracelets

Default socket `wrist_l`, alternative `wrist_r`.

| ID | Piece | `color` |
| --- | --- | --- |
| `bracelet` | Enamel cuff | Enamel |
| `tennis_bracelet` | Tennis bracelet | Setting |
| `chain_bracelet` | Cable chain bracelet | Links |
| `cuff_bracelet` | Hammered cuff | Metal |
| `beaded_bracelet` | Stone bead bracelet | Beads |

### Watches

Default socket `wrist_l`, alternative `wrist_r`. All of them [tell the time](#setting-a-watch).

| ID | Piece | Shows besides hours, minutes and seconds | `color` |
| --- | --- | --- | --- |
| `watch` | Field watch | | Strap |
| `dress_watch` | Dress watch | | Strap |
| `gmt_watch` | GMT travel watch | Day of the month, 24-hour hand | Case and bracelet |
| `saxon_watch` | Dress watch with a large date | Day of the month | Strap |
| `snow_dial_watch` | Snow dial watch | Day of the month, power reserve | Case and bracelet |
| `mountain_dial_watch` | Mountain dial watch | Day of the month | Strap |
| `digital_watch` | Everyday digital watch | Weekday, day, mode marks | Case and strap |
| `steel_digital_watch` | Retro steel digital watch | Weekday, day, mode marks | Case and bracelet |
| `rugged_digital_watch` | Shock-resistant digital watch | Weekday, day, mode marks | Case and strap |
| `multisport_watch` | Multisport GPS watch | Weekday, day, activity, sunrise, battery | Strap |
| `running_watch` | Running GPS watch | Weekday, day, training | Strap |
| `smart_watch` | Smartwatch | Weekday, day, activity, battery | Sport strap |
| `round_smart_watch` | Round smartwatch | Weekday, day, activity, battery | Strap |
| `fitness_band` | Fitness band | Weekday, day, activity, battery | Strap |

The default face of `round_smart_watch` and the face of `fitness_band` leave out the seconds. The analog smartwatch face leaves out the weekday.

### Rings

Every ring fits `finger_<digit>_<side>`, with `thumb`, `index`, `middle`, `ring` or `pinky` and `l` or `r`.

| ID | Piece | Default socket | `color` |
| --- | --- | --- | --- |
| `ring` | Plain band | `finger_ring_l` | Metal |
| `signet_ring` | Oval signet | `finger_pinky_l` | Metal |
| `solitaire_ring` | Solitaire | `finger_ring_l` | Metal |
| `eternity_band` | Eternity band | `finger_ring_l` | Metal |
| `cocktail_ring` | Halo cocktail ring | `finger_middle_l` | Metal |
| `dome_ring` | Dome ring | `finger_index_l` | Metal |

### Earbuds and headphones

Earbuds default to `ear_l` and also fit `ear_r`. Headphones use `head`.

| ID | Piece | `color` |
| --- | --- | --- |
| `earbuds_stem` | Open-fit stem earbud | Shell |
| `earbuds_pro` | Silicone-tip stem earbud | Shell |
| `earbuds_pebble` | Pebble earbud | Shell |
| `headphones_aluminum` | Aluminium over-ear headphones | Cups |
| `headphones_vintage` | Leather and brass headphones | Leather of the cups and band |
| `headphones_travel` | Noise-cancelling travel headphones | Cups and band |
| `headphones_everyday` | Everyday over-ear headphones | Cups and band |

On most of these, a light `color` also brings light soft parts and a dark one dark ones. The stem earbuds and `headphones_vintage` keep theirs.

### Piercings

For adults only: a child, or a recipe with an `age` below 18, throws a RangeError. The pieces sit on the skin and follow it through poses and expressions. Default socket first.

| ID | Piece | Socket |
| --- | --- | --- |
| `helix_stud`, `helix_ring` | 3 mm gem with a disc behind the ear, or ring of 6 to 8 mm that rests on the rim | `helix_l`, `helix_r` |
| `tragus_stud` | 2.5 mm ball | `tragus_l`, `tragus_r` |
| `conch_stud` | 4 mm disc in the bowl of the ear | `conch_l`, `conch_r` |
| `lobe_stud` | 3 mm gem in the first, second (default) or third `hole` up the lobe, with a disc behind it | `ear_l`, `ear_r` |
| `nostril_stud`, `nostril_ring` | 2 mm gem in the crease over the wing, or snug ring through the wing, from 6 mm | `nostril_l`, `nostril_r` |
| `septum_ring`, `septum_horseshoe` | Clicker, or open horseshoe with two balls, 9 to 14 mm | `septum` |
| `eyebrow_barbell` | Curved bar with 3 mm balls | `eyebrow_l`, `eyebrow_r` |
| `lip_stud`, `lip_ring` | 3 mm ball below the lower lip, or snug ring round it from the skin under the red, 8 to 12 mm | `lip`, `lip_l`, `lip_r` |
| `navel_barbell` | Curved bar through the upper rim, with a 4 mm ball above and a 5 mm gem in the hollow | `navel` |

`metal` (or `color`) is `titanium` (default), `gold`, `silver`, `black` or `#rrggbb`. `gem` is the colour of the stone, or `false` for plain metal. `size` is the main measure in millimetres: the head of a stud, the diameter of a ring or the length of a bar. Without a `size`, a ring is the smallest that goes round the flesh.

Rings in the nose and the rim of the ear [hang](#what-hangs-loose) in their hole: after every pose they come to rest under gravity, against the skin. A septum ring swings up to 40° forward and back, one in the nostril up to 15° and one in the ear up to 12°. A lip ring lies on the edge of the lip, in a smile too, and goes back into the lip behind it. Every ring bends into its hole.

The skin is dark right at each hole and under each ball. This goes into the picture of [marks](skin.md), from the `live` level up. On a figure without other marks a single piercing adds 0.3 MB of texture, and any number of them at most 2 MB.

```js
const human = assembleHuman(base, {
  accessories: ['septum_ring', { id: 'nostril_stud', gem: '#2f7f6d', metal: 'gold' }, { id: 'lobe_stud', hole: 3 }],
});
```

`samplePeople({ piercings: true })`, or `appearanceOf(person, { piercings: true })` from `parametric-human/population/bodies` gives sampled adults piercings as often as a survey in England found them. `piercingRates({ sex, age })` lists the shares.

### Hearing devices

All three devices fit `ear_l` (default) or `ear_r`. The housing sits behind the ear, with room for a glasses arm between the housing and the head.

| ID | Piece | `color` |
| --- | --- | --- |
| `hearing_aid` | Slim receiver-in-canal aid with a fine lead to a soft dome | Housing |
| `hearing_aid_classic` | Full-size curved behind-the-ear aid with a thumbwheel, hinged battery door, clear hook and acoustic tubing to a fitted earmould | Housing |
| `cochlear_implant` | External sound processor with an ear hook and a cable to a flat transmitter coil | Housing and coil |

Choose a shell colour to blend with skin or hair, or use a contrasting colour. All three accept `sand`, `honey`, `copper`, `chestnut`, `umber`, `espresso`, `champagne`, `graphite` or any Three.js colour. The coil matches the processor unless you set `coilColor`.

This recipe pairs a left hearing aid and a right processor with wire frames. The coil has a darker cover to blend with the hair.

```js
const human = assembleHuman(base, {
  hair: { id: 'short', color: '#362624' },
  accessories: [
    'round_wire',
    { id: 'hearing_aid', finish: 'metallic', color: 'champagne' },
    { id: 'cochlear_implant', socket: 'ear_r', finish: 'matte', color: 'honey', coilColor: 'espresso' },
  ],
});
```

### Medical wearables

| ID | Piece | Socket | `color` |
| --- | --- | --- | --- |
| `glucose_sensor` | [Glucose sensor](medical.md#glucose-sensor), round or oblong, with an overpatch if you like | `shoulder_l`, `shoulder_r` | Overpatch |
| `cast` | [Forearm cast](medical.md#cast) of fibreglass or plaster | `wrist_l`, `wrist_r` | Tape or plaster |
| `arm_sling` | [Pouch sling](sling.md) with a strap over the other shoulder | `chest` | Pouch |

### Scarves, belt and pins

| ID | Piece | Socket | `color` |
| --- | --- | --- | --- |
| `knit_scarf` | Merino scarf | `neck` | Knit and fringe |
| `neckerchief` | Silk neckerchief | `neck` | Silk |
| `belt` | Leather belt | `waist` | Leather |
| `brooch` | Oval brooch | `chest` | Stone |
| `lapel_pin` | Enamel sprig pin | `chest` | Enamel |

The belt lies on the waistband of the trousers or the skirt. A top or a coat that hangs over the waistband covers it.

### Bags

Socket `chest`.

| ID | Piece | `color` |
| --- | --- | --- |
| `crossbody_bag` | Leather crossbody bag | Leather |
| `messenger_bag` | Canvas messenger bag | Canvas and webbing |
| `document_bag` | Structured document bag | Leather |
| `backpack` | Canvas day pack | Canvas and webbing |

The backpack lies along the back, from the shoulder blades to the small of the back, close to the body as [paediatricians advise for school bags](https://www.healthychildren.org/English/safety-prevention/at-play/Pages/Backpack-Safety.aspx), and leans and bends with it, also in a walk under a load. It lies on clothes that fit. A hood or a wide shirt gives way under it.

## Options

Every colour option takes a Three.js colour.

| Option | Parts | Values, default first |
| --- | --- | --- |
| `lens` | All glasses and sunglasses | Lens tint. The sunglasses have one by default. |
| `pattern` | `glasses`, `rectangle_acetate`, `cat_eye`, `browline`, `bold_acetate` | `solid`, `tortoise`, `crystal` or `matte`. The default is `tortoise` on `rectangle_acetate`, `crystal` on `cat_eye`, `matte` on `browline` and `solid` on the others. |
| `style` | `hijab` | `draped` (default) brings one end across the chest to the opposite shoulder. `tucked` ends at the neckline. With a `wheelchair_cape` it always ends there. |
| `trim` | `hijab` | Colour of the undercap at the forehead. The default is a slightly darker shade of the scarf colour. |
| `style` | `kippah` | `knitted` (default) or `velvet` |
| `trim` | `kippah`, `kufi` | Colour of the pattern on the knitted rim or of the embroidery |
| `style` | `turban` | `crossed` (default), `dumalla`, `patiala` or `safa` |
| `trim` | `turban` | Colour of the second cloth, the under-turban or the stripes. The default is that of the turban |
| `volume` | `turban` | Fullness of the wrap, from 0 to 1. The default is 0.55. |
| `stone` | `pendant`, `solitaire_ring`, `eternity_band`, `cocktail_ring` | Colour of the stones. The halo of `cocktail_ring` stays clear. |
| `material` | `headband` | `satin` or `acetate` |
| `material` | `barrette` | `tortoise` or `metal` |
| `set` | `hair_pins` | `bobby` or `pearl` |
| `knot` | `bandana` | `top` or `nape` |
| `side` | `barrette`, `snap_clips`, `hair_pins` | `l` or `r`, the side of the head |
| `finish` | All [hearing devices](#hearing-devices) | `metallic` or `matte`. The slim aid defaults to metallic champagne, the classic aid to matte beige and the processor to matte graphite. |
| `hairCover` | `cochlear_implant` | [How the hair falls over the transmitter](#with-hair). Choose `auto` (default), `over`, `mixed` or `exposed`. |
| `coilColor` | `cochlear_implant` | Colour of the coil cover. Accepts the same [colours as the housing](#hearing-devices). |
| `side` | `neckerchief`, `brooch`, `lapel_pin` | `l` or `r`, the side of the knot or pin |
| `side` | `crossbody_bag`, `messenger_bag` | The wearer's hip. Choose `left` or `l` (default) for a strap over the right shoulder, `right` or `r` for the left shoulder. |
| `side` | `document_bag` | `l` or `r`, the hip the bag hangs on |
| `charm` | `crossbody_bag`, `messenger_bag` | `tag` or `ball`, on a short chain at the ring of the strap |
| `strap` | `smart_watch` | `sport` or `milanese`. The woven steel loop takes no `color`. |
| `face` | `smart_watch` | `digital` or `analog` |
| `face` | `round_smart_watch` | `orbit` or `analog` |
| `case` | `smart_watch`, `round_smart_watch`, `fitness_band` | `midnight`, `silver`, `graphite`, `starlight` or a colour. The defaults are `midnight`, `starlight` and `graphite` respectively. |
| `metal` | `smart_watch`, `round_smart_watch`, `fitness_band` | `aluminium` (satin) or `steel` (polished) |
| `size` | `smart_watch`, `round_smart_watch`, `fitness_band` | Case height in millimetres. `smart_watch` picks 41 or 45 to suit the wrist, the others default to 41.2 and 37.2. |
| `metal`, `accent` | `multisport_watch`, `running_watch` | Colours of the hardware and of the highlights |
| `time`, `readings` | All watches | [Setting a watch](#setting-a-watch) |

```js
const human = assembleHuman(base, {
  hair: 'bob',
  wardrobe: ['basic_top', 'trousers'],
  accessories: [
    { id: 'cat_eye', pattern: 'tortoise', color: '#9a6a3c', lens: '#57533c' },
    { id: 'barrette', material: 'metal', side: 'r' },
    { id: 'pendant', stone: '#0f5a5e' },
    { id: 'brooch', color: '#6b1f2a', side: 'r' },
    { id: 'smart_watch', case: 'graphite', metal: 'steel', strap: 'milanese', face: 'analog' },
    { id: 'running_watch', socket: 'wrist_r', color: '#26334a', accent: '#e2722e' },
    { id: 'solitaire_ring', stone: '#9fc4e8' },
    { id: 'crossbody_bag', side: 'right' },
  ],
});
```

## Setting a watch

Pass `time` and `readings` when you assemble the figure. `setWatchTime(root, time, readings)` sets every watch under `root` later.

```js
import { assembleHuman, setWatchTime } from 'parametric-human';

const human = assembleHuman(base, {
  accessories: [
    { id: 'multisport_watch', time: '2027-03-09T08:15:00', readings: { heartRate: 71, steps: 2140 } },
    { id: 'gmt_watch', socket: 'wrist_r', time: '2027-03-09T08:15:00', readings: { gmtOffset: 6 } },
  ],
});

// Both watches, with the pulse on the one that shows it.
setWatchTime(human.root, '2027-03-09T08:16:30', { heartRate: 84 });

// The right wrist only.
setWatchTime(human.socket('wrist_r'), new Date(), { gmtOffset: -5 });
```

For a running watch, call `setWatchTime(human.root, new Date())` once a second.

| `time` | Result |
| --- | --- |
| `Date` | Local time and date |
| `'HH:MM'` or `'HH:MM:SS'` | That time on the default date |
| ISO date and time, such as `'2027-03-09T08:15'` | Read by `new Date`, so local unless it names an offset |
| `{ hours, minutes, seconds, day, weekday, month, year }` | Any subset. `weekday` counts from 0 for Sunday, `month` from 1. |
| Omitted | 10:09:36 on Monday 28 December 2026 |

Fields left out of an object take their default, and `weekday` does not follow from the date. Set it together with `day`. No built-in watch shows the month or year. A time that cannot be read throws.

Each `setWatchTime` call sets the time and date afresh: `'21:30'` puts the date back to 28 December. Readings you leave out keep their value.

| Reading | Watches | Meaning | Default |
| --- | --- | --- | --- |
| `gmtOffset` | `gmt_watch` | Hours from the main time to the zone of the 24-hour hand | 0 |
| `reserve` | `snow_dial_watch` | Power reserve from 0 (empty) to 1 (full) | 0.7 |
| `hour24` | Three digital watches | `false` counts 12 hours and lights PM after noon | `true` |
| `alarm` | Three digital watches | Lights the alarm mark | `false` |
| `signal` | Three digital watches | Lights the hourly signal mark | `false` |
| `heartRate` | `multisport_watch` | Beats per minute | 58 |
| | `running_watch` | Beats per minute | 142 |
| | Smartwatches and `fitness_band` | Beats per minute | 64 |
| `steps` | `multisport_watch` | Steps today | 6482 |
| | Smartwatches and `fitness_band` | Steps today | Grows with the time of day, up to 9600 at 21:00 |
| `stepGoal` | `multisport_watch`, smartwatches and `fitness_band` | Steps that fill the gauge | 10000 |
| `battery` | `multisport_watch` | Charge in percent | 86 |
| | Smartwatches and `fitness_band` | Charge in percent | 78 |
| `sunrise` | `multisport_watch` | `'HH:MM'` | `'07:42'` |
| `distance` | `running_watch` | Kilometres this week | 42.6 |
| `pace` | `running_watch` | Seconds per kilometre, or `'M:SS'` | 292 |

The smartwatches are `smart_watch` and `round_smart_watch`. The `orbit` face shows steps as a ring and `fitness_band` as a bar, without the count.

## With hair

Hats and headphones press the [hair](hair.md) below them to within about 4 mm of the scalp, so a full style such as `afro` fits under a beanie. Hair below the rim keeps its shape. Only the first hat or pair of headphones in `accessories` does this, so wear one at a time.

Import `registerHeadwraps` from `parametric-human/accessories/headwear` and call it once to add the hijab, turban, kippah and kufi to the library. The hijab covers all the hair. The turban leaves short cuts visible at the temples and nape and gathers longer styles inside. The kippah lies on top of the hair and the kufi presses what is under it. All four keep facial hair and are for adults.

Headbands, clips, pins and the bandana are laid on the styled hair and press only the strands under and around them. The band of a pair of headphones also runs over the hair.

Hearing aids taper built-in hairstyles around the fitted ear. Loose locks can still fall over the aid. Choose a short cut or a bun to keep it visible.

The implant coil sits against the scalp regardless of hairstyle. Set `hairCover` on each processor to control how the built-in hair falls over the coil and cable. For example, `{ id: 'cochlear_implant', socket: 'ear_r', hairCover: 'exposed' }` parts the hair on the right.

| `hairCover` | How the hair falls |
| --- | --- |
| `auto` | Medium and long loose styles, including curly bobs, long curls and locs, use `over`. Crops and tied styles use `mixed`. |
| `over` | The hair drapes over the coil and cable, rising slightly over the transmitter. |
| `mixed` | The centre of the coil shows through. Strands fall across the rim and cable. |
| `exposed` | The hair parts around the coil and cable to show both. |

Custom hairstyles keep their own geometry. On a bare head the processor, coil and cable are visible in every mode.

Scarves, necklaces and bags are fitted to the body and clothes. Long hair, ponytails and braids then fall over a scarf and the straps of a bag, and behind the bag itself, on a figure that stands still as well. Lengths that end at the shoulder keep their cut. [Hair physics](hair-physics.md) rests the free lengths on bag straps, headphone bands and implant coils, and on scarf and collar rims when asked to.

## Fit and motion

Assembly measures the skin of the finished figure, and where a part lies on clothes it measures those too. Each mesh serves both LODs. Earrings use the base’s earlobe landmarks and rings ignore the neighbouring fingers.

| Motion | Parts |
| --- | --- |
| Rigid on the socket | Eyewear, hats except the hijab, hair accessories, earrings, earbuds, headphones, hearing devices, `collar`, bracelets, watches and rings |
| Skinned to the body and clothes | The hijab, necklaces except `collar`, scarves, `belt`, `brooch` and `lapel_pin`. The links of `glasses_chain` are skinned and its ends stay on the temples. |
| Fitted again after every pose | Bags |

Skinned necklaces also lift clear of the collarbone when an arm rises or the head turns. This and the fitting of the bags happen in `human.setPose()`. With settled clothing, `evaluateLocomotionPose` and the [motion composer](motion-composer.md) also fit a bag at the hip to the moving thighs. During a walk it hangs clear of the swinging arms, a messenger or document bag behind the hip and a crossbody bag in front of the belly. It moves there and back over the first and last steps. In a composed walk it takes about 23 ms a picture on a 2023 laptop (Core Ultra 9 185H).

On somebody who kneels, squats, falls or [gets up from the floor](get-up.md) a bag lies against the leaning trunk, and its strap stays on the shoulder.

After direct bone edits, update the world matrices and call `human.plugins.get('accessories/<id>@<socket>').afterPose()`. For a bag the hook returns a generator. Run it to completion to apply the fit.

Accessories never affect floor or seat contact. Hearing devices leave room for glasses. Other combinations can overlap, such as a watch and a bracelet on the same socket. Tight grips can bring neighbouring fingers into contact with a band.

The three digital watches sit over a long sleeve. Wear `gmt_watch`, `saxon_watch`, `snow_dial_watch`, `mountain_dial_watch`, `multisport_watch` and `running_watch` with a bare forearm.

After [building both bases](building.md), run `HUMAN_BASES=build node --test tests/accessories*.test.mjs`. The suites check attachment, disposal, fit and intersections on both bases and LODs.

## What hangs loose

`hoop_large`, `huggie`, `pearl_drop`, the stone of `collar`, all necklaces but `choker`, `glasses_chain` and the charms of bags hang by gravity on adult figures and come to rest after every `setPose`. A necklace keeps its fitted shape up to 15 degrees of lean. From there to 30 degrees it goes over to a chain that hangs clear of the chest or lies on whatever is below it. The pendant, the locket and the medallion of `layered_chains` slide to the lowest point of their chain. If you turn or lay down the figure through its parent or root afterwards, call `settleHanging(figure)`. For a swing, pose the figure and then update the motion once a frame:

```js
import { createHangingMotion } from 'parametric-human/solvers';

const swing = createHangingMotion(human);
human.setPose({ joints: { head: { pitch: 20 } } });
swing.update(1 / 60);
swing.dispose(); // back to rest after every pose
```

For a film that can start anywhere, `swing.seek(time, poseAt)` replays the 1.5 seconds before `time`.

## Piercings of your own

`pierces(figure, { site, hardware })` puts a piercing on an adult figure, wherever you say. The pieces of the [table](#piercings) use it too. Child figures, and recipes with an `age` below 18, throw a RangeError.

`site` is in metres and axes of the figure in its bind pose, as `fittedPositions` gives the skin:

| Field | Meaning |
| --- | --- |
| `position` | Halfway between the two holes, up to 5 mm off the skin |
| `normal` | Unit vector out of the skin. For a hole through a fold, such as an earlobe, the way to its free edge |
| `tangent` | Unit vector across `normal`, from the second hole to the first. A stud has its head on the first |
| `biteMm` | Flesh between the holes, from 1 to 20 millimetres |
| `bone` | Joint that carries the piece, such as `head`. Where no skin is found within 5 mm, it follows this joint alone |

`hardware` is in millimetres:

| Field | Values |
| --- | --- |
| `kind` | `ring`, `clicker`, `horseshoe`, `barbell`, `curved_barbell` or `stud` |
| `gauge` | Thickness of the wire, from 0.5 to 3 |
| `diameter` | Of a ring. `'fit'` (default) takes the smallest from 5 mm that clears the skin by 0.3 mm, `[8, 10]` the same between two limits |
| `length` | Of a bar between its ends. By default it fits the holes |
| `ball` | Diameter of the ends, or `[first, second]`. `flat: true` gives a stud a disc, `back: true` one behind the fold that it goes through |
| `metal`, `gem` | As above. The gem sits on a stud, or on the second end of a bar |

This adds a second bar beside the one in the brow:

```js
import { Vector3 } from 'three';
import { assembleHuman, pierces } from 'parametric-human';

const pierced = assembleHuman(base, { accessories: ['eyebrow_barbell'] });
const [upper, lower] = pierced.plugins.get('accessories/eyebrow_barbell@eyebrow_l').holes.map(({ point }) => new Vector3(...point));
const second = pierces(pierced, {
  site: {
    position: upper.clone().lerp(lower, .5).add(new Vector3(.006, 0, -.002)),
    normal: [0, 0, 1], tangent: upper.clone().sub(lower).normalize(),
    biteMm: 1000 * upper.distanceTo(lower), bone: 'head',
  },
  hardware: { kind: 'curved_barbell', ball: 2.5, metal: 'gold' },
});
second.remove();
```

Rings hang in their holes within `swing`, two angles in degrees: in the plane of the ring and out of it, `[15, 15]` by default. `rest: 'hug'` lays a closed ring round the edge of a lip instead.

The skin is painted once, while the figure is made. For redness and a press at the holes, pierce from a [plugin](../CONTRACT.md#plugins) and give the same site to `pierces.paint`. A `site` may be a function `({ skin }) => site`, called once the skin is finished:

```js
import { definePlugin } from 'parametric-human';

const spec = { site: { position: [.045, 1.6, .06], normal: [0, 0, 1], tangent: [0, 1, 0], biteMm: 8, bone: 'head' }, hardware: { kind: 'curved_barbell' } };
const brow = definePlugin({
  id: 'second-brow',
  paint: context => pierces.paint(context, spec),
  install({ figure }) { pierces(figure, spec); },
});
```

## Jewellery set

`jewellery()` adds two studs, a ring and a bracelet. `side` (`'l'` or `'r'`) selects the ring and bracelet sockets. The plugin skips occupied sockets, so the watch below takes the bracelet’s place.

```js
import { jewellery } from 'parametric-human/examples/jewellery';

const set = jewellery({ side: 'r', metal: '#e0b478', stone: '#197e81' });
const dressed = assembleHuman(base, {
  wardrobe: ['basic_top', 'trousers', 'shoes'],
  accessories: [{ id: 'dress_watch', socket: 'wrist_r' }],
}, { plugins: [set] });
```

Name the `socket` of your own pieces, even the default one. The plugin knows the default sockets of `stud`, `ring`, `bracelet` and `watch` only.

## Custom accessories

[Register custom accessories](../CONTRACT.md#library) in `library.accessories` and pass `addMesh` a mesh in socket coordinates.

To let `setWatchTime` drive a custom watch, give a mesh a `userData.setTime(clock, readings)` function. `clock` holds the fields of the time above and the clockwise angles `hour`, `minute`, `second` and `day24` in radians from twelve. `readings` is whatever the caller passed, or `undefined`.

Let a part of your own hang with `hangs(figure, { socket, meshes, pivot, down, length, limits, damping })` in its `install`, in metres and radians of the socket. `pivot` is the point it hangs from, and `length` the way from there to its centre of mass. Pass the result as `parent` to hang a second piece below the first. `contact: { reach }` lets it rest on skin and clothes within that distance.

A chain, a cord or a strand has several nodes instead of one joint. `createHangingSolver` takes both kinds and knows no figure, so any `Object3D` can carry one:

```js
import { Object3D } from 'three';
import { createHangingSolver } from 'parametric-human/solvers';

const hook = new Object3D(), tag = new Object3D(), solver = createHangingSolver();
hook.add(tag);
const chain = solver.add({
  kind: 'chain', anchor: hook, radius: .001,
  rest: Array.from({ length: 10 }, (_, i) => [0, -.007 * i, 0]),
  held: [{ node: 0 }], load: [{ node: 9, mass: 5 }],
  contacts: [{ push: (p, r, out) => p.y < r && Boolean(out.set(0, r - p.y, 0)) }], // a floor
});
solver.add({ anchor: hook, parent: chain, node: 9, target: tag, pivot: [0, -.063, 0], length: .02 });
solver.settle();
hook.position.x = .1;
solver.update(1 / 60); // chain.body.points are the nodes in the world
```

Hold both ends for a cord between two points, with `object` and `at` for each if they are on different objects. Set `closed: true` for a loop that lies round something. `target` takes one object for each node, for links that you draw yourself. Give a load `slide: { from, to }` to let it run along the chain between two nodes, together with what hangs from its node.
