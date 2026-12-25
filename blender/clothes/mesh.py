"""Triangles, their edges and what spreads along them."""
import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import dijkstra


def normals(points, triangles):
    a, b, c = (points[triangles[:, k]] for k in range(3))
    faces = np.cross(b-a, c-a)
    out = np.zeros_like(points)
    for k in range(3):
        np.add.at(out, triangles[:, k], faces)
    return out/np.maximum(np.linalg.norm(out, axis=1), 1e-12)[:, None]


def half_edges(triangles):
    """The three sides of every triangle, in its own direction."""
    return np.concatenate([triangles[:, [0, 1]], triangles[:, [1, 2]], triangles[:, [2, 0]]])


def edges(triangles):
    return np.unique(np.sort(half_edges(triangles), 1), axis=0)


def open_edges(triangles):
    """Edges with a triangle on one side only."""
    found, count = np.unique(np.sort(half_edges(triangles), 1), axis=0, return_counts=True)
    return found[count == 1]


def degree(ends, count):
    """How many neighbours each point has, at least 1."""
    return np.maximum(np.bincount(ends.ravel(), minlength=count), 1)


def sum_of_neighbours(values, ends):
    out = np.zeros_like(values)
    np.add.at(out, ends[:, 0], values[ends[:, 1]])
    np.add.at(out, ends[:, 1], values[ends[:, 0]])
    return out


def distance(points, ends, sources, limit):
    """From every point to the nearest of the sources, along the edges."""
    a, b = ends.T
    length = np.linalg.norm(points[a]-points[b], axis=1)
    graph = coo_matrix((np.r_[length, length], (np.r_[a, b], np.r_[b, a])), (len(points), len(points))).tocsr()
    return np.minimum(dijkstra(graph, indices=sources, min_only=True), limit)


def smoothstep(x, low=0, high=1):
    t = np.clip((x-low)/(high-low), 0, 1)
    return t*t*(3-2*t)


def unit(v):
    return v/np.linalg.norm(v)
