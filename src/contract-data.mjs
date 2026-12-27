// Generated from contract.json by scripts/make-contract.mjs. Do not edit.
export default {
  "name": "parametric-human",
  "version": "0.2.6",
  "schema": 3,
  "parts": {
    "body": {
      "coarse": 20,
      "full": 3,
      "round": 1,
      "smooth": 0.6,
      "displaced": 0.25
    },
    "skin": {
      "plain": 20,
      "mapped": 4,
      "layered": 1.5
    },
    "eyes": {
      "painted": 20,
      "layered": 4,
      "fine": 0.5
    },
    "hair": {
      "solid": 20,
      "cards": 3,
      "dense": 1,
      "strands": 0.5
    },
    "cloth": {
      "plain": 20,
      "woven": 2,
      "draped": 1.5
    },
    "trim": {
      "simple": 20,
      "fitted": 2,
      "fine": 0.5
    },
    "motion": {
      "joints": 20,
      "settled": 5
    }
  },
  "levels": {
    "crowd": {
      "pixels": 200,
      "parts": {
        "body": "coarse",
        "skin": "plain",
        "eyes": "painted",
        "hair": "solid",
        "cloth": "plain",
        "trim": "simple",
        "motion": "joints"
      }
    },
    "live": {
      "pixels": 1080,
      "parts": {
        "body": "round",
        "skin": "mapped",
        "eyes": "layered",
        "hair": "cards",
        "cloth": "woven",
        "trim": "fitted",
        "motion": "settled"
      }
    },
    "preview": {
      "seconds": 4,
      "pixels": 2160,
      "parts": {
        "body": "smooth",
        "skin": "layered",
        "eyes": "fine",
        "hair": "dense",
        "cloth": "draped",
        "trim": "fine",
        "motion": "settled"
      }
    },
    "still": {
      "seconds": 300,
      "pixels": 4320,
      "parts": {
        "body": "smooth",
        "skin": "layered",
        "eyes": "fine",
        "hair": "strands",
        "cloth": "draped",
        "trim": "fine",
        "motion": "settled"
      }
    },
    "film": {
      "seconds": 3600,
      "pixels": 8640,
      "parts": {
        "body": "displaced",
        "skin": "layered",
        "eyes": "fine",
        "hair": "strands",
        "cloth": "draped",
        "trim": "fine",
        "motion": "settled"
      }
    }
  },
  "units": {
    "length": "metre",
    "up": "+Y",
    "forward": "+Z",
    "left": "+X"
  },
  "skeleton": {
    "bones": {
      "Root": null,
      "pelvis": "Root",
      "spine_01": "pelvis",
      "spine_02": "spine_01",
      "spine_03": "spine_02",
      "neck_01": "spine_03",
      "head": "neck_01",
      "clavicle_l": "spine_03",
      "scapula_l": "clavicle_l",
      "upperarm_l": "scapula_l",
      "lowerarm_l": "upperarm_l",
      "hand_l": "lowerarm_l",
      "thumb_01_l": "hand_l",
      "thumb_02_l": "thumb_01_l",
      "thumb_03_l": "thumb_02_l",
      "index_01_l": "hand_l",
      "index_02_l": "index_01_l",
      "index_03_l": "index_02_l",
      "middle_01_l": "hand_l",
      "middle_02_l": "middle_01_l",
      "middle_03_l": "middle_02_l",
      "ring_metacarpal_l": "hand_l",
      "ring_01_l": "ring_metacarpal_l",
      "ring_02_l": "ring_01_l",
      "ring_03_l": "ring_02_l",
      "pinky_metacarpal_l": "hand_l",
      "pinky_01_l": "pinky_metacarpal_l",
      "pinky_02_l": "pinky_01_l",
      "pinky_03_l": "pinky_02_l",
      "thigh_l": "pelvis",
      "calf_l": "thigh_l",
      "foot_l": "calf_l",
      "ball_l": "foot_l",
      "clavicle_r": "spine_03",
      "scapula_r": "clavicle_r",
      "upperarm_r": "scapula_r",
      "lowerarm_r": "upperarm_r",
      "hand_r": "lowerarm_r",
      "thumb_01_r": "hand_r",
      "thumb_02_r": "thumb_01_r",
      "thumb_03_r": "thumb_02_r",
      "index_01_r": "hand_r",
      "index_02_r": "index_01_r",
      "index_03_r": "index_02_r",
      "middle_01_r": "hand_r",
      "middle_02_r": "middle_01_r",
      "middle_03_r": "middle_02_r",
      "ring_metacarpal_r": "hand_r",
      "ring_01_r": "ring_metacarpal_r",
      "ring_02_r": "ring_01_r",
      "ring_03_r": "ring_02_r",
      "pinky_metacarpal_r": "hand_r",
      "pinky_01_r": "pinky_metacarpal_r",
      "pinky_02_r": "pinky_01_r",
      "pinky_03_r": "pinky_02_r",
      "thigh_r": "pelvis",
      "calf_r": "thigh_r",
      "foot_r": "calf_r",
      "ball_r": "foot_r"
    },
    "folds": {
      "depth": 0.3,
      "onset": 84,
      "slope": 200,
      "range": [
        65,
        98
      ],
      "width": 70,
      "ease": 0.2,
      "push": 0.048,
      "swell": 0.7,
      "out": 100
    },
    "helpers": {
      "thigh_half_l": {
        "parent": "pelvis",
        "follows": "thigh_l",
        "share": 0.5
      },
      "thigh_half_r": {
        "parent": "pelvis",
        "follows": "thigh_r",
        "share": 0.5
      },
      "calf_half_l": {
        "parent": "thigh_l",
        "follows": "calf_l",
        "share": 0.5
      },
      "calf_half_r": {
        "parent": "thigh_r",
        "follows": "calf_r",
        "share": 0.5
      },
      "upperarm_half_l": {
        "parent": "scapula_l",
        "follows": "upperarm_l",
        "share": 0.5,
        "roll": 0.25
      },
      "upperarm_twist_01_l": {
        "parent": "upperarm_l",
        "follows": "upperarm_l",
        "roll": 0.25
      },
      "upperarm_twist_02_l": {
        "parent": "upperarm_l",
        "follows": "upperarm_l",
        "roll": 0.62
      },
      "lowerarm_half_l": {
        "parent": "upperarm_l",
        "follows": "lowerarm_l",
        "share": 0.5
      },
      "upperarm_fold_l": {
        "parent": "upperarm_l",
        "follows": "lowerarm_l",
        "fold": true
      },
      "lowerarm_fold_l": {
        "parent": "lowerarm_l",
        "follows": "lowerarm_l",
        "fold": true
      },
      "upperarm_half_r": {
        "parent": "scapula_r",
        "follows": "upperarm_r",
        "share": 0.5,
        "roll": 0.25
      },
      "upperarm_twist_01_r": {
        "parent": "upperarm_r",
        "follows": "upperarm_r",
        "roll": 0.25
      },
      "upperarm_twist_02_r": {
        "parent": "upperarm_r",
        "follows": "upperarm_r",
        "roll": 0.62
      },
      "lowerarm_half_r": {
        "parent": "upperarm_r",
        "follows": "lowerarm_r",
        "share": 0.5
      },
      "upperarm_fold_r": {
        "parent": "upperarm_r",
        "follows": "lowerarm_r",
        "fold": true
      },
      "lowerarm_fold_r": {
        "parent": "lowerarm_r",
        "follows": "lowerarm_r",
        "fold": true
      },
      "index_01_half_l": {
        "parent": "hand_l",
        "follows": "index_01_l",
        "share": 0.5,
        "includeTwist": true
      },
      "index_01_half_r": {
        "parent": "hand_r",
        "follows": "index_01_r",
        "share": 0.5,
        "includeTwist": true
      },
      "index_02_half_l": {
        "parent": "index_01_l",
        "follows": "index_02_l",
        "share": 0.5,
        "includeTwist": true
      },
      "index_02_half_r": {
        "parent": "index_01_r",
        "follows": "index_02_r",
        "share": 0.5,
        "includeTwist": true
      },
      "middle_01_half_l": {
        "parent": "hand_l",
        "follows": "middle_01_l",
        "share": 0.5,
        "includeTwist": true
      },
      "middle_01_half_r": {
        "parent": "hand_r",
        "follows": "middle_01_r",
        "share": 0.5,
        "includeTwist": true
      },
      "middle_02_half_l": {
        "parent": "middle_01_l",
        "follows": "middle_02_l",
        "share": 0.5,
        "includeTwist": true
      },
      "middle_02_half_r": {
        "parent": "middle_01_r",
        "follows": "middle_02_r",
        "share": 0.5,
        "includeTwist": true
      },
      "ring_01_half_l": {
        "parent": "ring_metacarpal_l",
        "follows": "ring_01_l",
        "share": 0.5,
        "includeTwist": true
      },
      "ring_01_half_r": {
        "parent": "ring_metacarpal_r",
        "follows": "ring_01_r",
        "share": 0.5,
        "includeTwist": true
      },
      "ring_02_half_l": {
        "parent": "ring_01_l",
        "follows": "ring_02_l",
        "share": 0.5,
        "includeTwist": true
      },
      "ring_02_half_r": {
        "parent": "ring_01_r",
        "follows": "ring_02_r",
        "share": 0.5,
        "includeTwist": true
      },
      "pinky_01_half_l": {
        "parent": "pinky_metacarpal_l",
        "follows": "pinky_01_l",
        "share": 0.5,
        "includeTwist": true
      },
      "pinky_01_half_r": {
        "parent": "pinky_metacarpal_r",
        "follows": "pinky_01_r",
        "share": 0.5,
        "includeTwist": true
      },
      "pinky_02_half_l": {
        "parent": "pinky_01_l",
        "follows": "pinky_02_l",
        "share": 0.5,
        "includeTwist": true
      },
      "pinky_02_half_r": {
        "parent": "pinky_01_r",
        "follows": "pinky_02_r",
        "share": 0.5,
        "includeTwist": true
      },
      "index_01_pad_l": {
        "parent": "index_01_l",
        "follows": "index_02_l",
        "share": 0
      },
      "index_01_pad_r": {
        "parent": "index_01_r",
        "follows": "index_02_r",
        "share": 0
      },
      "middle_01_pad_l": {
        "parent": "middle_01_l",
        "follows": "middle_02_l",
        "share": 0
      },
      "middle_01_pad_r": {
        "parent": "middle_01_r",
        "follows": "middle_02_r",
        "share": 0
      },
      "ring_01_pad_l": {
        "parent": "ring_01_l",
        "follows": "ring_02_l",
        "share": 0
      },
      "ring_01_pad_r": {
        "parent": "ring_01_r",
        "follows": "ring_02_r",
        "share": 0
      },
      "pinky_01_pad_l": {
        "parent": "pinky_01_l",
        "follows": "pinky_02_l",
        "share": 0
      },
      "pinky_01_pad_r": {
        "parent": "pinky_01_r",
        "follows": "pinky_02_r",
        "share": 0
      }
    },
    "gazePivots": {
      "eye_l": {
        "parent": "head",
        "axis": "+Y"
      },
      "eye_r": {
        "parent": "head",
        "axis": "+Y"
      }
    },
    "articulators": {
      "jaw": {
        "parent": "head"
      },
      "tongue_01": {
        "parent": "jaw"
      },
      "tongue_02": {
        "parent": "tongue_01"
      },
      "tongue_03": {
        "parent": "tongue_02"
      },
      "tongue_04": {
        "parent": "tongue_03"
      }
    },
    "count": 106,
    "maxInfluences": 4
  },
  "pose": {
    "referenceHeight": 1.745,
    "referenceHipHeight": 0.9,
    "trunkShares": {
      "spine_01": 0.3333333333333333,
      "spine_02": 0.6666666666666666,
      "spine_03": 1
    },
    "headShares": {
      "neck_01": 0.4,
      "head": 1
    },
    "headAim": {
      "yaw": 75,
      "up": 40,
      "down": 50
    },
    "eyeAim": {
      "yaw": 35,
      "up": 25,
      "down": 30
    },
    "kappa": 4.5
  },
  "targets": {
    "identity": [
      "weight",
      "muscle",
      "curvy",
      "height_delta",
      "face_narrow",
      "face_soft",
      "muscle_upper",
      "muscle_lower",
      "body_fat_soft",
      "abdomen_tone",
      "shoulder_width"
    ],
    "signed": [
      "weight",
      "muscle",
      "curvy",
      "height_delta"
    ],
    "expression": [
      "blink",
      "blink_l",
      "blink_r",
      "smile",
      "jaw_open",
      "expr_smile_duchenne",
      "expr_smile_social_l",
      "expr_smile_social_r",
      "expr_brow_furrow",
      "expr_brow_raise",
      "expr_inner_brow_raise",
      "expr_upper_lid_raise",
      "expr_lid_tighten",
      "expr_lip_part",
      "expr_lip_press",
      "expr_lip_pucker",
      "expr_lip_stretch",
      "expr_upper_lip_raise_l",
      "expr_upper_lip_raise_r",
      "expr_dimpler_smirk_l",
      "expr_dimpler_smirk_r",
      "expr_chin_frown",
      "expr_jaw_drop",
      "expr_nose_wrinkle",
      "expr_nostril_flare",
      "expr_neck_strain",
      "expr_lip_pout_bite",
      "expr_jaw_clench",
      "expr_lip_seal",
      "expr_lip_tuck",
      "expr_lip_roll",
      "expr_lip_funnel",
      "expr_lower_lip_depress",
      "expr_cheek_puff_l",
      "expr_cheek_puff_r",
      "expr_cheek_suck",
      "expr_laugh"
    ]
  },
  "families": {
    "female": {
      "stage": "adult",
      "status": "core",
      "defaultVariant": "standard",
      "identity": [
        "weight",
        "muscle",
        "curvy",
        "height_delta",
        "face_narrow",
        "face_soft",
        "muscle_upper",
        "muscle_lower",
        "body_fat_soft",
        "abdomen_tone",
        "shoulder_width"
      ],
      "variants": {
        "standard": {
          "nativeHeight": 1.745,
          "file": "female_base.glb",
          "macro": {
            "gender": 0,
            "age": 0.5,
            "weight": 0.46,
            "muscle": 0.46
          },
          "proportions": {
            "acromionHalfBreadth": 0.1909,
            "shoulderDepth": 0.0339,
            "upperarm": 0.2767,
            "lowerarm": 0.2658,
            "hand": 0.1876,
            "wristGirth": 0.152,
            "cheekWidth": 0.137,
            "jawWidth": 0.1105,
            "headBreadth": 0.148,
            "headLength": 0.19
          },
          "features": {
            "chin/chin-height-decr": 0.4,
            "chin/chin-jaw-drop-decr": 0.4,
            "mouth/mouth-angles-up": 0.3,
            "eyebrows/eyebrows-trans-up": 0.3,
            "eyebrows/eyebrows-trans-backward": 0.5
          }
        }
      }
    },
    "male": {
      "stage": "adult",
      "status": "core",
      "defaultVariant": "standard",
      "identity": [
        "weight",
        "muscle",
        "curvy",
        "height_delta",
        "face_narrow",
        "face_soft",
        "muscle_upper",
        "muscle_lower",
        "body_fat_soft",
        "abdomen_tone",
        "shoulder_width"
      ],
      "variants": {
        "standard": {
          "nativeHeight": 1.745,
          "file": "male_base.glb",
          "macro": {
            "gender": 1,
            "age": 0.5,
            "weight": 0.46,
            "muscle": 0.46
          },
          "proportions": {
            "acromionHalfBreadth": 0.2063,
            "shoulderDepth": 0.0346,
            "upperarm": 0.2823,
            "lowerarm": 0.2695,
            "hand": 0.1889,
            "wristGirth": 0.175,
            "cheekWidth": 0.1435,
            "jawWidth": 0.12,
            "headBreadth": 0.155,
            "headLength": 0.1995
          },
          "features": {
            "mouth/mouth-angles-up": 0.35,
            "eyebrows/eyebrows-trans-up": 0.12
          }
        }
      }
    }
  },
  "asset": {
    "userDataKey": "parametricHuman",
    "qualities": [
      "low",
      "standard",
      "studio"
    ],
    "lods": [
      0,
      1
    ],
    "lod1MaxTriangles": 15000,
    "features": [
      "brows",
      "lashes",
      "teeth",
      "gums",
      "tongue",
      "throat"
    ],
    "meshes": [
      "LOD0_body",
      "LOD0_eyes",
      "LOD1_body",
      "LOD1_eyes",
      "LOD1_mouth"
    ],
    "clothes": {
      "scene": "clothes",
      "meshes": [
        "shirt"
      ]
    },
    "materials": {
      "skin": "Human_skin",
      "eyes": "Human_eyes",
      "mouth": "Human_mouth"
    },
    "landmarks": [
      "ear_l",
      "ear_r"
    ]
  },
  "sockets": {
    "head": {
      "bone": "head"
    },
    "neck": {
      "bone": "neck_01",
      "from": "neck_01",
      "to": "head",
      "share": 0.4
    },
    "ear_l": {
      "bone": "head",
      "landmark": "ear_l"
    },
    "ear_r": {
      "bone": "head",
      "landmark": "ear_r"
    },
    "wrist_l": {
      "bone": "lowerarm_l",
      "from": "lowerarm_l",
      "to": "hand_l",
      "share": 0.94,
      "axis": "limb"
    },
    "wrist_r": {
      "bone": "lowerarm_r",
      "from": "lowerarm_r",
      "to": "hand_r",
      "share": 0.94,
      "axis": "limb"
    },
    "finger_thumb_l": {
      "bone": "thumb_02_l",
      "from": "thumb_02_l",
      "to": "thumb_03_l",
      "share": 0.55,
      "axis": "limb"
    },
    "finger_index_l": {
      "bone": "index_01_l",
      "from": "index_01_l",
      "to": "index_02_l",
      "share": 0.73,
      "axis": "limb"
    },
    "finger_middle_l": {
      "bone": "middle_01_l",
      "from": "middle_01_l",
      "to": "middle_02_l",
      "share": 0.69,
      "axis": "limb"
    },
    "finger_ring_l": {
      "bone": "ring_01_l",
      "from": "ring_01_l",
      "to": "ring_02_l",
      "share": 0.7,
      "axis": "limb"
    },
    "finger_pinky_l": {
      "bone": "pinky_01_l",
      "from": "pinky_01_l",
      "to": "pinky_02_l",
      "share": 0.74,
      "axis": "limb"
    },
    "finger_thumb_r": {
      "bone": "thumb_02_r",
      "from": "thumb_02_r",
      "to": "thumb_03_r",
      "share": 0.55,
      "axis": "limb"
    },
    "finger_index_r": {
      "bone": "index_01_r",
      "from": "index_01_r",
      "to": "index_02_r",
      "share": 0.73,
      "axis": "limb"
    },
    "finger_middle_r": {
      "bone": "middle_01_r",
      "from": "middle_01_r",
      "to": "middle_02_r",
      "share": 0.69,
      "axis": "limb"
    },
    "finger_ring_r": {
      "bone": "ring_01_r",
      "from": "ring_01_r",
      "to": "ring_02_r",
      "share": 0.7,
      "axis": "limb"
    },
    "finger_pinky_r": {
      "bone": "pinky_01_r",
      "from": "pinky_01_r",
      "to": "pinky_02_r",
      "share": 0.74,
      "axis": "limb"
    },
    "chest": {
      "bone": "spine_03",
      "from": "spine_03",
      "to": "neck_01",
      "share": 0.5
    },
    "waist": {
      "bone": "spine_01"
    },
    "shoulder_l": {
      "bone": "scapula_l"
    },
    "shoulder_r": {
      "bone": "scapula_r"
    },
    "helix_l": {
      "bone": "head"
    },
    "helix_r": {
      "bone": "head"
    },
    "tragus_l": {
      "bone": "head"
    },
    "tragus_r": {
      "bone": "head"
    },
    "conch_l": {
      "bone": "head"
    },
    "conch_r": {
      "bone": "head"
    },
    "nostril_l": {
      "bone": "head"
    },
    "nostril_r": {
      "bone": "head"
    },
    "eyebrow_l": {
      "bone": "head"
    },
    "eyebrow_r": {
      "bone": "head"
    },
    "lip_l": {
      "bone": "head"
    },
    "lip_r": {
      "bone": "head"
    },
    "septum": {
      "bone": "head"
    },
    "lip": {
      "bone": "head"
    },
    "navel": {
      "bone": "spine_01"
    }
  },
  "library": {
    "wardrobeSlots": [
      "underlayer",
      "top",
      "bottom",
      "outerwear",
      "feet",
      "hands",
      "headwear"
    ]
  },
  "recipe": [
    "family",
    "variant",
    "heightScale",
    "morphs",
    "skinHex",
    "irisHex",
    "pose",
    "name",
    "wardrobe",
    "hair",
    "hairLoss",
    "facialHair",
    "bodyHair",
    "shaving",
    "brows",
    "accessories",
    "build",
    "age",
    "ageing",
    "swelling",
    "stature",
    "nails",
    "toenails",
    "skin",
    "proportions",
    "bodyFat",
    "glutes",
    "feet",
    "face",
    "chest",
    "navel",
    "underlayer",
    "asymmetry",
    "speaking",
    "restingHands",
    "level",
    "pupilSize",
    "pregnancy"
  ],
  "options": [
    "plugins",
    "library",
    "registry",
    "fitSupports",
    "floorY",
    "seatBox"
  ],
  "poseEntry": [
    "root",
    "scale",
    "joints",
    "armShare",
    "armOffset",
    "fingers",
    "surfaceY",
    "seat",
    "base",
    "gaze",
    "eyes",
    "morphs",
    "tongue",
    "mouth",
    "sunburn",
    "makeup",
    "controls",
    "blood",
    "sweat",
    "cold",
    "pupilSize",
    "hands",
    "handForce",
    "handRest",
    "pockets",
    "dominantHand"
  ],
  "exports": {
    ".": [
      "assembleHuman",
      "prepareHuman",
      "createPoseBridge",
      "groundPose",
      "hairStrands",
      "ageAmounts",
      "ageingTraits",
      "supportHeights",
      "restingHeight",
      "rebind",
      "createHelperDriver",
      "createGazeDriver",
      "definePlugin",
      "fittedPositions",
      "transferSkin",
      "bindGarment",
      "hideCovered",
      "createFamilyRegistry",
      "families",
      "contract",
      "createLibrary",
      "library",
      "setWatchTime",
      "hangs",
      "pierces",
      "figureContact",
      "castHold",
      "cutGarment",
      "createStudioLights",
      "definePart",
      "measureDevice",
      "nailTemplate",
      "planLevel",
      "PREGNANT",
      "readPregnancy",
      "pregnancyAmounts",
      "pregnancyOf"
    ],
    "./solvers": [
      "createHangingSolver",
      "createHangingMotion",
      "settleHanging",
      "solveArmClearance",
      "planArmMotion",
      "prepareArmMotion",
      "createArmMotion",
      "shoulderGirdle",
      "solveHandChain",
      "solveTwoHandTargets",
      "solveFingerGrasp",
      "solveGrip",
      "solveHandshape",
      "planDining",
      "planManipulation",
      "createPhoneInteraction",
      "createPocketHands",
      "samplePhoneGesture",
      "gripTarget",
      "planHandTransition",
      "planHandshape",
      "motionPath",
      "pointAt",
      "directionAt",
      "partVertices",
      "movingGeometry",
      "assessLoad",
      "gripStrength",
      "strengthReferences",
      "frictionPresets",
      "hardwarePresets",
      "slingArm",
      "solveWholeBodyReach",
      "planFootsteps",
      "measureOutline",
      "withThings",
      "riderOutline",
      "outlineGap",
      "trackAt",
      "planQueue",
      "closestPair",
      "planPassing",
      "yieldTo",
      "describeWalker",
      "createGroupActor",
      "planGroup",
      "sampleGroup",
      "createMeetingActor",
      "describeRider",
      "createRiderActor",
      "thingAt",
      "planSitToStand",
      "evaluateSitToStandPose",
      "measureLegLength",
      "measureLegs",
      "evaluateLocomotionPose",
      "shoulderRhythm",
      "armPlane",
      "clavicleDelta",
      "scapulaDelta",
      "shoulderYield",
      "SHOULDER_STRETCH",
      "SHOULDER_REST",
      "SHOULDER_RAISED",
      "walkDuration",
      "groundStairs",
      "groundSlope",
      "groundCobbles",
      "groundHeightfield",
      "footprintsAt",
      "pressFootprints",
      "assessRoute",
      "ROUTE_REFERENCES",
      "typicalWalker",
      "planHandrail",
      "evaluateHandrail",
      "plateauSpeed",
      "planFacialExpression",
      "sampleFacialExpression",
      "createFacialExpressionEngine",
      "FACIAL_EMOTIONS",
      "FACIAL_EXPRESSION_KEYS",
      "articulate",
      "VISEMES",
      "sampleBloodFlow",
      "planSpeech",
      "sampleViseme",
      "poseSound",
      "sampleEmphasis",
      "sampleUpperFace",
      "claimSpeech",
      "SPEECH_EFFORTS",
      "readSpeech",
      "readSpeaking",
      "SPEAKING",
      "SPEECH_FORMATS",
      "hearSpeech",
      "spell",
      "SPELLED_LANGUAGES",
      "breathingRate",
      "sampleBreathing",
      "stepBreathing",
      "stepBloodFlow",
      "sampleShivering",
      "shiver",
      "SOFT_TISSUE_REGIONS",
      "sampleSoftTissue",
      "compressSoftTissue",
      "pressureForIndentation",
      "solveSoftTissue",
      "solveChestMotion",
      "createTissueMotion",
      "HAIR_STRUCTURES",
      "createChainSolver",
      "createHairPhysics",
      "createHairSurface",
      "extractHairColliders",
      "extractWornColliders",
      "sampleMotorNoise",
      "samplePosturalSway",
      "sampleStance",
      "sampleHandTremor",
      "sampleGait",
      "createArrival",
      "conversationLookahead",
      "handSpans",
      "planConversation",
      "sampleConversation",
      "claimConversation",
      "measureConversationRig",
      "createIdleLife",
      "planStanding",
      "planSweating",
      "planSitting",
      "createPortraitAttention",
      "sampleEyeLife",
      "createOcularGaze",
      "planGazeShifts",
      "planReading",
      "planInspection",
      "appendReading",
      "appendInspection",
      "sampleOcularGaze",
      "samplePupil",
      "pupilDiameter",
      "pupilSizeFor",
      "saccadeDuration",
      "saccadeMainSequence",
      "gazeAnatomyOf",
      "ocularLimits",
      "createClothSim",
      "extractClothColliders",
      "bakeCloth",
      "createGarmentMotion",
      "createSigner",
      "claimSigning",
      "createTouch",
      "TOUCH_GRIPS",
      "TOUCH_PLACES",
      "prepareClothes",
      "CHANNEL_REGIONS",
      "channelRegion",
      "createChannelMixer",
      "channelMask",
      "composeChannels",
      "createEmotionTimeline",
      "planPush",
      "planKerb",
      "evaluatePush",
      "samplePushedThing",
      "chestTarget",
      "assessPush",
      "assessKerb",
      "attendantPush",
      "assessCorner",
      "fitRider",
      "planRide",
      "rideAlong",
      "rideMotion",
      "ridePose",
      "carryRider",
      "rideHands",
      "evaluateRide",
      "pushCycle",
      "handPoint",
      "MANUAL_RIM",
      "PUSH_DEFAULTS",
      "RECOVERY",
      "planPropel",
      "samplePropelled",
      "propelPose",
      "evaluatePropel",
      "fitAid",
      "standHold",
      "planPassenger",
      "evaluatePassenger",
      "vehicles",
      "vehicleMotion",
      "planAided",
      "evaluateAided",
      "steadyCycle",
      "planDrive",
      "readVehicle",
      "sampleDrive",
      "samplePath",
      "fitDriver",
      "poseDriver",
      "evaluateDrive",
      "checkDriver",
      "findWay",
      "bodyCapsules",
      "claspHands",
      "planHandInHand",
      "evaluateHandInHand",
      "FIXTURES",
      "planFixture",
      "PHYSIO_GESTURES",
      "planGesture",
      "planDoor",
      "evaluateDoor",
      "LYING_WAYS",
      "planLying",
      "buildInteractionMesh",
      "deformInteractionMesh",
      "planClosePose",
      "evaluateClosePose"
    ],
    "./sunburn": [
      "sunburn",
      "readSunburn",
      "skinAfterSun",
      "erythemaDose",
      "phototypeOf",
      "sunClothing"
    ],
    "./node": [
      "parseGLB",
      "loadHuman",
      "loadChild",
      "loadBaby",
      "verifyAsset",
      "writeFigure"
    ],
    "./export": [
      "describeFigure",
      "figureFormat"
    ],
    "./export/formats": [
      "bakeClip",
      "chairTransfer",
      "gesture",
      "gestureNames",
      "idling",
      "phoneUse",
      "rigFigure",
      "rigFormat",
      "walking",
      "writeBVH",
      "writeGLB",
      "writeUSDZ",
      "writeVRM",
      "writeVRMA"
    ],
    "./sweat": [
      "sweating",
      "readSweat",
      "sweatRates",
      "sweatZones"
    ],
    "./physiology": [
      "cold",
      "legVeinsFor",
      "readCold"
    ],
    "./crowd": [
      "bakePerson",
      "closeLevel",
      "createCrowd",
      "crowdLevels",
      "followTrack",
      "personClips",
      "glance",
      "packPeople",
      "standClip",
      "towards",
      "unpackPeople",
      "walkClip"
    ],
    "./body-hair": [
      "growHair",
      "bodyHair",
      "hairAreas",
      "shavingAreas",
      "expectAdult"
    ],
    "./makeup": [
      "makeup",
      "readMakeup",
      "makeupProducts",
      "finishes"
    ],
    "./examples/tattoo": [
      "tattoo"
    ],
    "./props/phone-screen": [
      "PHONE_APPS",
      "createPhoneScreen",
      "phoneKeyboard"
    ],
    "./props/dining": [
      "diningObject"
    ],
    "./solvers/dining": [
      "planDining"
    ],
    "./props/objects": [
      "OBJECTS",
      "createObjectProp"
    ],
    "./solvers/manipulation": [
      "planManipulation"
    ],
    "./props/phones": [
      "PHONE_MODELS",
      "createPhone"
    ],
    "./props/aids": [
      "aids",
      "readAid",
      "createAid",
      "wearAid",
      "moveAid",
      "strapIn"
    ],
    "./props/luggage": [
      "createTravelPack",
      "createTrolleyCase",
      "travelPack",
      "trolleyCase",
      "moveAid"
    ],
    "./props/holds": [
      "createHold",
      "moveHold"
    ],
    "./solvers/shivering": [
      "sampleShivering",
      "shiver"
    ],
    "./solvers/blood-flow": [
      "sampleBloodFlow",
      "stepBloodFlow"
    ],
    "./solvers/sweating": [
      "planSweating"
    ],
    "./solvers/sit-to-stand": [
      "planSitToStand",
      "evaluateSitToStandPose"
    ],
    "./solvers/phone-interaction": [
      "createPhoneInteraction",
      "samplePhoneGesture"
    ],
    "./solvers/scapulohumeral": [
      "shoulderYield",
      "SHOULDER_STRETCH",
      "SHOULDER_REST",
      "SHOULDER_RAISED",
      "shoulderRhythm",
      "armPlane",
      "clavicleDelta",
      "scapulaDelta"
    ],
    "./solvers/facial-expression": [
      "planFacialExpression",
      "sampleFacialExpression",
      "createFacialExpressionEngine",
      "FACIAL_EMOTIONS",
      "FACIAL_EXPRESSION_KEYS"
    ],
    "./solvers/breathing": [
      "breathingRate",
      "sampleBreathing",
      "stepBreathing"
    ],
    "./solvers/soft-tissue": [
      "SOFT_TISSUE_REGIONS",
      "sampleSoftTissue",
      "compressSoftTissue",
      "pressureForIndentation",
      "solveSoftTissue",
      "solveChestMotion",
      "createTissueMotion"
    ],
    "./solvers/hair-physics": [
      "HAIR_STRUCTURES",
      "createChainSolver",
      "createHairPhysics",
      "createHairSurface",
      "extractHairColliders",
      "extractWornColliders"
    ],
    "./solvers/conversation": [
      "conversationLookahead",
      "handSpans",
      "planConversation",
      "sampleConversation"
    ],
    "./solvers/conversation-rig": [
      "claimConversation",
      "measureConversationRig"
    ],
    "./solvers/idle-life": [
      "createIdleLife"
    ],
    "./solvers/portrait-attention": [
      "createPortraitAttention",
      "sampleEyeLife"
    ],
    "./solvers/ocular-gaze": [
      "createOcularGaze",
      "planGazeShifts",
      "planReading",
      "planInspection",
      "appendReading",
      "appendInspection",
      "sampleOcularGaze",
      "samplePupil",
      "pupilDiameter",
      "pupilSizeFor",
      "saccadeDuration",
      "saccadeMainSequence",
      "gazeAnatomyOf",
      "ocularLimits"
    ],
    "./solvers/cloth-drape": [
      "createClothSim",
      "extractClothColliders",
      "bakeCloth"
    ],
    "./solvers/touch": [
      "createTouch"
    ],
    "./solvers/signing": [
      "createSigner",
      "claimSigning"
    ],
    "./signs/bsl": [
      "default"
    ],
    "./signs/dgs": [
      "default"
    ],
    "./signs/lsf": [
      "default"
    ],
    "./solvers/garment-motion": [
      "createGarmentMotion"
    ],
    "./solvers/fixtures": [
      "FIXTURES",
      "planFixture"
    ],
    "./solvers/gestures-physio": [
      "PHYSIO_GESTURES",
      "planGesture"
    ],
    "./solvers/doors": [
      "planDoor",
      "evaluateDoor"
    ],
    "./props/doors": [
      "doorAt",
      "readDoor",
      "createDoor"
    ],
    "./solvers/lying": [
      "LYING_WAYS",
      "planLying"
    ],
    "./solvers/interaction-mesh": [
      "buildInteractionMesh",
      "deformInteractionMesh"
    ],
    "./solvers/close-pose": [
      "planClosePose",
      "evaluateClosePose"
    ],
    "./examples/jewellery": [
      "jewellery"
    ],
    "./solvers/channel-mixer": [
      "CHANNEL_REGIONS",
      "channelRegion",
      "createChannelMixer",
      "channelMask",
      "composeChannels"
    ],
    "./solvers/motor-variability": [
      "sampleMotorNoise",
      "samplePosturalSway",
      "sampleStance",
      "sampleHandTremor",
      "sampleGait"
    ],
    "./solvers/arm-motion": [
      "planArmMotion",
      "prepareArmMotion",
      "createArmMotion"
    ],
    "./solvers/emotion-timeline": [
      "createEmotionTimeline"
    ],
    "./population": [
      "DIMENSIONS",
      "definePopulation",
      "populations",
      "typicalPerson",
      "percentile",
      "percentileOf",
      "samplePeople",
      "AIDS",
      "aidTables",
      "aidShares"
    ],
    "./population/countries": [
      "countries"
    ],
    "./population/bodies": [
      "measureHuman",
      "sitOnChair",
      "TOLERANCE",
      "fitPerson",
      "prepareFit",
      "appearanceOf",
      "piercingRates",
      "piercingsOf",
      "vaccineCountries",
      "vaccineScarRates"
    ],
    "./solvers/articulation": [
      "VISEMES",
      "articulate"
    ],
    "./children": [
      "survey",
      "statureRegions",
      "childAges",
      "teenBases",
      "childOutfits",
      "childHair",
      "childStature",
      "childGait",
      "assembleChild",
      "prepareChild",
      "measureChild",
      "pressButton",
      "childBase",
      "childRecipe",
      "childRegion",
      "drawChild"
    ],
    "./children/sample": [
      "childAges",
      "teenBases",
      "childBase",
      "childRecipe",
      "childRegion",
      "childStature",
      "drawChild",
      "statureRegions"
    ],
    "./babies": [
      "BABY_MODES",
      "BABY_MONTHS",
      "babyLength",
      "babyRecipe",
      "babyWeight",
      "drawBaby",
      "evaluateBabyInPram",
      "fitBabyInPram",
      "fitBabyInPushchair",
      "evaluateBabyHold",
      "planBabyHold",
      "createCarrier",
      "evaluateBabySling",
      "planBabySling",
      "wearCarrier",
      "survey",
      "babyOutfits",
      "babyExpressions",
      "assembleBaby",
      "prepareBaby"
    ],
    "./babies/sample": [
      "BABY_MODES",
      "BABY_MONTHS",
      "babyLength",
      "babyRecipe",
      "babyWeight",
      "checkMonths",
      "drawBaby",
      "weightAt"
    ],
    "./solvers/hand-holding": [
      "claspHands",
      "planHandInHand",
      "evaluateHandInHand"
    ],
    "./solvers/speech": [
      "planSpeech",
      "sampleViseme",
      "poseSound",
      "sampleEmphasis",
      "sampleUpperFace",
      "claimSpeech",
      "SPEECH_EFFORTS"
    ],
    "./solvers/speech-input": [
      "readSpeech",
      "SPEECH_FORMATS"
    ],
    "./solvers/speech-audio": [
      "hearSpeech"
    ],
    "./solvers/spelling": [
      "spell",
      "SPELLED_LANGUAGES"
    ]
  },
  "presets": {
    "build": {
      "athletic": {
        "muscle": 0.58,
        "muscle_upper": 0.42,
        "muscle_lower": 0.42,
        "abdomen_tone": 0.7,
        "weight": -0.2
      },
      "muscular": {
        "muscle": 0.95,
        "muscle_upper": 0.85,
        "muscle_lower": 0.8,
        "abdomen_tone": 0.85,
        "shoulder_width": 0.35
      },
      "lean": {
        "weight": -0.88,
        "muscle": 0.12,
        "face_narrow": 0.38
      },
      "soft": {
        "weight": 0.9,
        "body_fat_soft": 0.74,
        "face_soft": 0.6,
        "muscle": -0.4
      },
      "broad": {
        "shoulder_width": 0.94,
        "weight": 0.47,
        "muscle_upper": 0.36,
        "curvy": -0.48
      }
    },
    "stature": {
      "short": 1.58,
      "average": 1.745,
      "tall": 1.91
    }
  },
  "proportions": {
    "range": [
      0.5,
      1.6
    ],
    "segments": {
      "neck": {
        "joints": [
          "neck_01"
        ],
        "axes": [
          "height",
          "width",
          "depth"
        ]
      },
      "shoulders": {
        "joints": [
          "clavicle"
        ],
        "axes": [
          "width"
        ],
        "inherits": true
      },
      "chest": {
        "joints": [
          "spine_03"
        ],
        "axes": [
          "height",
          "width",
          "depth"
        ]
      },
      "waist": {
        "joints": [
          "spine_01",
          "spine_02"
        ],
        "axes": [
          "height",
          "width",
          "depth"
        ]
      },
      "pelvis": {
        "joints": [
          "pelvis"
        ],
        "axes": [
          "height",
          "width",
          "depth"
        ]
      },
      "upperarm": {
        "joints": [
          "upperarm"
        ],
        "axes": [
          "length",
          "girth"
        ],
        "frame": {
          "from": "upperarm",
          "to": "lowerarm"
        }
      },
      "forearm": {
        "joints": [
          "lowerarm"
        ],
        "axes": [
          "length",
          "girth"
        ],
        "frame": {
          "from": "lowerarm",
          "to": "hand"
        }
      },
      "hand": {
        "joints": [
          "hand"
        ],
        "axes": [
          "length",
          "width",
          "depth"
        ],
        "frame": {
          "from": "hand",
          "to": "middle_01",
          "across": [
            "index_01",
            "pinky_01"
          ]
        }
      },
      "thigh": {
        "joints": [
          "thigh"
        ],
        "axes": [
          "length",
          "girth"
        ],
        "frame": {
          "from": "thigh",
          "to": "calf"
        }
      },
      "shin": {
        "joints": [
          "calf"
        ],
        "axes": [
          "length",
          "girth"
        ],
        "frame": {
          "from": "calf",
          "to": "foot"
        }
      },
      "foot": {
        "joints": [
          "foot"
        ],
        "axes": [
          "length",
          "width",
          "height"
        ],
        "frame": {
          "from": "foot",
          "to": "ball",
          "level": true
        }
      },
      "head": {
        "joints": [
          "head"
        ],
        "axes": []
      }
    }
  },
  "pregnancy": {
    "weeks": [
      0,
      40
    ],
    "minAge": 18,
    "families": [
      "female",
      "male"
    ]
  },
  "ageing": {
    "age": [
      18,
      95
    ],
    "range": [
      -1,
      1
    ],
    "traits": [
      "volume",
      "sag",
      "lines",
      "sun",
      "grey",
      "thinning",
      "stoop",
      "hands"
    ],
    "hormones": [
      "estrogen",
      "testosterone"
    ]
  },
  "face": {
    "range": [
      -1,
      1
    ],
    "traits": [
      "nose_width",
      "nose_length",
      "nose_bridge",
      "nose_projection",
      "nose_tilt",
      "nose_side",
      "jaw_width",
      "chin_width",
      "chin_height",
      "chin_projection",
      "chin_side",
      "cheekbones",
      "cheeks",
      "lips",
      "mouth_width",
      "mouth_tilt",
      "brow_ridge",
      "brow_height",
      "brow_tilt",
      "eye_distance",
      "eye_tilt",
      "lid_crease",
      "lid_hood",
      "inner_fold",
      "eye_opening",
      "eye_width",
      "eye_depth",
      "brow_thickness",
      "brow_arch",
      "brow_gap",
      "nose_tip",
      "nose_wings",
      "nostrils",
      "nose_hump",
      "nose_root",
      "nose_breadth",
      "lip_balance",
      "lip_bow",
      "lip_seam",
      "mouth_corners",
      "mouth_projection",
      "cheek_fold",
      "ear_size",
      "ear_angle",
      "ear_lobe",
      "chin_fat",
      "jowls",
      "jaw_angle",
      "forehead_slope",
      "forehead_width",
      "skull_width",
      "skull_length",
      "skull_fullness",
      "brow_slant"
    ]
  },
  "bodyFat": {
    "ranges": {
      "distribution": [
        -1,
        1
      ],
      "loose_arms": [
        0,
        1
      ],
      "belly_fold": [
        0,
        1
      ],
      "neck": [
        0,
        1
      ]
    }
  },
  "glutes": {
    "ranges": {
      "fullness": [
        -1,
        1
      ],
      "lift": [
        -1,
        1
      ],
      "width": [
        -1,
        1
      ],
      "fold": [
        -1,
        1
      ],
      "cleft": [
        -1,
        1
      ]
    }
  },
  "feet": {
    "ranges": {
      "arch": [
        -1,
        1
      ],
      "bunion": [
        0,
        1
      ],
      "swelling": [
        0,
        1
      ]
    },
    "toes": [
      "egyptian",
      "greek",
      "roman"
    ]
  },
  "chest": {
    "range": [
      -1,
      1
    ],
    "traits": [
      "size",
      "droop",
      "fullness",
      "projection",
      "spacing",
      "splay",
      "pectoral"
    ],
    "sides": [
      "left",
      "right",
      "both"
    ],
    "surgery": [
      "mastectomy",
      "implant",
      "flap"
    ],
    "underlayers": [
      "none",
      "bralette",
      "everyday",
      "sports",
      "binder"
    ],
    "adultFrom": 18
  },
  "navel": {
    "ranges": {
      "size": [
        -1,
        1
      ],
      "aspect": [
        -1,
        1
      ],
      "depth": [
        -1,
        1
      ],
      "button": [
        0,
        1
      ],
      "hood": [
        -1,
        1
      ],
      "bar": [
        0,
        1
      ],
      "height": [
        -1,
        1
      ],
      "turn": [
        -1,
        1
      ]
    }
  },
  "asymmetry": {
    "ranges": {
      "face": [
        0,
        2
      ],
      "chest": [
        -1,
        1
      ],
      "shoulders": [
        -1,
        1
      ],
      "head": [
        -1,
        1
      ],
      "smile": [
        -1,
        1
      ],
      "stance": [
        -1,
        1
      ]
    }
  }
};
