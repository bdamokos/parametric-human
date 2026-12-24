"""Skin that closes flat in the fold of a bent hinge joint.

The helper joint turns by half the bend. Seen from the helper, the plane that
halves the angle between the two limbs stands still. A point at height y beside
that plane and at depth d on the inside of the bend moves with its limb to

    y cos(a) - d sin(a),    a = half the bend.

Mixed with the helper, which leaves it at y, it lands on the plane for exactly
one weight. With that weight the two limbs meet in the plane at the bend
`closed` and stay apart at smaller bends. On the outside of the bend the helper
holds a broad cap that keeps the joint its girth.
"""
import numpy as np

from .source import smooth

# Lengths are metres at a stature of 1.745 m.
KNEE = dict(
    upper='thigh', lower='calf', end='foot', helper='calf_half',
    axis=(1, 0, 0),         # the joint turns about this line, square to the upper limb
    closed=116,             # degrees from the resting pose
    flesh=(.022, .007),     # what soft builds carry over the fold, above and below, least at the joint
    cap=(.040, .022),       # half length of the cap, above and below
    ease=(.108, .058),      # how far its weight then takes to run out
    side=.020,              # the same beside the joint
    reach=(.11, .15))       # the limbs keep their own weight beyond


def unit(v):
    return v/np.linalg.norm(v)


def share(hinge, p, joint, start, end, size):
    """Weight of the helper at the points p, the part of it the fold needs, and whether p lies above the joint."""
    a, b, axis = unit(start-joint), unit(end-joint), np.array(hinge['axis'], float)
    axis = unit(axis-(axis @ a)*a)
    out = -(a+b)
    out = unit(out-(out @ axis)*axis)
    normal = np.cross(axis, out)
    normal *= np.sign(normal @ a)
    p = (p-joint)/size
    y, front = p @ normal, p @ out
    above, far = y > 0, abs(y)
    pick = lambda pair: np.where(above, *pair)

    half = np.radians(hinge['closed'])/2
    flesh = pick(hinge['flesh'])*(.4+.6*smooth(0, .06, far))
    depth = np.maximum(-front, 0)+flesh*smooth(0, .03, -front)
    beyond = np.maximum(depth*np.sin(half)-far*np.cos(half), 0)
    fold = beyond/(far+beyond+1e-9)*smooth(*hinge['reach'][::-1], far)

    outside = smooth(-.03, .03, front)
    cap, ease = pick(hinge['cap'])*outside, hinge['side']+(pick(hinge['ease'])-hinge['side'])*outside
    cap = smooth(cap+ease, cap, far)
    # In front the two add up smoothly, in the fold the larger one holds.
    both = np.maximum(fold, cap)
    half = both+(fold+cap-fold*cap-both)*outside
    return np.where(far < hinge['reach'][1], half, 0), fold, above


def weights(hinge, w, p, edges, joints, column, side, size):
    """Share the skin round one joint between its limbs and the helper, in place."""
    at = lambda name: joints[f'{hinge[name]}_{side}']['head']
    upper, lower, helper = (column[f'{hinge[name]}_{side}'] for name in ('upper', 'lower', 'helper'))
    own = w[:, upper]+w[:, lower]
    near = (own > 1e-6) & (np.linalg.norm(p-at('lower'), axis=1) < .24*size)
    half, fold, above = share(hinge, p, at('lower'), at('upper'), at('end'), size)
    half[~near] = 0
    # One round of evening out hides the step from one edge loop to the next,
    # but takes nothing from the fold.
    total, count = np.zeros(len(p)), np.zeros(len(p))
    inner = edges[near[edges].all(axis=1)]
    for i, j in (inner.T, inner.T[::-1]):
        np.add.at(total, i, half[j])
        np.add.at(count, i, 1)
    half = np.maximum(np.where(count > 0, .5*half+.5*total/count.clip(1), half), fold)*(half > 0)
    w[near, helper] = (own*half)[near]
    w[near, upper] = (own*(1-half)*above)[near]
    w[near, lower] = (own*(1-half)*~above)[near]
