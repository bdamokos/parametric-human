// How a cloth folds over a bent arm. Lengths are in metres.
//
// wave   spacing of the folds along the threads where they leave the crook
// grow   how much wider they lie apart for each metre along the arm
// depth  height of the deepest fold above the mean surface
// sharp  0 rolls as a wave, 1 folds to a crease, below 0 swells between seams
// cross  share of a second set of folds, which breaks the first into diamonds
// wander irregularity of their course and height
// reach  distance along the arm over which they die out
// round  how far round the arm they run, from the crook at 0 to the back at 1
// fan    how much they spread from the crook towards the back
// skew   metres they climb the arm for each radian round it, the second set the
//        other way
// stiff  resistance to bending, and swell the length a buckle may take up
// point  how far the tip of the elbow stands out, taut how straight the cloth
//        runs to it, thick how wide it goes round that tip instead
// thin   how thick the arm is for the sleeve, 1 for one that is cut to fit it
// hug    how flat it lies behind the arm, from 0 for a round tube to 1
// spread how much a closed elbow widens along its hinge, 1 for loose cloth
const fold = values => ({ wave: .04, grow: .3, depth: .009, sharp: .3, cross: 0, wander: .3, reach: .1, round: .6, fan: .1, skew: 0,
  stiff: .008, swell: .6, point: .08, taut: 0, thick: 1, slack: .03, gap: .0014, spread: .4, ...values });

const shirting = fold({ wave: .027, grow: .12, depth: .0115, sharp: .9, cross: .5, wander: .8, reach: .17, round: .80, fan: .12, skew: .008,
  stiff: .0010, swell: 1.2, point: .27, taut: 1, slack: .10, gap: .0010, hug: 1, spread: 1, thick: 0 });
// Thick cloth lays a few deep folds from the crook towards the point of the elbow,
// and goes round that point in a wide curve.
const knit = fold({ wave: .048, depth: .021, reach: .10, round: .74, fan: .35, skew: .01, stiff: .0065 });
// Both close cuts gather in shallow folds near the crook. The jacket's
// lining bridges the hollow behind the elbow where a stretch knit draws in.
export const lined = fold({ wave: .065, grow: .2, depth: .008, sharp: 0, cross: .25, round: .66, skew: .008,
  stiff: .010, swell: .2, point: .10, taut: .45, spread: .25, thick: 0 });
export const close = { ...lined, thin: .92, hug: 1 };
const suiting = fold({ wave: .058, grow: .3, depth: .0170, sharp: .5, wander: .25, reach: .085, round: .72, fan: .3, skew: .010,
  stiff: .012, swell: .4 });
const melton = fold({ wave: .065, grow: 0, depth: .026, sharp: .1, wander: .2, reach: .12, round: .74, fan: .3, skew: .01,
  stiff: .014, swell: .5, slack: .02, gap: .002 });
const quilt = fold({ wave: .060, grow: 0, depth: .0140, sharp: -1, wander: .12, reach: 1, round: 1.4, fan: 0,
  stiff: .012, swell: .5, point: 0, slack: 0, gap: .002, thick: 0 });
const leather = fold({ wave: .050, grow: .2, depth: .0165, sharp: 1, cross: .7, wander: .55, reach: .11, round: .74, fan: .2, skew: .020,
  stiff: .003, slack: .04 });
// The smooth shell of a sports jacket.
const shell = fold({ ...shirting, wave: .030, sharp: .6, point: .08, taut: 0, thick: 1, spread: .4 });
const denim = fold({ wave: .040, grow: .1, depth: .0125, sharp: .75, cross: 1, wander: .3, reach: .12, round: .70, fan: .0, skew: .024,
  stiff: .0020, swell: 1, slack: .05 });

export const fabrics = {
  oxford: shirting, crepe: shirting, satin: shirting, linen: shirting, cotton: knit, pique: knit,
  knit, rib: { ...knit, wave: .042, depth: .015 }, wool: { ...knit, depth: .018 }, cashmere: knit, fleece: knit,
  hopsack: suiting, tweed: suiting, twill: suiting, canvas: { ...denim, wave: .055, depth: .016 }, melton, denim, leather,
  nylon: shell,
};
export const sleeveFabric = ({ weave, slot }) => slot !== 'outerwear' ? fabrics[weave] ?? fold() : { nylon: quilt, satin: shell }[weave] ?? fabrics[weave] ?? fold();
