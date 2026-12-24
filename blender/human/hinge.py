"""Skin round a bent elbow: a round cap over the point and a crook that closes flat.

The helper joint turns by half the bend. Seen from it, the plane that halves the
angle between the two limbs stands still, and flesh on the inside of the bend has
to stop there. A point at height y beside the plane and at depth d behind it
stands, on a joint that lags the helper by the angle q, at

    y cos(q) - d sin(q).

On its own limb q is half the bend. A fold joint starts there and lets q shrink
once forearm and upper arm touch (src/shared/hinge-fold.mjs). Each point in the
crook gets the weights that keep it full until the contact and in the plane from
then on, over all bends and for more and less flesh than the base has. On the
outside of the bend the helper holds a cap that keeps the joint its girth.
"""
import json
from pathlib import Path

import numpy as np

from .source import smooth

# Lengths are metres at a stature of 1.745 m, pairs count above and below the joint.
FLESH = ((0, 0), (.006, .004), (.012, .008), (-.004, -.003))  # what the builds add in the crook
CAP = .012, .010            # half length of the cap
EASE = .075, .055           # how far its weight then takes to run out
SIDE = .022                 # the same beside the joint
SEAT = .025, .055           # the fold joints rest in the skin at this height
REACH = .11, .15            # the limbs keep their own weight beyond
BENDS = 10, 106             # degrees from the resting pose
CROSSING = 1.8              # a point beyond the plane counts more than one before it
SOFT, SINK = .010, .0015    # how gently the contact ends, and how far the sides may sink into each other
ROUNDS = 3                  # of evening out, which hides the step from one edge loop to the next
GAP = .001                  # metres left between a point and the plane
STEP = .04                  # of the weights tried
CURVE = json.loads((Path(__file__).parents[2]/'contract.json').read_text())['skeleton']['folds']


def unit(v):
    return v/np.linalg.norm(v)


class Frame:
    """The skin seen from a resting elbow: y along the limbs, front out of the bend.

    The forearm rests a little bent, which gives the axis of the elbow."""

    def __init__(self, p, joints, side, size):
        start, self.joint, end = (joints[f'{name}_{side}']['head'] for name in ('upperarm', 'lowerarm', 'hand'))
        a, b, axis = unit(start-self.joint), unit(end-self.joint), np.cross(end-self.joint, start-self.joint)
        axis = unit(axis-(axis @ a)*a)
        out = -(a+b)
        out = unit(out-(out @ axis)*axis)
        normal = np.cross(axis, out)
        normal *= np.sign(normal @ a)
        self.limbs, self.length, self.rest = (a, b), np.linalg.norm(end-self.joint), np.arccos(-a @ b)
        p = p-self.joint
        self.p, self.y, self.front, self.aside = p, p @ normal/size, p @ out/size, p @ axis/size


def anchors(p, joints, side, size):
    """Skin points whose middles are the resting places of the two fold joints."""
    f = Frame(p, joints, side, size)
    behind = (f.front < 0) & (abs(f.aside) < .03)
    return [np.flatnonzero(behind & (sign*f.y > SEAT[0]) & (sign*f.y < SEAT[1])) for sign in (1, -1)]


def fold_share(flesh, bend):
    """As in src/shared/hinge-fold.mjs, with the bend from the straight arm."""
    onset = np.clip(CURVE['onset']-CURVE['slope']*(flesh-CURVE['depth']), *CURVE['range'])
    x = max(0, (np.degrees(bend)-onset)/CURVE['width'])
    return x*x/(x+CURVE['ease'])


def share(f, flesh, size):
    """Weights of the helper and of the fold joint."""
    above, far = f.y > 0, abs(f.y)
    pick = lambda pair: np.where(above, *pair)
    outside = smooth(-.03, .03, f.front)
    cap, ease = pick(CAP)*outside, SIDE+(pick(EASE)-SIDE)*outside
    half, fold = smooth(cap+ease, cap, far), np.zeros(len(far))

    ids = np.flatnonzero((f.front < .01) & (far < REACH[1]))
    tried = np.arange(0, 1+STEP/2, STEP)
    h, g = (m.ravel() for m in np.meshgrid(tried, tried))
    h, g = h[h+g < 1+STEP/2], g[h+g < 1+STEP/2]
    y, cost = far[ids, None], .3*(h*h+g*g)+(50*np.maximum(half[ids, None]-h, 0))**2
    for more in FLESH:
        d = np.maximum(-f.front[ids]+np.where(above[ids], *more)*smooth(0, .03, -f.front[ids]), 0)[:, None]
        for bend in np.radians(np.arange(*BENDS, 7.5)):
            at = lambda q: y*np.cos(q)-d*np.sin(q)
            free = at(bend/2)
            place = h*y+g*at((1-fold_share(flesh+sum(more)*size/f.length, bend+f.rest))*bend/2)+(1-h-g)*free
            # Skin gives way a little before it touches, so the contact ends without a corner.
            goal = (free+np.hypot(free, SOFT))/2-SINK
            floor = GAP-SINK
            cost = cost+np.where(place < floor, CROSSING*(100*(place-floor))**2, (100*(place-goal))**2)
    best = cost.argmin(axis=1)
    half[ids] = np.maximum(half[ids], h[best])
    fold[ids] = np.minimum(g[best], 1-half[ids])
    return half, fold


def weights(w, p, edges, joints, column, side, size):
    """Share the skin round one elbow between its limbs, the helper and the folds, in place.

    The twist joints of the upper arm keep their part of the skin above."""
    f = Frame(p, joints, side, size)
    upper, lower, helper, *folds = (column[f'{name}_{side}'] for name in ('upperarm', 'lowerarm', 'lowerarm_half', 'upperarm_fold', 'lowerarm_fold'))
    twist = [column[f'upperarm_twist_0{k}_{side}'] for k in (1, 2)]
    seats = [joints[f'{name}_fold_{side}']['head']-f.joint for name in ('upperarm', 'lowerarm')]
    flesh = sum(np.linalg.norm(s-(s @ a)*a) for s, a in zip(seats, f.limbs))/f.length
    own = w[:, upper]+w[:, lower]
    turned = w[:, twist]/np.maximum(w[:, [upper, *twist]].sum(axis=1, keepdims=True), 1e-9)
    own += w[:, twist].sum(axis=1)
    near = (own > 1e-6) & (np.linalg.norm(f.p, axis=1) < .24*size)
    half, fold = (np.where(near, v, 0) for v in share(f, flesh, size))
    inner = edges[near[edges].all(axis=1)]
    count = np.bincount(inner.ravel(), minlength=len(p)).clip(1)

    def even(v):
        for _ in range(ROUNDS):
            total = np.zeros(len(p))
            for i, j in (inner.T, inner.T[::-1]):
                np.add.at(total, i, v[j])
            v = .5*v+.5*total/count
        return v*smooth(*REACH[::-1], abs(f.y))

    # Skin that also hangs on the chest keeps its weights, and an armpit its folds.
    free = smooth(.985, 1, own)
    half, fold = even(half)*free, even(fold)*free
    limb, above = np.maximum(1-half-fold, 0), f.y > 0
    parts = {helper: half, upper: limb*above*(1-turned.sum(axis=1)), lower: limb*~above, folds[0]: fold*above, folds[1]: fold*~above}
    parts.update({i: limb*above*part for i, part in zip(twist, turned.T)})
    for i, part in parts.items():
        w[near, i] = (own*part)[near]
