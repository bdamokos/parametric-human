"""Step 1 of the shoulder fit, in Blender: write the body of one family.

    blender -b --python blender/shoulder/dump.py -- female work/female.npz
"""
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import build_base  # noqa: E402
from human import rig  # noqa: E402

family, out = sys.argv[sys.argv.index('--')+1:]
weights = rig.weights


class Done(Exception):
    pass


def dump(source, rest, joints):
    names, matrix = weights(source, rest, joints)
    faces = np.array([[*f, -1][:4] for f in source.faces])
    x, y, z = rest[source.body].T
    np.savez_compressed(out, vertices=source.body, points=np.stack([x, z, -y], 1), faces=faces, edges=source.edges,
                        names=np.array(names), weights=matrix)
    raise Done


rig.weights = dump
try:
    build_base.build(family, build_base.CONTRACT['families'][family]['defaultVariant'], Path(out).parent)
except Done:
    print('Wrote', out)
