# Body proportions

The bases have the arm lengths and shoulder height of measured adults. MakeHuman's own defaults do not: its female arms are about 10% too short, its male hands are 10% too long, and its shoulder marker lies level with the armpit. The builder corrects all three.

## Sources

| Source | Sample | Used for |
| --- | --- | --- |
| P. de Leva (1996), *Adjustments to Zatsiorsky-Seluyanov's segment inertia parameters*, J. Biomechanics 29(9), 1223–1230, Tables 2 and 4 | 15 women (mean 1.735 m) and 100 men (mean 1.741 m) | Upper arm, forearm, depth of the shoulder joint |
| [ANSUR II](https://www.openlab.psu.edu/ansur2/) (2012), public data | US Army personnel who report their race as White only: 975 women, 2817 men | Hand length, shoulder breadth, and an independent check of everything |

The check uses that part of ANSUR II because de Leva's sample is also Caucasian, and limb lengths relative to stature differ between populations. Other proportions can be added as [variants](building.md#adding-a-family).

## Target lengths

These are in `contract.json` under each variant's `proportions`, in metres at the native height of 1.745 m.

| Length (mm) | Female | Male | Origin |
| --- | ---: | ---: | --- |
| Shoulder joint to elbow joint | 276.7 | 282.3 | de Leva 275.1 and 281.7, scaled by stature |
| Elbow joint to wrist joint | 265.8 | 269.5 | de Leva 264.3 and 268.9, scaled by stature |
| Wrist joint to fingertip, hand flat | 187.6 | 188.9 | ANSUR II regression on stature, less 1.9 from stylion to the wrist joint |
| Shoulder joint below the acromion | 33.9 | 34.6 | de Leva 33.7 and 34.5, scaled by stature |
| Half the breadth between the acromia | 190.9 | 206.3 | ANSUR II regression on stature |

De Leva gives a shorter hand for women, 170.1 mm, from 15 subjects. The survey measures hand length directly on 975, so it is used for both.

## Result

ANSUR II has surface landmarks. De Leva's offsets turn them into joint centres: the shoulder 33.7 mm (women) or 34.5 mm (men) below the acromion, the elbow 15.3 or 15.6 mm above the radiale, the wrist 1.9 or 2.0 mm beyond the stylion, the hip 2.8 or 3.2 mm above the trochanterion. The knee is taken level with the lateral epicondyle, and the ankle level with the lateral malleolus. All values are shares of the stature.

| Share of stature | Female survey | Female base | Male survey | Male base |
| --- | ---: | ---: | ---: | ---: |
| Height of the shoulder joint | 0.799 ± 0.009 | 0.804 | 0.801 ± 0.010 | 0.807 |
| Upper arm | 0.160 ± 0.006 | 0.159 | 0.162 ± 0.006 | 0.162 |
| Forearm | 0.155 ± 0.005 | 0.152 | 0.161 ± 0.005 | 0.154 |
| Hand | 0.108 ± 0.004 | 0.107 | 0.108 ± 0.004 | 0.108 |
| Thigh | 0.233 ± 0.010 | 0.234 | 0.233 ± 0.011 | 0.242 |
| Lower leg | 0.244 ± 0.009 | 0.238 | 0.237 ± 0.008 | 0.252 |
| Height of the fingertips, arms straight down | 0.375 ± 0.012 | 0.386 | 0.369 ± 0.012 | 0.383 |
| Arm span | 1.007 ± 0.023 | 1.018 | 1.026 ± 0.024 | 1.055 |

`tests/bases.test.mjs` holds these survey values and accepts a difference of up to two sample standard deviations for each measure on each standard base. The sample and this tolerance do not establish population coverage for other builds. It measures the assembled figure, with the arms held out to the side for the span.

## Known differences

- The male span is on the long side, although each segment is close to its source. In people the shoulder blades draw together when the arms are held out, and the rig does not model that.
- The legs are MakeHuman's own. De Leva's female thigh (368.5 mm) is much shorter than in the survey, so the sources disagree there and the base lies on the survey's side. The male lower leg (439 mm) matches de Leva (441 mm at this stature) and is 1.9 standard deviations above the survey.
- The knuckle joints lie at the base of the free fingers, about 1 to 2 cm beyond the true joint. The length of the whole hand is not affected.
