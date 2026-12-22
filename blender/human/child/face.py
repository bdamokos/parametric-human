"""Measurements of a child's face for the shared eye, brow and mouth code.

Survey values in real metres by age. `register` stores them at the working size.
"""
import numpy as np

from .. import brows, lids, oral

AGES = (2, 4, 7, 10, 13)
PUPILS = (.0475, .0505, .0540, .0570, .0600)      # between the pupils
INNER = (.0275, .0285, .0298, .0310, .0320)       # between the inner corners
OUTER = (.0750, .0780, .0810, .0840, .0880)       # between the outer corners
OPENING = (.0098, .0100, .0101, .0101, .0101)     # height between the lids
# How far to raise the drawn brow. A child's brow is a low, even arch.
BROW = ((8, 5.2), (20, 4.4), (30, 2.8), (43, .8), (52, .6), (58, 1.2))


def register(name, age, shrink):
    """Add this figure to the tables that the shared code reads by family."""
    at = lambda values: float(np.interp(age, AGES, values))/shrink
    lids.FACE[name] = dict(inner=at(INNER)/2, outer=at(OUTER)/2, pupil=at(PUPILS)/2, height=at(OPENING))
    brows.LEVEL[name] = BROW
    oral.SHOW[name] = 2.2
    oral.SIZE[name] = .95
