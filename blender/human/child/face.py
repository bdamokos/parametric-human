"""Measurements of a child's face for the shared eye, brow and mouth code.

Survey values in real metres by age. `register` stores them at the working size.
"""
import numpy as np

from .. import brows, eyes, lids, oral
from ..source import smooth

AGES = (2, 4, 7, 10, 13)
PUPILS = (.0475, .0505, .0540, .0570, .0600)      # between the pupils
INNER = (.0275, .0285, .0298, .0310, .0320)       # between the inner corners
OUTER = (.0750, .0780, .0810, .0840, .0880)       # between the outer corners
OPENING = (.0088, .0088, .0088, .0087, .0087)     # height between the lids
LIMBUS = .0115                                    # width of the iris, full size from the second year
# How far to raise the drawn brow. A child's brow is a low, even arch.
BROW = ((8, 5.0), (20, 3.8), (30, 1.8), (43, -.2), (52, .2), (58, 1.0))


def register(name, age, shrink):
    """Add this figure to the tables that the shared code reads by family."""
    at = lambda values: float(np.interp(age, AGES, values))/shrink
    lids.FACE[name] = dict(inner=at(INNER)/2, outer=at(OUTER)/2, pupil=at(PUPILS)/2, height=at(OPENING))
    lids.IRIS = eyes.IRIS = float(np.arcsin(.5*LIMBUS/shrink/lids.RADIUS))
    brows.LEVEL[name] = BROW
    oral.SHOW[name] = 2.2
    oral.SIZE[name] = .95


def soften(objects):
    """Finer, paler brows than an adult's: the same hairs with less pigment and cover."""
    for obj in objects:
        if obj.name != 'LOD0_brows':
            continue
        for node in obj.data.materials[0].node_tree.nodes:
            if node.type != 'TEX_IMAGE':
                continue
            image = node.image
            pixels = np.empty((image.size[1]*image.size[0], 4), np.float32)
            image.pixels.foreach_get(pixels.ravel())
            pixels[:, :3] = pixels[:, :3]*.70+np.array([.25, .185, .14])
            pixels[:, 3] = .56*pixels[:, 3]**1.3
            image.pixels.foreach_set(pixels.ravel())
            image.pack()


def spread(source, rest, chart, expression, names, share):
    """Let the cheek go along with the corner of the mouth. In an adult's face the
    skin beside the corner folds. In a small round one it only stretches."""
    skin, mm = rest[source.body], source.height/1745
    away = np.full(len(rest), 99.)
    away[chart.ids] = np.where(chart.inside, -99, chart.d)
    away = away[source.body]
    corner = rest[chart.ring][np.argmax(rest[chart.ring, 0])]
    gap = np.linalg.norm(np.column_stack((abs(skin[:, 0]), skin[:, 1:]))-corner, axis=1)/mm
    # The skin under the lower lip stays, or the lining would show through it.
    beside = np.maximum(smooth(-12, -2, (abs(skin[:, 0])-corner[0])/mm), smooth(0, 6, (skin[:, 2]-corner[2])/mm))
    loose = share*smooth(.5, 5, away)*smooth(36, 18, gap)*beside
    a, b = source.edges.T
    count = np.bincount(source.edges.ravel(), minlength=len(skin)).clip(1)[:, None]
    for name in names:
        start = expression[name][source.body]
        move = start.copy()
        for _ in range(60):
            total = np.zeros_like(move)
            np.add.at(total, a, move[b])
            np.add.at(total, b, move[a])
            move += (smooth(0, .3, loose)*.8)[:, None]*(total/count-move)
        expression[name][source.body] = start+loose[:, None]*(move-start)
