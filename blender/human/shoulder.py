"""The shoulder girdle: collarbone, shoulder blade and the roll of the upper arm.

MPFB's rig runs one bone from the neck to the arm. Here the collarbone reaches
from the breastbone to the tip of the shoulder and the blade carries the arm.
docs/shoulder.md has the sources.
"""
import numpy as np

from .source import smooth

# Resting collarbone, degrees from the coronal and the horizontal plane
# (Ludewig et al. 2009, Table I).
RETRACTION, ELEVATION = np.radians([19.2, 5.9])
# From the centre of the humeral head to the acromioclavicular joint: inwards,
# forwards and up, in metres at a stature of 1.745 m (Holzbaur et al. 2005,
# lowered to stay under the measured skin).
TO_BLADE = np.array([.009, .0095, .027])
ROLLS = ('upperarm_twist_01', 'upperarm_twist_02')
ROLL_SHARE = (.25, .62)  # of the arm's roll, as in contract.json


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


def weights(w, p, joints, column, size):
    """Share the collarbone's skin with the blade and the arm's with its rolls."""
    for side, sign in (('l', 1), ('r', -1)):
        blade, collar = joints['scapula_'+side]['head'], joints['clavicle_'+side]['head']
        out = (p[:, 0]*sign-collar[0]*sign)/((blade[0]-collar[0])*sign)
        front = smooth(blade[1]+.01*size, blade[1]-.03*size, p[:, 1])
        held = w[:, column['clavicle_'+side]]*front*smooth(.9, .3, out)
        w[:, column['scapula_'+side]] = w[:, column['clavicle_'+side]]-held
        w[:, column['clavicle_'+side]] = held

        arm, pivot = column['upperarm_'+side], joints['upperarm_'+side]['head']
        axis = joints['lowerarm_'+side]['head']-pivot
        roll = np.interp((p-pivot) @ axis/(axis @ axis), [.1, .95], [ROLL_SHARE[0], 1])
        share = w[:, arm].copy()
        middle = np.maximum(0, np.minimum((roll-ROLL_SHARE[0])/(ROLL_SHARE[1]-ROLL_SHARE[0]), (1-roll)/(1-ROLL_SHARE[1])))
        first = np.maximum(0, (ROLL_SHARE[1]-roll)/(ROLL_SHARE[1]-ROLL_SHARE[0]))
        w[:, column[ROLLS[0]+'_'+side]] = share*first
        w[:, column[ROLLS[1]+'_'+side]] = share*middle
        w[:, arm] = share*(1-first-middle)
