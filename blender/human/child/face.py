"""Measurements of a young face for the shared eye, brow and mouth code.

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
# Teenagers at 15 and 17 years, near the adult bases.
TEENS = {
    'female': dict(pupil=(.0608, .0614), inner=(.0321, .0322), outer=(.0886, .0892), height=(.0087, .0087)),
    'male': dict(pupil=(.0616, .0630), inner=(.0329, .0337), outer=(.0890, .0902), height=(.0086, .0085)),
}
# How much finer and paler the brow is than an adult's, at 13, 15 and 17. A young man's is full first.
FADE = {'female': (1, .35, .12), 'male': (1, .10, 0)}
LIMBUS = .0115                                    # width of the iris, full size from the second year
# How far to raise the drawn brow. A child's brow is a low, even arch.
BROW = ((8, 5.0), (20, 3.8), (30, 1.8), (43, -.2), (52, .2), (58, 1.0))
# A teenager's at 15 and 17, level at rest: with an arch in a young woman, and in a young man that of an adult.
TEEN_BROW = {
    'female': ((8, 1.8, 2.1), (20, 1.5, 1.9), (30, 1.5, 2.0), (43, 1.5, 2.0), (52, 2.2, 1.6), (58, 2.9, 1.4)),
    'male': ((8, 3.8, 3.8), (20, 3.2, 3.2), (30, 2.3, 2.3), (43, 2.2, 2.2), (52, 3.2, 3.2), (58, 4.5, 4.5)),
}


def register(name, age, shrink, sex=None):
    """Add this figure to the tables that the shared code reads by family."""
    at = lambda values: float(np.interp(age, AGES, values))/shrink
    lids.FACE[name] = dict(inner=at(INNER)/2, outer=at(OUTER)/2, pupil=at(PUPILS)/2, height=at(OPENING))
    if sex:
        size = {part: float(np.interp(age, (15, 17), values))/shrink for part, values in TEENS[sex].items()}
        lids.FACE[name] = {part: value if part == 'height' else value/2 for part, value in size.items()}
    lids.IRIS = eyes.IRIS = float(np.arcsin(.5*LIMBUS/shrink/lids.RADIUS))
    brows.LEVEL[name] = BROW if sex is None else tuple((at, float(np.interp(age, (15, 17), lift))) for at, *lift in TEEN_BROW[sex])
    oral.SHOW[name] = 2.2
    oral.SIZE[name] = float(np.interp(age, (13, 18), (.95, 1)))


def soften(objects, age=None, sex=None):
    """Finer, paler brows than an adult's: the same hairs with less pigment and cover.

    Pass the age and sex of a teenager, whose brows are nearly an adult's."""
    fade = 1 if age is None else float(np.interp(age, (13, 15, 17), FADE[sex]))
    for obj in objects:
        if obj.name != 'LOD0_brows':
            continue
        for node in obj.data.materials[0].node_tree.nodes:
            if node.type != 'TEX_IMAGE':
                continue
            image = node.image
            pixels = np.empty((image.size[1]*image.size[0], 4), np.float32)
            image.pixels.foreach_get(pixels.ravel())
            adult = pixels.copy() if fade < 1 else None
            pixels[:, :3] = pixels[:, :3]*.70+np.array([.25, .185, .14])
            pixels[:, 3] = .56*pixels[:, 3]**1.3
            if fade < 1:
                pixels = adult+fade*(pixels-adult)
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
