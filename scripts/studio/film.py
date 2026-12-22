"""Render a figure folder from writeFigure with Blender Cycles.

blender -b --factory-startup --python scripts/studio/film.py -- <folder> [options]

  --out still.png        where the picture goes (default: <folder>/<level>.png)
  --level NAME           preview, still or film: what is worth building and how long to sample
  --seconds N            fit the level and the samples to N seconds on this machine
  --view NAME            portrait, bust or full, seen from --az and --el degrees
  --size 1200x1500       pixels
  --frame N              frame of an animation

or build the figure in a scene of your own, which keeps its camera and lights:

  import film
  objects = film.load_figure('figures/ada', frame=0, level='still')

PLATE_DEVICE selects the Cycles backend (OPTIX, ONEAPI, METAL...), default CPU.
"""
import argparse
import ast
import json
import math
import os
from pathlib import Path
import sys
import time

import bpy
import numpy as np
from mathutils import Vector

here = Path(__file__).resolve().parent

# What each level builds. `sag` is how far, in pixels, a drawn edge may stray
# from the curved surface it stands for. `hairs` caps the strands of one
# hairstyle, 0 keeps the cards. `relief` says how fine skin and cloth are
# made: from the normal map, as shading, or by moving the surface.
levels = {
    'preview': dict(seconds=4, samples=24, sag=.3, hairs=0, relief='map', bounces=5, caustics=False, denoise=1, clamp=4),
    'still': dict(seconds=300, samples=640, sag=.12, hairs=70000, relief='shade', bounces=10, caustics=False, denoise=.7, clamp=12),
    'film': dict(seconds=3600, samples=6000, sag=.06, hairs=140000, relief='move', bounces=24, caustics=True, denoise=0, clamp=40),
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
        return self.data['frames'][index]


def upright(xyz):
    """three.js looks along -Z with Y up, Blender keeps Z up."""
    return np.stack((xyz[:, 0], -xyz[:, 2], xyz[:, 1]), axis=1)


# --- Geometry ----------------------------------------------------------------

def welded(xyz):
    """One number per place. Seams and creases repeat a position exactly."""
    keys = np.ascontiguousarray(xyz.astype(np.float32)+0.).view(np.dtype((np.void, 12))).ravel()
    return np.unique(keys, return_inverse=True)[1].ravel()


def refine(shape, tolerance, passes=4):
    """Split edges that a curved surface would leave by more than `tolerance`.

    The normals of an edge say how far its middle should rise (the edge of a
    PN triangle). Every edge is decided and lifted once per place, so seams
    and creases stay closed, and flat cloth, hems and corners stay as cut."""
    for _ in range(passes):
        xyz, normal, faces = shape['position'], shape['normal'], shape['faces']
        place = welded(xyz)
        half = faces[:, [0, 1, 1, 2, 2, 0]].reshape(-1, 2)
        a, b = half.T
        d = xyz[b]-xyz[a]
        na, nb = normal[a], normal[b]
        rise = ((d*nb).sum(1)[:, None]*nb-(d*na).sum(1)[:, None]*na)/8
        low, high = np.minimum(place[a], place[b]), np.maximum(place[a], place[b])
        _, edge, uses = np.unique(low.astype(np.int64)*(place.max()+1)+high, return_inverse=True, return_counts=True)
        edge = edge.ravel()
        lift = np.stack([np.bincount(edge, rise[:, k])/uses for k in range(3)], axis=1)
        size, length = np.linalg.norm(lift, axis=1), np.zeros(len(uses))
        length[edge] = np.linalg.norm(d, axis=1)
        lift *= np.minimum(1, .15*length/size.clip(1e-12))[:, None]
        split = (size > tolerance)[edge]
        if not split.any():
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
        shape['position'] = np.concatenate([xyz, (xyz[i]+xyz[j])/2+lift[edge[split][first]]]).astype(np.float32)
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


def smooth_normals(shape):
    """Normals of the posed surface itself, shared across texture seams."""
    place, (a, b, c) = welded(shape['position']), shape['position'][shape['faces']].transpose(1, 0, 2)
    across = np.cross(b-a, c-a)
    total = np.stack([np.bincount(place[shape['faces']].ravel(), np.repeat(across[:, k], 3), place.max()+1) for k in range(3)], 1)
    total /= np.linalg.norm(total, axis=1, keepdims=True).clip(1e-18)
    # A vertex without triangles keeps the normal it came with.
    used = np.linalg.norm(total[place], axis=1) > .5
    shape['normal'] = np.where(used[:, None], total[place], shape['normal']).astype(np.float32)


def build(name, shape, weld=False):
    """A Blender mesh from vertex arrays. `weld` joins the seams for subdivision."""
    xyz, faces, corners = shape['position'], shape['faces'], shape['faces']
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
    for key, values in shape['layers'].items():
        if key.startswith('uv'):
            data.uv_layers.new(name=key).uv.foreach_set('vector', values[corners.ravel()].ravel())
            continue
        kind = {1: 'FLOAT', 2: 'FLOAT2', 3: 'FLOAT_VECTOR', 4: 'FLOAT_COLOR'}[values.shape[1]]
        layer = data.attributes.new(key, kind, 'CORNER' if weld else 'POINT')
        values = values[corners.ravel()] if weld else values
        layer.data.foreach_set({1: 'value', 4: 'color'}.get(values.shape[1], 'vector'), values.astype(np.float32).ravel())
    if not weld:
        data.attributes.new('custom_normal', 'FLOAT_VECTOR', 'POINT').data.foreach_set('vector', shape['normal'].astype(np.float32).ravel())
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


def picture(folder, ref):
    """A texture as a Blender image. The PNG already has v pointing up."""
    key = str(folder.path/ref['path'])
    image = bpy.data.images.get(key)
    if image:
        return image
    if ref['path'].endswith('.png'):
        image = bpy.data.images.load(key)
    else:
        w, h, size = ref['width'], ref['height'], len(ref['channels'])
        raw, pixels = np.fromfile(key, np.float32).reshape(-1, size), np.ones((w*h, 4), np.float32)
        pixels[:, :size] = raw
        image = bpy.data.images.new(key, w, h, float_buffer=True)
        image.pixels.foreach_set(pixels.ravel())
    image.name = key
    image.colorspace_settings.name = 'sRGB' if ref['color_space'] == 'srgb' else 'Non-Color'
    image.alpha_mode = 'CHANNEL_PACKED'
    return image


class Surface(Graph):
    """An OpenPBR surface from the folder as a Principled BSDF."""

    def __init__(self, folder, spec, level, pixel, tint=None, displacement=None):
        super().__init__(spec['name'])
        self.folder, self.spec, self.level, self.pixel = folder, spec, level, pixel
        self.surface, self.heights = spec['surface'], []
        self.shader = self.tree.nodes.get('Principled BSDF')
        self.wire(tint)
        bump = spec.get('bump')
        # Move the yarns themselves only where a pixel is finer than they are.
        if bump and level['relief'] == 'move' and pixel < bump['value']/3:
            self.heights.append(self.relief(bump))
            for link in self.shader.inputs['Normal'].links:
                self.tree.links.remove(link)
        for use in (displacement, spec.get('displacement')):
            if use and level['relief'] != 'map':
                self.heights.append(self.relief(use))
        if self.heights:
            height = self.heights[0]
            for more in self.heights[1:]:
                height = self.math('ADD', height, more)
            out = self.node('Displacement', {'Height': height, 'Midlevel': 0, 'Scale': 1}).outputs[0]
            self.set(self.output.inputs['Displacement'], out)
            self.material.displacement_method = 'BOTH' if self.moves else 'BUMP'

    @property
    def moves(self):
        return bool(self.heights) and self.level['relief'] == 'move'

    def sample(self, use):
        key = use['texture'], use['uv'], tuple(use.get('transform', ()))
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
            image = self.node('TexImage', {'Vector': at}, extension=extension[s], image=picture(self.folder, ref))
            image.interpolation = 'Cubic' if ref['width'] > 1024 else 'Linear'
            self.cache[key] = image, self.node('SeparateColor', {0: image.outputs['Color']})
        return self.cache[key]

    def channel(self, use, name):
        image, parts = self.sample(use)
        return image.outputs['Alpha'] if name == 'a' else parts.outputs['rgb'.index(name)]

    def value(self, name, default=0):
        """The input as a number, a colour or a socket."""
        use = self.surface.get(name, default)
        if not isinstance(use, dict):
            return use
        if len(use['channels']) == 1:
            out = self.channel(use, use['channels'])
            return out if use['value'] == 1 else self.math('MULTIPLY', out, use['value'])
        return self.vector('MULTIPLY', self.sample(use)[0].outputs['Color'], use['value'])

    def tangent_normal(self, use):
        # Scale x and y as three.js does. A negative y flips maps that were
        # painted for a texture with v pointing down.
        x, y = use['value']
        colour = self.sample(use)[0].outputs['Color']
        shifted = self.vector('MULTIPLY_ADD', colour, (x, y, 1), ((1-x)/2, (1-y)/2, 0))
        return self.node('NormalMap', {'Color': shifted}, uv_map='uv'+str(use['uv'])).outputs[0]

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
        rough = self.value('specular_roughness', .5)
        normal = self.tangent_normal(surface['geometry_normal']) if 'geometry_normal' in surface else None
        if spec.get('role') == 'skin' and level['relief'] != 'map':
            base, rough = self.skin(base, rough)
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
            put(pins['Subsurface Scale'], self.value('subsurface_radius', .001))
            put(pins['Subsurface Anisotropy'], self.value('subsurface_scatter_anisotropy'))
            put(pins['Subsurface IOR'], self.value('specular_ior', 1.4))
            if 'subsurface_color' in surface:
                put(pins['Base Color'], self.value('subsurface_color'))
        put(pins['Transmission Weight'], self.value('transmission_weight'))
        if surface.get('transmission_weight'):
            put(pins['Thin Wall'], bool(surface.get('geometry_thin_walled')))
        put(pins['Coat Weight'], self.value('coat_weight'))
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
        if spec['alpha']['mode'] == 'mask' and not isinstance(opacity, (int, float)):
            cut = spec['alpha']['cutoff']
            opacity = self.ramp(opacity, cut-.12, cut+.12) if cut else opacity
        put(pins['Alpha'], opacity)
        put(pins['Normal'], normal)
        if 'geometry_coat_normal' in surface:
            put(pins['Coat Normal'], self.tangent_normal(surface['geometry_coat_normal']))

    def skin(self, base, rough):
        """Break up a smooth map with what it is too coarse to hold.

        Everything is placed on the unposed skin in metres, so it stays put
        while the figure moves: blotches of blood and pigment, small bumps
        and folds, and pores about a millimetre apart."""
        at = self.attribute('rest', 'Vector')
        patch, spot = self.noise(at, 34, 3), self.noise(at, 260, 3, .6)
        red = self.ramp(patch, .3, .7, -1, 1, smooth=False)
        base = self.vector('MULTIPLY', base, self.node('CombineXYZ', {
            'X': self.math('MULTIPLY_ADD', red, .025, 1), 'Y': self.math('MULTIPLY_ADD', red, -.035, 1),
            'Z': self.math('MULTIPLY_ADD', red, -.03, 1)}).outputs[0])
        base = self.vector('SCALE', base, self.ramp(spot, .25, .75, .9, 1.08, smooth=False))
        rough = self.math('ADD', rough, self.ramp(self.noise(at, 700, 2), .2, .8, -.07, .07, smooth=False))
        pores = self.node('TexVoronoi', {'Vector': at, 'Scale': 950, 'Randomness': 1}).outputs['Distance']
        cells = self.node('TexVoronoi', {'Vector': at, 'Scale': 1500, 'Randomness': 1}, feature='DISTANCE_TO_EDGE').outputs['Distance']
        open_, height = self.ramp(self.noise(at, 60, 1), .35, .65, .35, 1), None
        for value, size in ((self.ramp(pores, .05, .42, -1, 0), .000045), (self.ramp(cells, 0, .16, -1, 0), .000014),
                            (self.noise(at, 420, 3, .6), .00005), (self.noise(at, 110, 2), .00016)):
            part = self.math('MULTIPLY', value, size)
            if size == .000045:
                part = self.math('MULTIPLY', part, open_)
            height = part if height is None else self.math('ADD', height, part)
        self.heights.append(height)
        return base, rough

    def relief(self, use):
        """Height from a texture, in metres about its middle value."""
        height = self.math('SUBTRACT', self.channel(use, use['channels'][0]), use['mid'])
        return self.math('MULTIPLY', height, use['value'])


# --- Hair --------------------------------------------------------------------

def hair_material(name, strands):
    """Principled Hair for one set of strands, coloured by melanin or by dye."""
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
    graph.tree.links.new(hair.outputs[0], graph.output.inputs['Surface'])
    return graph.material


def grow(name, counts, points, radius, tint, material):
    """Hair curves from points in Blender space. `radius` is per point."""
    curves = bpy.data.hair_curves.new(name)
    curves.add_curves(np.asarray(counts, np.int32).tolist())
    curves.position_data.foreach_set('vector', np.asarray(points, np.float32).ravel())
    layer = curves.attributes.get('radius') or curves.attributes.new('radius', 'FLOAT', 'POINT')
    layer.data.foreach_set('value', np.asarray(radius, np.float32).ravel())
    if tint is not None:
        tint = np.asarray(tint, np.float32).reshape(-1, 3)
        domain = 'CURVE' if len(tint) == len(counts) else 'POINT'
        curves.attributes.new('tint', 'FLOAT_COLOR', domain).data.foreach_set('color', np.c_[tint, np.ones(len(tint), np.float32)].ravel())
    curves.materials.append(material)
    return bpy.data.objects.new(name, curves)


def grown(folder, name, strands, limit):
    """The strands a figure brings, thinned evenly to `limit` with thicker hairs."""
    counts = folder.array(strands['counts']).astype(np.int64)
    points = upright(folder.array(strands['points'], 3))
    radius, tint = strands['radius'], strands.get('color')
    along = np.concatenate([np.linspace(0, 1, n) for n in counts]) if len(counts) else np.zeros(0)
    if isinstance(radius, dict):
        radius = folder.array(radius)
    else:
        root, tip = radius if isinstance(radius, list) else (radius, radius)
        radius = root+(tip-root)*along**1.6
    tint = folder.array(tint, 3) if isinstance(tint, dict) else np.tile(np.asarray(tint, np.float32), (len(counts), 1)) if tint else None
    if len(counts) > limit:
        keep = np.zeros(len(counts), bool)
        keep[np.linspace(0, len(counts)-1, limit).astype(int)] = True
        inside = np.repeat(keep, counts)
        radius = radius[inside]*(len(counts)/keep.sum())**.5
        points = points[inside]
        if tint is not None:
            tint = tint[inside if len(tint) == len(inside) else keep]
        counts = counts[keep]
    return grow(name, counts, points, radius, tint, hair_material(name, strands))


def combed(name, part, spec, tools, limit, width):
    """Strands from the cards of a hairstyle that brings none of its own."""
    tools['budget'], tools['footprint'], tools['view'] = limit, width/.3, None
    groom = tools['comb'](part)
    if not groom:
        return None
    size, points, radius, tint = groom
    counts = size if isinstance(size, list) else [size]*len(points)
    dye = spec['surface']['base_color']
    dye = np.asarray(dye['value'] if isinstance(dye, dict) else dye)
    points = np.concatenate([np.asarray(p).reshape(-1, 3) for p in points])
    return grow(name, counts, points, radius, tint*np.minimum(.9, .5*dye), hair_material(name, {'color': True}))


# --- A figure ----------------------------------------------------------------

def load_figure(folder, frame=0, level='still', pixel=.0003, collection=None):
    """Build one frame of a figure and return its objects.

    Leaves the scene, camera and lights to the caller. `pixel` is the size of
    a pixel at the figure in metres and decides how finely curves are cut. At
    level film, skin is diced in front of the camera that renders it, and
    lights with `light.cycles.is_caustics_light` focus through the cornea."""
    folder = folder if isinstance(folder, Folder) else Folder(folder)
    level = levels[level]
    if collection is None:
        collection = bpy.data.collections.new('Figure')
        bpy.context.scene.collection.children.link(collection)
    specs, meshes = folder.data['materials'], folder.data['meshes']
    materials, objects, parts = {}, [], []

    def show(obj):
        collection.objects.link(obj)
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
        parts.append((mesh, spec, shape, entry))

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
                    show(grown(folder, mesh['name']+' strands '+str(k), strands, level['hairs']))
                replaced.add(i)
            elif name.startswith('Hair_') and name.endswith('_cards') or name == 'Facial_hair' and 'uv0' in shape['layers']:
                colors = shape['layers']['paint'].ravel().tolist() if 'paint' in shape['layers'] else None
                cards = dict(flat[i], colors=colors, maps={'uv': shape['layers']['uv0']})
                obj = combed(mesh['name']+' strands', cards, spec, tools, level['hairs'], max(7e-5, .28*pixel))
                if obj:
                    show(obj)
                    replaced.add(i)
                    under.add(name[:-6])
        groomed = {spec['name'] for i, (_, spec, _, _) in enumerate(parts) if i in replaced}
        if not groomed & {'Human_brow_fibres', 'Human_lash_fibres'}:
            for name, (size, points, radius, tint) in tools['face_groom']({'meshes': flat}).items():
                spec = next(s for s in specs if s['name'] == name)
                tint = tint*np.minimum(.9, .5*np.asarray(spec['surface']['base_color']))
                show(grow(name, [size]*len(points), points, radius, tint, hair_material(name, {'color': True, 'roughness': .34})))
                groomed.add(name)
        # Painted brow and lash cards stand in for the fibres.
        groomed |= {'Human_brows'} if 'Human_brow_fibres' in groomed else set()
        groomed |= {'Human_lashes'} if 'Human_lash_fibres' in groomed else set()
        replaced |= {i for i, (_, spec, _, _) in enumerate(parts) if spec['name'] in groomed}

    for i, (mesh, spec, shape, entry) in enumerate(parts):
        if i in replaced or not len(shape['faces']):
            continue
        key = mesh['material'], str(mesh.get('tint')), str(mesh.get('displacement'))
        if key not in materials:
            materials[key] = Surface(folder, spec, level, pixel, mesh.get('tint'), mesh.get('displacement'))
        surface, role = materials[key], spec.get('role')
        if spec.get('overlay'):
            shape['position'] = shape['position']+.00012*shape['normal']
        if role == 'skin':
            smooth_normals(shape)
        if not spec.get('flat') and spec['alpha']['mode'] == 'opaque':
            refine(shape, level['sag']*pixel)
        data = build(mesh['name'] or spec['name'], shape, weld=surface.moves)
        data.materials.append(surface.material)
        obj = show(bpy.data.objects.new(data.name, data))
        if surface.moves:
            dice = obj.modifiers.new('Dice', 'SUBSURF')
            dice.subdivision_type = 'CATMULL_CLARK' if role == 'skin' else 'SIMPLE'
            dice.use_adaptive_subdivision = True
            dice.adaptive_pixel_size = 1
        clear = spec['surface'].get('transmission_weight')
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
    'full': (None, None, 85),
}


def camera(scene, folder, frame, view='portrait', az=20, el=2, size=(1200, 1500), height=None, target=None):
    """Aim a portrait lens at the figure. Returns the target and the axes."""
    info = folder.frame(frame)
    span, offset, lens = views[view]
    joints, (low, high) = info['joints'], np.asarray(info['bounds'])
    if span and 'eye_l' in joints:
        centre = (np.asarray(joints['eye_l'])+joints['eye_r'])/2+offset
    else:
        centre, span = (low+high)/2, span or 1.12*max(high[1]-low[1], (high[0]-low[0])*size[1]/size[0])
    centre, span = np.asarray(target if target is not None else centre), height or span
    target = Vector(upright(centre[None])[0])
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


def studio(scene, target, axes, tall=False):
    """A neutral sweep with a large key, a fill, a rim and a small eye light."""
    tools, (front, right, up) = borrow('render.py'), axes
    lamp = tools['softbox']
    lamp('Key', target, front*1.5-right*1.75+up*1.35, 150, 1.5, (1, .965, .92))
    lamp('Fill', target, front*1.9+right*1.9+up*.35, 26, 2.4, (.92, .96, 1))
    lamp('Rim', target, -front*1.5+right*1.15+up*1.2, 95, .8, (1, .99, .97))
    lamp('Backdrop', target-front*2.6-up*.2, front*1.1-right*.8+up*1.1, 38, 1.8, (1, .98, .95))
    for light in scene.objects:
        if light.type == 'LIGHT':
            light.data.cycles.is_caustics_light = light.name == 'Key'
    bend = [(-1.5-math.sin(t), 1-math.cos(t)) for t in np.linspace(0, math.pi/2, 32)]
    line = [(6, 0), *bend, (-2.5, 9)]
    points = np.array([d*front+a*right+b*up for d, b in line for a in (-9, 9)], np.float32)
    faces = np.array([t for i in range(0, 2*len(line)-2, 2) for t in ((i, i+2, i+3), (i, i+3, i+1))])
    data = build('Sweep', dict(position=points, normal=np.tile(np.float32([0, 0, 1]), (len(points), 1)), faces=faces, layers={}), weld=True)
    paper = Graph('Paper')
    pins = paper.tree.nodes['Principled BSDF'].inputs
    paper.set(pins['Base Color'], (.18, .175, .168))
    paper.set(pins['Roughness'], .95)
    paper.set(pins['Specular IOR Level'], .1)
    data.materials.append(paper.material)
    scene.collection.objects.link(bpy.data.objects.new('Sweep', data))
    scene.world = scene.world or bpy.data.worlds.new('World')
    scene.world.color = (.055, .055, .057)


def settings(scene, level, samples=None, device=None):
    """Cycles settings of a level. The same level gives the same picture everywhere."""
    preset, cycles = levels[level], scene.cycles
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
    cycles.max_subdivisions, cycles.dicing_rate, cycles.offscreen_dicing_scale = 10, 1, 12
    cycles.use_denoising = preset['denoise'] > 0
    cycles.denoiser = 'OPENIMAGEDENOISE'
    cycles.denoising_input_passes, cycles.denoising_prefilter = 'RGB_ALBEDO_NORMAL', 'ACCURATE'
    cycles.denoising_use_gpu = device != 'CPU'
    scene.cycles_curves.shape = 'RIBBONS'
    scene.cycles_curves.subdivisions = 2 if level == 'preview' else 3
    scene.view_settings.view_transform, scene.view_settings.look = 'AgX', 'AgX - Medium High Contrast'
    scene.render.image_settings.file_format, scene.render.image_settings.color_mode = 'PNG', 'RGB'
    scene.render.use_persistent_data = True


def main(argv):
    parser = argparse.ArgumentParser(prog='film.py', formatter_class=argparse.RawDescriptionHelpFormatter, description=__doc__)
    parser.add_argument('folder')
    parser.add_argument('--out')
    parser.add_argument('--level', choices=levels)
    parser.add_argument('--seconds', type=float)
    parser.add_argument('--samples', type=int)
    parser.add_argument('--seed', type=int, default=0)
    parser.add_argument('--view', choices=views, default='portrait')
    parser.add_argument('--az', type=float, default=20)
    parser.add_argument('--el', type=float, default=2)
    parser.add_argument('--height', type=float)
    parser.add_argument('--target', type=lambda v: [float(x) for x in v.split(',')])
    parser.add_argument('--size', type=lambda v: tuple(int(x) for x in v.split('x')), default=(1200, 1500))
    parser.add_argument('--frame', type=int, default=0)
    options = parser.parse_args(argv)
    level = options.level or 'still'
    started = time.time()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene, folder = bpy.context.scene, Folder(options.folder)
    settings(scene, level, options.samples)
    scene.cycles.seed = options.seed
    target, axes, pixel = camera(scene, folder, options.frame, options.view, options.az, options.el, options.size, options.height, options.target)
    studio(scene, target, axes)
    objects = load_figure(folder, options.frame, level, pixel)
    print('Built', len(objects), 'objects in', round(time.time()-started, 1), 's', flush=True)
    scene.render.filepath = str(Path(options.out or folder.path/(level+'.png')).resolve())
    started = time.time()
    bpy.ops.render.render(write_still=True)
    print('Rendered in', round(time.time()-started, 1), 's', flush=True)


if __name__ == '__main__':
    main(sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else [])
