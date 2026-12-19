"""Read base mesh vertices, targets, rig and weights from the installed MPFB."""
import gzip
import json
from functools import cached_property
from pathlib import Path

import bpy
import numpy as np


def mpfb():
    """Import MPFB from any extension repository."""
    for name in bpy.context.preferences.addons.keys():
        if name.split('.')[-1] == 'mpfb':
            package = __import__(name + '.services', fromlist=['HumanService'])
            return package, Path(__import__(name, fromlist=['x']).__file__).parent
    raise RuntimeError('Enable the MPFB extension in this Blender profile first')


def smooth(a, b, value):
    t = np.clip((np.asarray(value, float)-a)/(b-a), 0, 1)
    return t*t*(3-2*t)


def to_gltf(vector):
    x, y, z = vector
    return [round(float(x), 7), round(float(z), 7), round(float(-y), 7)]


class Source:
    """One figure at its native height. All shapes keep the MPFB vertex order,
    including the joint cubes and eye helpers, so every offset is linear."""

    def __init__(self, variant):
        self.services, self.path = mpfb()
        self.height = variant['nativeHeight']
        self.macro = variant['macro']
        self.object = self._human(**self.macro)
        raw = self._coords(self.object)
        groups = {g.index: g.name for g in self.object.vertex_groups}
        members = {name: [] for name in groups.values()}
        for v in self.object.data.vertices:
            for g in v.groups:
                if g.weight > .5:
                    members[groups[g.group]].append(v.index)
        self.groups = {name: np.array(ids, int) for name, ids in members.items()}
        self.body = self.groups['body']
        self.scale = self.height/np.ptp(raw[self.body, 2])
        self.rest = raw*self.scale
        self.lift = {}  # from a joint cube to the joint's true centre

    def _human(self, **macro):
        targets = self.services.TargetService
        settings = {**targets.get_default_macro_info_dict(), **macro}
        obj = self.services.HumanService.create_human(mask_helpers=False, macro_detail_dict=settings, scale=.1)
        targets.bake_targets(obj)
        return obj

    @staticmethod
    def _coords(obj):
        out = np.empty((len(obj.data.vertices), 3), np.float32)
        obj.data.vertices.foreach_get('co', out.ravel())
        return out.astype(float)

    def macro_range(self, name, spread):
        """Half the difference between two settings of a macro slider."""
        ends = []
        for sign in (-1, 1):
            obj = self._human(**{**self.macro, name: self.macro[name]+sign*spread})
            ends.append(self._coords(obj)*self.scale)
            bpy.data.objects.remove(obj, do_unlink=True)
        return .5*(ends[1]-ends[0])

    def target(self, name):
        """Offsets of one MakeHuman target, given as folder/name."""
        out = np.zeros_like(self.rest)
        with gzip.open(self.path/'data/targets'/(name+'.target.gz'), 'rt') as file:
            for line in file:
                if line.strip() and not line.startswith('#'):
                    index, x, y, z = line.split()
                    out[int(index)] = float(x), -float(z), float(y)
        return out*.1*self.scale

    def mix(self, parts):
        """Weighted sum of targets. '{s}' in a name stands for both sides."""
        total = np.zeros_like(self.rest)
        for name, weight in parts.items():
            for side in ('l', 'r') if '{s}' in name else ('',):
                total += weight*self.target(name.replace('{s}', side))
        return total

    def _rig_data(self, kind):
        data = json.loads((self.path/f'data/rigs/standard/{kind}.game_engine.json').read_text())
        return data.get('bones' if kind == 'rig' else 'weights', data)

    @cached_property
    def rig(self):
        return self._rig_data('rig')

    @cached_property
    def weights(self):
        return self._rig_data('weights')

    def end(self, xyz, info):
        """Position of one end of a bone. Linear in xyz, so it also maps offsets."""
        ids = self.groups[info['cube_name']] if info['strategy'] == 'CUBE' else info['vertex_indices']
        return xyz[ids].mean(axis=0)

    def marker(self, xyz, cube):
        """Centre of a joint, given by the name of its cube."""
        return xyz[self.groups[cube]].mean(axis=0)+self.lift.get(cube, 0)

    def joint(self, xyz, info):
        """Like end, but at the true centre of the joint. Not for offsets."""
        return self.end(xyz, info)+self.lift.get(info.get('cube_name'), 0)

    @cached_property
    def faces(self):
        """Polygons of the outer body, as indices into self.body."""
        lookup = np.full(len(self.rest), -1)
        lookup[self.body] = np.arange(len(self.body))
        faces = [lookup[list(p.vertices)] for p in self.object.data.polygons]
        return [f.tolist() for f in faces if (f >= 0).all()]

    @cached_property
    def edges(self):
        pairs = {tuple(sorted((f[i-1], f[i]))) for f in self.faces for i in range(len(f))}
        return np.array(sorted(pairs))
