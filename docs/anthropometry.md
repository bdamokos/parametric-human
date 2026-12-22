# Body proportions

The builder sets arm lengths and shoulder placement from adult measurements. The legs retain MakeHuman’s proportions.

## Sources

| Source | Sample | Used for |
| --- | --- | --- |
| P. de Leva (1996), *Adjustments to Zatsiorsky-Seluyanov's segment inertia parameters*, J. Biomechanics 29(9), 1223–1230, Tables 2 and 4 | 15 women (mean 1.735 m) and 100 men (mean 1.741 m) | Upper arm, forearm, depth of the shoulder joint |
| [ANSUR II](https://www.openlab.psu.edu/ansur2/) (2012), public data | 975 women and 2,817 men in the US Army who reported their race as White only | Hand length, shoulder breadth, the place of the eyes and nine comparisons with the assembled bases |

The ANSUR II subset follows the population sampled by de Leva. Limb proportions vary across populations. Use [variants](building.md#adding-a-family) for other proportions.

## Target lengths

The builder reads fixed lengths in metres from each variant’s `proportions` in [`contract.json`](../contract.json). The table gives millimetres at the native stature of 1.745 m.

| Length (mm) | Female | Male | Origin |
| --- | ---: | ---: | --- |
| Shoulder joint to elbow joint | 276.7 | 282.3 | de Leva 275.1 and 281.7, scaled by stature |
| Elbow joint to wrist joint | 265.8 | 269.5 | de Leva 264.3 and 268.9, scaled by stature |
| Wrist joint to fingertip, hand flat | 187.6 | 188.9 | ANSUR II regression on stature, adjusted from stylion to wrist centre |
| Shoulder joint below the acromion | 33.9 | 34.6 | de Leva 33.7 and 34.5, scaled by stature |
| Half the breadth between the acromia | 190.9 | 206.3 | ANSUR II regression on stature |

Both bases use ANSUR II hand lengths. Its female sample includes 975 direct measurements, compared with 15 in de Leva’s estimate of 170.1 mm.

## Result

The comparison converts ANSUR II surface landmarks to joint centres using de Leva’s offsets. Values below are in millimetres for women and men respectively.

| Joint | Offset from landmark |
| --- | --- |
| Shoulder | 33.7 / 34.5 below the acromion |
| Elbow | 15.3 / 15.6 above the radiale |
| Wrist | 1.9 / 2.0 beyond the stylion |
| Hip | 2.8 / 3.2 above the trochanterion |
| Knee | Level with the lateral epicondyle |
| Ankle | Level with the lateral malleolus |

Survey columns give the mean ± one standard deviation as a fraction of stature.

| Share of stature | Female survey | Female base | Male survey | Male base |
| --- | ---: | ---: | ---: | ---: |
| Height of the eyes | 0.933 ± 0.005 | 0.935 | 0.935 ± 0.005 | 0.937 |
| Height of the shoulder joint | 0.799 ± 0.009 | 0.804 | 0.801 ± 0.010 | 0.807 |
| Upper arm | 0.160 ± 0.006 | 0.159 | 0.162 ± 0.006 | 0.162 |
| Forearm | 0.155 ± 0.005 | 0.152 | 0.161 ± 0.005 | 0.154 |
| Hand | 0.108 ± 0.004 | 0.107 | 0.108 ± 0.004 | 0.108 |
| Thigh | 0.233 ± 0.010 | 0.234 | 0.233 ± 0.011 | 0.242 |
| Lower leg | 0.244 ± 0.009 | 0.238 | 0.237 ± 0.008 | 0.252 |
| Height of the fingertips, arms straight down | 0.375 ± 0.012 | 0.386 | 0.369 ± 0.012 | 0.383 |
| Arm span | 1.007 ± 0.023 | 1.018 | 1.026 ± 0.024 | 1.055 |

The pupils stand 61.7 mm apart on the female base and 63.6 mm on the male. The survey gives 60.2 ± 3.2 mm and 63.3 ± 3.1 mm.

[The base tests](../tests/bases.test.mjs) allow two survey standard deviations per measure on each standard base. Arm span uses outstretched arms.

## Known differences

- The male base’s span exceeds the survey mean by 2.9% of stature. The rig omits shoulder blade retraction during arm extension.
- The female thigh is closer to the survey mean than to de Leva’s 368.5 mm. The male lower leg measures 439 mm, close to de Leva’s 441 mm at this stature and 1.9 standard deviations above the survey mean.
- Knuckle pivots sit 1–2 cm beyond the anatomical joints, at the base of the free fingers. Total hand length is unchanged.
