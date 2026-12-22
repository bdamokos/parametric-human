"""The tongue: one closed surface around a chain of four joints.

In the frame of `oral.py`, in millimetres. Lengths and widths follow the MRI
averages in docs/mouth.md. The rest shape lies behind the lower incisors and
fills the arch of the lower teeth.
"""
import numpy as np

from .source import smooth

# (a, h) of the joints from the root to the tip, and of the tip itself.
SPINE = np.array([(62, -9), (47, -1.5), (30, -.5), (16.5, -3.2), (8.6, -3.6)], float)
STATIONS = np.array([0, .30, .58, .82, 1.])
# Along the centre line: half width, height of the back above it, depth below.
SHARE = np.array([-.12, 0, .15, .30, .45, .58, .70, .82, .91, .97, 1.])
HALF = np.array([17, 19, 20.5, 20, 18.6, 17, 15.4, 12.8, 10.2, 7.2, 3.4])
ABOVE = np.array([8, 10, 11.5, 11.2, 9.8, 7.6, 5.4, 3.6, 2.7, 1.9, .9])
BELOW = np.array([12, 12, 12, 11, 10, 8.4, 5.6, 3.6, 2.7, 1.9, .9])


def centre(share):
    """Smooth curve through the joints (Catmull-Rom over the stations)."""
    slopes = np.gradient(SPINE, STATIONS, axis=0)
    s = np.asarray(share, float)
    i = np.clip(np.searchsorted(STATIONS, s, side='right')-1, 0, len(STATIONS)-2)
    span = (STATIONS[i+1]-STATIONS[i])[..., None]
    t = ((s-STATIONS[i])[..., None])/span
    a, b, m, n = SPINE[i], SPINE[i+1], slopes[i]*span, slopes[i+1]*span
    curve = (2*t**3-3*t*t+1)*a+(t**3-2*t*t+t)*m+(3*t*t-2*t**3)*b+(t**3-t*t)*n
    return np.where(s[..., None] < 0, SPINE[0]+s[..., None]*slopes[0], curve)


def build(along, around):
    """Points, faces, chart (around, along), shade and joint weights."""
    s = np.concatenate((np.linspace(-.12, .80, along-round(.4*along)), 1-.2*(1-np.linspace(0, 1, round(.4*along)+1)[1:])**1.6))
    # A blunt tip: the last ring shrinks to a small oval that a fan closes.
    line = centre(s)
    d = np.gradient(line, axis=0)
    d /= np.linalg.norm(d, axis=1, keepdims=True)
    up = np.column_stack((d[:, 1], -d[:, 0]))
    up *= np.sign(up[:, [1]])
    half, above, below = (np.interp(s, SHARE, v) for v in (HALF, ABOVE, BELOW))
    theta = np.linspace(0, 2*np.pi, around, endpoint=False)
    c, q = np.cos(theta), np.sin(theta)
    x = half[:, None]*np.sign(c)*np.abs(c)**.82
    lift = np.where(q > 0, above[:, None]*np.abs(q)**.78, -below[:, None]*np.abs(q)**.9)
    # A shallow groove along the back, a ridge with two folds underneath.
    middle = np.exp(-(x/(.17*half[:, None]))**2)
    body = smooth(1, .80, s)[:, None]
    lift -= (q > 0)*middle*1.25*body*smooth(-.1, .3, s)[:, None]
    lift -= (q < 0)*middle*1.4*smooth(1, .86, s)[:, None]
    points = np.stack([x, line[:, [0]]+up[:, [0]]*lift, line[:, [1]]+up[:, [1]]*lift], axis=-1)
    n, m = points.shape[:2]
    tip = line[-1]+d[-1]*.8
    xyz = np.vstack((points.reshape(-1, 3), [0, *tip]))
    i = np.arange(n*m).reshape(n, m)
    faces = np.stack([i[:-1], np.roll(i[:-1], -1, 1), np.roll(i[1:], -1, 1), i[1:]], axis=-1).reshape(-1, 4).tolist()
    faces += [[int(i[-1, k]), int(i[-1, (k+1) % m]), n*m] for k in range(m)]
    share = np.append(np.repeat(s, m), 1.)
    chart = np.column_stack((np.append(np.tile(theta/(2*np.pi), n), .25), .01+.98*np.clip((share+.12)/1.12, 0, 1)))
    q = np.append(np.tile(q, n), 0)
    shade = (1-.42*smooth(.1, -.7, q))*(1-.35*smooth(.25, -.05, share))
    # Each joint carries the stretch in front of it and hands over around the next.
    # The underside grows out of the floor of the mouth, as far as the free tip.
    floor = smooth(.2, -.7, q)*smooth(.80, .55, share)
    weights, left = {'jaw': floor}, 1-floor
    for k in range(3, -1, -1):
        blend = .11 if k else 1
        w = left*(smooth(STATIONS[k]-blend, STATIONS[k]+blend, share) if k else 1)
        weights[f'tongue_0{k+1}'] = w
        left = left-w
    return xyz, faces, chart, shade, weights
