"""The neutral surface and every morph target.

Each target is a weighted mix of MakeHuman targets, so it works for any build. Adding one means adding a line to a recipe below.
"""
import numpy as np

from .proportions import cranium, wrist_offset
from .source import smooth

FACE = 'expression/units/caucasian/'

# Radius of each refilled chest cap, as a share of the stature.
CAP = .026


def face(**parts):
    return {FACE+name.replace('_', '-'): weight for name, weight in parts.items()}


def both(name, weight=1.):
    return {FACE+name.format('left'): weight, FACE+name.format('right'): weight}


MACROS = {'weight': .3, 'muscle': .3}
# The weight macro leaves the wrist alone and the fat of the forearm swells it most.
# With these shares a slim and a heavy build reach the 5th and the 95th percentile.
WRISTS = {'weight': .22, 'body_fat_soft': -.52}
# Signed pairs: the positive mix minus the negative one, halved.
PAIRS = {
    'curvy': ({'torso/measure-hips-circ-incr': .8, 'torso/measure-waist-circ-decr': .8},
              {'torso/measure-hips-circ-decr': .8, 'torso/measure-waist-circ-incr': .8}),
}
IDENTITY = {
    'shoulder_width': {'torso/measure-shoulder-dist-incr': .65},
    'face_narrow': {'head/head-scale-horiz-decr': .6},
    'face_soft': {'head/head-fat-incr': .7, 'cheek/{s}-cheek-volume-incr': .4},
    'muscle_upper': {'arms/{s}-upperarm-shoulder-muscle-incr': .8, 'arms/{s}-upperarm-muscle-incr': .8,
                     'arms/{s}-lowerarm-muscle-incr': .7, 'torso/torso-muscle-dorsi-incr': .7,
                     'torso/torso-muscle-pectoral-incr': .5},
    'muscle_lower': {'legs/{s}-upperleg-muscle-incr': .9, 'legs/{s}-lowerleg-muscle-incr': .9},
    'body_fat_soft': {'arms/{s}-upperarm-fat-incr': .7, 'arms/{s}-lowerarm-fat-incr': .6, 'legs/{s}-upperleg-fat-incr': .7,
                      'legs/{s}-lowerleg-fat-incr': .6, 'torso/measure-waist-circ-incr': .6,
                      'torso/measure-hips-circ-incr': .5},
    'abdomen_tone': {'stomach/stomach-tone-incr': 1.},
}
EXPRESSION = {
    'blink': both('eye-{}-closure'),
    'blink_l': face(eye_left_closure=1),
    'blink_r': face(eye_right_closure=1),
    'smile': face(mouth_corner_puller=1),
    'jaw_open': face(mouth_open=1),
    # smile.py adds the cheeks and the lower lids.
    'expr_smile_duchenne': face(mouth_corner_puller=.9),
    'expr_smile_social_l': face(mouth_corner_puller=.8),
    'expr_smile_social_r': face(mouth_corner_puller=.8),
    'expr_brow_furrow': both('eyebrows-{}-down'),
    'expr_brow_raise': both('eye-{}-opened-up', .22),
    'expr_inner_brow_raise': both('eye-{}-opened-up', .12),
    'expr_upper_lid_raise': both('eye-{}-opened-up'),
    'expr_lid_tighten': both('eye-{}-slit', .45),
    'expr_lip_part': face(mouth_open=.14),
    'expr_lip_press': face(mouth_compression=.8),
    'expr_lip_pucker': face(mouth_pursing=.8),
    'expr_lip_stretch': face(mouth_retraction=.9),
    'expr_upper_lip_raise_l': {**face(mouth_elevation=.7), **both('nose-{}-elevation', .5)},
    'expr_upper_lip_raise_r': {**face(mouth_elevation=.7), **both('nose-{}-elevation', .5)},
    'expr_dimpler_smirk_l': face(mouth_upward_retraction=.6),
    'expr_dimpler_smirk_r': face(mouth_upward_retraction=.6),
    'expr_chin_frown': face(mouth_depression=.8),
    'expr_jaw_drop': face(mouth_open=.55),
    'expr_nose_wrinkle': {**both('nose-{}-elevation', .9), **face(nose_compression=1)},
    'expr_nostril_flare': both('nose-{}-dilatation'),
    'expr_neck_strain': face(neck_platysma=.9),
    # The source unit for a projecting lip is spelled "protusion".
    'expr_lip_pout_bite': face(mouth_protusion=.48, mouth_eversion=.22, mouth_compression=.45),
    'expr_jaw_clench': {**face(mouth_compression=.56, mouth_retraction=.20, neck_platysma=.18),
                        'chin/chin-bones-incr': .28},
}


class Neutral:
    """A linear operator that leaves a plain, doll-like surface.

    It replaces the caps of the chest with a quadratic surface through the skin
    around them, then evens out the centre of the pelvis. Being linear, it maps
    the rest shape and each offset alike, so no morph can bring detail back.
    """

    def __init__(self, source):
        self.body = source.body
        p, edges, n = source.rest[source.body], source.edges, len(source.body)
        self.edges = edges
        length = np.linalg.norm(p[edges[:, 0]]-p[edges[:, 1]], axis=1).clip(1e-6)
        self.weight = 1/length
        self.total = np.bincount(edges.ravel(), np.repeat(self.weight, 2), n)
        tips = source.groups['nippleTip']
        self.patches = []
        for side in (1, -1):
            apex = source.rest[tips[source.rest[tips, 0]*side > 0]].mean(axis=0)
            away = (p-apex)/(CAP*source.height)
            distance = np.linalg.norm(away, axis=1)
            near = np.flatnonzero(distance < 1.7)
            axes = np.linalg.svd(away[near]-away[near].mean(axis=0), full_matrices=False)[2]
            u, v = (away[near] @ axes[:2].T).T
            basis = np.stack([np.ones_like(u), u, v, u*u, u*v, v*v], axis=1)
            # Fit the skin around the cap and carry that surface across it.
            ring = distance[near] > .8
            fill = basis @ np.linalg.pinv(basis[ring])
            share = smooth(1.5, .7, distance[near])[:, None]
            self.patches.append((near, near[ring], share, fill))
        self.chest = np.concatenate([near for near, *_ in self.patches])
        x, _, z = p.T
        h = z/source.height
        self.pelvis = .55*smooth(.045, .022, abs(x)/source.height)*smooth(.42, .44, h)*smooth(.57, .54, h)

    def average(self, values):
        a, b = self.edges.T
        n = len(self.total)
        return np.stack([np.bincount(a, v[b]*self.weight, n)+np.bincount(b, v[a]*self.weight, n)
                         for v in values.T], axis=1)/self.total[:, None]

    def __call__(self, xyz):
        out = xyz.copy()
        skin = out[self.body]
        for near, ring, share, fill in self.patches:
            skin[near] += share*(fill @ skin[ring]-skin[near])
        for _ in range(24):
            skin += self.pelvis[:, None]*(self.average(skin)-skin)
        out[self.body] = skin
        return out


def identity_targets(source, names):
    z = source.rest[:, 2]/source.height
    height = np.zeros_like(source.rest)
    height[:, 2] = .06*source.height/1.745*smooth(.05, .42, z)
    result = {}
    for name in names:
        if name == 'height_delta':
            result[name] = height
        elif name in MACROS:
            result[name] = source.macro_range(name, MACROS[name])
        elif name in PAIRS:
            plus, minus = PAIRS[name]
            result[name] = .5*(source.mix(plus)-source.mix(minus))
        else:
            result[name] = source.mix(IDENTITY[name])
        if name in WRISTS:
            result[name] = result[name]+WRISTS[name]*wrist_offset(source)
    if 'face_narrow' in result:
        # A face says little about the skull behind it: in ANSUR II the head
        # gains .57 mm with every millimetre between the cheekbones.
        result['face_narrow'] *= 1-.43*cranium(source)[:, None]
    return result


def expression_targets(source, names):
    left = smooth(-.008, .008, source.rest[:, 0])[:, None]
    result = {}
    for name in names:
        offset = source.mix(EXPRESSION[name])
        if not name.startswith('blink') and name.endswith(('_l', '_r')):
            offset = offset*(left if name.endswith('_l') else 1-left)
        result[name] = offset
    return result
