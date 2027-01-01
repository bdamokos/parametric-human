# Sources and licences

Source code uses the [MIT licence](LICENSE). Bence Damokos dedicates the generated models, procedural geometry and textures, and gallery renders to the public domain under [CC0 1.0 Universal](LICENSE-CC0). [Creative Commons](https://creativecommons.org/publicdomain/zero/1.0/) explains the dedication.

Textured GLBs list the local MakeHuman inputs in `appearance.assetIds`.

| Source | Use |
| --- | --- |
| [Blender](https://www.blender.org/about/license/) 5.2.6 LTS | Python builder, glTF import and export, Cycles and OpenImageDenoise |
| [MPFB](https://static.makehumancommunity.org/mpfb/docs/getting_started.html) 2.0.18 | GPL build-time Blender extension. The [MakeHuman licence notes](https://static.makehumancommunity.org/about/license.html) distinguish code from CC0 assets |
| MakeHuman core data in MPFB | CC0 base mesh and UV layout, macro and expression targets, `rig.game_engine.json` and `weights.game_engine.json`. See the [shape recipes](blender/human/shapes.py) |
| [MakeHuman system assets](https://static.makehumancommunity.org/assets/assetpacks/makehuman_system_assets.html), `makehuman_system`, CC0 | Adult skin samples from `middleage_caucasian_female` and `middleage_caucasian_male`. The baker masks the pigment to the face, upper neck and hands and generates pores, normals and roughness |
| Same CC0 pack | `eyebrow008`, `eyebrow012`, `eyelashes01` and `bluegreen` (`eyes/materials/bluegreen_eye.png`) |
| [Warp](https://github.com/NVIDIA/warp) 1.20.1, Apache-2.0, with NumPy, SciPy and Matplotlib | Build-time simulation of the [sewn shirt](docs/building.md#clothes). Its patterns are drafted in [`blender/clothes/`](blender/clothes/shirt.py) from measures of the bases |
| [Three.js](https://github.com/mrdoob/three.js/blob/r187/LICENSE) r187 and [pngjs](https://www.npmjs.com/package/pngjs) 7 | Runtime, glTF loader and Node PNG decoding, MIT |
| [Blood](https://github.com/anomalyco/blood/blob/v0.0.28/LICENSE) 0.0.28, Copyright (c) 2026 Anomaly, MIT | Compiles `kernels/` to `src/shared/kernels.wasm`, which holds its memory allocator. Not needed to use the package |
| [ImageMagick](https://imagemagick.org/) 7 and [DejaVu](https://dejavu-fonts.github.io/) Sans and Sans Mono | Gallery labels, layout and WebP encoding |
| [de Leva, 1996](https://pubmed.ncbi.nlm.nih.gov/8872282/) and [ANSUR II](https://www.openlab.psu.edu/datasets/ansur2/) | [Arm lengths, shoulder geometry and eight survey comparisons](docs/anthropometry.md) |
| [NCD-RisC, 2016](https://doi.org/10.7554/eLife.13410) (stature) and NCD-RisC, Nature 653:510–518, 2026 (body mass index), CC BY 4.0. UN World Population Prospects 2024, CC BY 3.0 IGO | [Populations](docs/anthropometry.md#where-the-numbers-come-from) by country, age and sex in `src/population/country-data.mjs` and `region-data.mjs`, resampled, combined and rounded. These two files stay under their sources’ terms |
| NHANES III, NHANES 1999–2002 and NHANES 2017–2023 (US National Center for Health Statistics) and ANSUR II, public use | Coefficients fitted in `src/population/structure-data.mjs` and `walker-data.mjs`. No participant records |
| DREES, Enquête Autonomie 2022 en logement ordinaire, updated 12 November 2025 (France, [free reuse as public information](https://drees.solidarites-sante.gouv.fr/article/mentions-legales) under book III of the Code des relations entre le public et l’administration), NHIS 2022–2024 (US National Center for Health Statistics, public use) and [Gell et al. 2015](https://pmc.ncbi.nlm.nih.gov/articles/PMC4439269/) | Shares of people with a mobility aid by age and sex in `src/population/aid-data.mjs`. No participant records |
| WHO/UNICEF estimates of national immunization coverage, 2026, through [Our World in Data](https://ourworldindata.org/grapher/bcg-immunization-coverage-for-tb-among-1-year-olds), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), and facts from the [papers named in the guide](docs/anthropometry.md#vaccination-scars) | Shares of children with BCG by country and year in [`vaccines.mjs`](src/population/vaccines.mjs), reduced to a few years and rounded |
| [NCD Risk Factor Collaboration, 2020](https://doi.org/10.1016/S0140-6736(20)31859-6), data from [ncdrisc.org](https://www.ncdrisc.org/data-downloads-height.html), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Mean stature of [children](docs/children.md) by region, sex and age, averaged or rounded to a millimetre in [`stature-data.mjs`](src/children/stature-data.mjs) |
| [Snyder et al., 1977](https://math.nist.gov/~SRessler/anthrokids/) | Body dimensions of [children](docs/children.md) aged 2 to 13, of girls and boys of 15 and 17 years, and of a [baby](docs/babies.md) of six months |
| [WHO Child Growth Standards, 2006](https://www.who.int/tools/child-growth-standards) | Median length and weight of [babies](docs/babies.md#size) from 3 to 12 months by sex, rounded |
| [Voss et al., 2020](https://doi.org/10.1016/j.gaitpost.2020.05.010) | Speed, step length and variability of the child walk |
| [Ludewig et al., 2009](https://pmc.ncbi.nlm.nih.gov/articles/PMC2657311/) and McClure et al., 2001 | [Shoulder rhythm](docs/solvers.md), with an animation approximation above the measured range |
| [Cao et al., 2021](https://doi.org/10.3390/app11135857) | Joint proportions for the [finger chains](src/solvers/grip-hand.mjs) |
| [Mathiowetz et al., 1985](https://pubmed.ncbi.nlm.nih.gov/3970660/) | Adult grip, tip pinch and palmar pinch reference forces by hand |
| [Seo and Armstrong, 2009](https://pmc.ncbi.nlm.nih.gov/articles/PMC6756432/) | Finger pad sliding friction on aluminium and rubber for the [load solver](docs/solvers.md#grips-and-loads) |
| Nelson, *Wheeler's Dental Anatomy, Physiology and Occlusion*, and Braun et al., 1998, *The form of the human dental arch* | Crown sizes and arch form of the [mouth](docs/mouth.md) |

The library generates the teeth, gums, tongue, hairstyles, strand atlas, garments, fabric patterns, footwear, accessories, beard and tattoo procedurally.
