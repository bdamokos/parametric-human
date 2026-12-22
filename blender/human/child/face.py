"""Measurements of a child's face for the shared eye, brow and mouth code.

Survey values in real metres by age. `register` stores them at the working size.
"""
import numpy as np

from .. import brows, eyes, lids, oral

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
