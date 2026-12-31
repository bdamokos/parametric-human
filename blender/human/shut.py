"""The line where shut lids meet.

The source closes the eye with rows of points 3 mm apart, so the edge of the upper lid
runs in waves and stands 2 mm before the lower one. On the finer skin both edges follow
one curve from corner to corner, and the upper lid lies close on the lower one.
"""
import numpy as np

from . import finer
from .source import smooth

OVER = .0003            # how far the upper lid reaches below the line, and the lower one above it
PROUD = .0003           # the upper lid's edge before the lower lid
FACE = .0009, .0007     # height and depth of the rounded edge of the upper lid over the line
SPREAD, REACH = .0022, .0095    # of the change over the skin around the edges
PASSES = 8              # of smoothing over the end of the crease
CORNER = .16, .05       # share of the width over which the change grows from the inner and from the outer corner


def rows(skin, margin, cover):
    """The two edges of the lids of one eye, from its inner corner to the outer one: for the upper
    and the lower lid the points on the front of the edge, and those next to them on its underside."""
    line, outside = skin.loop(margin[0], skin.near(margin)), set(skin.loop(cover[0], skin.near(cover)))
    on = set(line)

    def under(v):
        inner = [w for w in skin.links[v] if w not in on and w not in outside]
        front = next((w for w in skin.links[v] if w in outside), None)
        way = skin.ahead(front, v) if front is not None else None
        return way if way is not None else inner[0] if inner else v
    return line, {v: under(v) for v in line}


def halves(line, points):
    """A closed line split at its two corners: the upper and the lower part, both from the nose out."""
    x = abs(points[line][:, 0])
    k = int(np.argmin(x))
    line = line[k:]+line[:k]
    o = int(np.argmax(abs(points[line][:, 0])))
    one, other = line[:o+1], [line[0]]+line[:o-1:-1]
    return (one, other) if points[one][:, 2].mean() > points[other][:, 2].mean() else (other, one)


def curve(u, z, share):
    """The curve with one bend from end to end that lies nearest to these heights."""
    ends = z[0]+u*(z[-1]-z[0])
    bend = u*(1-u)
    base = np.stack((bend, bend*(2*u-1)), axis=1)
    best = np.linalg.lstsq(base*share[:, None], (z-ends)*share, rcond=None)[0]
    # A skew over a third would turn the bend round near a corner.
    best[1] = np.clip(best[1], -abs(best[0])/3, abs(best[0])/3)
    return lambda at: z[0]+at*(z[-1]-z[0])+at*(1-at)*(best[0]+best[1]*(2*at-1))


def even(u, values, wide=.05):
    """Values along a lid without the steps from point to point."""
    near = np.exp(-.5*((u[:, None]-u)/wide)**2)
    return near@values/near.sum(axis=1)


def edges(skin, rest, shut, margin, cover):
    """How far the points on both edges have to move, as (points, moves)."""
    line, under = rows(skin, margin, cover)
    upper, lower = halves(line, rest)
    p = shut*[np.sign(shut[line[0], 0]), 1, 1]
    inner, outer = p[lower[0]], p[lower[-1]]
    along = lambda ids: ((p[ids][:, 0]-inner[0])/(outer[0]-inner[0])).clip(0, 1)
    fade = lambda u, outer=CORNER[1]: smooth(0, CORNER[0], u)*smooth(1, 1-outer, u)

    # The lower lid hardly moves in a blink, so the line follows its edge.
    u = along(lower)
    low = [under[v] for v in lower]
    low[0], low[-1] = lower[0], lower[-1]
    top = np.maximum(p[low][:, 2], p[lower][:, 2])
    meet = curve(u, top-OVER*fade(u), np.sqrt(np.gradient(u).clip(.005)))
    lift = ((meet(u)+OVER-top)*fade(u))[:, None]*[0, 0, 1]
    moves = {}
    for v, w, d in zip(lower[1:-1], low[1:-1], lift[1:-1]):
        moves[v] = moves[w] = d

    # The front of the lower lid at the line, seen from ahead.
    depth = np.minimum(p[low][:, 1], p[lower][:, 1])
    at = np.linspace(0, 1, 60)
    front = lambda x: np.interp(x, at, even(at, np.interp(at, u, depth)))
    for v in upper[1:-1]:
        w = under[v]
        for i, (high, deep) in ((w, (-OVER, PROUD)), (v, (FACE[0], PROUD+FACE[1]))):
            if i in moves:
                continue
            x = float(along([i])[0])
            moves[i] = np.array([0, fade(x, CORNER[0])*(front(x)-deep-p[i, 1]), fade(x)*(meet(x)+high-p[i, 2])])
    ids = np.array(list(moves))
    return ids, np.array([moves[i] for i in ids]), line


def front(skin, line, start, ids):
    """Which of these points lie on the skin in front of the lids, reached from `start` without crossing their edges."""
    wanted, seen, stack = set(ids), {start}, [start]
    while stack:
        for v in skin.links[stack.pop()]:
            if v in wanted and v not in seen and v not in line:
                seen.add(v)
                stack.append(v)
    return seen


def calm(skin, rest, end, line, start, around):
    """The shut lid without the bump that its crease leaves near the outer corner."""
    ids = np.array(sorted(front(skin, set(line), start, around)))
    x = abs(rest[:, 0])
    inner, outer = x[line].min(), x[line].max()
    near = np.linalg.norm(rest[ids][:, None]-rest[line], axis=2).min(axis=1)
    height = np.interp(x[ids], *np.array(sorted(zip(x[line], end[line][:, 2]))).T)
    share = (x[ids]-inner)/(outer-inner)
    give = smooth(.55, .72, share)*smooth(1.25, 1.08, share)*smooth(.0015, .0035, near)*smooth(.016, .011, near)*smooth(0, .002, end[ids][:, 2]-height)
    place = {v: k for k, v in enumerate(ids)}
    beside = [[place[w] for w in skin.links[v] if w in place] for v in ids]
    mean = np.zeros((len(ids), len(ids)))
    for k, others in enumerate(beside):
        if len(others) < 3:
            give[k] = 0
        mean[k, others or [k]] = 1/max(len(others), 1)
    bend = np.eye(len(ids))-mean
    p = end[ids]
    for _ in range(PASSES):
        p = p-.4*give[:, None]*(bend@(bend@p))
    return ids, p


def level(ctx):
    """Let the lids of every blink meet in one curve."""
    skin = ctx.source.grid
    rest, blink = ctx.rest, ctx.expression['blink']
    moved = {}
    for margin, cover in zip(finer.both(skin, finer.MARGIN), finer.both(skin, finer.COVER)):
        ids, moves, line = edges(skin, rest, rest+blink, margin, cover)
        side = np.sign(rest[line[0], 0])
        around = ctx.source.body[np.linalg.norm(rest[ctx.source.body]-rest[line].mean(axis=0), axis=1) < .04]
        # Neighbours are neighbours on the open eye, where the lids lie apart.
        fixed = np.array([v for v in line if v not in set(ids)], int)
        knots = np.concatenate((ids, fixed))
        values = np.vstack((moves, np.zeros((len(fixed), 3))))
        kernel = lambda a, b: np.exp(-np.linalg.norm(rest[a][:, None]-rest[b], axis=2)/SPREAD)
        near = np.linalg.norm(rest[around][:, None]-rest[knots], axis=2).min(axis=1)
        weights = np.linalg.solve(kernel(knots, knots)+1e-3*np.eye(len(knots)), values)
        move = smooth(REACH, 0, near)[:, None]*(kernel(around, knots)@weights)
        end = rest+blink
        end[around] += move
        calmed, to = calm(skin, rest, end, line, cover[0], around)
        end[calmed] = to
        moved['l' if side > 0 else 'r'] = around, (end-rest-blink)[around]
    for name, sides in (('blink', 'lr'), ('blink_l', 'l'), ('blink_r', 'r')):
        end = rest+ctx.expression[name]
        for side in sides:
            around, move = moved[side]
            on = around[abs(move).max(axis=1) > 1e-7]
            end[around] += move
            end[on] = finer.lifted(ctx.eyes, end[on])
        ctx.expression[name] = np.where(abs(end-rest-ctx.expression[name]) > 1e-12, end-rest, ctx.expression[name])
