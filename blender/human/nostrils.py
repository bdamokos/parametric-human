"""Nostrils that go up into the nose, on both sides of a thin septum.

The source closes each nostril two millimetres behind its rim. The rows that finer.py
puts there become a tube. Its inner wall turns to the midline above the foot of the
septum, so that a ring can pass through there.
"""
import numpy as np

from . import finer

# Of each row behind the rim, in millimetres on a nose of average size: how far up and how
# far back it lies, where its inner and its outer wall stand from the midline, and what is
# left of its length from front to back.
ROWS = ((1.4, .1, 4.4, 12.6, .96), (3.4, .8, 2.1, 12.0, .92), (6.6, 2., 1.8, 10.6, .84), (9.6, 3.6, 1.8, 8.8, .74), (12.2, 5.2, 2.2, 7.2, .6), (12.8, 5.6, 3.2, 5.6, .3))
WIDTH = 14.3  # from the midline to the outer end of the rim, on that nose
FOOT = 312    # the skin between the nostrils, on the midline


def rows(skin, rim, wall):
    """The rim of a nostril and the rows of points behind it, to the closed end."""
    line = skin.loop(rim[0], skin.near(rim))
    found, seen = [line], set(line)
    inside = {v for v in skin.loop(wall[0], skin.near(wall))}
    # The rows count from the rim, on the side of the wall.
    stack, within = list(inside), set(inside)
    while stack:
        for v in skin.links[stack.pop()]:
            if v not in within and v not in seen:
                within.add(v)
                stack.append(v)
    while True:
        row = sorted({v for u in found[-1] for v in skin.links[u] if v in within}-seen)
        if not row:
            return found
        seen.update(row)
        found.append(row)


def hollow(source, rest):
    """Raise the closed ends of both nostrils in place. Returns the points of both tubes, with how
    firmly each one is held by the septum."""
    skin, made, firm = source.grid, [], []
    middle = rest[finer.SEAM[0], 0]
    twin = skin.twin
    for side, change in ((1, lambda edge: edge), (-1, lambda edge: tuple(twin[v] for v in edge))):
        rim, *inner = rows(skin, change(finer.RIM), change(finer.WALL))
        edge = (rest[rim]-[middle, 0, 0])*[side*1000, 1000, 1000]
        k = edge[:, 0].max()/WIDTH
        low, high = edge[:, 0].min(), edge[:, 0].max()
        front, back, base = edge[:, 1].min(), edge[:, 1].max(), edge[:, 2].mean()
        slope = np.polyfit(edge[:, 1], edge[:, 2], 1)[0]
        for row, (up, behind, near, far, long) in zip(inner, ROWS):
            q = (rest[row]-[middle, 0, 0])*[side*1000, 1000, 1000]
            own = q[:, :2].min(axis=0), np.ptp(q[:, :2], axis=0).clip(1e-6)
            share = (q[:, :2]-own[0])/own[1]
            x = k*near+share[:, 0]*k*(far-near)
            y = .5*(front+back)+k*behind+(share[:, 1]-.5)*long*(back-front)
            # The rim is tilted. That levels out on the way up.
            z = base+k*up+(1-min(1, up/8))*slope*(y-k*behind-.5*(front+back))
            new = np.column_stack((x, y, z))
            rest[row] = new*[side*.001, .001, .001]+[middle, 0, 0]
            made.extend(row)
            firm.extend((1-share[:, 0])*min(1, up/3))
    return np.array(made), np.array(firm)


def hold(source, tubes, shapes):
    """The septum is gristle. Its walls go along with the skin between the nostrils and get no
    thicker, whatever the wings of the nose do. For every one of `shapes`, in place."""
    ids, firm = tubes
    for delta in shapes.values():
        delta[ids] += firm[:, None]*(delta[FOOT]*[0, 1, 1]-delta[ids])
