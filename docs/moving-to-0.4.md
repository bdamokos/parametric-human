# Moving from 0.3 to 0.4

Version 0.4 reads bodies of format 4, so the bases of 0.3 have to be built once more. Recipes, poses, seeds and the names of parts stay as they are, and figures keep their faces, builds and clothes.

| You use | Do this |
| --- | --- |
| any figure | [Renew the bases](#renew-the-bases) |
| packed bases | [Pack them again](#packed-bases) |
| a crowd | Nothing to play it, [bake again](#crowds) to match it with full figures |
| exported avatars | Export again, and look at [eight more joints](#eight-more-joints) if you retarget or list joints |
| parts, garments or plugins of your own | Look at [eight more joints](#eight-more-joints) and [your own data](#your-own-data) |

## Renew the bases

An old base stops with this message:

```
This base has format 3 and parametric-human 0.4.0 reads format 4. Build the base again. Recipes and poses stay as they are. See docs/moving-to-0.4.md
```

Update your checkout, or your fork, to 0.4 first. Then either

- [run **Build figures**](building.md#without-blender) in your fork and unpack the download into `build/`, without Blender, or
- build with your own [Blender and MPFB](building.md): `npm run build:bases` and `npm run verify:bases` for the two adults, and the commands for [children and teenagers](children.md#build-the-bases) and the [baby](babies.md#build-the-base).

Copy the new files to where your project serves them, and change their address or clear the cache if browsers may keep the old ones. A page that still gets an old file shows the message above.

## Three.js

0.4 works with [releases 187 and 188](three.md), as 0.3.5 does.

## Packed bases

Run `npx parametric-human pack` again after you renew the bases. `parametric-human.config.json` stays the same.

## Crowds

A crowd file from 0.3 plays as before. Bake it again if people step out of it as full figures, because their forearms and faces have changed slightly since.

## Eight more joints

The turn of the palm now runs along the forearm. Three joints on each side carry its skin and its sleeve: `lowerarm_twist_00`, `lowerarm_twist_01` and `lowerarm_twist_02`, each with `_l` and `_r`. Solvers and poses still write `lowerarm` and `hand`, and the new joints follow. A fourth joint on each side, `hand_half_l` and `hand_half_r`, stands in the wrist and bends half-way with the hand, so that the skin of a bent wrist stays round. An adult has 114 joints in place of 106.

- **Find joints by name.** `figure.bones.hand_l` works in every version. A number in `skeleton.bones` does not.
- **`lowerarm_l` and `lowerarm_r` carry no skin.** Code that looks for the skin of the forearm by its weights has to count the three new joints, and `hand_half` between them and the hand.
- **What sits at the wrist** follows `lowerarm_twist_02`. `human.socket('wrist_l')` hangs there by itself, and watches and bracelets turn with the skin. Move an object of your own from `lowerarm_l` to the socket if it should turn with the wrist.
- **Clips and poses for the old joints** play as before, because the new joints follow `lowerarm` and `hand` whenever the scene updates.
- **Retargeting** leaves the new joints alone: map `lowerarm` and `hand` only. Exported avatars turn the new joints by constraints, or by keys in their clips.
- `distributeForearmTwist` is gone, since the joints turn by themselves. `measureForearmTwist` still tells how far a forearm has turned.

## Your own data

Whatever you have stored for each point of a base, such as weights, masks or painted maps by vertex, belongs to that base. Make it again for the new one. `bindGarment`, `transferSkin` and `cutGarment` read the skin of the figure, so garments made with them need nothing.
