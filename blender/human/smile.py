"""The upper half of a true smile.

The source unit moves the corners of the mouth and leaves the cheeks where they
are, which reads as a smirk. The zygomatic muscle also carries the whole cheek
up in one mass, from the smile fold to the eye. It rounds as it meets the bone
under the eye, and with the ring of muscle round the eye (FACS AU6) it pushes
the middle of the lower lid up. The upper lid and the brow stay relaxed.

Fields are in millimetres from the midline and from the height of the eye.
"""
import numpy as np

from .source import smooth

MM = .001
RISE = 8       # travel of the cheek just above the smile fold
ROUND = 10     # how far the cheek comes forward beside the fold
LID = 4.4      # lift of the middle of the lower lid
ROLL = 2.4     # fullness of the strip of muscle under the lashes
FOLD = ((17, -34), (35, -66))   # the smile fold, from the wing of the nose to beside the mouth


def bump(x):
    return np.clip(1-x**2, 0, 1)**2


def lift(rest, eyes, expression):
    centre = eyes['l'][0]
    eye = centre[0]/MM
    x, z = rest[:, 0]/MM, (rest[:, 2]-centre[2])/MM
    d = abs(x)
    face = smooth(centre[1]+.05, centre[1]+.03, rest[:, 1])
    # Beside the eye nothing stops the cheek, so it rides up to the temple and
    # gathers the skin at the outer corner.
    beside = smooth(eye+9, eye+20, d)
    slide = np.interp(z-11*beside, (-64, -56, -47, -38, -28, -18, -9, -4), (0, .15, .55, .95, 1, .62, .2, 0))
    slide *= smooth(eye-20, eye-3, d)*smooth(eye+44, eye+20, d)
    # The cheek hangs over the fold: steep on that side, easing out everywhere else.
    (ax, az), (bx, bz) = FOLD
    off = ((d-ax)*(az-bz)+(z-az)*(bx-ax))/np.hypot(bx-ax, bz-az)
    full = smooth(-1, 10, off)*smooth(50, 14, off)*smooth(-74, -54, z)*smooth(-6, -24, z)*smooth(eye+44, eye+8, d)
    full *= 1-.7*smooth(eye, eye-13, d)*smooth(-38, -18, z)   # flat beside the nose
    lid = bump((d-eye)/17)*smooth(-14, -6, z)*smooth(2, -3, z)
    roll = bump((d-eye)/18)*bump((z+8.5)/5.5)
    corner = bump(np.hypot((d-eye-19)/13, (z+4)/15))
    step = np.zeros_like(rest)
    step[:, 2] = RISE*slide+LID*lid
    step[:, 1] = -(ROUND*full+.4*lid+ROLL*roll)
    step[:, 0] = np.sign(x)*(2.6*full-1.6*corner)
    expression['expr_smile_duchenne'] = expression['expr_smile_duchenne']+step*(face*MM)[:, None]
