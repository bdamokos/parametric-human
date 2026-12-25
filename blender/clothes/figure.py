"""The bare figure that poses.mjs has written: skin, weights and joints."""
import json
from pathlib import Path

import numpy as np

TYPES = dict(Float32Array='<f4', Float64Array='<f8', Uint32Array='<u4')
ARM = ('upperarm', 'lowerarm')
HAND = ('hand', 'thumb', 'index', 'middle', 'ring', 'pinky')


class Figure:
    """Lengths in metres, Y up, the figure looks along +Z and its left is +X.
    `stances` holds a matrix from joint to world for every joint."""

    def __init__(self, folder):
        head = json.loads((Path(folder)/'figure.json').read_text())
        data = (Path(folder)/'figure.bin').read_bytes()
        arrays = {name: np.frombuffer(data, TYPES[a['type']], a['length'], a['at']) for name, a in head['arrays'].items()}
        self.family = head['family']
        self.joints = head['joints']
        self.triangles = arrays['triangles'].reshape(-1, 3).astype(np.int32)
        self.skin_index = arrays['skin_index'].reshape(-1, 4)
        self.skin_weight = arrays['skin_weight'].reshape(-1, 4)
        self.bind_inverse = arrays['bind_inverse'].reshape(-1, 4, 4).astype(float)
        bind = arrays['bind'].reshape(-1, 3)
        self.bind = np.c_[bind, np.ones(len(bind))].astype(np.float32)
        # The joint that has most of a point.
        strongest = self.skin_index[np.arange(len(bind)), self.skin_weight.argmax(1)]
        self.owner = np.array(self.joints)[strongest]
        self.stances = {name: _square(arrays['joints_'+name])[0] for name in ('rest', 'elbow', 'hips30', 'hips60', 'hips90')}
        # The arms on their way from 45 degrees to the sides.
        self.lowering = _square(arrays['joints_lowering'].reshape(-1, len(self.joints)*12))
        self.stances['stand'] = self.lowering[-1]
        self.trousers = {name: arrays['trousers_'+name].reshape(-1, 3) for name in ('stand', 'hips30', 'hips60', 'hips90')}
        self.trousers_triangles = arrays['trousers_triangles'].astype(np.int32)

    def skin(self, stance):
        """Points of the skin. `stance` is a name or the matrices themselves."""
        matrices = self.stances[stance] if isinstance(stance, str) else stance
        moves = (matrices @ self.bind_inverse)[:, :3].astype(np.float32)
        return sum(self.skin_weight[:, k, None]*np.einsum('vij,vj->vi', moves[self.skin_index[:, k]], self.bind) for k in range(4))

    def joint(self, name, stance):
        matrices = self.stances[stance] if isinstance(stance, str) else stance
        return matrices[self.joints.index(name)][:3, 3]

    def owned_by(self, parts):
        """Points that belong most to one of these parts, on either side."""
        return np.char.startswith(self.owner[:, None], parts).any(1)


def _square(rows):
    """Three rows a joint to matrices of four."""
    m = np.asarray(rows, float).reshape(-1, 3, 4)
    m = np.concatenate([m, np.tile([[[0, 0, 0, 1.]]], (len(m), 1, 1))], 1)
    count = rows.shape[-1]//12
    return m.reshape(-1, count, 4, 4)
