"""Even skin weights at the knee, the heel and the ball of the foot.

How far a point follows the lower of two joints, from 0 to 1 with a half joint counted
a half, scatters by up to .4 from one point of the source body to the next. Here it
becomes a smooth function of the place: at each point a plane is fitted to the shares
of its neighbours on the same leg, the nearer the heavier. Up the back of the heel the
share comes from a curve instead, which keeps the outline of the Achilles tendon smooth
when the heel is raised. Other joints keep their weight.
"""
import numpy as np

# joint: upper, half joint, lower, radius of the fit, share cut off at both ends,
# full effect up to this distance from the joint and none from that one.
# Lengths are metres at a stature of 1.745 m.
RULES = {
    'calf': ('thigh', 'calf_half', 'calf', .034, 0, .10, .14),
    'foot': ('calf', None, 'foot', .030, .04, .17, .21),
    'ball': ('foot', None, 'ball', .020, .02, .045, .07),
}
# Height over the ankle joint, and the share of the foot at the back of the leg there: least
# squares for the smoothest outline with the foot at -15, 20 and 45 degrees, mean of both bodies.
HEEL = np.array([[-.05, 1], [-.04, .97], [-.03, .93], [-.02, .87], [-.01, .80], [0, .70], [.01, .60],
                 [.02, .50], [.03, .42], [.04, .36], [.05, .29], [.06, .23], [.07, .18], [.08, .13],
                 [.09, .07], [.10, .03], [.12, .01], [.15, 0]]).T


def smooth(a, b, x):
    t = np.clip((x-a)/(b-a), 0, 1)
    return t*t*(3-2*t)


def fitted(points, values, at, radius):
    out = np.empty(len(at))
    for i, p in enumerate(at):
        d = (points-p)/radius
        r = (d*d).sum(axis=1)
        k = r < .98
        if k.sum() < 8:
            out[i] = values[r.argmin()]
            continue
        a, weight = np.c_[np.ones(k.sum()), d[k]], (1-r[k])**2
        m = a.T@(weight[:, None]*a)
        m[[1, 2, 3], [1, 2, 3]] += .02*weight.sum()  # flat where the neighbours lie in a line
        out[i] = np.linalg.solve(m, a.T@(weight*values[k]))[0]
    return out


def parts(w, column, joint, side):
    upper, half, lower = (column.get(f'{name}_{side}') if name else None for name in RULES[joint][:3])
    middle = w[:, half] if half is not None else 0
    total = w[:, upper]+w[:, lower]+middle
    return upper, half, lower, total, (w[:, lower]+.5*middle)/np.maximum(total, 1e-9)


def weights(w, p, joints, column, size, up, front):
    """Changes `w`, points by joints, in place. `joints` gives the place of each, `up` and
    `front` are unit vectors."""
    read = {}
    for joint in RULES:
        for side in 'lr':
            total, share = parts(w, column, joint, side)[3:]
            read[joint, side] = p[total > .3], share[total > .3]
    for joint in RULES:
        _, _, _, radius, tail, reach, far = RULES[joint]
        for side in 'lr':
            upper, half, lower, total, share = parts(w, column, joint, side)
            away = (p-joints[f'{joint}_{side}'])/size
            height, ahead = away@up, away@front
            aside = np.linalg.norm(away-np.outer(height, up)-np.outer(ahead, front), axis=1)
            distance = np.linalg.norm(away, axis=1)
            near = (distance < far) & (total > 1e-3)
            if joint == 'foot':
                near &= (height > -.09) & (ahead < .06)  # not the toes
            k = np.flatnonzero(near)
            even = np.clip((fitted(*read[joint, side], p[k], radius*size)-tail)/(1-2*tail), 0, 1)
            if joint == 'foot':
                back = smooth(.25, .85, -ahead[k]/np.maximum(np.hypot(aside[k], ahead[k]), 1e-6))*smooth(-.07, -.045, height[k])
                even += (np.interp(height[k], *HEEL)-even)*back
            even = share[k]+(even-share[k])*smooth(far, reach, distance[k])
            if half is None:
                w[k, upper], w[k, lower] = total[k]*(1-even), total[k]*even
            else:
                w[k, half] = total[k]*(1-abs(2*even-1))
                w[k, upper], w[k, lower] = total[k]*np.maximum(0, 1-2*even), total[k]*np.maximum(0, 2*even-1)
    return w
