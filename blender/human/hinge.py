"""Skin round a bent hinge joint: a round cap in front and a fold that closes flat.

The helper joint turns by half the bend. Seen from it, the plane that halves the
angle between the two limbs stands still, and flesh on the inside of the bend has
to stop there. A point at height y beside the plane and at depth d behind it
stands, on a joint that lags the helper by the angle q, at

    y cos(q) - d sin(q).

On its own limb q is half the bend. A fold joint starts there and lets q shrink
once calf and thigh touch (src/shared/hinge-fold.mjs). Each point behind the
joint gets the weights that keep it full until the contact and in the plane from
then on, over all bends and for more and less flesh than the base has. On the
outside of the bend the helper holds a cap that keeps the joint its girth.
"""
import json
from pathlib import Path

import numpy as np

from .source import smooth

# Lengths are metres at a stature of 1.745 m, pairs count above and below the joint.
KNEE = dict(
    kind='knee', upper='thigh', lower='calf', end='foot', helper='calf_half', folds=('thigh_fold', 'calf_fold'),
    axis=(1, 0, 0),         # the joint turns about this line, square to the upper limb
    flesh=((0, 0), (.006, .002), (.017, .005), (-.004, -.002)),  # what the builds add behind the joint
    cap=(.025, .017),       # half length of the cap
    ease=(.100, .055),      # how far its weight then takes to run out
    side=.020,              # the same beside the joint
    seat=(.04, .08),        # the fold joints rest in the skin at this height
    reach=(.15, .20))       # the limbs keep their own weight beyond
BENDS = np.radians(np.arange(25, 146, 7.5))  # from the resting pose
CROSSING = 12               # a point beyond the plane counts more than one before it
GAP = .001                  # metres left between a point and the plane
STEP = .04                  # of the weights tried
CURVE = json.loads((Path(__file__).parents[2]/'contract.json').read_text())['skeleton']['folds']


def unit(v):
    return v/np.linalg.norm(v)


class Frame:
    """The skin seen from a resting joint: y along the limbs, front out of the bend."""

    def __init__(self, hinge, p, joints, side, size):
        start, self.joint, end = (joints[f'{hinge[name]}_{side}']['head'] for name in ('upper', 'lower', 'end'))
        a, b, axis = unit(start-self.joint), unit(end-self.joint), np.array(hinge['axis'], float)
        axis = unit(axis-(axis @ a)*a)
        out = -(a+b)
        out = unit(out-(out @ axis)*axis)
        normal = np.cross(axis, out)
        normal *= np.sign(normal @ a)
        self.limbs, self.length = (a, b), np.linalg.norm(end-self.joint)
        p = p-self.joint
        self.p, self.y, self.front, self.aside = p, p @ normal/size, p @ out/size, p @ axis/size


def anchors(hinge, p, joints, side, size):
    """Skin points whose middles are the resting places of the two fold joints."""
    f = Frame(hinge, p, joints, side, size)
    low, high = hinge['seat']
    behind = (f.front < 0) & (abs(f.aside) < .03)
    return [np.flatnonzero(behind & (sign*f.y > low) & (sign*f.y < high)) for sign in (1, -1)]


def fold_share(kind, flesh, bend):
    """As in src/shared/hinge-fold.mjs."""
    c = CURVE[kind]
    onset = np.clip(c['onset']-c['slope']*(flesh-c['depth']), *c['range'])
    x = max(0, (np.degrees(bend)-onset)/c['width'])
    return x*x/(x+c['ease'])


def share(hinge, f, flesh, size):
    """Weights of the helper and of the fold joint."""
    above, far = f.y > 0, abs(f.y)
    pick = lambda pair: np.where(above, *pair)
    outside = smooth(-.03, .03, f.front)
    cap, ease = pick(hinge['cap'])*outside, hinge['side']+(pick(hinge['ease'])-hinge['side'])*outside
    half, fold = smooth(cap+ease, cap, far), np.zeros(len(far))

    ids = np.flatnonzero((f.front < .01) & (far < hinge['reach'][1]))
    tried = np.arange(0, 1+STEP/2, STEP)
    h, g = (m.ravel() for m in np.meshgrid(tried, tried))
    h, g = h[h+g < 1+STEP/2], g[h+g < 1+STEP/2]
    y, cost = far[ids, None], .3*(h*h+g*g)+(50*np.maximum(half[ids, None]-h, 0))**2
    for more in hinge['flesh']:
        d = np.maximum(-f.front[ids]+np.where(above[ids], *more)*smooth(0, .03, -f.front[ids]), 0)[:, None]
        for bend in BENDS:
            at = lambda q: y*np.cos(q)-d*np.sin(q)
            free = at(bend/2)
            place = h*y+g*at((1-fold_share(hinge['kind'], flesh+sum(more)*size/f.length, bend))*bend/2)+(1-h-g)*free
            off = 100*(place-np.maximum(free, 0))
            cost = cost+np.where(place < GAP, CROSSING*(100*(place-GAP))**2, off**2)*(1 if bend < np.radians(131) else .5)
    best = cost.argmin(axis=1)
    half[ids] = np.maximum(half[ids], h[best])
    fold[ids] = np.minimum(g[best], 1-half[ids])
    return half, fold


def weights(hinge, w, p, edges, joints, column, side, size):
    """Share the skin round one joint between its limbs, the helper and the folds, in place."""
    f = Frame(hinge, p, joints, side, size)
    upper, lower, helper = (column[f'{hinge[name]}_{side}'] for name in ('upper', 'lower', 'helper'))
    seats = [joints[f'{name}_{side}']['head']-f.joint for name in hinge['folds']]
    flesh = sum(np.linalg.norm(s-(s @ a)*a) for s, a in zip(seats, f.limbs))/f.length
    own = w[:, upper]+w[:, lower]
    near = (own > 1e-6) & (np.linalg.norm(f.p, axis=1) < .24*size)
    half, fold = (np.where(near, v, 0) for v in share(hinge, f, flesh, size))
    # One round of evening out hides the step from one edge loop to the next.
    inner = edges[near[edges].all(axis=1)]
    count = np.bincount(inner.ravel(), minlength=len(p)).clip(1)

    def even(v):
        total = np.zeros(len(p))
        for i, j in (inner.T, inner.T[::-1]):
            np.add.at(total, i, v[j])
        return (.5*v+.5*total/count)*smooth(*hinge['reach'][::-1], abs(f.y))

    half, fold = even(half), even(fold)
    limb, above = np.maximum(1-half-fold, 0), f.y > 0
    parts = {helper: half, upper: limb*above, lower: limb*~above}
    parts.update({column[f'{name}_{side}']: fold*(above == up) for name, up in zip(hinge['folds'], (True, False))})
    for i, part in parts.items():
        w[near, i] = (own*part)[near]
