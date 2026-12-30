"""Render a figure folder from writeFigure with Blender Cycles.

blender -b --factory-startup --python scripts/studio/film.py -- <folder> [options]

  --out still.png        where the picture goes (default: <folder>/<level>.png), .exr for linear light
  --level NAME           preview, still or film: what is worth building and how long to sample
  --seconds N            fit the level and the samples to N seconds on this machine
  --samples N, --seed N  parts of one long render. Average the .exr files with
                         film.py -- part-0.exr part-1.exr --out film.png
  --view NAME            portrait, bust, waist or full
  --az N, --el N         degrees of the camera to the figure's left and up. Default:
                         20 to the side that turns the figure to the light, and 2
  --place NAME           stand in a real place in its own light: city, courtyard,
                         park, room, dusk, field, or a panorama file (.hdr, .exr).
                         Without it, the studio
  --turn N               which part of the panorama lies behind the figure, 0 to 360
                         degrees. Default: where the light flatters
  --grain N              film grain, 1 is the usual amount. 0 leaves the picture as
                         rendered, without the marks of a lens and film
  --size 1200x1500       pixels
  --frame N              frame of an animation

or build the figure in a scene of your own, which keeps its camera and lights:

  import film
  objects = film.load_figure('figures/ada', frame=0, level='still')

PLATE_DEVICE selects the Cycles backend (OPTIX, ONEAPI, METAL...), default CPU.
"""
import argparse
import ast
import hashlib
import json
import math
import os
from pathlib import Path
import re
import sys
import time

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.geometry import barycentric_transform
from mathutils.kdtree import KDTree

here = Path(__file__).resolve().parent
sys.path.insert(0, str(here))
import cloth
import fabric
import photo

# What each level builds. `sag` is how far, in pixels, a drawn edge may stray
# from the curved surface it stands for. `hairs` caps the strands of one
# hairstyle, 0 keeps the cards. `relief` says how fine skin and cloth are
# made: from the normal map, as shading, or by moving the surface. `hang` lets
# the clothes fall into folds as cloth, from triangles of about that size in
# metres. `grain` is the share of the picture that stays as sampled, without
# the denoiser.
levels = {
    'preview': dict(seconds=4, samples=16, sag=.3, hairs=0, relief='map', hang=0, bounces=5, caustics=False, grain=0, clamp=4),
    'still': dict(seconds=300, samples=400, sag=.15, hairs=70000, relief='shade', hang=.009, bounces=10, caustics=False, grain=.3, clamp=12),
    'film': dict(seconds=3600, samples=2400, sag=.08, hairs=140000, relief='move', hang=.006, bounces=24, caustics=True, grain=.2, clamp=40),
}


def borrow(script, **settings):
    """The functions of another studio script, without running that script."""
    tree = ast.parse((here/script).read_text(encoding='utf-8'), script)
    tree.body = [n for n in tree.body if isinstance(n, (ast.Import, ast.ImportFrom, ast.FunctionDef))]
    space = dict(settings, __name__=script)
    exec(compile(tree, script, 'exec'), space)
    return space


# --- Reading -----------------------------------------------------------------

class Folder:
    """The JSON of a figure and its buffers, read on demand."""

    def __init__(self, path):
        self.path = Path(path).resolve()
        self.data = json.loads((self.path/'figure.json').read_text(encoding='utf-8'))
        if self.data.get('format') != 'parametric-human/figure' or self.data.get('version') != 1:
            raise ValueError('Expected a folder from writeFigure: '+str(path))
        self.buffer = np.memmap(self.path/'figure.bin', np.uint8, 'r')

    def array(self, ref, size=None):
        kind = {'f4': np.float32, 'u4': np.uint32}[ref['type']]
        flat = np.frombuffer(self.buffer, kind, ref['count'], ref['offset'])
        return flat if size is None else flat.reshape(-1, size)

    def frame(self, index):
        frames = self.data['frames']
        if not 0 <= index < len(frames):
            raise ValueError(f'{self.path.name} has frames 0 to {len(frames)-1}, not {index}')
        return frames[index]


def upright(xyz):
    """three.js looks along -Z with Y up, Blender keeps Z up."""
    return np.stack((xyz[:, 0], -xyz[:, 2], xyz[:, 1]), axis=1)


# --- Geometry ----------------------------------------------------------------

def welded(xyz):
    """One number per place. Seams and creases repeat a position exactly."""
    keys = np.ascontiguousarray(xyz.astype(np.float32)+0.).view(np.dtype((np.void, 12))).ravel()
    return np.unique(keys, return_inverse=True)[1].ravel()


class Sight:
    """Metres that a pixel covers at a point. Without a camera, the same
    everywhere. With one, detail follows the picture: a point outside it or on
    the far side only casts shadows, so a coarser pixel is enough there."""

    def __init__(self, pixel, camera=None, scene=None, place=None):
        self.pixel, self.camera = pixel, camera
        if not camera:
            return
        scene = scene or bpy.context.scene
        corners = np.array([tuple(v) for v in camera.data.view_frame(scene=scene)])
        depth = -corners[0, 2]
        self.flat = camera.data.type == 'ORTHO'
        self.low, self.high = corners[:, :2].min(0)/depth, corners[:, :2].max(0)/depth
        self.unit = (self.high[1]-self.low[1])/(scene.render.resolution_y*scene.render.resolution_percentage/100)
        bpy.context.view_layer.update()
        # Look from where the camera stands to a figure that never moved.
        view = place.inverted() @ camera.matrix_world if place else camera.matrix_world
        self.turn, self.at = np.array(view.to_3x3().normalized()), np.array(view.translation)
        self.depth = depth

    def view(self, xyz):
        local = (xyz-self.at) @ self.turn
        return local, np.full(len(local), self.depth) if self.flat else np.maximum(-local[:, 2], 1e-3)

    def seen(self, xyz, margin=.06):
        local, depth = self.view(xyz)
        side, room = local[:, :2]/depth[:, None], margin*(self.high-self.low)
        return ((side > self.low-room) & (side < self.high+room)).all(1)

    def size(self, xyz, normal=None):
        if not self.camera:
            return np.full(len(xyz), self.pixel)
        local, depth = self.view(xyz)
        size = depth*self.unit
        size = np.where(self.seen(xyz), size, np.maximum(16*size, .002))
        if normal is not None:
            ahead = self.turn[:, 2][None] if self.flat else (self.at-xyz)/np.linalg.norm(self.at-xyz, axis=1, keepdims=True)
            size = np.where((normal*ahead).sum(1) < -.35, 5*size, size)
        return size


def patches(shape):
    """One number for the vertices that lie in one place and face the same way.
    A crease parts them, a seam between textures doesn't."""
    place, normal = welded(shape['position']), shape['normal']
    group, left = np.arange(len(place)), np.arange(len(place))
    for _ in range(4):
        _, first, back = np.unique(place[left], return_index=True, return_inverse=True)
        lead = left[first][back.ravel()]
        same = (normal[left]*normal[lead]).sum(1) > .7
        group[left[same]] = lead[same]
        left = left[~same]
    return group


def bending(shape, place, count):
    """From 0 to 1, how much posing stretched one side of a vertex more than another."""
    rest = shape['layers'].get('rest')
    if rest is None:
        return np.zeros(count)
    a, b = shape['faces'][:, [0, 1, 1, 2, 2, 0]].reshape(-1, 2).T
    long = [np.linalg.norm(xyz[a]-xyz[b], axis=1) for xyz in (rest, shape['position'])]
    ratio, low, high = long[1]/long[0].clip(1e-9), np.full(count, np.inf), np.zeros(count)
    for end in (a, b):
        np.minimum.at(low, place[end], ratio)
        np.maximum.at(high, place[end], ratio)
    return np.clip((high/low.clip(1e-9)-1.05)/.1, 0, 1)


def rounded(shape, steps):
    """Loop subdivision of a mesh modelled in facets of some millimetres. The
    vertices are first pushed out by what rounding takes off, so that lids and
    lips still close, while the small dents between vertices even out. Edges
    and creases become curves and their corners stay where they are. Where a
    joint bends, vertices may also slide, which takes the corners off a knuckle."""
    faces, layers = shape['faces'], shape['layers']
    _, first, place = np.unique(patches(shape), return_index=True, return_inverse=True)
    place = place.ravel()
    xyz, normal, tops = shape['position'][first].astype(np.float64), shape['normal'][first], place[faces]
    loose = bending(shape, place, len(first))

    def ring(tops, count):
        """Both ends of each edge, and per triangle side the corner across and its edge."""
        a, b, c = (tops[:, turn].ravel() for turn in ([0, 1, 2], [1, 2, 0], [2, 0, 1]))
        _, at, side, uses = np.unique(np.minimum(a, b)*count+np.maximum(a, b), return_index=True, return_inverse=True, return_counts=True)
        return a[at], b[at], c, side.ravel(), uses

    def total(index, values, count):
        return np.stack([np.bincount(index, values[:, k], count) for k in range(3)], 1)

    def around(xyz, low, high, uses):
        """The way to the mean of the neighbours, as a move for one step and
        for all steps to come. On an open edge only those along it count."""
        count, edge = len(xyz), uses == 1
        rim = np.bincount(np.r_[low[edge], high[edge]], minlength=count) > 0
        a, b = np.r_[low, high], np.r_[high, low]
        use = ~rim[a] | np.r_[edge, edge]
        a, b = a[use], b[use]
        near, n = total(a, xyz[b], count), np.bincount(a, minlength=count)
        length, short = np.linalg.norm(xyz[b]-xyz[a], axis=1), np.full(count, np.inf)
        np.minimum.at(short, a, length)
        turn = ((near-n[:, None]*xyz)**2).sum(1)/np.bincount(a, length**2, count).clip(1e-18)
        corner = rim & ((n != 2) | (turn > .4))
        beta = np.where(n > 3, 3/(8*n.clip(1)), 3/16)
        way = np.where(corner[:, None], 0, near-n[:, None]*xyz)
        way = np.where(rim[:, None], way, inout(way, normal, 5*short, loose))
        # Both sides of a crease move alike.
        spot = welded(xyz)
        count = np.bincount(spot)
        return [(total(spot, way*share[:, None], len(count))/count[:, None])[spot]
                for share in (np.where(rim, 1/8, beta), np.where(rim, 1/6, 1/(3/(8*beta)+n)))]

    def inout(way, normal, most, loose):
        """Only in and out, and never far. Facets of uneven size would slide
        over the surface, and slivers would leave it."""
        straight = np.clip((way*normal).sum(1), -most, most)[:, None]*normal
        return straight+(way-straight)*loose[:, None]

    for step in range(steps):
        low, high, opposite, side, uses = ring(tops, len(xyz))
        if not step:
            xyz = xyz-around(xyz, low, high, uses)[steps > 1]
        across, ends, between = total(side, xyz[opposite], len(low)), xyz[low]+xyz[high], normal[low]+normal[high]
        between /= np.linalg.norm(between, axis=1, keepdims=True).clip(1e-9)
        most = np.linalg.norm(xyz[low]-xyz[high], axis=1)
        middle = ends/2+np.where((uses == 2)[:, None], inout(across-ends, between, most, (loose[low]+loose[high])/2)/8, 0)
        old, xyz = len(xyz), np.concatenate([xyz+around(xyz, low, high, uses)[0], middle])
        normal, loose = np.concatenate([normal, between]), np.concatenate([loose, (loose[low]+loose[high])/2])
        # The same split on the vertices that seams keep apart.
        a, b = faces[:, [0, 1, 2]].ravel(), faces[:, [1, 2, 0]].ravel()
        count = len(place)
        pair, at, new = np.unique(np.minimum(a, b)*count+np.maximum(a, b), return_index=True, return_inverse=True)
        i, j = pair//count, pair % count
        for key, values in layers.items():
            layers[key] = np.concatenate([values, (values[i]+values[j])/2])
        shape['normal'] = np.concatenate([shape['normal'], shape['normal'][i]+shape['normal'][j]])
        place = np.concatenate([place, old+side[at]])

        def split(faces, m):
            p, q, r = faces.T
            pq, qr, rp = m.reshape(-1, 3).T
            return np.concatenate([np.stack(t, 1) for t in ((p, pq, rp), (pq, q, qr), (rp, qr, r), (pq, qr, rp))])

        faces, tops = split(faces, count+new.ravel()), split(tops, old+side)
    shape['faces'], shape['position'] = faces, xyz[place].astype(np.float32)
    shape['normal'] /= np.linalg.norm(shape['normal'], axis=1, keepdims=True).clip(1e-12)
    shape['normal'] = shape['normal'].astype(np.float32)


def refine(shape, sight, sag, edge=None, passes=6, most=1500000):
    """Split edges that a curved surface leaves by more than `sag` pixels.

    The normals of an edge say how far its middle should rise (the edge of a
    PN triangle). Every edge is decided and lifted once per place, so seams
    and creases stay closed, and flat cloth, hems and corners stay as cut.
    With `edge`, also split what is longer than that many pixels, for a
    surface that is about to be displaced."""
    for _ in range(passes):
        xyz, normal, faces = shape['position'], shape['normal'], shape['faces']
        place, pixel = welded(xyz), sight.size(xyz, normal)
        half = faces[:, [0, 1, 1, 2, 2, 0]].reshape(-1, 2)
        a, b = half.T
        d = xyz[b]-xyz[a]
        na, nb = normal[a], normal[b]
        rise = ((d*nb).sum(1)[:, None]*nb-(d*na).sum(1)[:, None]*na)/8
        low, high = np.minimum(place[a], place[b]), np.maximum(place[a], place[b])
        _, side, uses = np.unique(low.astype(np.int64)*(place.max()+1)+high, return_inverse=True, return_counts=True)
        side = side.ravel()
        lift = np.stack([np.bincount(side, rise[:, k])/uses for k in range(3)], axis=1)
        size, length, reach = np.linalg.norm(lift, axis=1), np.zeros(len(uses)), np.full(len(uses), np.inf)
        length[side] = np.linalg.norm(d, axis=1)
        np.minimum.at(reach, side, np.minimum(pixel[a], pixel[b]))
        lift *= np.minimum(1, .15*length/size.clip(1e-12))[:, None]
        wanted = size > sag*reach
        if edge:
            wanted |= length > edge*reach
        split = wanted[side]
        if not split.any() or len(faces)+split.sum() > most:
            break
        # New corners belong to a pair of old ones, so both sides of a seam
        # keep their own coordinates and colours.
        n = len(xyz)
        pair, first, new = np.unique(np.minimum(a, b)[split].astype(np.int64)*n+np.maximum(a, b)[split], return_index=True, return_inverse=True)
        i, j = pair//n, pair % n
        middle = np.full(len(half), -1)
        middle[split] = n+new.ravel()
        for key, values in shape['layers'].items():
            shape['layers'][key] = np.concatenate([values, (values[i]+values[j])/2])
        d, both = xyz[j]-xyz[i], normal[i]+normal[j]
        both -= d*(2*(d*both).sum(1)/(d*d).sum(1).clip(1e-18))[:, None]
        both /= np.linalg.norm(both, axis=1, keepdims=True).clip(1e-12)
        shape['position'] = np.concatenate([xyz, (xyz[i]+xyz[j])/2+lift[side[split][first]]]).astype(np.float32)
        shape['normal'] = np.concatenate([normal, both]).astype(np.float32)
        middle, count = middle.reshape(-1, 3), split.reshape(-1, 3).sum(1)
        parts = [faces[count == 0]]
        for turn in range(3):
            order = [(turn+k) % 3 for k in range(3)]
            f, m = faces[:, order], middle[:, order]
            one = (count == 1) & (m[:, 0] >= 0)
            two = (count == 2) & (m[:, 2] < 0)
            (p, q, r), pq = f[one].T, m[one, 0]
            parts += [np.stack((p, pq, r), 1), np.stack((pq, q, r), 1)]
            (p, q, r), (pq, qr) = f[two].T, m[two, :2].T
            parts += [np.stack((pq, q, qr), 1), np.stack((p, pq, qr), 1), np.stack((p, qr, r), 1)]
        (p, q, r), (pq, qr, rp) = faces[count == 3].T, middle[count == 3].T
        parts += [np.stack(t, 1) for t in ((p, pq, rp), (pq, q, qr), (rp, qr, r), (pq, qr, rp))]
        shape['faces'] = np.concatenate(parts)
    return shape


def bent(shape):
    """Whether posing changed the shape itself, and not only its place and size."""
    a, b, _ = shape['faces'].T
    long = [np.linalg.norm(xyz[a]-xyz[b], axis=1) for xyz in (shape['layers']['rest'], shape['position'])]
    ratio = long[1]/long[0].clip(1e-9)
    return np.percentile(ratio, 95) > 1.02*np.percentile(ratio, 5)


def true_normals(shape, even=0):
    """Normals of the surface as it is now. Those that came with a bent mesh
    turned with its joints, which only roughly follows the folds. Clothes also
    ripple from one vertex to the next. A mean with the neighbours, taken
    `even` times, hides it."""
    xyz, normal, faces, group = shape['position'], shape['normal'], shape['faces'], patches(shape)
    corner = xyz[faces]
    across = np.cross(corner[:, 1]-corner[:, 0], corner[:, 2]-corner[:, 0])
    across /= np.linalg.norm(across, axis=1, keepdims=True).clip(1e-18)
    total = np.zeros((len(xyz), 3))
    for k in range(3):
        u, v = corner[:, (k+1) % 3]-corner[:, k], corner[:, (k+2) % 3]-corner[:, k]
        size = np.linalg.norm(u, axis=1)*np.linalg.norm(v, axis=1)
        angle = np.arccos(np.clip((u*v).sum(1)/size.clip(1e-18), -1, 1))[:, None]
        for i in range(3):
            total[:, i] += np.bincount(group[faces[:, k]], (across*angle)[:, i], len(xyz))
    a, b = group[faces[:, [0, 1, 2, 1, 2, 0]].ravel()], faces[:, [1, 2, 0, 0, 1, 2]].ravel()
    share = 1/np.bincount(a, minlength=len(xyz)).clip(1)
    for left in reversed(range(even+1)):
        total = total[group]
        length = np.linalg.norm(total, axis=1, keepdims=True)
        # A vertex without triangles keeps the normal it came with.
        normal = np.where(length > 1e-9, total/length.clip(1e-9), normal)
        if left:
            total = normal+np.stack([np.bincount(a, normal[b, i], len(xyz))*share for i in range(3)], 1)
    shape['normal'] = normal.astype(np.float32)


def sunk(shape, skin):
    """The solid layer of a hairstyle, drawn in under its strands. It must not
    cut through them, nor sink below the scalp."""
    xyz, tree = shape['position'], KDTree(len(skin))
    for i, at in enumerate(skin):
        tree.insert(at, i)
    tree.balance()
    room = np.array([tree.find(at)[2] or 0 for at in xyz])
    return (xyz-shape['normal']*np.minimum(.005, .4*np.maximum(room-.002, 0))[:, None]).astype(np.float32)


def clear_hosiery(shape, skins):
    """Keep the knit outside the skin that Cycles rounds after posing."""
    xyz, normal, faces = shape['position'], shape['normal'], shape['faces']
    facing = normal[faces].mean(axis=1)
    facing /= np.linalg.norm(facing, axis=1, keepdims=True).clip(1e-9)
    reach = .004
    clearance = .00024 + shape['layers']['hosieryRoll'][:, 0]

    def lift(at, out, gap):
        rise, least = 0, reach
        point, aim = Vector(at), Vector(out)
        for surface in skins:
            hit, toward, _, distance = surface.find_nearest(point, reach)
            if hit is None or distance > least:
                continue
            normal_share = toward.dot(aim)
            if normal_share > .45:
                rise = max(-.00065, (gap + (hit - point).dot(toward)) / normal_share)
                least = distance
        return rise

    shift = np.fromiter((lift(at, out, gap) for at, out, gap in zip(xyz, normal, clearance)), np.float32, len(xyz))
    snug = xyz + normal * shift[:, None]
    centres, gaps = snug[faces].mean(axis=1), clearance[faces].mean(axis=1)
    middle = np.fromiter((lift(at, out, gap) for at, out, gap in zip(centres, facing, gaps)), np.float32, len(faces))
    room = np.zeros_like(shift)
    np.maximum.at(room, faces.ravel(), middle.repeat(3))
    shape['position'] = snug + normal * room[:, None]
    true_normals(shape, 1)


def flesh(xyz, eyes):
    """How freely light spreads under the skin, from 0 to 1. Lids are one sheet
    in front of the eyeball, and without the cartilage that stiffens real ones
    light would shine through and paint the white of the eye orange."""
    out = np.ones((len(xyz), 1), np.float32)
    if len(eyes):
        near = np.flatnonzero(((xyz > eyes.min(0)-.01) & (xyz < eyes.max(0)+.01)).all(1))
        for part in np.array_split(near, len(near)//2000+1):
            gap = np.linalg.norm(xyz[part, None]-eyes[None], axis=2).min(1)
            out[part, 0] = .35+.65*np.clip((gap-.002)/.007, 0, 1)
    return out


def build(name, shape, weld=False):
    """A Blender mesh from vertex arrays. `weld` joins the seams for subdivision."""
    xyz, faces, corners, first = shape['position'], shape['faces'], shape['faces'], slice(None)
    if weld:
        _, first, place = np.unique(welded(xyz), return_index=True, return_inverse=True)
        faces, xyz = place.ravel()[faces], xyz[first]
        keep = (faces[:, 0] != faces[:, 1]) & (faces[:, 1] != faces[:, 2]) & (faces[:, 2] != faces[:, 0])
        faces, corners = faces[keep], corners[keep]
    data = bpy.data.meshes.new(name)
    data.vertices.add(len(xyz))
    data.vertices.foreach_set('co', xyz.astype(np.float32).ravel())
    data.loops.add(faces.size)
    data.loops.foreach_set('vertex_index', faces.astype(np.int32).ravel())
    data.polygons.add(len(faces))
    data.polygons.foreach_set('loop_start', np.arange(0, faces.size, 3, dtype=np.int32))
    data.update(calc_edges=True)
    data.shade_smooth()
    if 'piece' in shape['layers']:
        data.polygons.foreach_set('material_index', shape['layers']['piece'][corners[:, 0], 0].astype(np.int32))
    for key, values in shape['layers'].items():
        if key == 'piece':
            continue
        if key.startswith('uv'):
            data.uv_layers.new(name=key).uv.foreach_set('vector', values[corners.ravel()].ravel())
            continue
        kind = {1: 'FLOAT', 2: 'FLOAT2', 3: 'FLOAT_VECTOR', 4: 'FLOAT_COLOR'}[values.shape[1]]
        # Only texture coordinates differ across a seam.
        data.attributes.new(key, kind, 'POINT').data.foreach_set(
            {1: 'value', 4: 'color'}.get(values.shape[1], 'vector'), values[first].astype(np.float32).ravel())
    # A crease has a normal for each side, so a welded mesh keeps them by corner.
    normal = shape['normal'][corners.ravel()] if weld else shape['normal']
    data.attributes.new('custom_normal', 'FLOAT_VECTOR', 'CORNER' if weld else 'POINT').data.foreach_set('vector', normal.astype(np.float32).ravel())
    return data


# --- Materials ---------------------------------------------------------------

class Graph:
    """Shader nodes as expressions. A socket is an output or a plain value."""

    def __init__(self, name):
        self.material = bpy.data.materials.new(name)
        self.tree = self.material.node_tree
        self.output = self.tree.nodes.get('Material Output')
        self.cache = {}

    def node(self, kind, inputs=(), **settings):
        node = self.tree.nodes.new('ShaderNode'+kind)
        for key, value in settings.items():
            setattr(node, key, value)
        for key, value in dict(inputs).items():
            self.set(node.inputs[key], value)
        return node

    def set(self, socket, value):
        if value is None:
            return
        if isinstance(value, bpy.types.NodeSocket):
            self.tree.links.new(value, socket)
        elif hasattr(socket.default_value, '__len__'):
            value = tuple(value) if hasattr(value, '__len__') else (value,)*3
            socket.default_value = (*value[:3], 1) if len(socket.default_value) == 4 else value[:3]
        else:
            socket.default_value = value

    def math(self, operation, *values, clamp=False):
        return self.node('Math', enumerate(values), operation=operation, use_clamp=clamp).outputs[0]

    def vector(self, operation, *values):
        node = self.node('VectorMath', operation=operation)
        for socket, value in zip(node.inputs, values):
            self.set(socket, value)
        if operation == 'SCALE':
            self.set(node.inputs['Scale'], values[1])
        return node.outputs['Value' if operation in ('DOT_PRODUCT', 'LENGTH', 'DISTANCE') else 'Vector']

    def ramp(self, value, low, high, start=0, end=1, smooth=True):
        return self.node('MapRange', {'Value': value, 'From Min': low, 'From Max': high, 'To Min': start, 'To Max': end},
                         interpolation_type='SMOOTHSTEP' if smooth else 'LINEAR').outputs['Result']

    def noise(self, at, scale, detail=2, rough=.5):
        return self.node('TexNoise', {'Vector': at, 'Scale': scale, 'Detail': detail, 'Roughness': rough}).outputs['Fac']

    def attribute(self, name, output='Fac'):
        return self.node('Attribute', attribute_name=name).outputs[output]


def picture(folder, ref, soft=False):
    """A texture as a Blender image. The PNG already has v pointing up.

    A map of the whole body says where skin shines, but its regions end in a
    hard step that reads as a stain in a close-up. `soft` blurs that step."""
    key = str(folder.path/ref['path'])
    image = bpy.data.images.get(key+' soft' if soft else key)
    if image:
        return image
    if soft:
        image = picture(folder, ref).copy()
        image.name = key+' soft'
        image.scale(128, 128)
        image.pack()
        return image
    flat = not ref['path'].endswith('.png')
    image = bpy.data.images.new(key, ref['width'], ref['height'], float_buffer=True) if flat else bpy.data.images.load(key)
    image.name = key
    image.colorspace_settings.name = 'sRGB' if ref['color_space'] == 'srgb' else 'Non-Color'
    image.alpha_mode = 'CHANNEL_PACKED'
    if flat:
        # Last, because a new colour space empties the image.
        raw = np.fromfile(key, np.float32).reshape(-1, len(ref['channels']))
        pixels = np.ones((len(raw), 4), np.float32)
        pixels[:, :raw.shape[1]] = raw
        image.pixels.foreach_set(pixels.ravel())
    return image


# How much a cloth that isn't pressed for the picture crumples. Knits give way
# softly, and what is not named here stays smooth.
crumple = {'linen': 1.4, 'cotton': 1, 'poplin': 1, 'oxford': 1, 'nylon': 1, 'canvas': .8, 'twill': .7, 'denim': .7,
           'crepe': .4, 'satin': .4, 'wool': .3, 'hopsack': .3, 'tweed': .3, 'melton': .3,
           'cashmere': .5, 'fleece': .5, 'pique': .5, 'knit': .4, 'rib': .3}
knitted = {'cashmere', 'fleece', 'pique', 'knit', 'rib'}


class Surface(Graph):
    """An OpenPBR surface from the folder as a Principled BSDF."""

    def __init__(self, folder, spec, level, pixel, tint=None, displacement=None, layers=()):
        super().__init__(spec['name'])
        self.folder, self.spec, self.level, self.pixel = folder, spec, level, pixel
        self.surface, self.heights, self.oil, self.layers = spec['surface'], [], None, layers
        self.textile = spec.get('extras', {}).get('textile')
        self.shader = self.tree.nodes.get('Principled BSDF')
        self.weave, self.mean = self.woven_as(pixel), None
        self.wire(tint)
        bump = None if self.weave else spec.get('bump')
        # Move the yarns themselves only where a pixel is finer than they are.
        if bump and level['relief'] == 'move' and pixel < bump['value']/3:
            self.heights.append(self.relief(bump))
            for link in self.shader.inputs['Normal'].links:
                self.tree.links.remove(link)
        for use in (*(displacement or ()), spec.get('displacement')):
            if use and level['relief'] != 'map':
                self.heights.append(self.relief(use))
        if self.textile in crumple and level['relief'] != 'map':
            self.heights.append(self.crumpled(crumple[self.textile]))
        if self.heights:
            height = self.heights[0]
            for more in self.heights[1:]:
                height = self.math('ADD', height, more)
            out = self.node('Displacement', {'Height': height, 'Midlevel': 0, 'Scale': 1}).outputs[0]
            self.set(self.output.inputs['Displacement'], out)
            self.material.displacement_method = 'BOTH' if self.moves else 'BUMP'
            # A normal map starts from the smooth surface and would hide the relief.
            for pin in ('Normal', 'Coat Normal'):
                for link in list(self.shader.inputs[pin].links):
                    self.set(self.shader.inputs[pin], self.node('Bump', {
                        'Height': height, 'Distance': 1, 'Strength': 1, 'Normal': link.from_socket}).outputs[0])

    @property
    def moves(self):
        return bool(self.heights) and self.level['relief'] == 'move'

    def sample(self, use, soft=False):
        key = use['texture'], use['uv'], tuple(use.get('transform', ())), soft
        if key not in self.cache:
            ref = self.folder.data['textures'][use['texture']]
            at = self.node('UVMap', uv_map='uv'+str(use['uv'])).outputs[0]
            if 'transform' in use:
                a, b, c, d, e, f = use['transform']
                at = self.node('CombineXYZ', {'X': self.math('ADD', self.vector('DOT_PRODUCT', at, (a, b, 0)), c),
                                              'Y': self.math('ADD', self.vector('DOT_PRODUCT', at, (d, e, 0)), f)}).outputs[0]
            extension = {'repeat': 'REPEAT', 'clamp': 'EXTEND', 'mirror': 'MIRROR'}
            s, t = ref['wrap']
            if s != t:
                # One axis repeats and the other stops, as in a printed stripe.
                x, y, _ = self.node('SeparateXYZ', {0: at}).outputs
                half = .5/ref['width'], .5/ref['height']
                x, y = (self.math('MINIMUM', self.math('MAXIMUM', v, h), 1-h) if mode == 'clamp' else v
                        for v, h, mode in ((x, half[0], s), (y, half[1], t)))
                at = self.node('CombineXYZ', {'X': x, 'Y': y}).outputs[0]
                s = 'repeat'
            image = self.node('TexImage', {'Vector': at}, extension=extension[s], image=picture(self.folder, ref, soft))
            image.interpolation = 'Cubic' if ref['width'] > 1024 else 'Linear'
            self.cache[key] = image, self.node('SeparateColor', {0: image.outputs['Color']})
        return self.cache[key]

    def channel(self, use, name, soft=False):
        image, parts = self.sample(use, soft)
        return image.outputs['Alpha'] if name == 'a' else parts.outputs['rgb'.index(name)]

    def value(self, name, default=0, soft=False):
        """The input as a number, a colour or a socket."""
        use = self.surface.get(name, default)
        if not isinstance(use, dict):
            return use
        if len(use['channels']) == 1:
            out = self.channel(use, use['channels'], soft)
            return out if use['value'] == 1 else self.math('MULTIPLY', out, use['value'])
        return self.vector('MULTIPLY', self.sample(use)[0].outputs['Color'], use['value'])

    def tangent_normal(self, use):
        # Scale x and y as three.js does. A negative y flips maps that were
        # painted for a texture with v pointing down.
        x, y = use['value']
        colour = self.sample(use)[0].outputs['Color']
        shifted = self.vector('MULTIPLY_ADD', colour, (x, y, 1), ((1-x)/2, (1-y)/2, 0))
        return self.node('NormalMap', {'Color': shifted}, uv_map='uv'+str(use['uv'])).outputs[0]

    def hosiery_knit(self):
        rest = self.attribute('rest', 'Vector')
        height = self.node('SeparateXYZ', {'Vector': rest}).outputs['Z']
        radial = self.node('UVMap', uv_map='uv0').outputs['UV']
        xy = self.node('SeparateXYZ', {'Vector': radial}).outputs
        phase = self.math('ARCTAN2', xy['Y'], xy['X'])
        vertical = self.math('MULTIPLY', 3500, height)

        def crosswise(rate):
            return self.math('COSINE', self.math('MULTIPLY', rate, phase))

        wale = crosswise(320)
        course = self.math('COSINE', self.math('MULTIPLY_ADD', .72, wale, vertical))
        thread = self.math('MULTIPLY', wale, course)
        grain = [self.math('COSINE', self.vector('DOT_PRODUCT', rest, along))
                 for along in ((725, -815, 1030), (1210, -440, -610))]
        plain = self.math('MULTIPLY_ADD', .77, thread, self.math('MULTIPLY', .23, self.math('MULTIPLY', *grain)))
        dye = self.node('SeparateXYZ', {'Vector': self.attribute('paint', 'Color')}).outputs['X']
        welt = self.ramp(self.math('SUBTRACT', 1, dye), .018, .135)
        return self.math('MULTIPLY_ADD', welt, self.math('SUBTRACT', crosswise(248), plain), plain)

    def wire(self, tint):
        spec, level, bsdf, put = self.spec, self.level, self.shader, self.set
        surface, pins = self.surface, self.shader.inputs
        base = self.value('base_color', (.8, .8, .8))
        if spec['vertex_color']:
            base = self.vector('MULTIPLY', self.attribute('paint', 'Color'), base)
        if tint:
            base = self.vector('MULTIPLY', base, tint)
        weight = surface.get('base_weight', 1)
        if weight != 1:
            base = self.vector('SCALE', base, weight)
        skin = spec.get('role') == 'skin'
        rough = self.value('specular_roughness', .5, soft=skin)
        normal = self.tangent_normal(surface['geometry_normal']) if 'geometry_normal' in surface else None
        if skin:
            # Skin itself never gets glossy. Oil and water on it shine through the coat.
            rough, self.oil = self.math('MAXIMUM', rough, .42), .5
            if level['relief'] != 'map':
                base, rough = self.skin(base, rough)
        if self.weave:
            base, rough, normal = self.woven(tint)
        elif self.textile == 'denim' and level['relief'] != 'map':
            base = self.washed(base)
        hosiery_cosine = spec.get('extras', {}).get('hosieryCosineFloor')
        if hosiery_cosine is not None:
            knit = self.hosiery_knit()
            base = self.vector('SCALE', base, self.math('MULTIPLY_ADD', .12, knit, 1))
            rough = self.math('MULTIPLY_ADD', .09, knit, rough, clamp=True)
            normal = self.node('Bump', {'Height': knit, 'Strength': .45, 'Distance': .00017, 'Normal': normal}).outputs['Normal']
        put(pins['Base Color'], base)
        put(pins['Roughness'], rough)
        put(pins['Metallic'], self.value('base_metalness'))
        put(pins['Diffuse Roughness'], self.value('base_diffuse_roughness'))
        put(pins['IOR'], self.value('specular_ior', 1.5))
        shine = self.value('specular_weight', 1)
        put(pins['Specular IOR Level'], shine/2 if isinstance(shine, (int, float)) else self.math('MULTIPLY', shine, .5))
        put(pins['Specular Tint'], self.value('specular_color', (1, 1, 1)))
        if surface.get('specular_roughness_anisotropy'):
            put(pins['Anisotropic'], self.value('specular_roughness_anisotropy'))
            put(pins['Tangent'], self.node('Tangent', direction_type='UV_MAP', uv_map='uv0').outputs[0])
        if surface.get('subsurface_weight'):
            # Cycles scatters the base colour. A separate one replaces it.
            bsdf.subsurface_method = 'RANDOM_WALK_SKIN'
            put(pins['Subsurface Weight'], self.value('subsurface_weight'))
            put(pins['Subsurface Radius'], self.value('subsurface_radius_scale', (1, 1, 1)))
            reach = self.value('subsurface_radius', .001)
            put(pins['Subsurface Scale'], self.math('MULTIPLY', reach, self.attribute('flesh')) if skin else reach)
            put(pins['Subsurface Anisotropy'], self.value('subsurface_scatter_anisotropy'))
            put(pins['Subsurface IOR'], self.value('specular_ior', 1.4))
            if 'subsurface_color' in surface:
                put(pins['Base Color'], self.value('subsurface_color'))
        put(pins['Transmission Weight'], self.value('transmission_weight'))
        if surface.get('transmission_weight'):
            put(pins['Thin Wall'], bool(surface.get('geometry_thin_walled')))
        coat = self.value('coat_weight')
        put(pins['Coat Weight'], self.math('MULTIPLY', coat, self.oil) if self.oil else coat)
        put(pins['Coat Roughness'], self.value('coat_roughness'))
        put(pins['Coat IOR'], self.value('coat_ior', 1.5))
        put(pins['Coat Tint'], self.value('coat_color', (1, 1, 1)))
        put(pins['Sheen Weight'], self.value('fuzz_weight'))
        put(pins['Sheen Roughness'], self.value('fuzz_roughness', .5))
        put(pins['Sheen Tint'], self.value('fuzz_color', (1, 1, 1)))
        put(pins['Emission Color'], self.value('emission_color', (0, 0, 0)))
        put(pins['Emission Strength'], self.value('emission_luminance'))
        if surface.get('thin_film_weight'):
            thickness = self.value('thin_film_thickness', .5)
            put(pins['Thin Film Thickness'], thickness*1000 if isinstance(thickness, (int, float)) else self.math('MULTIPLY', thickness, 1000))
            put(pins['Thin Film IOR'], self.value('thin_film_ior', 1.4))
        opacity = self.value('geometry_opacity', 1)
        if hosiery_cosine is not None:
            opacity = self.math('MULTIPLY', opacity, self.attribute('paint', 'Alpha'))
            surface_vectors = self.node('NewGeometry').outputs
            facing = self.vector('DOT_PRODUCT', surface_vectors['Normal'], surface_vectors['Incoming'])
            cosine = self.math('MAXIMUM', hosiery_cosine, self.math('ABSOLUTE', facing), clamp=True)
            thread = self.math('MULTIPLY', .24, knit)
            extra = self.math('MULTIPLY', opacity, self.math('SUBTRACT', 1, opacity))
            yarn = self.math('MULTIPLY_ADD', thread, extra, opacity, clamp=True)
            transmittance = self.math('POWER', self.math('SUBTRACT', 1, yarn), self.math('DIVIDE', 1, cosine))
            front = self.math('SUBTRACT', 1, surface_vectors['Backfacing'])
            opacity = self.math('MULTIPLY', front, self.math('SUBTRACT', 1, transmittance))
        if spec['alpha']['mode'] == 'mask' and not isinstance(opacity, (int, float)):
            cut = spec['alpha']['cutoff']
            opacity = self.ramp(opacity, cut-.12, cut+.12) if cut else opacity
        put(pins['Alpha'], opacity)
        put(pins['Normal'], normal)
        if 'geometry_coat_normal' in surface:
            put(pins['Coat Normal'], self.tangent_normal(surface['geometry_coat_normal']))
        if spec.get('finish') == 'lens' and surface.get('geometry_thin_walled'):
            self.lens(base, rough)

    def lens(self, base, rough):
        """Glass too thin to show how it bends light: spectacles, the crystal of
        a watch. Light goes straight on and takes up the tint, half on each side.
        Solid glass would put the eyes behind it in deep shade, because lamps
        and windows only reach them by chance."""
        front = self.math('SUBTRACT', 1, self.node('NewGeometry').outputs['Backfacing'])
        # Both sides mirror, and the one in front stands for them.
        shine = self.math('MULTIPLY', self.math('MULTIPLY', self.node('Fresnel', {'IOR': self.value('specular_ior', 1.5)}).outputs[0], 2), front, clamp=True)
        clear = self.node('BsdfTransparent', {'Color': self.vector('POWER', base, (.5, .5, .5))}).outputs[0]
        mirror = self.node('BsdfAnisotropic', {'Roughness': rough}).outputs[0]
        self.set(self.output.inputs['Surface'], self.node('MixShader', {0: shine, 1: clear, 2: mirror}).outputs[0])

    def skin(self, base, rough):
        """Break up a smooth map with what it is too coarse to hold.

        Everything is placed on the unposed skin in metres, so it stays put
        while the figure moves: blotches of blood and pigment, small bumps,
        pores of many sizes and short fine lines between them.

        A `skinZone` attribute says where: the depth of its pores, a share for
        its furrows and how much oilier than average it is."""
        at, zone = self.attribute('rest', 'Vector'), None
        if 'skinZone' in self.layers:
            zone = self.node('SeparateXYZ', {0: self.attribute('skinZone', 'Vector')}).outputs
        patch, spot = self.noise(at, 34, 3), self.noise(at, 260, 3, .6)
        red = self.ramp(patch, .3, .7, -1, 1, smooth=False)
        base = self.vector('MULTIPLY', base, self.node('CombineXYZ', {
            'X': self.math('MULTIPLY_ADD', red, .025, 1), 'Y': self.math('MULTIPLY_ADD', red, -.035, 1),
            'Z': self.math('MULTIPLY_ADD', red, -.03, 1)}).outputs[0])
        base = self.vector('SCALE', base, self.ramp(spot, .25, .75, .93, 1.05, smooth=False))
        rough = self.math('ADD', rough, self.ramp(self.noise(at, 700, 2), .2, .8, -.07, .07, smooth=False))
        self.oil = self.ramp(self.noise(at, 55, 3), .3, .7, .35, .7)
        if zone:
            self.oil = self.math('MULTIPLY', self.oil, self.math('ADD', zone[2], 1))
        open_ = self.ramp(self.noise(at, 60, 1), .35, .65, .45, 1)
        dense = self.math('MULTIPLY', open_, zone[0]) if zone else open_

        def pits(scale, small, large):
            # Points `1/scale` metres apart, each of its own size and depth. Where
            # pores are weak fewer of them are open and those are smaller, so no
            # patch of them has a border.
            spot = self.node('TexVoronoi', {'Vector': at, 'Scale': scale, 'Randomness': 1}).outputs
            lot = self.node('SeparateXYZ', {0: spot['Color']}).outputs
            size = self.math('MULTIPLY', self.ramp(self.math('POWER', lot[0], 2), 0, 1, small, large, smooth=False), self.ramp(dense, 0, 1, .6, 1))
            there = self.ramp(self.math('SUBTRACT', dense, lot[1]), -.1, .3)
            return self.math('MULTIPLY', self.ramp(self.math('DIVIDE', spot['Distance'], size), .2, 1, -1, 0),
                             self.math('MULTIPLY', there, self.ramp(lot[2], 0, 1, .3, 1)))

        def lines(scale, depth):
            # Follow a narrow contour of smooth noise. A second, independent
            # field tapers it to short strokes, leaving open spaces between.
            across = self.math('ABSOLUTE', self.math('SUBTRACT', self.noise(at, scale, 0), .5))
            along = self.ramp(self.noise(at, .72*scale, 1), .43, .64)
            return self.math('MULTIPLY', self.ramp(across, 0, .085, -depth, 0), along)

        pit = self.math('ADD', pits(1000, .09, .25), self.math('MULTIPLY', pits(2000, .1, .26), .5))
        share = self.ramp(self.noise(at, 90, 2), .3, .7, .45, 1.15)
        if zone:
            share = self.math('MULTIPLY', share, zone[1])
        fine = self.math('MULTIPLY', self.math('ADD', lines(1150, .000017), lines(2400, .000008)), share)
        height = self.math('ADD', self.math('ADD', self.math('MULTIPLY', pit, .000065), fine), self.math('MULTIPLY', self.noise(at, 650, 3, .6), .00003))
        self.heights.append(height)
        # Little light finds its way out of a pore.
        base = self.vector('SCALE', base, self.math('MULTIPLY_ADD', pit, .22, 1))
        if 'beard' in self.layers:
            # Roots of dark hair show through the skin, bluish as all that lies under it.
            much = self.math('MULTIPLY', self.attribute('beard'), self.ramp(self.noise(at, 330, 3, .65), .3, .7, .35, 1.65), clamp=True)
            base = self.vector('MULTIPLY', base, self.node('CombineXYZ', {axis: self.math('MULTIPLY_ADD', much, share, 1) for axis, share in zip('XYZ', (-.36, -.29, -.23))}).outputs[0])
        return base, rough

    def crumpled(self, strength):
        """Height of the small dents and creases of worn cloth, in metres.

        Folds longer than a hand come from the cloth itself. These are finer
        than that, and they stay with the cloth as it moves."""
        at, height = self.vector('MULTIPLY', self.attribute('rest', 'Vector'), (1, 1, .55)), 0
        for scale, size in ((15, .012), (37, .0035)):
            slow = self.math('SUBTRACT', self.noise(at, scale, 1), .5)
            if self.textile not in knitted:
                # Woven cloth bulges softly and breaks where two bulges meet.
                slow = self.math('POWER', self.math('MULTIPLY_ADD', slow, slow, .0006), .5)
            height = self.math('MULTIPLY_ADD', slow, size*strength, height)
        return height

    def plain(self):
        """The mean colour of the cloth, or None where its picture is a print."""
        use = self.surface['base_color']
        if not isinstance(use, dict):
            return np.asarray(use)
        if 'texture' not in use:
            return np.asarray(use['value'])
        image = picture(self.folder, self.folder.data['textures'][use['texture']])
        pixels = np.empty(len(image.pixels), np.float32)
        image.pixels.foreach_get(pixels)
        pixels = pixels.reshape(-1, image.channels)[:, :3]
        return None if np.ptp(pixels, axis=1).std() > .02 else np.asarray(use['value'])*pixels.mean(0)

    def woven_as(self, pixel):
        """The weave to draw thread by thread, if the picture can show it."""
        weave = fabric.weaves.get(self.textile) if self.level['relief'] != 'map' else None
        # From further off the picture of the cloth does.
        return weave if weave and pixel < .5*fabric.repeat*weave['repeat']/weave['ends'] and self.plain() is not None else None

    def woven(self, tint):
        """Threads in place of the picture of a cloth, each with its own colour."""
        height, shade, top = fabric.threads(self, self.weave)
        self.mean = self.plain()*(tint or (1, 1, 1))
        base = tuple(self.mean)
        if self.spec['vertex_color']:
            base = self.vector('MULTIPLY', self.attribute('paint', 'Color'), base)
        # A thread shines across its fibres.
        pins = self.shader.inputs
        self.set(pins['Anisotropic'], .6)
        self.set(pins['Anisotropic Rotation'], self.math('MULTIPLY', top, .25))
        self.set(pins['Tangent'], self.node('Tangent', direction_type='UV_MAP', uv_map='uv0').outputs[0])
        return self.vector('SCALE', base, shade), .72-.3*self.weave['shine'], self.node('Bump', {'Height': height, 'Distance': 1, 'Strength': 1}).outputs[0]

    def washed(self, base):
        """Denim as wear and washing leave it. The threads across were never
        dyed, and the blue of the others rubs off where the cloth stands out."""
        rest = self.attribute('rest', 'Vector')
        light = self.ramp(self.channel(self.surface['base_color'], 'r'), .75, 1)
        speck = self.noise(self.vector('MULTIPLY', rest, (1, 1, .35)), 420, 2, .7)
        cloud = self.noise(rest, 13, 3, .6)
        edge = self.ramp(self.node('NewGeometry').outputs['Pointiness'], .51, .58)
        worn = self.math('MULTIPLY_ADD', light, .22, self.math('MULTIPLY_ADD', self.ramp(speck, .35, .65), .3, self.math(
            'MULTIPLY_ADD', self.ramp(cloud, .3, .7), .16, self.math('MULTIPLY', edge, .5))))
        # Dark denim has seen less of the wash.
        worn = self.math('MULTIPLY', worn, self.ramp(self.vector('DOT_PRODUCT', base, tuple(photo.luma)), .005, .16, .06, .6), clamp=True)
        left = self.math('MULTIPLY', self.math('SUBTRACT', 1, worn), .85)
        return self.vector('ADD', self.vector('SCALE', base, left), self.vector('SCALE', (.55, .58, .6), worn))

    def relief(self, use):
        """Height from a texture, in metres about its middle value."""
        height = self.math('SUBTRACT', self.channel(use, use['channels'][0]), use['mid'])
        return self.math('MULTIPLY', height, use['value'])


# --- Hair --------------------------------------------------------------------

def hair_material(name, strands):
    """Principled Hair for one set of strands, coloured by melanin or by dye.
    An `aspect` brings the model that knows oval hairs: it takes the narrow
    side over the wide one, and drops what the curve is too wide for."""
    graph = Graph(name)
    graph.tree.nodes.remove(graph.tree.nodes['Principled BSDF'])
    info = graph.node('HairInfo').outputs
    hair = graph.node('BsdfHairPrincipled')
    pins = hair.inputs
    hair.model = 'CHIANG'
    rough = strands.get('roughness', .28)
    for pin, value in (('Roughness', rough), ('Radial Roughness', strands.get('radial_roughness', min(1, rough+.16))),
                       ('Coat', strands.get('coat', .1)), ('IOR', 1.55), ('Random Roughness', .22), ('Random', info['Random'])):
        graph.set(pins[pin], value)
    if 'melanin' in strands and 'color' not in strands:
        hair.parametrization = 'MELANIN'
        graph.set(pins['Melanin'], strands['melanin'])
        graph.set(pins['Melanin Redness'], strands.get('melanin_redness', .4))
        graph.set(pins['Random Color'], .15)
    else:
        hair.parametrization = 'COLOR'
        # Every hair has its own depth of colour, a little lighter at the
        # weathered tip and darker where it leaves the scalp.
        shade = graph.math('MULTIPLY', graph.ramp(info['Random'], 0, 1, .72, 1.3, smooth=False),
                           graph.ramp(info['Intercept'], 0, .12, .6, 1))
        shade = graph.math('MULTIPLY', shade, graph.ramp(info['Intercept'], .1, 1, .92, 1.16, smooth=False))
        graph.set(pins['Color'], graph.vector('SCALE', graph.attribute('tint', 'Color'), shade))
    aspect = strands.get('aspect')
    if aspect is not None:
        # Last, because each model hides the inputs that only the other has.
        hair.model = 'HUANG'
        graph.set(pins['Aspect Ratio'], graph.attribute('aspect') if isinstance(aspect, dict) else aspect)
    graph.tree.links.new(hair.outputs[0], graph.output.inputs['Surface'])
    return graph.material


def fibre():
    """Loose fibres of a cloth."""
    graph = Graph('Fibre')
    pins = graph.tree.nodes['Principled BSDF'].inputs
    graph.set(pins['Base Color'], graph.vector('SCALE', graph.attribute('tint', 'Color'), graph.ramp(graph.node('HairInfo').outputs['Random'], 0, 1, .8, 1.2, smooth=False)))
    graph.set(pins['Roughness'], .6)
    return graph.material


def lying(counts, points):
    """The way the wide side of each hair lies when nobody says: any way round
    its axis, counted from the plane it bends in, so that it turns with the head."""
    first = np.cumsum(counts)-counts
    chord, middle = points[first+counts-1]-points[first], points[first+counts//2]-points[first]
    chord /= np.linalg.norm(chord, axis=1, keepdims=True).clip(1e-12)
    plane = np.cross(middle, chord)
    straight = np.linalg.norm(plane, axis=1) < 1e-7
    plane[straight] = np.cross(np.eye(3)[np.abs(chord[straight]).argmin(1)], chord[straight])
    plane /= np.linalg.norm(plane, axis=1, keepdims=True).clip(1e-12)
    turn = np.random.default_rng(29).uniform(0, math.pi, len(counts))[:, None]
    return np.cos(turn)*plane+np.sin(turn)*np.cross(chord, plane)


def grow(name, counts, points, radius, tint, material, aspect=None, across=None):
    """Hair curves from points in Blender space. `radius` is per point.

    With an `aspect`, one or one per hair, they are oval, and `radius` is that
    of a round hair with the same area. `across` says which way the wide side
    lies, per hair or per point."""
    if aspect is not None:
        counts, points = np.asarray(counts, np.int64), np.asarray(points, np.float64).reshape(-1, 3)
        sides = np.broadcast_to(np.asarray(aspect, np.float32), len(counts))
        radius = np.asarray(radius).ravel()/np.repeat(sides, counts)**.5
        across = lying(counts, points) if across is None else across
        if len(across) != len(points):
            across = np.repeat(across, counts, 0)
    curves = bpy.data.hair_curves.new(name)
    curves.add_curves(np.asarray(counts, np.int32).tolist())
    curves.position_data.foreach_set('vector', np.asarray(points, np.float32).ravel())
    layer = curves.attributes.get('radius') or curves.attributes.new('radius', 'FLOAT', 'POINT')
    layer.data.foreach_set('value', np.asarray(radius, np.float32).ravel())
    if tint is not None:
        tint = np.asarray(tint, np.float32).reshape(-1, 3)
        domain = 'CURVE' if len(tint) == len(counts) else 'POINT'
        curves.attributes.new('tint', 'FLOAT_COLOR', domain).data.foreach_set('color', np.c_[tint, np.ones(len(tint), np.float32)].ravel())
    if aspect is not None:
        curves.attributes.new('aspect', 'FLOAT', 'CURVE').data.foreach_set('value', np.ascontiguousarray(sides))
        # Mode 2 takes the normals as given. The wide side follows them.
        curves.attributes.new('normal_mode', 'INT8', 'CURVE').data.foreach_set('value', np.full(len(counts), 2, np.int8))
        curves.attributes.new('custom_normal', 'FLOAT_VECTOR', 'POINT').data.foreach_set('vector', np.asarray(across, np.float32).ravel())
    curves.materials.append(material)
    return bpy.data.objects.new(name, curves)


def loosened(counts, points):
    """Hairs that keep to their lock only roughly. Each one wanders a little on
    its way out, one in twenty leaves the sheet and a few stand off the head,
    which breaks the outline that a combed groom draws too cleanly."""
    random, counts = np.random.default_rng(3), np.asarray(counts, np.int64)
    points, first = np.asarray(points, np.float64).reshape(-1, 3), np.cumsum(counts)-counts
    along = (np.arange(len(points))-np.repeat(first, counts))/np.repeat(np.maximum(counts-1, 1), counts)
    step = np.linalg.norm(np.diff(points, axis=0, prepend=points[:1]), axis=1)
    step[first] = 0
    longer = np.minimum(1, np.add.reduceat(step, first)/.18)
    lot = random.random(len(counts))
    far = longer*np.where(lot < .008, .013, np.where(lot < .05, .006, .0013))
    away = points-np.mean(points, axis=0)
    away /= np.linalg.norm(away, axis=1, keepdims=True).clip(1e-9)
    move = .8*away*np.repeat(lot < .05, counts)[:, None]
    for turns in (.7, 1.6, 3.1):
        phase, size = random.uniform(0, 2*math.pi, (2, len(counts), 3))
        move = move+(np.sin(2*math.pi*turns*along[:, None]+np.repeat(phase, counts, 0))-np.repeat(np.sin(phase), counts, 0))*np.repeat(size, counts, 0)/(5*turns)
    return points+(np.repeat(far, counts)*along**1.3)[:, None]*move


def grown(folder, name, strands, limit, loose=False):
    """The strands a figure brings, thinned evenly to `limit` with thicker hairs."""
    counts = folder.array(strands['counts']).astype(np.int64)
    points = upright(folder.array(strands['points'], 3))
    # Dyed hair has a colour for every point.
    radius, tint = strands['radius'], strands.get('colors') or strands.get('color')
    along = (np.arange(len(points))-np.repeat(np.cumsum(counts)-counts, counts))/np.repeat(np.maximum(counts-1, 1), counts)
    if isinstance(radius, dict):
        radius = folder.array(radius)
    else:
        root, tip = radius if isinstance(radius, list) else (radius, radius)
        radius = root+(tip-root)*along**1.6
    tint = folder.array(tint, 3) if isinstance(tint, dict) else np.tile(np.asarray(tint, np.float32), (len(counts), 1)) if tint else None
    aspect = strands.get('aspect')
    aspect = folder.array(aspect) if isinstance(aspect, dict) else aspect
    across = upright(folder.array(strands['across'], 3)) if 'across' in strands else None
    if len(counts) > limit:
        keep = np.zeros(len(counts), bool)
        keep[np.linspace(0, len(counts)-1, limit).astype(int)] = True
        inside = np.repeat(keep, counts)
        radius = radius[inside]*(len(counts)/keep.sum())**.5
        points = points[inside]
        if tint is not None:
            tint = tint[inside if len(tint) == len(inside) else keep]
        if across is not None:
            across = across[inside if len(across) == len(inside) else keep]
        if isinstance(aspect, np.ndarray):
            aspect = aspect[keep]
        counts = counts[keep]
    if loose:
        points = loosened(counts, points)
    return grow(name, counts, points, radius, tint, hair_material(name, strands), aspect, across)


def carried(tubes, rows, skins, sides=4):
    """Hairs move as a whole with the skin at their roots. Each skin has its
    vertices and faces before, and the same vertices after."""
    rings = np.array(tubes, np.float64).reshape(-1, rows, sides, 3)
    roots = rings[:, 0].mean(axis=1)
    low, high = roots.min(0)-.01, roots.max(0)+.01
    best = np.full(len(roots), np.inf)
    move = np.zeros_like(roots)
    for before, faces, after in skins:
        near = faces[((before[faces] > low) & (before[faces] < high)).all(2).any(1)]
        if not len(near):
            continue
        tree = BVHTree.FromPolygons(before.tolist(), near.tolist(), all_triangles=True)
        for i, root in enumerate(roots):
            at, _, face, far = tree.find_nearest(Vector(root))
            if far < best[i]:
                a, b, c = near[face]
                best[i] = far
                move[i] = barycentric_transform(at, *(Vector(before[k]) for k in (a, b, c)), *(Vector(after[k]) for k in (a, b, c)))-at
    return (rings+move[:, None, None]).reshape(-1, 3)


def threads(part, rows, sides=4):
    """Hairs from the tubes that a figure sweeps for them, with a finer one between neighbours."""
    rings = np.asarray(part['positions']).reshape(-1, rows, sides, 3)
    points = rings.mean(axis=2)
    radius = np.linalg.norm(rings[:, :, 0]-points, axis=2)
    tone = np.asarray(part['colors']).reshape(-1, rows*sides, 4)[:, :, :3].mean(axis=1)
    # Roots come in order from the nose to the temple, one side after the other.
    random = np.random.default_rng(5)
    other = np.clip(np.arange(len(points))+random.choice([-3, -2, 2, 3], len(points)), 0, len(points)-1)
    near = np.linalg.norm(points[other, 0]-points[:, 0], axis=1) < .006
    share = random.uniform(.3, .7, len(points))[:, None, None]
    points = np.concatenate([points, (points*share+points[other]*(1-share))[near]])
    return rows, points, np.concatenate([radius, .8*radius[near]]), np.concatenate([tone, tone[near]])/tone.mean(axis=0).clip(1e-6)


def shaved(shape, spec, skin):
    """Single hairs in place of the bristles of stubble. Each leaves its pore
    at an angle and lies down on the skin. Fewer than the bristles, because a
    bristle is thinner than the hair it stands for.

    Adds a layer `beard` to the skin, the hairs per square millimetre: the part
    of each that is still in the skin shines through it."""
    random = np.random.default_rng(17)
    corner = shape['position'][shape['faces']]
    area = np.linalg.norm(np.cross(corner[:, 1]-corner[:, 0], corner[:, 2]-corner[:, 0]), axis=1)/2
    keep = (area > 1e-10) & (random.random(len(area)) < .62)
    corner, first = corner[keep], shape['faces'][keep, 0]
    root, up = (corner[:, 0]+corner[:, 1])/2, shape['normal'][first].astype(np.float64)
    way = corner[:, 2]-root
    up -= (up*way).sum(1, keepdims=True)*way/(way**2).sum(1, keepdims=True)
    up /= np.linalg.norm(up, axis=1, keepdims=True).clip(1e-9)
    long = np.linalg.norm(way, axis=1)
    way /= long[:, None]
    long = long*random.uniform(.55, 1.15, len(long))
    side, t = np.cross(up, way), np.linspace(0, 1, 5)
    bend, rise = random.normal(0, .22, len(long))[:, None]*t**2, (random.uniform(.16, .42, len(long))[:, None]*t*(1.25-.75*t))
    points = root[:, None]+long[:, None, None]*(t[None, :, None]*way[:, None]+bend[..., None]*side[:, None]+rise[..., None]*up[:, None])
    radius = random.normal(5e-5, .9e-5, len(long)).clip(3e-5, 7.5e-5)[:, None]*np.array([1, 1, 1, .95, .8])
    dye = spec['surface']['base_color']
    dye = np.asarray(dye['value'] if isinstance(dye, dict) else dye)
    tint = np.minimum(.9, .3*dye)*random.uniform(.4, 1.9, (len(long), 1))
    if skin:
        # Count the roots round each vertex of the skin.
        xyz, tree = skin['position'], KDTree(len(root))
        for i, p in enumerate(root.tolist()):
            tree.insert(p, i)
        tree.balance()
        near = np.flatnonzero(((xyz > root.min(0)-.01) & (xyz < root.max(0)+.01)).all(1))
        cover = np.zeros((len(xyz), 1), np.float32)
        for i in near.tolist():
            cover[i] = sum(math.exp(-(d/.0028)**2) for _, _, d in tree.find_range(xyz[i].tolist(), .006))/(math.pi*2.8**2)
        skin['layers']['beard'] = cover
    return points, radius, tint


def combed(name, part, spec, tools, limit, width, sight):
    """Strands from the cards of a hairstyle that brings none of its own."""
    tools['budget'], tools['footprint'], tools['view'] = limit, width/.3, None
    if sight.camera:
        # Only comb what the picture shows, within a ball round it.
        near = part['positions'][sight.seen(part['positions'], .15)]
        if not len(near):
            return None
        centre = (near.min(0)+near.max(0))/2
        tools['view'] = centre, float(np.linalg.norm(near-centre, axis=1).max())
    groom = tools['comb'](part)
    if not groom:
        return None
    size, points, radius, tint = groom
    counts = size if isinstance(size, list) else [size]*len(points)
    dye = spec['surface']['base_color']
    dye = np.asarray(dye['value'] if isinstance(dye, dict) else dye)
    points = np.concatenate([np.asarray(p).reshape(-1, 3) for p in points])
    return grow(name, counts, loosened(counts, points), radius, tint*np.minimum(.9, .5*dye), hair_material(name, {'color': True}))


def joined(parts):
    """Every garment in one mesh, whatever materials its pieces have. The light
    passes over a seam between them, and both sides are divided alike."""
    out, garments = [], {}
    for part in parts:
        mesh, spec, shape, _ = part
        key = str([mesh.get('garment'), mesh.get('beneath'), mesh.get('casts_shadow'), spec['name'], spec.get('extras', {}).get('textile'), *(spec.get(name) for name in ('flat', 'overlay', 'role')), spec['alpha']['mode']])
        shape['pieces'], count = [(mesh, spec)], len(shape['position'])
        if not mesh.get('garment'):
            out.append(part)
            continue
        shape['layers']['piece'] = np.zeros((count, 1), np.float32)
        if key not in garments:
            garments[key] = shape
            out.append(part)
            continue
        whole = garments[key]
        sizes = len(whole['position']), count
        shape['layers']['piece'] += len(whole['pieces'])
        whole['pieces'] += shape['pieces']
        whole['faces'] = np.concatenate([whole['faces'], shape['faces']+sizes[0]])
        for name in ('position', 'normal'):
            whole[name] = np.concatenate([whole[name], shape[name]])
        sides, whole['layers'] = (whole['layers'], shape['layers']), {}
        for name in dict.fromkeys([*sides[0], *sides[1]]):
            width = next(side[name].shape[1] for side in sides if name in side)
            # What one piece has no use for is white paint or nothing on it.
            whole['layers'][name] = np.concatenate([side[name] if name in side else np.full((size, width), name == 'paint', np.float32) for side, size in zip(sides, sizes)])
    return out


def hang(parts, folder, fine):
    """Let the clothes find their folds, cut as they were before any joint
    turned and resting on the body, the shoes, each other and what stands by
    itself, such as a chair. The folder keeps the result for the next picture.
    Triangles are about as large as `fine`."""
    worn, solids, shoes, straps, body, seen = [], [], [], [], None, hashlib.sha256(Path(cloth.__file__).read_bytes()+str(fine).encode())
    for mesh, spec, shape, _ in parts:
        if 'hosieryCosineFloor' in spec.get('extras', {}):
            continue
        thing = solids if mesh.get('stands') else shoes if spec['name'] == 'Garment_feet' else straps if spec['name'].startswith('Accessory_') else None
        if thing is not None:
            seen.update(shape['position'].tobytes())
            thing.append((shape['position'], shape['faces']))
        elif mesh.get('garment'):
            seen.update(shape['position'].tobytes())
            # Where cloth is pushed together, normals that only turned with the
            # joints would lift every new point another way.
            true_normals(shape, 2)
            refine(shape, Sight(fine), .3, 1.6)
            # One pattern can bring two garments, such as a blazer with its shirt.
            textile = spec.get('extras', {}).get('textile')
            cut = shape['layers']['rest']
            if mesh.get('cutScale', 1) != 1:
                # Simulation and collisions are in world metres. Keep the
                # unscaled rest coordinates for the weave and wear patterns.
                cut = cut*mesh['cutScale']
                seen.update(cut.tobytes())
            worn.append(dict(garment=mesh['garment']+' '+str(textile), structured=mesh.get('structured'), beneath=mesh.get('beneath'), textile=textile, shape=shape,
                             position=shape['position'], normal=shape['normal'], faces=shape['faces'], cut=cut,
                             # What no joint bends, such as a badge, follows no arm or leg.
                             limb=shape['layers'].get('limb', np.zeros((len(shape['position']), 1)))[:, 0]))
        elif 'covered' in mesh:
            body = shape['position'], np.concatenate((shape['faces'], shape['covered']))
    if not worn or body is None:
        return
    kept = folder.path/('hung-'+seen.hexdigest()[:16]+'.npz')
    if kept.exists():
        for piece, xyz in zip(worn, np.load(kept).values()):
            piece['position'] = xyz
    else:
        cloth.hang(worn, body, solids, shoes, straps, min(shape['position'][:, 2].min() for _, _, shape, _ in parts))
        np.savez_compressed(kept, *(piece['position'] for piece in worn))
    for piece in worn:
        piece['shape']['position'] = piece['position']


# --- A figure ----------------------------------------------------------------

def load_figure(folder, frame=0, level='still', camera=None, pixel=.0003, collection=None, place=None):
    """Build one frame of a figure and return its objects.

    Leaves the scene, camera and lights to the caller. Give the `camera` that
    will render it, and curves are cut and strands grown for what it sees.
    Without one, `pixel` is the size of a pixel at the figure in metres.
    `place` is the matrix that moves the figure off the origin.
    Lights with `light.cycles.is_caustics_light` focus through the cornea."""
    folder = folder if isinstance(folder, Folder) else Folder(folder)
    level = levels[level]
    if collection is None:
        collection = bpy.data.collections.new('Figure')
        bpy.context.scene.collection.children.link(collection)
    sight = Sight(pixel, camera, place=place)
    specs, meshes = folder.data['materials'], folder.data['meshes']
    materials, objects, parts = {}, [], []

    def show(obj):
        collection.objects.link(obj)
        if place:
            obj.matrix_world = place
        objects.append(obj)
        return obj

    for entry in folder.frame(frame)['meshes']:
        mesh = meshes[entry['mesh']]
        spec = specs[mesh['material']]
        shape = dict(position=upright(folder.array(entry['position'], 3)), normal=upright(folder.array(entry['normal'], 3)),
                     faces=folder.array(mesh['index'], 3).astype(np.int64), layers={})
        layers = shape['layers']
        for channel, ref in mesh['uv'].items():
            layers['uv'+channel] = folder.array(ref, 2)
        # Cycles keeps the name "color" for itself and reads it as black.
        for name, ref in [('paint', entry.get('color')), *mesh['attributes'].items()]:
            if ref and ref['size'] <= 4:
                values = folder.array(ref['data'], ref['size'])
                layers[name] = np.c_[values, np.ones(len(values), np.float32)] if name == 'paint' and ref['size'] == 3 else values
        layers['rest'] = upright(folder.array(mesh['rest'], 3))
        if 'limb' in mesh:
            layers['limb'] = folder.array(mesh['limb'])[:, None]
        if 'covered' in mesh:
            shape['covered'] = folder.array(mesh['covered'], 3).astype(np.int64)
        parts.append((mesh, spec, shape, entry))
    parts = joined(parts)
    if level['hang']:
        hang(parts, folder, level['hang'])

    if camera:
        # The finest pixel anywhere on the figure sets the width of its hairs.
        xyz = np.concatenate([shape['position'][::7] for _, _, shape, _ in parts])
        inside = sight.seen(xyz, 0)
        pixel = float(sight.size(xyz)[inside].min()) if inside.any() else pixel

    eyes = np.concatenate([np.zeros((0, 3))]+[shape['position'] for _, spec, shape, _ in parts if spec.get('role') == 'sclera'])

    skin = np.concatenate([np.zeros((0, 3))]+[shape['position'] for _, spec, shape, _ in parts if spec.get('role') == 'skin'])

    # The skin is rounded first, so that brows and lashes stand on what the picture shows.
    coarse = []
    hosiery = any('hosieryCosineFloor' in spec.get('extras', {}) for _, spec, _, _ in parts)
    rounded_skin = []
    if hosiery:
        parts.sort(key=lambda part: part[1].get('role') != 'skin')
    for _, spec, shape, _ in parts:
        if spec.get('role') != 'skin' or not len(shape['faces']):
            continue
        before = shape['position'], shape['faces']
        if spec['alpha']['mode'] == 'opaque' and not spec.get('flat') and bent(shape):
            true_normals(shape, 0)
        # A body exported smooth needs less.
        rounded(shape, 2 if level['relief'] != 'map' and len(shape['faces']) < 40000 else 1)
        true_normals(shape)
        coarse.append((*before, shape['position'][:len(before[0])]))

    # Hair first, because the cards and the solid layer under them give way.
    tools, replaced, under = None, set(), set()
    if level['hairs']:
        tools = borrow('style-render.py', budget=0, footprint=0, view=None, parts={})
        flat = [dict(material=spec['name'], positions=shape['position'], indices=shape['faces'],
                     colors=shape['layers']['paint'] if 'paint' in shape['layers'] else None) for _, spec, shape, _ in parts]
        for i, (mesh, spec, shape, entry) in enumerate(parts):
            name = spec['name']
            if entry.get('strands'):
                for k, strands in enumerate(entry['strands']):
                    show(grown(folder, mesh['name']+' strands '+str(k), strands, level['hairs'], loose=name.startswith('Hair_')))
                # Hair stands in for its cards, down grows on the skin.
                if spec.get('role') != 'skin':
                    replaced.add(i)
            elif name.startswith('Hair_') and name.endswith('_cards') or name == 'Facial_hair' and 'uv0' in shape['layers']:
                colors = shape['layers']['paint'].ravel().tolist() if 'paint' in shape['layers'] else None
                cards = dict(flat[i], colors=colors, maps={'uv': shape['layers']['uv0']})
                obj = combed(mesh['name']+' strands', cards, spec, tools, level['hairs'], max(7e-5, .28*pixel), sight)
                if obj:
                    show(obj)
                    replaced.add(i)
                    under.add(name[:-6])
            elif name == 'Facial_hair':
                points, radius, tint = shaved(shape, spec, next((other for _, own, other, _ in parts if own.get('role') == 'skin'), None))
                show(grow(mesh['name']+' hairs', [points.shape[1]]*len(points), points, radius, tint, hair_material(name, {'color': True, 'roughness': .36})))
                replaced.add(i)
        for part in flat:
            rows = {'Human_brow_fibres': 6, 'Human_lash_fibres': 8}.get(part['material'])
            if rows and len(part['positions']):
                part['positions'] = carried(part['positions'], rows, coarse)
        groomed = {spec['name'] for i, (_, spec, _, _) in enumerate(parts) if i in replaced}
        if not groomed & {'Human_brow_fibres', 'Human_lash_fibres'}:
            face = tools['face_groom']({'meshes': flat}, ['Human_lash_fibres'])
            face |= {name: threads(m, 6) for m in flat if (name := m['material']) == 'Human_brow_fibres' and len(m['positions'])}
            for name, (size, points, radius, tint) in face.items():
                dye = np.asarray(next(s for s in specs if s['name'] == name)['surface']['base_color'])
                # Light that passes through a single hair takes on more colour than a full head of them shows.
                tint = tint*np.minimum(.9, .22*(.6*dye+.4*dye.mean()))
                show(grow(name, [size]*len(points), points, radius, tint, hair_material(name, {'color': True, 'roughness': .34})))
                groomed.add(name)
        # Painted brow and lash cards stand in for the fibres.
        groomed |= {'Human_brows'} if 'Human_brow_fibres' in groomed else set()
        groomed |= {'Human_lashes'} if 'Human_lash_fibres' in groomed else set()
        replaced |= {i for i, (_, spec, _, _) in enumerate(parts) if spec['name'] in groomed}

    for i, (mesh, spec, shape, entry) in enumerate(parts):
        if i in replaced or not len(shape['faces']):
            continue
        surfaces, role = [], spec.get('role')
        for piece, own in shape['pieces']:
            known = tuple(name for name in ('skinZone', 'beard') if name in shape['layers'])
            key = piece['material'], str(piece.get('tint')), str(piece.get('displacement')), known
            if key not in materials:
                materials[key] = Surface(folder, own, level, pixel, piece.get('tint'), piece.get('displacement'), known)
            surfaces.append(materials[key])
        surface, moves = surfaces[0], any(one.moves for one in surfaces)
        if spec.get('overlay'):
            shape['position'] = shape['position']+.00012*shape['normal']
        solid = not spec.get('flat') and spec['alpha']['mode'] == 'opaque'
        folded = role != 'skin' and solid and bent(shape)
        if folded:
            true_normals(shape, 2)
        fine = level['relief'] != 'map' and folded and spec['name'] not in under
        if fine:
            rounded(shape, 1)
            true_normals(shape)
        if role == 'skin':
            shape['layers']['flesh'] = flesh(shape['position'], eyes)
        elif folded:
            # New points rise by the surface as it is. Light falls on a softer one.
            soft = dict(shape)
            true_normals(soft, 5 if fine else 2)
            shape['layers']['soft'] = soft['normal']
            true_normals(shape)
        if solid and spec['name'] not in under:
            refine(shape, sight, level['sag'], 2.2 if moves else None)
        if 'soft' in shape['layers']:
            soft = shape['layers'].pop('soft')
            shape['normal'] = soft/np.linalg.norm(soft, axis=1, keepdims=True).clip(1e-9)
        weave = next((one.weave for one in surfaces if one.weave), None)
        if weave:
            piece = shape['layers']['piece'][:, 0].astype(int) if 'piece' in shape['layers'] else np.zeros(len(shape['position']), int)
            points, radius, near = fabric.fibres(shape, weave, sight, np.array([bool(one.weave) for one in surfaces])[piece])
            # A single fibre lets light through and looks paler than the cloth.
            tint = np.stack([one.mean if one.weave else np.zeros(3) for one in surfaces])[piece[near]]
            if 'paint' in shape['layers']:
                tint = tint*shape['layers']['paint'][near, :3]
            if len(points):
                show(grow(mesh['name']+' fibres', [points.shape[1]]*len(points), points, radius, np.minimum(.9, 1.6*tint), fibre()))
        if spec['name'] in under:
            shape['position'] = sunk(shape, skin)
        if hosiery and role == 'skin':
            rounded_skin.append(BVHTree.FromPolygons(shape['position'].tolist(), shape['faces'].tolist(), all_triangles=True))
        if rounded_skin and 'hosieryCosineFloor' in spec.get('extras', {}):
            true_normals(shape)
            rounded(shape, 1)
            true_normals(shape)
            clear_hosiery(shape, rounded_skin)
        data = build(mesh['name'] or spec['name'], shape, weld=moves)
        for one in surfaces:
            data.materials.append(one.material)
        obj = show(bpy.data.objects.new(data.name, data))
        if mesh.get('casts_shadow') is False:
            obj.visible_shadow = False
        if level['caustics']:
            obj.cycles.is_caustics_caster = role == 'cornea'
            obj.cycles.is_caustics_receiver = role in ('iris', 'sclera')
        if spec['name'] in under:
            # Under the strands the solid layer is the shade between them,
            # and it dissolves into skin at the hairline.
            tools['feather'](obj, shape['position'], shape['faces'])
            pins = surface.shader.inputs
            surface.set(pins['Specular IOR Level'], .05)
            surface.set(pins['Base Color'], surface.vector('SCALE', pins['Base Color'].links[0].from_socket, .5))
    return objects


# --- Studio ------------------------------------------------------------------

views = {
    # Height of the picture in metres, its centre from the eyes, the lens.
    'portrait': (.46, (0, -.07, -.035), 100),
    'bust': (.8, (0, -.22, -.04), 100),
    'waist': (1, (0, -.33, -.04), 90),
    'full': (None, None, 85),
    # Cloth or skin up close: a piece of the chest, unless `--target` says otherwise.
    'detail': (.24, (0, -.4, .06), 100),
}


# How far the lens may open in a real place: sharp from the nose to the ears
# up close, and the whole figure from further away.
lenses = {'portrait': 4, 'bust': 2.8, 'waist': 2.4, 'full': 2, 'detail': 10}


def camera(scene, folder, frame, view='portrait', az=20, el=2, size=(1200, 1500), height=None, target=None):
    """Aim a portrait lens at the figure. Returns the target and the axes."""
    info = folder.frame(frame)
    span, offset, lens = views[view]
    joints, (low, high) = info['joints'], np.asarray(info['bounds'])
    if span and 'eye_l' in joints:
        centre = (np.asarray(joints['eye_l'])+joints['eye_r'])/2+offset
    else:
        centre, span = (low+high)/2, span or 1.12*max(high[1]-low[1], (high[0]-low[0])*size[1]/size[0])
    centre, span = np.asarray(target if target is not None else centre), float(height or span)
    target = Vector(upright(centre[None])[0].tolist())
    az, el = math.radians(az), math.radians(el)
    front, right, up = Vector((math.sin(az), -math.cos(az), 0)), Vector((math.cos(az), math.sin(az), 0)), Vector((0, 0, 1))
    data = bpy.data.cameras.new('Camera')
    data.lens, data.clip_start = lens, .01
    data.sensor_fit, data.sensor_height = 'VERTICAL', 24
    scene.camera = bpy.data.objects.new('Camera', data)
    scene.collection.objects.link(scene.camera)
    distance = lens*span/24
    scene.camera.location = target+distance*(math.cos(el)*front+math.sin(el)*up)
    scene.camera.rotation_euler = (target-scene.camera.location).to_track_quat('-Z', 'Y').to_euler()
    scene.render.resolution_x, scene.render.resolution_y, scene.render.resolution_percentage = *size, 100
    return target, (front, right, up), span/size[1]


def studio(scene, target, axes, span=.46):
    """A neutral sweep with a large key, a fill, a rim and a light on the backdrop."""
    tools, (front, right, up) = borrow('render.py'), axes
    lamp = tools['softbox']
    # Step back for a tall picture, or the head would be brighter than the feet.
    far = min(1.55, max(1, span))
    # White lamps, as if the camera were balanced to them.
    white = (1, 1, 1)
    for name, at, watts, size in (('Key', front*1.5-right*1.6+up*1.3, 270, 1.3),
                                  ('Fill', front*1.9+right*1.9+up*.35, 62, 2.4),
                                  ('Rim', -front*1.5+right*1.15+up*1.2, 120, .8)):
        lamp(name, target, at*far, watts*far*far, size*far, white)
    lamp('Backdrop', target-front*2.6-up*.2, front*1.1-right*.8+up*1.1, 70, 1.8, white)
    for light in scene.objects:
        if light.type == 'LIGHT':
            light.data.cycles.is_caustics_light = light.name == 'Key'
    bend = [(-1.5-math.sin(t), 1-math.cos(t)) for t in np.linspace(0, math.pi/2, 32)]
    line = [(6, 0), *bend, (-2.5, 9)]
    points = np.array([d*front+a*right+b*up for d, b in line for a in (-9, 9)], np.float32)
    faces = np.array([t for i in range(0, 2*len(line)-2, 2) for t in ((i, i+2, i+3), (i, i+3, i+1))])
    sweep = dict(position=points, normal=np.tile(np.float32([0, 0, 1]), (len(points), 1)), faces=faces, layers={})
    true_normals(sweep)
    data = build('Sweep', sweep)
    paper = Graph('Paper')
    pins = paper.tree.nodes['Principled BSDF'].inputs
    paper.set(pins['Base Color'], (.18, .175, .168))
    paper.set(pins['Roughness'], .95)
    paper.set(pins['Specular IOR Level'], .1)
    data.materials.append(paper.material)
    scene.collection.objects.link(bpy.data.objects.new('Sweep', data))
    scene.world = scene.world or bpy.data.worlds.new('World')
    scene.world.color = (.055, .055, .057)


def keep_grain(scene, amount):
    """Mix the picture as sampled back in: the denoiser wipes out pores and single hairs."""
    for layer in scene.view_layers:
        layer.cycles.denoising_store_passes = True
    tree = bpy.data.node_groups.new('Grain', 'CompositorNodeTree')
    tree.interface.new_socket('Image', in_out='OUTPUT', socket_type='NodeSocketColor')
    layers, mix, out = (tree.nodes.new(kind) for kind in ('CompositorNodeRLayers', 'ShaderNodeMix', 'NodeGroupOutput'))
    layers.scene, mix.data_type = scene, 'RGBA'
    pins = [pin for pin in mix.inputs if pin.type == 'RGBA']
    mix.inputs[0].default_value = amount
    tree.links.new(layers.outputs['Image'], pins[0])
    tree.links.new(layers.outputs['Noisy Image'], pins[1])
    tree.links.new(next(pin for pin in mix.outputs if pin.type == 'RGBA'), out.inputs[0])
    scene.compositing_node_group = tree


def settings(scene, level, samples=None, device=None, grain=None):
    """Cycles settings of a level. The same level gives the same picture everywhere."""
    preset, cycles = levels[level], scene.cycles
    grain = preset['grain'] if grain is None else grain
    device = device or os.getenv('PLATE_DEVICE', 'CPU')
    scene.render.engine = 'CYCLES'
    if device != 'CPU':
        prefs = bpy.context.preferences.addons['cycles'].preferences
        prefs.compute_device_type = device
        prefs.refresh_devices()
        for item in prefs.devices:
            item.use = item.type == device
        if not any(item.use for item in prefs.devices):
            raise RuntimeError('No '+device+' device')
    cycles.device = 'CPU' if device == 'CPU' else 'GPU'
    cycles.samples = samples or preset['samples']
    cycles.use_adaptive_sampling = level != 'film'
    cycles.adaptive_threshold = .02 if level == 'preview' else .006
    cycles.max_bounces = cycles.transmission_bounces = preset['bounces']
    cycles.diffuse_bounces = min(preset['bounces'], 8)
    cycles.glossy_bounces = min(preset['bounces'], 12)
    # Light passes from hair to hair: fair strands need more bounces than dark.
    cycles.transparent_max_bounces = 48
    cycles.sample_clamp_indirect = preset['clamp']
    cycles.sample_clamp_direct = 0
    cycles.caustics_reflective, cycles.caustics_refractive = False, True
    cycles.blur_glossy = .6
    cycles.use_light_tree = False
    cycles.use_denoising = True
    cycles.denoiser = 'OPENIMAGEDENOISE'
    cycles.denoising_input_passes, cycles.denoising_prefilter = 'RGB_ALBEDO_NORMAL', 'ACCURATE'
    cycles.denoising_use_gpu = device != 'CPU'
    if grain:
        keep_grain(scene, grain)
    # Two ways to draw the same hair. OptiX has round curves built in, the
    # other backends are up to three times as fast with ribbons.
    scene.cycles_curves.shape = 'THICK' if device == 'OPTIX' else 'RIBBONS'
    scene.cycles_curves.subdivisions = 2 if level == 'preview' else 3
    # Lit skin and cloth keep the strength of their colour. Film curves such as
    # ACES take half of it from a fair cheek, which then looks painted.
    scene.view_settings.view_transform = 'Khronos PBR Neutral'
    scene.view_settings.exposure = -1.15
    scene.render.image_settings.file_format, scene.render.image_settings.color_mode = 'PNG', 'RGB'


def fit(scene, seconds):
    """Samples that fill `seconds` here, measured on the real picture.

    Watches a short render of the scene: what it takes before the first sample
    and after the last, and how fast samples go by in between. Returns the
    samples and the time they should take."""
    cycles, seen = scene.cycles, []

    def watch(text, *_):
        count = re.search(r'Sample (\d+)/', text if isinstance(text, str) else '')
        if count:
            seen.append((time.time(), int(count[1])))

    cycles.samples, cycles.time_limit = 100000, min(30, max(.5, .05*seconds))
    bpy.app.handlers.render_stats.append(watch)
    begun = time.time()
    bpy.ops.render.render()
    ended = time.time()
    bpy.app.handlers.render_stats.remove(watch)
    # Cycles starts with small batches and finds its pace. Trust the later ones.
    start, (last, high) = seen[0][0], max(seen, key=lambda mark: mark[1])
    first, low = next(mark for mark in seen if mark[1] >= high/3)
    each = (last-first)/(high-low) if high > low else (last-start)/high
    around = ended-begun-(last-start)
    cycles.time_limit = 0
    cycles.samples = max(8, int((seconds-(ended-begun)-around)/each))
    return cycles.samples, around+cycles.samples*each


def average(parts):
    """One picture from .exr parts that were rendered with different seeds."""
    return sum(photo.read(path)/len(parts) for path in parts)


def memory():
    try:
        import resource
    except ImportError:  # Windows
        return 'unknown'
    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return str(round(peak/2**(30 if sys.platform == 'darwin' else 20), 2))+' GB'


def main(argv):
    parser = argparse.ArgumentParser(prog='film.py', formatter_class=argparse.RawDescriptionHelpFormatter, description=__doc__)
    parser.add_argument('folder', nargs='+', help='a figure folder, or .exr parts to average')
    parser.add_argument('--out')
    parser.add_argument('--level', choices=levels)
    parser.add_argument('--seconds', type=float)
    parser.add_argument('--samples', type=int)
    parser.add_argument('--seed', type=int, default=0)
    parser.add_argument('--view', choices=views, default='portrait')
    parser.add_argument('--az', type=float)
    parser.add_argument('--el', type=float, default=2)
    parser.add_argument('--height', type=float)
    parser.add_argument('--target', type=lambda v: [float(x) for x in v.split(',')])
    parser.add_argument('--size', type=lambda v: tuple(int(x) for x in v.split('x')), default=(1200, 1500))
    parser.add_argument('--frame', type=int, default=0)
    parser.add_argument('--place')
    parser.add_argument('--turn', type=float)
    parser.add_argument('--grain', type=float, default=1)
    options = parser.parse_args(argv)
    started = time.time()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    if options.folder[0].endswith('.exr'):
        settings(scene, 'film', device='CPU')
        return photo.develop(scene, average(options.folder), Path(options.out or 'film.png').resolve(), options.seed, options.grain)
    folder = Folder(options.folder[0])
    level, seconds, grain = options.level, options.seconds, None
    if seconds:
        level = level or min(levels, key=lambda name: abs(math.log(seconds/levels[name]['seconds'])))
        # Less time leaves more noise, so lean on the denoiser in proportion.
        full = levels[level]
        grain = full['grain']*min(1, seconds/full['seconds'])**.5
    level = level or 'still'
    settings(scene, level, options.samples, grain=grain)
    # The clock can only be planned when every pixel takes the same samples.
    scene.cycles.use_adaptive_sampling &= not seconds
    scene.cycles.seed = options.seed
    place = options.place and photo.visit(options.place, options.turn)
    # Unless told otherwise, the figure stands turned a little towards the light.
    az = 20*(place.side if place else 1) if options.az is None else options.az
    target, axes, pixel = camera(scene, folder, options.frame, options.view, az, options.el, options.size, options.height, options.target)
    if options.grain:
        photo.soften(scene)
    if place:
        info = folder.frame(options.frame)
        eyes = [upright(np.float64([info['joints'][name]]))[0] for name in ('eye_l', 'eye_r') if name in info['joints']]
        near = min(eyes, key=lambda eye: (Vector(eye)-scene.camera.location).length, default=target)
        scene.camera.data.dof.aperture_fstop = lenses[options.view]
        photo.surround(scene, place, target if options.view == 'detail' else Vector(near), info['bounds'][0][1])
    else:
        studio(scene, target, axes, pixel*options.size[1])
    objects = load_figure(folder, options.frame, level, scene.camera)
    print('Built', len(objects), 'objects for', level, 'in', round(time.time()-started, 1), 's', flush=True)
    if seconds and not options.samples:
        samples, expected = fit(scene, seconds-(time.time()-started))
        print('Planned', samples, 'samples in', round(expected, 1), 's', flush=True)
    out = Path(options.out or folder.path/(level+'.png')).resolve()
    linear, stored = out.with_suffix('.exr'), scene.render.image_settings
    stored.file_format, stored.color_depth = 'OPEN_EXR', '16'
    scene.render.filepath = str(linear)
    begun = time.time()
    bpy.ops.render.render(write_still=True)
    if out != linear:
        light = photo.read(linear)
        linear.unlink()
        stored.file_format, stored.color_mode = 'PNG', 'RGB'
        photo.develop(scene, light, out, options.seed, options.grain)
    print('Rendered', scene.cycles.samples, 'samples in', round(time.time()-begun, 1), 's, total', round(time.time()-started, 1),
          's, peak memory', memory(), flush=True)


if __name__ == '__main__':
    main(sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else [])
