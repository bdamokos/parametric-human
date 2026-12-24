// Infant anthropometry for 3 to 12 months (metres and kilograms).
// Sources:
//   WHO Child Growth Standards (2006), length-for-age, weight-for-age, and
//   head-circumference-for-age 50th percentiles (boys and girls).
//   Snyder, R. G. et al. (1977), Anthropometry of Infants, Children, and
//   Youths to Age 18 (UMTRI / NIST Anthrokids), 3-12 month infant cohorts.
export default {
  source: 'WHO Child Growth Standards (2006); Snyder et al. (1977) infant cohorts (3-12 months)',
  referenceMonths: 6,
  rangeMonths: [3, 12],
  // Pooled and sex-specific WHO medians at 3, 6, 9, 12 months.
  who: {
    3: {
      length: { mean: 0.606, sd: 0.021, boys: 0.614, girls: 0.598 },
      weight: { mean: 6.10, sd: 0.72, boys: 6.40, girls: 5.80 },
      headCircumference: { mean: 0.400, sd: 0.013, boys: 0.405, girls: 0.395 },
    },
    6: {
      length: { mean: 0.667, sd: 0.023, boys: 0.676, girls: 0.657 },
      weight: { mean: 7.60, sd: 0.88, boys: 7.90, girls: 7.30 },
      headCircumference: { mean: 0.428, sd: 0.013, boys: 0.433, girls: 0.422 },
    },
    9: {
      length: { mean: 0.711, sd: 0.024, boys: 0.720, girls: 0.701 },
      weight: { mean: 8.55, sd: 0.98, boys: 8.90, girls: 8.20 },
      headCircumference: { mean: 0.444, sd: 0.014, boys: 0.450, girls: 0.438 },
    },
    12: {
      length: { mean: 0.749, sd: 0.025, boys: 0.757, girls: 0.740 },
      weight: { mean: 9.25, sd: 1.05, boys: 9.60, girls: 8.90 },
      headCircumference: { mean: 0.455, sd: 0.014, boys: 0.461, girls: 0.449 },
    },
  },
  // Reference 6-month segment dimensions in metres (mean, sd) for the base mesh.
  // Head-to-body ratio is ~1:4.27 (0.156 m head height vs 0.667 m supine length).
  dimensions: {
    6: {
      stature: [0.667, 0.023],
      crownRump: [0.426, 0.016],
      headCircumference: [0.428, 0.013],
      headHeight: [0.156, 0.007],
      headBreadth: [0.114, 0.005],
      headLength: [0.146, 0.006],
      neckLength: [0.022, 0.003],
      neckCircumference: [0.228, 0.012],
      biacromial: [0.148, 0.009],
      shoulderBreadth: [0.174, 0.011],
      chestBreadth: [0.140, 0.009],
      chestDepth: [0.114, 0.008],
      chestCircumference: [0.432, 0.022],
      waistCircumference: [0.425, 0.024],
      hipBreadth: [0.142, 0.009],
      hipCircumference: [0.435, 0.023],
      upperArmLength: [0.118, 0.007],
      forearmLength: [0.104, 0.006],
      handLength: [0.076, 0.005],
      handBreadth: [0.044, 0.003],
      upperArmCircumference: [0.142, 0.011],
      forearmCircumference: [0.132, 0.010],
      wristCircumference: [0.102, 0.007],
      thighLength: [0.132, 0.009],
      calfLength: [0.116, 0.008],
      footLength: [0.098, 0.006],
      footBreadth: [0.045, 0.003],
      thighCircumference: [0.235, 0.020],
      calfCircumference: [0.168, 0.013],
      ankleCircumference: [0.118, 0.008],
    },
  },
  // Craniofacial measurements at 6 months (metres). Infant irises are already
  // ~95% of adult diameter (11.0 mm vs 11.8 mm), giving characteristic large eyes.
  face: {
    interpupillary: 0.0435,
    innerCanthus: 0.0255,
    outerCanthus: 0.0685,
    lidOpening: 0.0086,
    irisDiameter: 0.0110,
  },
};
