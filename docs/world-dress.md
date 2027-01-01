# Dress from around the world

An abaya, a kilt, a kimono and a sari for adults, cut and worn as the sources at the end describe, and a cape for people who use a wheelchair. Each loads on its own, so a page downloads only what it wears.

| ID | Slot | Import | Adds it to the library |
| --- | --- | --- | --- |
| `abaya` | `top` + `bottom` | `parametric-human/wardrobe/abaya` | `registerAbaya()` |
| `kilt` | `bottom` | `parametric-human/wardrobe/kilt` | `registerKilt()` |
| `kimono` | `top` + `bottom` | `parametric-human/wardrobe/kimono` | `registerKimono()` |
| `sari` | `top` + `bottom` | `parametric-human/wardrobe/sari` | `registerSari()` |
| `wheelchair_cape` | `outerwear` | `parametric-human/wardrobe/wheelchair-cape` | `registerWheelchairCape()` |

`registerWorld()` from `parametric-human/wardrobe/world` adds all five.

```js
import { assembleHuman } from 'parametric-human';
import { registerHeadwraps } from 'parametric-human/accessories/headwear';
import { registerWorld } from 'parametric-human/wardrobe/world';

registerWorld();
registerHeadwraps();
assembleHuman(base, { wardrobe: [{ id: 'sari', color: '#1f5a4c', trim: '#c79a45', blouse: '#7a2a3a' }] });
assembleHuman(base, { wardrobe: ['kimono'] });
assembleHuman(base, { wardrobe: ['abaya', 'penny_loafer'], accessories: ['hijab'] });
assembleHuman(base, { wardrobe: ['western_shirt', 'kilt', 'derby'] });
assembleHuman(base, { wardrobe: ['long_sleeve', 'seated_trousers', 'derby', 'wheelchair_cape'] });
```

Every piece fits both adult bases. The notes below say who usually wears it, so that a scene can be cast with care. They are not rules.

Wide sleeves, the end of the sari and the cape hang freely. They are laid anew in every pose, over the arms, the lap and the clothes below, and lie the same way each time that pose comes back.

Laying them is work for every frame, on top of what the skirts and trousers of the figure take: 4 to 7 ms for the cape, for the two sleeves of the kimono or the abaya, or for the end of the sari, measured with Node.js on an Intel Core Ultra 9 185H that was busy with other work. A figure that does not move costs nothing. For a crowd, or for a phone, take the sari with its end tucked in.

## Sari

One straight length of cloth, 4 to 8 metres long and 60 to 120 cm wide, without a cut or a seam, over a blouse and a petticoat. This is the Nivi drape, which comes from the Deccan and is the one most often seen today. The cloth goes once round the waist, is folded into pleats that are tucked in below the navel, goes round once more and crosses the chest over the left shoulder. The end, called *pallu*, *aanchal* or *pallav*, hangs down the back.

There are many other ways to drape a sari. In Gujarat, for one, the end comes forward over the right shoulder. The sari is worn by women across South Asia. The draped garment of men is the dhoti.

| Option | Meaning |
| --- | --- |
| `color` | The cloth |
| `trim` | The borders and the bands across the end |
| `blouse` | The blouse, or *choli* |
| `end` | `'back'`, the default, lets the end hang. With `'waist'` it goes round the back, under the right arm, and is tucked in beside the pleats |

Choose `end: 'waist'` for a chair with a back, for a wheelchair and for work. An end that hangs lies on the seat behind the wearer, and would go through the back of a chair. Koli women in Mumbai, for example, bring the end of their *lugra* round to the front so that it stays in place while they work.

## Kimono

Cut in straight lengths from one narrow bolt, with sleeves that hang down as bags. **Everybody wears it left side over right.** Right over left is for the dead, so the drape has no option to turn it round.

`style` sets what differs between the kimono of women and that of men. Without it, the base decides.

| | `women` | `men` |
| --- | --- | --- |
| Sleeve | Open at the inner edge below the shoulder | Sewn shut to the body |
| Length | Longer than the wearer and taken up in a fold at the hip, the *ohashori* | Cut to length |
| Collar | Stands away from the nape | Close to the neck |
| Sash (*obi*) | Broad, tied in the *taiko* or drum at the back, with a cord round it (*obijime*) and a scarf at its upper edge (*obiage*) | A stiff, narrow *kaku obi*, lower on the waist, with a flat knot |

`color` dyes the cloth and `obi` the sash.

People who stand about put a hand on the hip in a woman’s kimono and fold their arms in a man’s. The other way round they do it only [by name](life.md#ordinary-ways-to-stand): folded tightly, or with the elbow far out, an arm can show through the sleeve.

## Abaya

A loose robe that some Muslim women wear over their clothes when they go out, in the Gulf usually black. This is the shoulder abaya with sleeves that widen towards the hand, closed in front. It can be worn with a headscarf, which is an accessory of its own: [`hijab`](accessories.md#with-hair). `trim` colours the thread along the front and the sleeves. People fold their arms in it, and put a hand on the hip only [by name](life.md#ordinary-ways-to-stand), because that crumples the sleeve.

## Kilt

A length of tartan with two flat aprons in front and knife pleats round the sides and the back. The outer apron closes on the wearer's right with straps and buckles, and the pin goes through that apron alone. The hem, which is the selvedge of the cloth, comes to the middle of the kneecap. The pleats are folded to the sett: together they show the whole pattern again.

The tartan is made from `color`, `second` and `trim` and belongs to no clan, district or regiment. Set `sporran: false` to leave the pouch out. Kilts are worn above all by men, in Scotland and by people with ties to it, and also by dancers and pipers of any gender.

## Cape for wheelchair users

Long in front to cover the lap and the knees, short at the sides and the back, so that it stays clear of the wheels and nobody sits on it. No arm has to go through a sleeve, and the hands are free for the rims. Pairs of magnets under the flap close the front. The stitched squares show where they sit. `trim` colours the band along the hem, a pale one that shows up in the dark. Wear it over a top without a hood.

The cape is cut wider than a half circle, so that it falls in folds and drapes over a raised arm. It follows the shoulders and hangs from there. A `hijab` worn with it ends at its neckline.

The [`easy_jacket`](wardrobe.md#dressing-for-a-seated-pose) also closes with magnets when you set `closure: 'magnets'`.

> Magnets can disturb a pacemaker or an implanted defibrillator. Makers of these devices advise a distance of at least 15 cm (6 inches). If a scene shows such clothes as products, say so there too.

## Turbans

The [`turban`](accessories.md#with-hair) can be tied in four ways with `style`.

| `style` | Shape |
| --- | --- |
| `crossed` | Turns that cross at the brow. The default |
| `dumalla` | A tall dome of thin, tight layers over the ears, wound from two cloths. `trim` dyes the first one, which shows at the brow. Worn by Sikh men and women |
| `patiala` | *Patiala shahi*, a Sikh style from the Punjab: clear, even layers, the *larrs*, on both sides, which meet above the brow and cover the ears. A turban with layers on one side only is a style of its own. `trim` dyes the under-turban that shows at the brow |
| `safa` | Twisted coils as worn in Rajasthan, with one end down the back. `trim` dyes the stripes |

For Sikhs the turban, or *dastar*, is an article of faith and covers uncut hair. Do not put a hat over it, and do not use it as fancy dress.

## Sources

- Sari: [Sari](https://en.wikipedia.org/wiki/Sari), Wikipedia, on the length, the Nivi drape and its names. [The lugra of the Kolis of Mumbai](https://exhibits.jioinstitute.edu.in/spotlight/traditional-dress-of-the-kolis-of-mumbai/catalog/5e8ee72390f7ce387cf26c6c20e6d19d), Jio Institute, on an end tucked in for work.
- Kimono: [Left side over right](https://www.vam.ac.uk/articles/kimono), Victoria and Albert Museum. [How to sew a kimono](https://kimono-bunka.ynu.ac.jp/nuikata_en/01/07.html) and [How to dress](https://kimono-bunka.ynu.ac.jp/kitsuke_en_m/05.html), Yokohama National University. [Kimono](https://en.wikipedia.org/wiki/Kimono) and [Obi](https://en.wikipedia.org/wiki/Obi_(sash)), Wikipedia. On right over left: [Life and left-handed meteorites](https://japantimes.co.jp/news/2008/04/09/national/science-health/life-and-left-handed-meteorites), The Japan Times, and [the white kimono of ghosts](https://hyakumonogatari.com/2012/04/04/what-is-the-white-kimono-japanese-ghosts-wear/).
- Abaya: [Abaya](https://en.wikipedia.org/wiki/Abaya), Wikipedia, and [the abaya in the Emirates](https://thezay.org/uae-abaya), The Zay Initiative.
- Kilt: [How to put on a kilt](https://cmna.org/kilt-guide), Clan Mackintosh of North America, on the buckles, the pin and the hem. [Kilt](https://en.wikipedia.org/wiki/Kilt), Wikipedia, on the aprons and the pleats.
- Turbans: on the Patiala style, [Turbaned glory](https://tribuneindia.com/news/turbaned-glory-363169) and [Mastering the art of tying turban](https://www.tribuneindia.com/news/ludhiana/mastering-the-art-of-tying-turban-this-summer), The Tribune. [Dastar](https://en.wikipedia.org/wiki/Dastar) and [Pagri](https://en.wikipedia.org/wiki/Pagri_(turban)), Wikipedia.
- Magnets: [Jewelry with magnetic closures](https://www.medtronic.com/en-us/heart-device-answers/search-results/search-result.can-someone-with-a-heart-device-wear-jewelry-with-magnetic-closures.html), Medtronic, and [Magnets in phones and watches](https://www.fda.gov/radiation-emitting-products/cell-phones/magnets-cell-phones-and-smart-watches-may-affect-pacemakers-and-other-implanted-medical-devices), FDA.
