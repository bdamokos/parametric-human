"""Give a figure measured human proportions.

MakeHuman draws some arms too short and puts its shoulder marker level with the
armpit. The lengths come from contract.json, docs/anthropometry.md has the sources.
"""
import numpy as np
from mathutils.bvhtree import BVHTree

from .source import smooth

# The MakeHuman slider for each length, from the fingers to the shoulder: a
# slider also carries everything beyond its own segment.
SLIDERS = {'hand': 'hands/{s}-hand-scale', 'lowerarm': 'arms/measure-lowerarm-length', 'upperarm': 'arms/measure-upperarm-length'}
LIMITS = (-.5, 1)  # of a slider
CHAINS = {
    'hand': ['hand', 'finger-3-1', 'finger-3-2', 'finger-3-3', 'finger-3-4'],
    'lowerarm': ['elbow', 'hand'],
    'upperarm': ['shoulder', 'elbow'],
}


def length(source, xyz, segment):
    """Joint to joint. The hand is laid flat, from the wrist to the fingertip."""
    points = [source.marker(xyz, f'joint-l-{name}') for name in CHAINS[segment]]
    return sum(np.linalg.norm(b-a) for a, b in zip(points, points[1:]))


def raise_shoulders(source, half_breadth, depth):
    """Put the joint centre at its measured depth below the tip of the shoulder."""
    skin = BVHTree.FromPolygons(source.rest[source.body].tolist(), source.faces)
    for side, sign in (('l', 1), ('r', -1)):
        cube = f'joint-{side}-shoulder'
        x, y, z = source.marker(source.rest, cube)
        tip = skin.ray_cast((sign*half_breadth, y, source.rest[:, 2].max()+1), (0, 0, -1))[0]
        source.lift[cube] = np.array([0, 0, tip.z-depth-z])


def apply(source, proportions):
    """Change source.rest in place. The stature stays the same."""
    raise_shoulders(source, proportions['acromionHalfBreadth'], proportions['shoulderDepth'])
    for segment, slider in SLIDERS.items():
        # The -decr sliders pull finger joints out of the fingers, so a shorter
        # segment uses the same slider backwards.
        target, offset = proportions[segment], source.mix({slider+'-incr': 1.})
        low, high = LIMITS
        if not length(source, source.rest+low*offset, segment) < target < length(source, source.rest+high*offset, segment):
            raise ValueError(f'{segment} cannot reach {target} m')
        for _ in range(40):
            middle = .5*(low+high)
            low, high = (middle, high) if length(source, source.rest+middle*offset, segment) < target else (low, middle)
        source.rest = source.rest+high*offset
    if 'cheekWidth' in proportions:
        face(source, proportions['cheekWidth'], proportions['jawWidth'])


def face(source, cheeks, jaw):
    """Bring the face to its measured width over the cheekbones and at the angles
    of the jaw. The eyes, the nose and the mouth keep their size, the ears move along."""
    mm = .001
    eye = np.mean([source.rest[source.groups[f'helper-{s}-eye']].mean(axis=0)*[1 if s == 'l' else -1, 1, 1] for s in 'lr'], axis=0)
    skin = np.setdiff1d(source.body, source.groups['ears'])
    lips = source.rest[source.groups['lips'], 2].mean()

    def width(low, high):
        x, y, z = source.rest[skin].T
        return 2*x[(z > low) & (z < high) & (y < eye[1]+65*mm)].max()

    x, y, z = source.rest.T
    side = abs(x)/mm
    depth = smooth(150, 95, (y-eye[1])/mm)
    level = np.interp(z, (lips-14*mm, eye[2]-22*mm), (0, 1))
    outer = (1-level)*smooth(24, 56, side)+level*smooth(44, 68, side)
    above = smooth(75, 5, (z-eye[2])/mm)
    below = smooth(-75, -30, (z-lips)/mm)
    step = {'cheeks': level*above*outer*depth, 'jaw': (1-level)*below*outer*depth}
    for _ in range(6):
        for name, goal, low, high in (('cheeks', cheeks, eye[2]-32*mm, eye[2]-12*mm), ('jaw', jaw, lips-14*mm, lips-4*mm)):
            source.rest[:, 0] += np.sign(x)*step[name]*.5*(goal-width(low, high))
