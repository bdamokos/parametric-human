"""Joints of an infant from survey dimensions.

Joint names, parents and rest pose are those of the adult and child rigs, so the
same solvers move them. The segments of the survey run from joint to joint.
Blender axes: x to the figure's left, y backwards, z up. Metres.
"""
from types import SimpleNamespace

import numpy as np

from .. import shoulder as girdle
from ..child.skeleton import FOREARM, SHIN, THIGH, UPPER_ARM, helpers, straightening, unit

__all__ = ['body', 'heights', 'helpers', 'measures', 'straightening']

ANKLE = .022        # height of the ankle joint over the sole


def measures(d):
    """The survey with the names and landmarks that the shared code reads."""
    chin = d['stature']-d['headHeight']
    return dict(
        d, sittingHeight=d['crownRump'],
        # The eyes of an infant sit below the middle of the head.
        eyeHeightSitting=d['crownRump']-.575*d['headHeight'],
        suprasternaleHeight=chin-d['neckLength'], waistBreadth=.98*d['chestBreadth'],
        biacromialBreadth=d['biacromial'], hipBreadthSitting=1.08*d['hipBreadth'])


def heights(d):
    """Heights above the floor that both the joints and the clothes use."""
    stature = d['stature']
    chin, rump = stature-d['headHeight'], stature-d['crownRump']
    notch = chin-d['neckLength']
    knee, size = ANKLE+d['calfLength']*abs(unit(SHIN)[2]), measures(d)
    return dict(
        top=stature, chin=chin, notch=notch, eye_top=size['sittingHeight']-size['eyeHeightSitting'],
        neck=notch+.53*(chin-notch), head=chin+.30*d['headHeight'],
        shoulder=notch-.020*stature, tip=notch-.012*stature, armpit=notch-.38*d['upperArmCircumference'],
        waist=rump+.42*(notch-rump), hip=knee+d['thighLength']*abs(unit(THIGH)[2]), crotch=rump, knee=knee, ankle=ANKLE)


def body(d):
    """All joints but those of the hands and the face: ({name: (head, tail, roll, parent)}, heights)."""
    h = heights(d)
    deep = d['chestCircumference']/.95          # depth of the trunk against an adult's
    joints = {}

    def add(name, head, tail, roll=0., parent=None):
        joints[name] = dict(head=np.array(head, float), tail=np.array(tail, float), roll=roll, parent=parent)

    rise = h['neck']-h['hip']
    line = {'pelvis': (.0216, -.0254), 'spine_01': (.1564, .0242), 'spine_02': (.2745, 0.), 'spine_03': (.4446, -.0132),
            'neck_01': (1., .0013)}
    at = {name: np.array([0, y*deep, h['hip']+share*rise]) for name, (share, y) in line.items()}
    at['head'] = np.array([0, -.030*deep, h['head']])
    add('Root', (0, 0, 0), (0, .1, 0))
    chain = [*line, 'head']
    for k, (name, parent) in enumerate(zip(chain, ['Root', *chain])):
        tail = at[chain[k+1]] if name != 'head' else at['head']+[0, .006*deep, .5*d['headHeight']]
        add(name, at[name], tail, 0., parent)
    # The upper arm reaches from the joint to the widest point of the shoulders.
    wide = .5*d['shoulderBreadth']-1.05*d['upperArmCircumference']/(2*np.pi)
    foot = d['footLength']
    for side, s in (('l', 1), ('r', -1)):
        flip = np.array([s, 1, 1])
        shoulder = np.array([wide, -.0227*deep, h['shoulder']])
        elbow = shoulder+d['upperArmLength']*unit(UPPER_ARM)
        wrist = elbow+d['forearmLength']*unit(FOREARM)
        add('clavicle_'+side, np.array([.148*wide, -.024*deep, h['tip']+.002])*flip, shoulder*flip, 1.6565*s, 'spine_03')
        add('upperarm_'+side, shoulder*flip, elbow*flip, 2.368*s, 'clavicle_'+side)
        add('lowerarm_'+side, elbow*flip, wrist*flip, 2.3047*s, 'upperarm_'+side)
        add('hand_'+side, wrist*flip, (wrist+.4*d['handLength']*unit([.336, -.563, -.418]))*flip, -2.8013*s, 'lowerarm_'+side)
        hip = np.array([.28*d['hipBreadth'], -.0191*deep, h['hip']])
        knee = hip+d['thighLength']*unit(THIGH)
        ankle = knee+d['calfLength']*unit(SHIN)
        ball = np.array([ankle[0]+.029*foot, ankle[1]-.462*foot, .10*foot])
        add('thigh_'+side, hip*flip, knee*flip, -.5723*s, 'pelvis')
        add('calf_'+side, knee*flip, ankle*flip, -.0921*s, 'thigh_'+side)
        add('foot_'+side, ankle*flip, ball*flip, -.0871*s, 'calf_'+side)
        add('ball_'+side, ball*flip, (ball+[-.02*foot, -.25*foot, 0])*flip, -1.8022*s, 'foot_'+side)
    girdle.joints(SimpleNamespace(height=d['stature']), joints)
    return joints, h
