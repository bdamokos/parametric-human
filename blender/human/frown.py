"""The inward pull of a frown.

The source unit only lowers the brows and pins the midline, which shears the
skin between them. The corrugator (FACS AU4) draws the heads of the brows
together, and the procerus takes the midline down with them. Slide the skin along itself, so the
fold lines come from real compression. Fields are in millimetres from the
midline and from the height of the eye.
"""
import numpy as np

from .source import smooth

MM = .001
PULL = 4       # travel of the head of a brow towards the midline
GATHER = .9    # how far the gathered skin comes forward


def draw(source, rest, eyes, expression):
    centre = eyes['l'][0]
    x, z = rest[:, 0]/MM, (rest[:, 2]-centre[2])/MM
    d = abs(x)
    near = (rest[:, 1] < centre[1]+.012) & (d < 60) & (z > 0) & (z < 60)
    height = smooth(5, 14, z)*smooth(46, 26, z)
    pull = smooth(0, 12, d)*smooth(46, 16, d)*height*near
    # The skin between the brows follows them down.
    source_step = expression['expr_brow_furrow']
    heads = np.flatnonzero(near & (d > 6) & (d < 18))
    weight = np.exp(-.5*((z[:, None]-z[heads])/4)**2)
    sink = (weight*source_step[heads, 2]).sum(axis=1)/weight.sum(axis=1).clip(1e-9)
    follow = smooth(13, 0, d)*smooth(4, 10, z)*smooth(56, 40, z)*near
    down = .9*follow*np.minimum(0, sink-source_step[:, 2])
    # Skin slides over the bone: keep the step in the tangent plane.
    skin, faces = rest[source.body], np.array([(f[0], a, b) for f in source.faces for a, b in zip(f[1:], f[2:])])
    a, b, c = skin[faces].transpose(1, 0, 2)
    normal = np.zeros_like(rest)
    np.add.at(normal, source.body[faces.ravel()], np.repeat(np.cross(b-a, c-a), 3, axis=0))
    normal /= np.linalg.norm(normal, axis=1, keepdims=True).clip(1e-9)
    step = np.zeros_like(rest)
    step[:, 0] = -np.sign(x)*PULL*pull*MM
    step[:, 2] = down
    step -= normal*(normal*step).sum(axis=1, keepdims=True)
    # The heads of the brows bulge on either side of the midline.
    step += normal*(GATHER*smooth(2, 9, d)*smooth(22, 12, d)*height*near*MM)[:, None]
    expression['expr_brow_furrow'] = expression['expr_brow_furrow']+step
