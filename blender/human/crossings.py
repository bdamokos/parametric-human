"""Triangles of one surface that pass through each other."""
import numpy as np
from mathutils.bvhtree import BVHTree

# Edges that end this close to a triangle, as a share of their length, only touch it.
EDGE = 1e-4


def join(points, digits=6):
    """One number for all points in the same place, so that a split along a texture seam is closed again."""
    return np.unique(np.round(points, digits), axis=0, return_inverse=True)[1].reshape(-1)


def parts(triangles):
    """The connected piece that each triangle belongs to, as the lowest number of its points."""
    piece = np.arange(triangles.max()+1)
    while True:
        least = piece[triangles].min(axis=1)
        after = piece.copy()
        np.minimum.at(after, triangles.ravel(), np.repeat(least, 3))
        if (after == piece).all():
            return least
        piece = after


def pierced(start, end, a, b, c):
    """Which segments go through their triangle, and where, row by row."""
    way, u, v = end-start, b-a, c-a
    normal = np.cross(u, v)
    det = -np.einsum('ij,ij->i', way, normal)
    ok = abs(det) > 1e-18
    det = np.where(ok, det, 1)
    from_a = start-a
    turned = np.cross(from_a, way)
    t = np.einsum('ij,ij->i', from_a, normal)/det
    p, q = np.einsum('ij,ij->i', v, turned)/det, -np.einsum('ij,ij->i', u, turned)/det
    return ok & (t > EDGE) & (t < 1-EDGE) & (p > EDGE) & (q > EDGE) & (p+q < 1-EDGE), start+t[:, None]*way


def meetings(points, triangles, pairs):
    """Where the edges of each pair of triangles go through the other one: six flags and six places a pair."""
    a, b = (points[triangles[pairs[:, k]]] for k in (0, 1))
    found = [pierced(one[:, k], one[:, (k+1) % 3], *other.transpose(1, 0, 2)) for one, other in ((a, b), (b, a)) for k in range(3)]
    return tuple(np.stack(column, axis=1) for column in zip(*found))


def crossings(points, triangles, same=None):
    """Pairs of rows of `triangles` that cross and share no corner. `same` gives points that are one the same number."""
    same = join(points) if same is None else same
    tree = BVHTree.FromPolygons(points.tolist(), triangles.tolist(), all_triangles=True)
    pairs = np.array(tree.overlap(tree), int).reshape(-1, 2)
    pairs = pairs[pairs[:, 0] < pairs[:, 1]]
    first, second = (same[triangles[pairs[:, k]]] for k in (0, 1))
    pairs = pairs[~(first[:, :, None] == second[:, None, :]).any(axis=(1, 2))]
    return pairs[meetings(points, triangles, pairs)[0].any(axis=1)]


def length(points, triangles, pairs):
    """The length of the lines along which these pairs cross. Unlike their number it does not grow with a finer mesh."""
    on, at = meetings(points, triangles, pairs)
    apart = np.linalg.norm(at[:, :, None]-at[:, None], axis=3)*(on[:, :, None] & on[:, None])
    return apart.max(axis=(1, 2), initial=0).sum()
