"""The shoulder girdle: collarbone, shoulder blade and the roll of the upper arm.

MPFB's rig runs one bone from the neck to the arm. Here the collarbone reaches
from the breastbone to the tip of the shoulder and the blade carries the arm.
docs/shoulder.md has the sources.
"""
from pathlib import Path

import numpy as np
from mathutils.kdtree import KDTree

# Resting collarbone, degrees from the coronal and the horizontal plane
# (Ludewig et al. 2009, Table I).
RETRACTION, ELEVATION = np.radians([19.2, 5.9])
# From the centre of the humeral head to the acromioclavicular joint: inwards,
# forwards and up, in metres at a stature of 1.745 m (Holzbaur et al. 2005,
# lowered to stay under the measured skin).
TO_BLADE = np.array([.009, .0095, .027])
ROLLS = ('upperarm_twist_01', 'upperarm_twist_02')


def breastbone(blade, inner, sign):
    """Inner end of a collarbone. Linear, so it maps offsets as well."""
    width = sign*(blade[0]-inner[0])
    return np.array([inner[0], blade[1]-width*np.tan(RETRACTION), blade[2]-width/np.cos(RETRACTION)*np.tan(ELEVATION)])


def joints(source, result):
    """Insert the blade, move the collarbone and add the roll joints, in place."""
    size = source.height/1.745
    for side, sign in (('l', 1), ('r', -1)):
        arm, collar = result['upperarm_'+side], result['clavicle_'+side]
        x, y, z = TO_BLADE*size
        blade = arm['head']+[-sign*x, -y, z]
        collar['head'], collar['tail'] = breastbone(blade, collar['head'], sign), blade
        result['scapula_'+side] = dict(head=blade, tail=arm['head'], roll=0, parent='clavicle_'+side)
        arm['parent'] = 'scapula_'+side
        for name in ROLLS:
            result[f'{name}_{side}'] = dict(arm, parent='upperarm_'+side)


def offsets(moved):
    """How far a target moves the joints added here."""
    for side, sign in (('l', 1), ('r', -1)):
        blade = moved['upperarm_'+side]
        moved['clavicle_'+side] = breastbone(blade, moved['clavicle_'+side], sign)
        for name in ('scapula', *ROLLS):
            moved[f'{name}_{side}'] = blade


def weights(source, w, names):
    """Skin of the shoulder and the upper arm, in place, from shoulder_weights.npz.

    The file holds one weight per moving part for the left side of the MPFB base
    mesh, fitted to a simulated soft body (blender/shoulder/). The part a file
    calls `trunk` keeps the shares MPFB gives spine, neck and head, and the
    part it calls `arm` those of the upper arm and the forearm.
    """
    table = np.load(Path(__file__).parent/'shoulder_weights.npz')
    share = table['weights']/table['weights'].sum(axis=1, keepdims=True)
    lookup = np.full(len(source.rest), -1)
    lookup[source.body] = np.arange(len(source.body))
    p = source.rest[source.body]
    column = {name: i for i, name in enumerate(names)}
    trunk = [i for name, i in column.items() if name[-2:] not in ('_l', '_r')]
    left = lookup[table['vertices']]
    # The base mesh mirrors itself, vertex by vertex.
    mirror = KDTree(len(p))
    for i, point in enumerate(p):
        mirror.insert(point, i)
    mirror.balance()
    right = np.array([mirror.find(p[i]*[-1, 1, 1])[1] for i in left])
    spine = _filled(w[:, trunk], source.edges, column['spine_03'], trunk)
    new = {}
    for side, ids in (('l', left), ('r', right)):
        below = [i for name, i in column.items() if name.endswith('_'+side) and name.startswith(('lowerarm', 'hand'))]
        rows = np.zeros((len(ids), len(names)))
        # A vertex has room for four joints. The spine and neck share what the shoulder leaves.
        among, places = spine[ids], 4-(share[:, 1:] > 0).sum(axis=1).clip(max=3)
        ordered = -np.sort(-among, axis=1)
        among = np.maximum(among-ordered[np.arange(len(ids)), places][:, None], 0)
        among /= among.sum(axis=1, keepdims=True)
        for part, amount in zip(table['parts'], share.T):
            if part == 'trunk':
                rows[:, trunk] += amount[:, None]*among
            elif part == 'arm':
                far = w[ids][:, below]
                near = np.maximum(w[ids, column['upperarm_'+side]], 1e-6)
                total = near+far.sum(axis=1)
                rows[:, column['upperarm_'+side]] += amount*near/total
                rows[:, below] += (amount/total)[:, None]*far
            else:
                rows[:, column[f'{part}_{side}']] += amount
        new[side] = rows
    # A vertex on the midline belongs to both sides, which agree there.
    w[left], w[right] = new['l'], new['r']


def _filled(part, edges, fallback, columns):
    """Shares within the trunk, spread from the trunk's skin over the arm's."""
    known = part.sum(axis=1) > .05
    part = np.where(known[:, None], part, 0)
    for _ in range(40):
        spread = part.copy()
        np.add.at(spread, edges[:, 0], part[edges[:, 1]])
        np.add.at(spread, edges[:, 1], part[edges[:, 0]])
        part[~known] = (spread/np.maximum(spread.sum(axis=1, keepdims=True), 1e-9))[~known]
    part[part.sum(axis=1) < 1e-6, columns.index(fallback)] = 1
    return part/part.sum(axis=1, keepdims=True)
