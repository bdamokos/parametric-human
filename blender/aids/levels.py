"""Lighter levels of a model, piece by piece.

near  the same moving parts in about 8,000 triangles
far   one mesh with colours in its corners, about 600 triangles
"""
from math import dist

import bmesh
import bpy

from . import draw
from .finishes import FINISHES
from .workshop import coarse

NEAR, FAR = 8000, 600
# Too small to see at a distance.
FINE = {'seam', 'thread', 'piping', 'reflective_band'}
# What rolls and what people touch keeps its shape longer.
SHAPED = {'tyre', 'handrim', 'seat_mesh', 'vinyl', 'trim', 'airknit', 'tread', 'weave'}
# Small, but a hand holds them.
HELD = {'joystick', 'throttle_left', 'throttle_right'}
# Assemblies of thin parts. The others become one solid each in the far level.
OPEN = {'frame', 'axle', 'headrest_links', 'swivel_lever', 'basket_handle', 'parking_brake', 'column', 'legrest'}
# One look for several finishes, so that a part takes fewer draws.
SAME = {'alloy': 'chrome steel handrim spoke anodized basket_wire aluminium', 'black': 'dark_metal',
        'plastic': 'motor_shell dash_face glass lcd white', 'tyre': 'tread rubber', 'seat_mesh': 'sling_edge',
        'vinyl': 'weave head_pad', 'amber': 'amber_lens signal_prism warning',
        'reflector': 'ruby_lens stop_prism tail_prism', 'lamp': 'optic_lens led signal dial gauge_green'}
LOOK = {finish: look for look, finishes in SAME.items() for finish in finishes.split()}


class Piece:
    def __init__(self, part, finish, verts, faces):
        self.part, self.finish, self.verts, self.faces = part, finish, verts, faces
        self.weight = dist(*([f(v[i] for v in verts) for i in range(3)] for f in (min, max)))
        if finish in SHAPED:
            self.weight *= 3
        if part.name in HELD:
            self.weight *= 4


def _pieces(model):
    for part in model.parts.values():
        for finish, batch in part.batches.items():
            if finish in FINE:
                continue
            for first, last in zip(batch.pieces, [*batch.pieces[1:], len(batch.faces)]):
                faces = [(f[0], b, c) for f in batch.faces[first:last] for b, c in zip(f[1:], f[2:])]
                index = {v: i for i, v in enumerate(sorted({v for f in faces for v in f}))}
                yield Piece(part, finish, [batch.verts[v] for v in index], [tuple(index[v] for v in f) for f in faces])


def _hull(verts):
    mesh = bmesh.new()
    for v in verts:
        mesh.verts.new(v)
    made = bmesh.ops.convex_hull(mesh, input=mesh.verts)
    bmesh.ops.delete(mesh, geom=[v for v in {*made['geom_interior'], *made['geom_unused']} if isinstance(v, bmesh.types.BMVert)])
    bmesh.ops.triangulate(mesh, faces=mesh.faces)
    mesh.verts.index_update()
    out = [tuple(v.co) for v in mesh.verts], [tuple(v.index for v in f.verts) for f in mesh.faces]
    mesh.free()
    return out


def _collapse(verts, faces, count):
    if count >= len(faces):
        return verts, faces
    mesh = bpy.data.meshes.new('piece')
    mesh.from_pydata(verts, [], faces)
    obj = bpy.data.objects.new('piece', mesh)
    bpy.context.scene.collection.objects.link(obj)
    modifier = obj.modifiers.new('collapse', 'DECIMATE')
    modifier.ratio = count/len(faces)
    modifier.use_collapse_triangulate = True
    made = obj.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
    out = [tuple(v.co) for v in made.vertices], [tuple(f.vertices) for f in made.polygons]
    bpy.data.objects.remove(obj)
    bpy.data.meshes.remove(mesh)
    return out


def _reduce(pieces, budget, least):
    """Shares triangles by size, leaves out what gets fewer than `least`."""
    def shares(k):
        return [n if (n := min(len(p.faces), k*p.weight)) >= min(least, len(p.faces)) else 0 for p in pieces]

    low, high = 0., 1e4
    for _ in range(50):
        k = (low+high)/2
        low, high = (k, high) if sum(shares(k)) < budget else (low, k)
    for piece, count in zip(pieces, shares(low)):
        if not count:
            continue
        verts, faces = _collapse(piece.verts, piece.faces, count)
        if len(faces) > 1.3*count+4:
            # A ring cannot collapse that far.
            verts, faces = _collapse(*_hull(piece.verts), count)
        piece.verts, piece.faces = verts, faces
        yield piece


def near(name):
    with coarse(.25, 14):
        model = draw(name)
    pieces = list(_reduce(list(_pieces(model)), NEAR, 8))
    for part in model.parts.values():
        part.batches = {}
    for piece in pieces:
        piece.part.mesh(LOOK.get(piece.finish, piece.finish), piece.verts, piece.faces)
    return model


def far(name):
    """Pieces in the axes of the workshop, each with one finish per face."""
    with coarse(.12, 70):
        model = draw(name)
    pieces = list(_pieces(model))
    solid = {}
    for piece in pieces:
        if piece.part.name not in OPEN:
            solid.setdefault(piece.part.name, []).append(piece)
    loose = [piece for piece in pieces if piece.part.name in OPEN]
    for group in solid.values():
        verts, faces = _hull([v for piece in group for v in piece.verts])
        loose.append(Piece(group[0].part, max(group, key=lambda p: p.weight).finish, verts, faces))
    return list(_reduce(loose, FAR, 6))
