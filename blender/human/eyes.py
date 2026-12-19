"""Spherical eyeballs that turn about their own centres.

Each eyeball is the largest sphere inside the socket over all lid positions.
A sphere that turns about its centre keeps its surface in place, so no gaze can
push it through a lid.
"""
import json

import bpy
import numpy as np

from .shapes import FACE

IRIS = .5        # half-angle of the iris in radians
PUPIL = .45      # pupil size as a fraction of the iris
CLEARANCE = .985
SCLERA, IRIS_COLOR, PUPIL_COLOR = (.80, .78, .75), (.13, .07, .035), (.005, .005, .005)


def surface_samples(source, xyz):
    """Corners, edge midpoints and face centres of the skin."""
    skin = xyz[source.body]
    faces = np.array([f if len(f) == 4 else [*f, f[0]] for f in source.faces])
    return np.concatenate([skin, skin[source.edges].mean(axis=1), skin[faces].mean(axis=1)])


def fit(source, rest):
    """Return {side: (centre, radius)} in metres."""
    result = {}
    for side, word in (('l', 'left'), ('r', 'right')):
        helper = rest[source.groups[f'helper-{side}-eye']]
        system = np.linalg.lstsq(np.c_[2*helper, np.ones(len(helper))], (helper**2).sum(1), rcond=None)[0]
        start = system[:3]
        closure, slit, opened = (source.target(FACE+f'eye-{word}-{name}') for name in ('closure', 'slit', 'opened-up'))
        states = [0, closure, .5*closure, .75*closure, slit, opened]
        cloud = np.concatenate([surface_samples(source, rest+offset) for offset in states])
        cloud = cloud[np.linalg.norm(cloud-start, axis=1) < .03]
        clearance = lambda c: np.linalg.norm(cloud-c, axis=1).min()
        centre, step = start.copy(), .002
        while step > 1e-5:
            moves = [centre+step*np.array(d) for d in ((1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1))]
            best = max(moves, key=clearance)
            if clearance(best) > clearance(centre):
                centre = best
            else:
                step /= 2
        result[side] = centre, CLEARANCE*clearance(centre)
    # One radius and mirrored centres keep the two eyes alike.
    (a, ra), (b, rb) = result['l'], result['r']
    shared = .5*(a+b*[-1, 1, 1])
    radius = min(ra, rb)-np.linalg.norm(a-shared)
    return {'l': (shared, radius), 'r': (shared*[-1, 1, 1], radius)}


def build(eyes, name, segments):
    """Both eyeballs as one mesh, with the pole at the pupil and painted vertices."""
    edge = .01
    rings = [PUPIL*IRIS*(1-edge), PUPIL*IRIS*(1+edge), IRIS*.72, IRIS*(1-edge), IRIS*(1+edge)]
    rings += list(np.linspace(IRIS, np.pi, max(4, segments//3))[1:-1])
    verts, faces, colors = [], [], []
    for side in ('l', 'r'):
        centre, radius = eyes[side]
        first = len(verts)
        around = np.linspace(0, 2*np.pi, segments, endpoint=False)
        verts.append(centre+[0, -radius, 0])
        colors.append(PUPIL_COLOR)
        for ring in rings:
            color = PUPIL_COLOR if ring < PUPIL*IRIS else IRIS_COLOR if ring < IRIS else SCLERA
            for angle in around:
                verts.append(centre+radius*np.array([np.sin(ring)*np.cos(angle), -np.cos(ring), np.sin(ring)*np.sin(angle)]))
                colors.append(color)
        verts.append(centre+[0, radius, 0])
        colors.append(SCLERA)
        last = len(verts)-1
        row = lambda r, k: first+1+r*segments+k % segments
        for k in range(segments):
            faces.append((first, row(0, k), row(0, k+1)))
            faces += [(row(r, k), row(r+1, k), row(r+1, k+1), row(r, k+1)) for r in range(len(rings)-1)]
            faces.append((row(len(rings)-1, k), last, row(len(rings)-1, k+1)))
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([v.tolist() for v in verts], [], faces)
    paint = mesh.color_attributes.new('Color', 'FLOAT_COLOR', 'POINT')
    paint.data.foreach_set('color', np.c_[colors, np.ones(len(colors))].ravel())
    mesh.polygons.foreach_set('use_smooth', np.ones(len(mesh.polygons), bool))
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    half = len(verts)//2
    for side, ids in (('l', range(half)), ('r', range(half, len(verts)))):
        obj.vertex_groups.new(name='eye_'+side).add(list(ids), 1, 'REPLACE')
    return obj


def texture(balls, eyes, material, assets):
    """Project the iris onto the front hemisphere without changing its swept radius."""
    info = json.loads((assets/'packs/makehuman_system_assets.json').read_text(encoding='utf-8'))['bluegreen']
    if (info['license'], info['author'], info['type']) != ('CC0', 'makehuman_system', 'eyes'):
        raise ValueError('Expected the CC0 MakeHuman system iris bluegreen')
    # The upper-right eye occupies a disc in the atlas. Flatten the colour
    # inside the limbus to luminance so an iris tint can vary independently.
    image = bpy.data.images.load(str(assets/'eyes/materials/bluegreen_eye.png'))
    image.scale(1024, 1024)
    rgba = np.empty(1024*1024*4, np.float32)
    image.pixels.foreach_get(rgba)
    image = bpy.data.images.new('Iris', 512, 512, alpha=False)
    y, x = np.indices((512, 512), float)
    x, y = (x-255.5)/256, (y-255.5)/256
    rgb = rgba.reshape(1024, 1024, 4)[np.rint(719+244*y).astype(int), np.rint(722+244*x).astype(int), :3]
    r = np.hypot(x, y)
    iris = r < np.sin(IRIS)
    fibres = np.clip(rgb.mean(axis=2)*1.95, .04, 1)
    rgb[iris] = fibres[iris, None]
    # The source contains a dark perimeter. Retain the fine capillaries,
    # with a warm sclera whose shadow is determined by the posed lids.
    rgb[~iris] = .25*rgb[~iris]+[.72, .695, .68]
    image.pixels.foreach_set(np.dstack((rgb, np.ones_like(x))).astype(np.float32).ravel())
    image.pack()
    tree = material.node_tree
    tex = tree.nodes.new('ShaderNodeTexImage')
    tex.image = image
    paint = next(n for n in tree.nodes if n.type == 'VERTEX_COLOR')
    shader = next(n for n in tree.nodes if n.type == 'BSDF_PRINCIPLED')
    mix = tree.nodes.new('ShaderNodeMixRGB')
    mix.blend_type = 'MULTIPLY'
    mix.inputs[0].default_value = 1
    tree.links.new(tex.outputs['Color'], mix.inputs[1])
    tree.links.new(paint.outputs['Color'], mix.inputs[2])
    tree.links.new(mix.outputs[0], shader.inputs['Base Color'])
    shader.inputs['Roughness'].default_value = .22
    shader.inputs['Coat Weight'].default_value = .32
    shader.inputs['Coat Roughness'].default_value = .11
    for ball in balls:
        uv = ball.data.uv_layers.new()
        coords = []
        for loop in ball.data.loops:
            point = ball.data.vertices[loop.vertex_index].co
            centre, radius = eyes['l' if point.x > 0 else 'r']
            u, back, v = (point[:]-centre)/radius
            coords.extend((.5+.499*u, .5+.499*v) if back <= 0 else (.08, .08))
        uv.uv.foreach_set('vector', np.array(coords, np.float32))
