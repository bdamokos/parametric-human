"""Render snapshots from capture.mjs with Blender Cycles."""
import json
import math
import os
from pathlib import Path
import re
import sys

import bpy
import numpy as np
from mathutils import Vector

args = sys.argv[sys.argv.index('--')+1:]
folder = Path(args[0]).resolve()
select = re.compile(args[1] if len(args) > 1 else '.')
scale = float(os.getenv('PLATE_SCALE', '1'))
device = os.getenv('PLATE_DEVICE', 'CPU')
bpy.ops.wm.read_factory_settings(use_empty=True)
if device != 'CPU':
    prefs = bpy.context.preferences.addons['cycles'].preferences
    prefs.compute_device_type = device
    prefs.refresh_devices()
    for item in prefs.devices:
        item.use = item.type == device
    if not any(d.use for d in prefs.devices):
        raise RuntimeError('No '+device+' device')


def add(data, position=(0, 0, 0)):
    obj = bpy.data.objects.new(data.name, data)
    bpy.context.collection.objects.link(obj)
    obj.location = position
    return obj


def aim(obj, point):
    obj.rotation_euler = (point-obj.location).to_track_quat('-Z', 'Y').to_euler()


def softbox(name, target, offset, power, size, tint, *, reflect=True):
    lamp = bpy.data.lights.new(name, 'AREA')
    lamp.shape = 'DISK'
    lamp.energy, lamp.color, lamp.size = power, tint, size
    light = add(lamp, target+offset)
    light.visible_glossy = reflect
    aim(light, target)


# OpenPBR surface parameters that a mesh carries for offline rendering.
FILM = dict(specular_ior='IOR', specular_roughness='Roughness', coat_weight='Coat Weight', coat_ior='Coat IOR',
            coat_roughness='Coat Roughness', subsurface_weight='Subsurface Weight', subsurface_radius='Subsurface Scale',
            subsurface_radius_scale='Subsurface Radius')


def material(name, rgb, rough=.55, metal=0, painted=False, wire=0, reduce_glare=False, maps=None, film=None, faded=False,
             finish=None, opacity=1):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nodes, link = m.node_tree.nodes, m.node_tree.links.new
    bs = nodes.get('Principled BSDF')
    bs.inputs['Base Color'].default_value = (*rgb, 1)
    bs.inputs['Metallic'].default_value = metal
    bs.inputs['Roughness'].default_value = rough
    if finish == 'lens':
        bs.inputs['Transmission Weight'].default_value = 1
        bs.inputs['IOR'].default_value = 1.5
        bs.inputs['Base Color'].default_value = (*[c**(1+4*opacity) for c in rgb], 1)
    elif not maps:
        bs.inputs['Alpha'].default_value = opacity
    if name == 'Human_cornea':
        bs.inputs['Transmission Weight'].default_value = 1
        # One surface stands in for the front and the back of the cornea.
        bs.inputs['IOR'].default_value = 1.3375
        bs.inputs['Roughness'].default_value = .015
    elif name in ('Human_iris', 'Human_pupil'):
        bs.inputs['Specular IOR Level'].default_value = .06
    elif name == 'Human_sclera':
        # The tear film above it carries the shine.
        bs.inputs['Specular IOR Level'].default_value = 0
        bs.inputs['Subsurface Weight'].default_value = .6
        bs.inputs['Subsurface Radius'].default_value = (1, .62, .5)
        bs.inputs['Subsurface Scale'].default_value = .0012
    elif name == 'Human_tear':
        bs.inputs['Transmission Weight'].default_value = 1
        bs.inputs['IOR'].default_value = 1.3375
        bs.inputs['Roughness'].default_value = .015
    elif name == 'Human_waterline':
        bs.inputs['Coat Weight'].default_value = 1
        bs.inputs['Coat Roughness'].default_value = .06
        bs.inputs['IOR'].default_value = 1.336
    elif name in ('Human_lash_fibres', 'Human_brow_fibres'):
        bs.inputs['Specular IOR Level'].default_value = .18
    elif name == 'Human_eyes':
        # Keep the pupils legible when the key reflects along the viewing axis.
        bs.inputs['Coat Weight'].default_value = .11 if reduce_glare else .38
        if reduce_glare:
            bs.inputs['Specular IOR Level'].default_value = .18
        bs.inputs['Coat Roughness'].default_value = .14
    if name.startswith('Garment'):
        bs.inputs['Specular IOR Level'].default_value = .1
    base = None
    if painted:
        paint = nodes.new('ShaderNodeVertexColor')
        base = paint.outputs['Color']
        if faded:
            link(paint.outputs['Alpha'], bs.inputs['Alpha'])
    if maps:
        def sampler(key, colour=False):
            tex = nodes.new('ShaderNodeTexImage')
            tex.image = bpy.data.images.load(str(folder/'maps'/maps[key]), check_existing=True)
            tex.image.colorspace_settings.name = 'sRGB' if colour else 'Non-Color'
            return tex

        tex = sampler('color', maps['srgb'])
        mix = nodes.new('ShaderNodeMixRGB')
        mix.blend_type = 'MULTIPLY'
        mix.inputs[0].default_value = 1
        mix.inputs[1].default_value = (*rgb, 1)
        if base:
            link(base, mix.inputs[1])
        link(tex.outputs['Color'], mix.inputs[2])
        base = mix.outputs[0]
        if maps.get('alpha') or maps.get('cutoff'):
            alpha = tex.outputs['Alpha']
            if maps.get('cutoff') and not maps.get('alpha'):
                test = nodes.new('ShaderNodeMath')
                test.operation = 'GREATER_THAN'
                link(alpha, test.inputs[0])
                test.inputs[1].default_value = maps['cutoff']
                alpha = test.outputs[0]
            if faded:
                fade = nodes.new('ShaderNodeMath')
                fade.operation = 'MULTIPLY'
                link(alpha, fade.inputs[0])
                link(paint.outputs['Alpha'], fade.inputs[1])
                alpha = fade.outputs[0]
            if maps.get('opacity', 1) < 1:
                # Close up the card of a brow is only the down between its hairs.
                thin = nodes.new('ShaderNodeMath')
                thin.operation = 'MULTIPLY'
                link(alpha, thin.inputs[0])
                thin.inputs[1].default_value = maps['opacity']
                alpha = thin.outputs[0]
            # Preserve the continuous opacity of fine brows and lashes.
            link(alpha, bs.inputs['Alpha'])
        if maps.get('normal'):
            normal = nodes.new('ShaderNodeNormalMap')
            link(sampler('normal').outputs['Color'], normal.inputs['Color'])
            link(normal.outputs['Normal'], bs.inputs['Normal'])
        if maps.get('rough'):
            channels = nodes.new('ShaderNodeSeparateColor')
            link(sampler('rough').outputs['Color'], channels.inputs['Color'])
            link(channels.outputs['Green'], bs.inputs['Roughness'])
        if name == 'Human_skin':
            bs.inputs['Specular IOR Level'].default_value = .29
            bs.inputs['Subsurface Weight'].default_value = .23
            bs.inputs['Subsurface Radius'].default_value = (1, .42, .22)
            bs.inputs['Subsurface Scale'].default_value = .0026
        if name.startswith('Hair_'):
            bs.inputs['Specular IOR Level'].default_value = .2
        if maps.get('fabric'):
            bump = nodes.new('ShaderNodeBump')
            bump.inputs['Distance'].default_value = maps['bump']
            link(tex.outputs['Color'], bump.inputs['Height'])
            link(bump.outputs['Normal'], bs.inputs['Normal'])
            bs.inputs['Sheen Weight'].default_value = .045
            bs.inputs['Sheen Roughness'].default_value = .85
    for key, value in (film or {}).items():
        bs.inputs[FILM[key]].default_value = value
    if wire:
        edges = nodes.new('ShaderNodeWireframe')
        edges.use_pixel_size = True
        edges.inputs['Size'].default_value = wire
        mix = nodes.new('ShaderNodeMixRGB')
        link(edges.outputs[0], mix.inputs[0])
        mix.inputs[1].default_value = (*rgb, 1)
        if base:
            link(base, mix.inputs[1])
        mix.inputs[2].default_value = (.006, .023, .034, 1)
        base = mix.outputs[0]
    if base:
        link(base, bs.inputs['Base Color'])
    return m


def mesh(name, xyz, faces, mat):
    data = bpy.data.meshes.new(name)
    data.from_pydata(xyz, [], faces)
    data.polygons.foreach_set('use_smooth', np.ones(len(faces), dtype=bool))
    data.materials.append(mat)
    return add(data)


def smooth_seams(data, part):
    # A glTF texture seam duplicates the corner positions. Rebuilding the
    # normals separately on either side makes a false crease in raking light.
    # Share shading only. Keep the indices, attributes and UVs intact.
    xyz = np.asarray(part['positions']).reshape(-1, 3)
    _, group, counts = np.unique(xyz, axis=0, return_inverse=True, return_counts=True)
    group = group.ravel()
    faces = np.asarray(part['indices']).reshape(-1, 3)
    a, b, c = xyz[faces].transpose(1, 0, 2)
    normal = np.zeros((len(counts), 3))
    np.add.at(normal, group[faces.ravel()], np.repeat(np.cross(b-a, c-a), 3, axis=0))
    normal /= np.linalg.norm(normal, axis=1, keepdims=True).clip(1e-12)
    # Blender retains its smooth normal for zero entries.
    normal[counts == 1] = 0
    data.normals_split_custom_set_from_vertices(normal[group].tolist())


def daylight(scene, side=-38, height=38, sun=3.6, sky=.75, brighter=0):
    """The sun and a bright sky for scenes that bring their own ground. They take the place of the studio.

    `side` is where the sun stands, in degrees like the `az` of a frame, and
    `height` how far above the horizon. `brighter` is the exposure, in stops."""
    for obj in list(bpy.data.objects):
        if obj.type != 'CAMERA':
            bpy.data.objects.remove(obj, do_unlink=True)
    scene.world = scene.world or bpy.data.worlds.new('Sky')
    scene.world.use_nodes = True
    air = scene.world.node_tree.nodes['Background']
    air.inputs['Color'].default_value = (.62, .76, 1, 1)
    air.inputs['Strength'].default_value = sky
    lamp = bpy.data.lights.new('Sun', 'SUN')
    lamp.energy, lamp.angle, lamp.color = sun, math.radians(2.5), (1, .91, .78)
    add(lamp).rotation_euler = (math.radians(90-height), 0, math.radians(side))
    scene.view_settings.exposure = brighter


def render(path):
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.orphans_purge(do_recursive=True)
    if device != 'CPU':
        print("Enabled devices", [d.name for d in prefs.devices if d.use], flush=True)
    s = bpy.context.scene
    s.render.engine = 'CYCLES'
    s.cycles.device = 'CPU' if device == 'CPU' else 'GPU'
    s.cycles.samples = int(os.getenv('PLATE_SAMPLES', '72'))
    s.cycles.max_bounces = 8
    s.cycles.transparent_max_bounces = 24
    s.cycles.diffuse_bounces = 4
    s.cycles.use_denoising = True
    s.cycles.denoiser = 'OPENIMAGEDENOISE'
    s.cycles.use_adaptive_sampling = True
    s.cycles.adaptive_threshold = .012
    s.render.image_settings.file_format = 'PNG'
    s.render.image_settings.color_mode = 'RGB'
    s.render.filepath = str(path.with_suffix('.png'))
    s.render.use_stamp = False
    s.view_settings.exposure = 0
    s.view_settings.view_transform = 'AgX'
    s.view_settings.look = 'AgX - Medium High Contrast'
    s.world = bpy.data.worlds.new('Soft grey')
    s.world.color = (.07, .084, .12)

    frame = json.loads(path.read_text())
    w, h = round(frame['width']*scale), round(frame['pixels']*scale)
    s.render.resolution_x, s.render.resolution_y, s.render.resolution_percentage = w, h, 100
    x, y, z = frame['centre']
    target = Vector((x, -z, y))
    az, el = map(math.radians, [frame['az'], frame['el']])
    view = Vector((math.sin(az), -math.cos(az), 0))
    right = Vector((math.cos(az), math.sin(az), 0))
    up = Vector((0, 0, 1))
    lens = 100 if frame['height'] < .75 else 85
    span = frame['height'] * max(w/h, 1)
    distance = 5 if frame.get('orthographic') else lens * span / 36
    s.camera = add(bpy.data.cameras.new('Studio'), target+distance*(math.cos(el)*view+math.sin(el)*up))
    aim(s.camera, target)
    cam = s.camera.data
    cam.clip_start = .005
    cam.type = 'ORTHO' if frame.get('orthographic') else 'PERSP'
    cam.lens = lens
    cam.ortho_scale = span
    # Continuous floor and sweep, rotated with the lens.
    curve = [(5, 0)]+[(-1.3-math.sin(t), 1-math.cos(t)) for t in np.linspace(0, math.pi/2, 32)]+[(-2.3, 8)]
    mesh('Sweep', [d*view+a*right+b*up for d, b in curve for a in (-8, 8)],
         [(i, i+2, i+3, i+1) for i in range(0, len(curve)*2-2, 2)],
         material('Limestone', (.085, .12, .155), .95))
    # In the three-quarter gaze study, the broad fill reflects directly into
    # both pupils. Keep its diffuse light and use the small eyelight for shine.
    gaze = frame.get('reduceGlare', False) and frame['height'] < .75
    if frame.get('rake'):
        softbox('Key', target, view*.1-right*2.2+up*.7, 167, .88, (1, .9, .8))
    else:
        softbox('Key', target, view*1.4-right*2.1+up*2.4, 275, 1.7, (1, .9, .8))
    if frame.get('wire') or frame.get('rake'):
        softbox('Fill', target, view*1.6+right*2+up*.6, 46, 2.4, (.69, .84, 1))
    else:
        softbox('Fill', target, view*1.6+right*2+up*.6, 68, 2.4, (.74, .87, 1), reflect=not gaze)
    softbox('Rim', target, -view*1.4+right*1.1+up*1.35, 245, 1.15, (.88, .95, 1))
    if not frame.get('orthographic') and frame['height'] < .75:
        # A low eyelight slips below the upper lid even at macro scale.
        softbox('Catchlight', target, view*1.4+right*(.38 if gaze else -.68)+up*.22, 6, .22, (1, .96, .91))
    softbox('Sweep light', target-view*2.3-right*.65-up*.45, view*.85, 24, 1.6, (.65, .82, 1))
    if frame.get('outdoor'):
        daylight(s, **frame.get('daylight', {}))
    if frame.get('seat'):
        bpy.ops.mesh.primitive_cube_add(size=1, location=(0, .04, frame['seat']/2))
        block = bpy.context.object
        block.dimensions = (.45, .46, frame['seat'])
        bpy.ops.object.transform_apply(scale=True)
        block.data.materials.append(material('Seat', (.08, .15, .20)))
        bevel = block.modifiers.new('Edges', 'BEVEL')
        bevel.width, bevel.segments = .018, 6
    for part in frame['meshes']:
        name = part['material']
        mat = material(name, part['rgb'], part['rough'], part['metal'], bool(part['colors']),
                       frame.get('wire', 0), frame.get('reduceGlare', False), maps=part.get('maps'), film=part.get('film'),
                       faded=min(part['colors'][3::4], default=1) < 1,
                       finish=part.get('finish'), opacity=part.get('opacity', 1))
        obj = mesh(name, np.array(part['positions']).reshape(-1, 3).tolist(),
                   np.array(part['indices']).reshape(-1, 3).tolist(), mat)
        if name == 'Human_skin' and frame.get('rake'):
            smooth_seams(obj.data, part)
        if name in ('Human_cornea', 'Human_tear') or (part.get('finish') == 'lens' and part.get('opacity', 1) < .3):
            obj.visible_shadow = False
        if part['colors']:
            paint = obj.data.color_attributes.new('Color', 'FLOAT_COLOR', 'POINT')
            paint.data.foreach_set('color', np.array(part['colors'], dtype=np.float32))
        if 'maps' in part:
            uv = np.array(part['maps']['uv'], dtype=np.float32).reshape(-1, 2)
            uv[:, 1] = 1-uv[:, 1]
            layer = obj.data.uv_layers.new()
            layer.uv.foreach_set('vector', uv[part['indices']].ravel())
    bpy.ops.render.render(write_still=True)


for path in sorted(folder.glob('*.json')):
    if select.search(path.stem):
        render(path)
