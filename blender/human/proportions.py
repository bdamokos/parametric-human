"""Give a figure measured human proportions.

MakeHuman draws some arms too short and wrists too thin, and puts its shoulder
marker level with the armpit. The measures come from contract.json,
docs/anthropometry.md has the sources.
"""
import numpy as np
from mathutils.bvhtree import BVHTree
from mathutils.geometry import convex_hull_2d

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
    if 'wristGirth' in proportions:
        wrists(source, proportions['wristGirth'])
    if 'cheekWidth' in proportions:
        face(source, proportions['cheekWidth'], proportions['jawWidth'])
    if 'headBreadth' in proportions:
        skull(source, proportions['headBreadth'], proportions['headLength'])


def wrist_girth(source, xyz):
    """A taut tape round the left wrist, square to the forearm at the joint."""
    wrist, along = source.marker(xyz, 'joint-l-hand'), source.marker(xyz, 'joint-l-elbow')
    along = (along-wrist)/np.linalg.norm(along-wrist)
    p = xyz[source.body]-wrist
    level = p @ along
    flat = p-level[:, None]*along
    a, b = source.edges[(np.linalg.norm(flat, axis=1) < .08)[source.edges].all(axis=1)].T
    cut = (level[a] > 0) != (level[b] > 0)
    a, b = a[cut], b[cut]
    share = (level[a]/(level[a]-level[b]))[:, None]
    ring = flat[a]*(1-share)+flat[b]*share
    first = np.cross(along, [0, 1, 0])
    first /= np.linalg.norm(first)
    ring = ring @ np.stack([first, np.cross(along, first)], 1)
    ring = ring[convex_hull_2d(ring.tolist())]
    return np.linalg.norm(ring-np.roll(ring, 1, axis=0), axis=1).sum()


def wrist_offset(source):
    """What makes both wrists thicker. MakeHuman's slider swells the end of the
    forearm into a tube. Here the forearm keeps its taper and the wrist stays flat."""
    offset, x = source.mix({'hands/measure-wrist-circ-incr': 1.}), source.rest
    for s, side in (('l', x[:, 0] > 0), ('r', x[:, 0] < 0)):
        wrist, elbow, first, last = (source.marker(x, f'joint-{s}-{name}') for name in ('hand', 'elbow', 'finger-2-1', 'finger-5-1'))
        along = (wrist-elbow)/np.linalg.norm(wrist-elbow)
        palm = np.cross(along, first-last)
        palm /= np.linalg.norm(palm)
        flat = offset-.25*(offset @ palm)[:, None]*palm
        offset[side] = (flat*(.55+.45*smooth(-.07, 0, (x-wrist) @ along))[:, None])[side]
    return offset


def wrists(source, girth):
    """Bring the wrists to their measured girth."""
    offset, low, high = wrist_offset(source), 0, 1.5
    if not wrist_girth(source, source.rest) < girth < wrist_girth(source, source.rest+high*offset):
        raise ValueError(f'wristGirth cannot reach {girth} m')
    for _ in range(30):
        middle = .5*(low+high)
        low, high = (middle, high) if wrist_girth(source, source.rest+middle*offset) < girth else (low, middle)
    source.rest = source.rest+high*offset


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


def cranium(source):
    """How far each point belongs to the vault of the skull, 0 to 1: it starts
    above the ears and behind the temples. The eyes and the root of the ear don't."""
    eye = np.mean([source.rest[source.groups[f'helper-{s}-eye']].mean(axis=0) for s in 'lr'], axis=0)
    _, y, z = (source.rest-eye).T*1000
    vault = smooth(4, 42, z)*smooth(25, 85, y)
    vault[source.groups['ears']] = 0
    return vault


def skull(source, breadth, length):
    """Bring the skull to its measured width over the ears and its measured length
    from the forehead to the back. The face, the ears and the neck stay."""
    mm = .001
    eye = np.mean([source.rest[source.groups[f'helper-{s}-eye']].mean(axis=0) for s in 'lr'], axis=0)
    skin = np.setdiff1d(source.body, source.groups['ears'])
    vault = cranium(source)

    def level(low, high):
        z = source.rest[skin, 2]-eye[2]
        return source.rest[skin[(z > low*mm) & (z < high*mm)]]

    _, y, z = (source.rest-eye).T/mm
    behind = np.clip((y-108)/(level(0, 50)[:, 1].max()/mm-eye[1]/mm-108), 0, None)
    back = behind**1.5/(.4+.6*behind)*smooth(-75, -30, z)
    for _ in range(8):
        source.rest[:, 0] *= 1+vault*(breadth/(2*level(20, 70)[:, 0].max())-1)
        brow = level(20, 40)
        source.rest[:, 1] += back*(length-np.ptp(brow[abs(brow[:, 0]) < 8*mm][:, 1]))
