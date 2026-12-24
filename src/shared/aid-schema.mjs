// Generated from aid.schema.json by scripts/make-contract.mjs. Do not edit.
export default {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "Aid",
  "description": "something that a person leans on, pushes, sits in or drives. Metres, kilograms, degrees. The origin is on the floor, +Y is up, +Z forwards and +X to the left",
  "type": "object",
  "required": [
    "schema",
    "id",
    "label",
    "mass",
    "size"
  ],
  "anyOf": [
    {
      "required": [
        "wheels"
      ]
    },
    {
      "required": [
        "feet"
      ]
    }
  ],
  "additionalProperties": false,
  "properties": {
    "schema": {
      "const": 1,
      "description": "the number of this format"
    },
    "id": {
      "type": "string"
    },
    "label": {
      "type": "string"
    },
    "mass": {
      "type": "number",
      "exclusiveMinimum": 0,
      "maximum": 1000,
      "description": "the empty mass in kg"
    },
    "com": {
      "$ref": "#/$defs/point",
      "description": "the centre of mass, [x, y, z]"
    },
    "size": {
      "type": "array",
      "minItems": 3,
      "maxItems": 3,
      "items": {
        "$ref": "#/$defs/length"
      },
      "description": "[width, height, depth]"
    },
    "payload": {
      "type": "number",
      "minimum": 0,
      "description": "the load that it usually carries, in kg"
    },
    "wheels": {
      "type": "object",
      "description": "pairs of wheels, by the half distance x between them. x is 0 for a single wheel",
      "required": [
        "fixed"
      ],
      "additionalProperties": false,
      "properties": {
        "fixed": {
          "$ref": "#/$defs/wheel",
          "description": "the wheels that cannot swivel"
        },
        "casters": {
          "$ref": "#/$defs/caster",
          "description": "the swivelling wheels ahead of them, with z at the kingpin"
        },
        "rear": {
          "$ref": "#/$defs/caster",
          "description": "swivelling wheels behind them"
        },
        "steered": {
          "$ref": "#/$defs/wheel",
          "description": "the wheels that a tiller turns, with z at the hub when they point ahead"
        },
        "rolling": {
          "$ref": "#/$defs/positive",
          "description": "the resistance on a smooth hard floor, as a share of the weight"
        }
      }
    },
    "feet": {
      "type": "object",
      "description": "the rubber tips it stands on",
      "required": [
        "r",
        "at"
      ],
      "additionalProperties": false,
      "properties": {
        "r": {
          "$ref": "#/$defs/length"
        },
        "at": {
          "type": "array",
          "minItems": 1,
          "items": {
            "$ref": "#/$defs/point"
          }
        }
      }
    },
    "contacts": {
      "type": "object",
      "description": "where a seated person touches it",
      "additionalProperties": false,
      "properties": {
        "seat": {
          "$ref": "#/$defs/point",
          "description": "the top of the cushion in the middle"
        },
        "back": {
          "$ref": "#/$defs/point",
          "description": "the front of the backrest"
        },
        "hands": {
          "$ref": "#/$defs/sides"
        },
        "feet": {
          "$ref": "#/$defs/sides",
          "description": "the soles on the footrest, below the middle of the foot"
        }
      }
    },
    "solid": {
      "type": "array",
      "description": "boxes that feet and shins keep out of, [[x, y, z], [x, y, z]]",
      "items": {
        "type": "array",
        "minItems": 2,
        "maxItems": 2,
        "items": {
          "$ref": "#/$defs/point"
        }
      }
    },
    "seat": {
      "type": "object",
      "description": "a person can sit on it",
      "additionalProperties": false,
      "properties": {
        "width": {
          "$ref": "#/$defs/length"
        },
        "facing": {
          "type": "number",
          "description": "180 when the person looks backwards"
        },
        "arms": {
          "type": "object",
          "description": "the front end of the top of an armrest",
          "required": [
            "x",
            "y",
            "z"
          ],
          "additionalProperties": false,
          "properties": {
            "x": {
              "$ref": "#/$defs/place"
            },
            "y": {
              "$ref": "#/$defs/place"
            },
            "z": {
              "$ref": "#/$defs/place"
            },
            "range": {
              "type": "array",
              "minItems": 2,
              "maxItems": 2,
              "items": {
                "$ref": "#/$defs/length"
              },
              "description": "the lowest and highest y of an adjustable armrest"
            }
          }
        }
      }
    },
    "rims": {
      "type": "object",
      "description": "handrims on the fixed wheels",
      "required": [
        "x",
        "r",
        "tube"
      ],
      "additionalProperties": false,
      "properties": {
        "x": {
          "$ref": "#/$defs/length"
        },
        "r": {
          "$ref": "#/$defs/length"
        },
        "tube": {
          "$ref": "#/$defs/length",
          "description": "the radius of the tube"
        }
      }
    },
    "handles": {
      "type": "object",
      "description": "what a person behind it pushes",
      "required": [
        "type",
        "x",
        "y",
        "z",
        "radius"
      ],
      "additionalProperties": false,
      "properties": {
        "type": {
          "enum": [
            "grips",
            "bar"
          ],
          "description": "grips along z, or a bar across"
        },
        "x": {
          "$ref": "#/$defs/length",
          "description": "where a hand holds it, from the middle"
        },
        "y": {
          "$ref": "#/$defs/length"
        },
        "z": {
          "$ref": "#/$defs/place"
        },
        "radius": {
          "$ref": "#/$defs/length"
        },
        "half": {
          "$ref": "#/$defs/length",
          "description": "half the length of a bar"
        },
        "range": {
          "type": "array",
          "minItems": 2,
          "maxItems": 2,
          "items": {
            "$ref": "#/$defs/length"
          },
          "description": "the lowest and highest y of an adjustable handle"
        },
        "fit": {
          "enum": [
            "wrist",
            "elbow"
          ],
          "description": "what an adjustable handle is set to: the wrist of a hanging arm, or the elbow"
        },
        "elbow": {
          "type": "number",
          "minimum": 0,
          "description": "the comfortable bend of the elbow when it rolls along"
        },
        "pace": {
          "$ref": "#/$defs/positive",
          "description": "the usual speed behind it, as a share of a free walk"
        },
        "lean": {
          "type": "number",
          "minimum": 0,
          "description": "the share of the body weight that rests on the handles"
        },
        "inside": {
          "type": "boolean",
          "description": "true where people walk between the wheels"
        }
      }
    },
    "brake": {
      "enum": [
        "levers"
      ],
      "description": "levers under the handles"
    },
    "lever": {
      "$ref": "#/$defs/spot",
      "description": "where a foot tips it back"
    },
    "joystick": {
      "type": "object",
      "description": "the stick that drives it",
      "required": [
        "at",
        "height",
        "tilt"
      ],
      "additionalProperties": false,
      "properties": {
        "at": {
          "$ref": "#/$defs/point",
          "description": "its pivot, [x, y, z]"
        },
        "height": {
          "$ref": "#/$defs/length",
          "description": "from the pivot to the top of the knob"
        },
        "radius": {
          "$ref": "#/$defs/length",
          "description": "of the knob, .012 if it is missing"
        },
        "tilt": {
          "$ref": "#/$defs/positive",
          "description": "how far it tilts, in degrees"
        }
      }
    },
    "tiller": {
      "type": "object",
      "description": "the column that steers it",
      "required": [
        "at",
        "rake",
        "turn",
        "grips"
      ],
      "additionalProperties": false,
      "properties": {
        "at": {
          "$ref": "#/$defs/point",
          "description": "a point on the axis that it turns about"
        },
        "rake": {
          "type": "number",
          "description": "how far the axis leans back, in degrees"
        },
        "turn": {
          "$ref": "#/$defs/positive",
          "description": "how far it turns to each side, in degrees"
        },
        "grips": {
          "type": "object",
          "required": [
            "x",
            "y",
            "z",
            "radius"
          ],
          "additionalProperties": false,
          "properties": {
            "x": {
              "$ref": "#/$defs/length"
            },
            "y": {
              "$ref": "#/$defs/length"
            },
            "z": {
              "$ref": "#/$defs/place"
            },
            "radius": {
              "$ref": "#/$defs/length"
            }
          }
        },
        "lever": {
          "type": "object",
          "description": "the lever under the left thumb, mirrored on the right. Both are one piece: the right thumb pushes it ahead to go, the left one to reverse",
          "required": [
            "at",
            "pad",
            "turn"
          ],
          "additionalProperties": false,
          "properties": {
            "at": {
              "$ref": "#/$defs/point",
              "description": "its pivot, with an upright axis"
            },
            "pad": {
              "$ref": "#/$defs/point",
              "description": "from the pivot to the middle of the pad"
            },
            "turn": {
              "$ref": "#/$defs/positive",
              "description": "how far it turns to each side, in degrees"
            }
          }
        }
      }
    },
    "drive": {
      "type": "object",
      "description": "a motor on the fixed wheels",
      "required": [
        "speed",
        "acceleration",
        "braking"
      ],
      "additionalProperties": false,
      "properties": {
        "speed": {
          "type": "number",
          "exclusiveMinimum": 0,
          "maximum": 8,
          "description": "the top speed in m/s"
        },
        "acceleration": {
          "$ref": "#/$defs/positive",
          "description": "in m/s²"
        },
        "braking": {
          "$ref": "#/$defs/positive",
          "description": "in m/s²"
        },
        "turning": {
          "$ref": "#/$defs/positive",
          "description": "how fast it can turn on the spot, in degrees per second"
        }
      }
    },
    "support": {
      "type": "object",
      "description": "what it takes to lean on it while walking",
      "required": [
        "hands",
        "grip",
        "elbow",
        "beside",
        "patterns"
      ],
      "additionalProperties": false,
      "properties": {
        "hands": {
          "enum": [
            1,
            2
          ],
          "description": "1 for an aid per hand, 2 for a frame between both"
        },
        "grip": {
          "type": "object",
          "required": [
            "radius"
          ],
          "additionalProperties": false,
          "properties": {
            "radius": {
              "$ref": "#/$defs/length"
            },
            "length": {
              "$ref": "#/$defs/length"
            },
            "x": {
              "$ref": "#/$defs/length",
              "description": "the left grip of a frame, from the middle"
            }
          }
        },
        "shaft": {
          "$ref": "#/$defs/length",
          "description": "the radius of the tube"
        },
        "elbow": {
          "type": "number",
          "minimum": 5,
          "maximum": 80,
          "description": "the bend of the elbow that its height is set to, in degrees"
        },
        "length": {
          "$ref": "#/$defs/length",
          "description": "from the tip to the grip, set by `fitAid`"
        },
        "bend": {
          "type": "number",
          "description": "the bend of the elbow at that length, set by `fitAid`"
        },
        "crease": {
          "type": "number",
          "description": "how far the grip is above the wrist crease, set by `fitAid`"
        },
        "beside": {
          "type": "object",
          "description": "where the tip rests",
          "required": [
            "out",
            "ahead"
          ],
          "additionalProperties": false,
          "properties": {
            "out": {
              "type": "number",
              "description": "outwards from below the shoulder"
            },
            "ahead": {
              "type": "number",
              "description": "ahead of the ankles"
            },
            "splay": {
              "type": "number",
              "description": "how far outwards the elbow points, in degrees, set by `fitAid`"
            }
          }
        },
        "cuff": {
          "type": "object",
          "required": [
            "angle",
            "below"
          ],
          "additionalProperties": false,
          "properties": {
            "angle": {
              "type": "number",
              "description": "how far the forearm tips back from the shaft, in degrees"
            },
            "below": {
              "type": "number",
              "description": "from the elbow down to the top of the cuff"
            },
            "centre": {
              "$ref": "#/$defs/point",
              "description": "its middle above the tip, set by `fitAid`"
            },
            "radius": {
              "$ref": "#/$defs/length",
              "description": "set by `fitAid`"
            }
          }
        },
        "pad": {
          "type": "object",
          "required": [
            "below"
          ],
          "additionalProperties": false,
          "properties": {
            "below": {
              "type": "number",
              "description": "from the armpit down to the pad"
            },
            "height": {
              "$ref": "#/$defs/length",
              "description": "above the tip, set by `fitAid`"
            },
            "out": {
              "type": "number",
              "description": "outwards from the armpit, where the ribs or the clothes are wider, set by `fitAid`"
            }
          }
        },
        "patterns": {
          "type": "array",
          "minItems": 1,
          "description": "the gaits it is used for, the usual one first",
          "items": {
            "enum": [
              "with-weaker-leg",
              "two-point",
              "four-point",
              "three-point",
              "swing-to",
              "swing-through",
              "step-to"
            ]
          }
        }
      }
    },
    "model": {
      "type": "string",
      "description": "the light model to build"
    },
    "extensions": {
      "type": "object",
      "description": "anything of your own, by owner"
    }
  },
  "dependentSchemas": {
    "seat": {
      "required": [
        "contacts"
      ],
      "properties": {
        "contacts": {
          "required": [
            "seat",
            "back"
          ]
        }
      }
    },
    "rims": {
      "required": [
        "wheels"
      ]
    },
    "handles": {
      "required": [
        "wheels"
      ]
    },
    "drive": {
      "required": [
        "wheels"
      ]
    },
    "tiller": {
      "required": [
        "wheels"
      ],
      "properties": {
        "wheels": {
          "required": [
            "steered"
          ]
        }
      }
    },
    "support": {
      "required": [
        "feet"
      ]
    }
  },
  "$defs": {
    "positive": {
      "type": "number",
      "exclusiveMinimum": 0
    },
    "length": {
      "type": "number",
      "exclusiveMinimum": 0,
      "maximum": 3,
      "description": "in metres"
    },
    "place": {
      "type": "number",
      "minimum": -3,
      "maximum": 3,
      "description": "in metres"
    },
    "point": {
      "type": "array",
      "minItems": 3,
      "maxItems": 3,
      "items": {
        "$ref": "#/$defs/place"
      }
    },
    "spot": {
      "type": "object",
      "required": [
        "x",
        "y",
        "z"
      ],
      "additionalProperties": false,
      "properties": {
        "x": {
          "$ref": "#/$defs/place"
        },
        "y": {
          "$ref": "#/$defs/place"
        },
        "z": {
          "$ref": "#/$defs/place"
        }
      }
    },
    "sides": {
      "type": "object",
      "required": [
        "left",
        "right"
      ],
      "additionalProperties": false,
      "properties": {
        "left": {
          "$ref": "#/$defs/point"
        },
        "right": {
          "$ref": "#/$defs/point"
        }
      }
    },
    "wheel": {
      "type": "object",
      "required": [
        "x",
        "z",
        "r"
      ],
      "additionalProperties": false,
      "properties": {
        "x": {
          "type": "number",
          "minimum": 0,
          "maximum": 3,
          "description": "from the middle, in metres"
        },
        "z": {
          "$ref": "#/$defs/place",
          "description": "ahead of the origin, in metres"
        },
        "r": {
          "$ref": "#/$defs/length",
          "description": "the radius in metres"
        }
      }
    },
    "caster": {
      "type": "object",
      "required": [
        "x",
        "z",
        "r",
        "trail"
      ],
      "additionalProperties": false,
      "properties": {
        "x": {
          "type": "number",
          "minimum": 0,
          "maximum": 3,
          "description": "from the middle, in metres"
        },
        "z": {
          "$ref": "#/$defs/place",
          "description": "ahead of the origin, in metres"
        },
        "r": {
          "$ref": "#/$defs/length",
          "description": "the radius in metres"
        },
        "trail": {
          "$ref": "#/$defs/length",
          "description": "how far the wheel runs behind the kingpin"
        }
      }
    }
  }
};
