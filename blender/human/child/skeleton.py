"""Joints of a child or teenager from survey dimensions.

Joint names, parents and rest pose are those of the adult rig, so the same
solvers move both. Lengths come from the survey. Where a survey landmark is not
the joint itself, the step between them is that of the adult bases, scaled.
Blender axes: x to the figure's left, y backwards, z up. Metres.
"""
from types import SimpleNamespace

import numpy as np

from .. import forearm, rig, shoulder as girdle

# Rest directions of the adult limbs.
UPPER_ARM = np.array([.6534, -.0144, -.7569])
FOREARM = np.array([.4953, -.6658, -.5589])
THIGH = np.array([.1038, -.0816, -.9999])
SHIN = np.array([.0804, .0476, -1.])


def unit(v):
    return np.asarray(v, float)/np.linalg.norm(v)


def heights(d, age=None):
    """Heights above the floor that both the joints and the clothes use."""
    stature = d['stature']
    chin = stature-d['headHeight']
    notch = d['suprasternaleHeight']
    eye_top = d['sittingHeight']-d['eyeHeightSitting']
    if age is not None:
        # Differences of independent survey means can stretch the neck and
        # shorten the forehead. Fit the chin-to-notch distance as a share of
        # stature, from 13 to the adult rig, and use the ear as a local guide
        # to eye level (5–9 mm higher in the younger groups).
        notch = chin-stature*float(np.interp(age, (13, 18), (.0543, .053)))
        eye_top = max(eye_top, d['tragionToVertex']-.008)
    return dict(
        top=stature, chin=chin, notch=notch, eye_top=eye_top,
        neck=notch+.53*(chin-notch), head=chin+.30*d['headHeight'],
        shoulder=notch-.020*stature, tip=notch-.013*stature,
        # The arm needs this much room between its joint and the armpit.
        armpit=min(d['axillaHeight'], notch-.051*stature), waist=d['waistHeight'],
        hip=.99*d['trochantericHeight'], crotch=.905*d['trochantericHeight'],
        knee=.5*(1.025*d['tibialeHeight']+.888*d['kneeHeightSitting']), ankle=1.08*d['sphyrionHeight'])


def body(d, age=None, sex=None):
    """All joints but those of the hands and the face: {name: (head, tail, roll, parent)}.

    Pass the age and sex of a teenager, whose head comes forward to where an adult holds it."""
    h, stature = heights(d, age), d['stature']
    deep = d['chestCircumference']/.95          # depth of the trunk against an adult's
    joints = {}

    def add(name, head, tail, roll=0., parent=None):
        joints[name] = dict(head=np.array(head, float), tail=np.array(tail, float), roll=roll, parent=parent)

    rise = h['neck']-h['hip']
    level = lambda share: h['hip']+share*rise
    line = {'pelvis': (.0216, -.0254), 'spine_01': (.1564, .0242), 'spine_02': (.2745, 0.), 'spine_03': (.4446, -.0132),
            'neck_01': (1., .0013)}
    at = {name: np.array([0, y*deep, level(share)]) for name, (share, y) in line.items()}
    # Children hold the head further back over the shoulders than adults.
    back = -.034*deep
    if age is not None:
        # Forward distance from neck to head joint, as a share of stature.
        adult = .0262 if sex == 'female' else .0206
        back = at['neck_01'][1]-stature*float(np.interp(age, (13, 18), (.0183, adult)))
    at['head'] = np.array([0, back, h['head']])
    add('Root', (0, 0, 0), (0, .1, 0))
    chain = ['pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'head']
    for name, parent in zip(chain, ['Root', *chain[:-1]]):
        nxt = chain.index(name)+1
        tail = at[chain[nxt]] if nxt < len(chain) else at['head']+[0, .006*deep, .5*d['headHeight']]
        add(name, at[name], tail, 0., parent)
    # The upper arm reaches from the joint to the widest point of the shoulders.
    wide = .5*d['shoulderBreadth']-1.05*d['upperArmCircumference']/(2*np.pi)
    # The survey measures from the acromion and from behind the bent elbow. The
    # joints lie inside, by the shares of the adult segments of de Leva
    # (1996).
    upper, lower = .867*d['acromionRadialeLength'], .949*(d['elbowHandLength']-d['handLength'])
    if age is not None:
        # The segments of the teenagers add up to more than their reach to the front, which decides.
        fit = min(1, .741*d['frontalGripReach']/(upper+lower))
        upper, lower = fit*upper, fit*lower
    broad = .304*d['hipBreadth']
    for side, s in (('l', 1), ('r', -1)):
        flip = np.array([s, 1, 1])
        shoulder = np.array([wide, -.0227*deep, h['shoulder']])
        elbow = shoulder+upper*unit(UPPER_ARM)
        wrist = elbow+lower*unit(FOREARM)
        add('clavicle_'+side, np.array([.148*wide, -.024*deep, h['tip']+.004])*flip, shoulder*flip, 1.6565*s, 'spine_03')
        add('upperarm_'+side, shoulder*flip, elbow*flip, 2.368*s, 'clavicle_'+side)
        add('lowerarm_'+side, elbow*flip, wrist*flip, 2.3047*s, 'upperarm_'+side)
        add('hand_'+side, wrist*flip, (wrist+.4*d['handLength']*unit([.336, -.563, -.418]))*flip, -2.8013*s, 'lowerarm_'+side)
        hip = np.array([broad, -.0191*deep, h['hip']])
        knee = hip+(hip[2]-h['knee'])*THIGH/abs(THIGH[2])
        ankle = knee+(knee[2]-h['ankle'])*SHIN/abs(SHIN[2])
        foot = d['footLength']
        ball = np.array([ankle[0]+.029*foot, ankle[1]-.462*foot, .048*foot])
        add('thigh_'+side, hip*flip, knee*flip, -.5723*s, 'pelvis')
        add('calf_'+side, knee*flip, ankle*flip, -.0921*s, 'thigh_'+side)
        add('foot_'+side, ankle*flip, ball*flip, -.0871*s, 'calf_'+side)
        add('ball_'+side, ball*flip, (ball+[-.02*foot, -.25*foot, 0])*flip, -1.8022*s, 'foot_'+side)
    girdle.joints(SimpleNamespace(height=stature), joints)
    return joints, h


def straightening(joints):
    """How much taller the figure stands with straight legs than in the rest pose."""
    line = [joints[name]['head'] for name in ('thigh_l', 'calf_l', 'foot_l')]
    return sum(np.linalg.norm(b-a) for a, b in zip(line, line[1:]))-(line[0][2]-line[2][2])


def helpers(joints):
    """The half-rotation joints lie on their limbs. A child's elbow folds without one.
    Three more turn the forearm with the palm."""
    for helper, bone in rig.HELPERS.items():
        for side in 'lr':
            if helper != 'lowerarm_half' and f'{bone}_{side}' in joints:
                joints[f'{helper}_{side}'] = dict(joints[f'{bone}_{side}'])
    forearm.joints(joints)
    return joints
