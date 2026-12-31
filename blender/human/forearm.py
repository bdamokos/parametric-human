"""The skin of a forearm turns with the palm: not at the elbow, nearly all of it at the wrist.

Three joints at the elbow share it out. Each has its station along the forearm and its
share of the turn in contract.json, and src/shared/forearm-twist.mjs turns them. The
forearm's own joint keeps its place and its meaning but carries no skin.
"""
import json
from pathlib import Path

import numpy as np

_rig = json.loads((Path(__file__).parents[2]/'contract.json').read_text())['skeleton']['helpers']
STATIONS = {name[:-2]: spec['at'] for name, spec in _rig.items() if name.startswith('lowerarm_twist_') and name.endswith('_l')}


def joints(result):
    """They rest on the forearm's joint and hang on it."""
    for side in 'lr':
        for name in STATIONS:
            result[f'{name}_{side}'] = dict(result['lowerarm_'+side], parent='lowerarm_'+side)


def along(p, elbow, wrist):
    """How far down the forearm a point lies, 0 at the elbow and 1 at the wrist."""
    way = wrist-elbow
    return (p-elbow) @ way/(way @ way)


def skin(run):
    """The three weights of skin at `run`. Between two stations it goes with both."""
    at = list(STATIONS.values())
    return np.stack([np.interp(run, at, row) for row in np.eye(3)], -1)


def cloth(run):
    """The same for a sleeve, as clothTurn in src/shared/forearm-twist.mjs. It keeps
    to the hinge where the elbow folds it."""
    at = list(STATIONS.values())
    t = np.clip(run/at[2], 0, 1)
    return skin(np.interp(t*t*(3-2*t), [0, .5, 1], at))


def weights(w, p, joints, column, side):
    """Give the skin of the forearm's joint to the three, in place."""
    whole = column['lowerarm_'+side]
    run = along(p, joints['lowerarm_'+side]['head'], joints['hand_'+side]['head'])
    for name, part in zip(STATIONS, skin(run).T):
        w[:, column[f'{name}_{side}']] = w[:, whole]*part
    w[:, whole] = 0
