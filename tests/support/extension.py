"""A builder extension that adds one identity target and a metadata note."""
import numpy as np


def targets(ctx):
    ears = ctx.source.groups['ears']
    offset = np.zeros_like(ctx.rest)
    high = ctx.rest[ears, 2] > np.quantile(ctx.rest[ears, 2], .7)
    offset[ears[high], 2] = .015
    ctx.identity['ear_point'] = offset


def metadata(ctx, meta):
    meta['note'] = 'extended'
