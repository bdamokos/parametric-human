"""Render one persistent Cycles scene per take from wardrobe-motion-capture.mjs.

PLATE_DEVICE=OPTIX blender -b --factory-startup --disable-autoexec --python-exit-code 1 \
    -P scripts/studio/wardrobe-motion-render.py -- <directory> [CBS|K] [first] [last]
"""
import json
import math
import os
from pathlib import Path
import runpy
import sys

import bpy
import numpy as np
from mathutils import Vector

args = sys.argv[sys.argv.index('--') + 1:]
folder = Path(args[0]).resolve()
selection = args[1] if len(args) > 1 else 'CBS'
first = int(args[2]) if len(args) > 2 else 0
last = int(args[3]) if len(args) > 3 else 999
script = Path(__file__).parent
# Share the material constructors and the lookbook's actual lighting rig.
argv = sys.argv
try:
    sys.argv = ['blender', '--', str(folder), '(?!)']
    studio = runpy.run_path(str(script / 'wardrobe-render.py'))['studio']
finally:
    sys.argv = argv
runpy.run_path(str(script / 'wardrobe-worn-light.py'))
if studio.device == 'CPU':
    raise ValueError('Set PLATE_DEVICE to an available Cycles GPU backend')
print('Enabled devices', [d.name for d in studio.prefs.devices if d.use], flush=True)


def chair(height):
    oak = studio.material('Walnut', (.151, .058, .026), .32)
    trim = studio.material('Brass', (.52, .307, .125), .32, .85)
    hide = studio.material('Saddle', (.32, .135, .062), .53)

    def finish(obj, material, radius):
        obj.data.materials.append(material)
        bevel = obj.modifiers.new('Roundover', 'BEVEL')
        bevel.width, bevel.segments = radius, 6
        obj.modifiers.new('Normals', 'WEIGHTED_NORMAL')

    def slab(z, width, depth, thickness, radius, mat):
        bpy.ops.mesh.primitive_cube_add(size=1, location=(0, .35, z))
        obj = bpy.context.object
        obj.dimensions = (width, depth, thickness)
        bpy.ops.object.transform_apply(scale=True)
        finish(obj, mat, radius)

    slab(height - .029, .48, .408, .058, .021, hide)
    slab(height - .064, .476, .405, .016, .006, oak)
    slab(height - .081, .431, .36, .024, .009, oak)

    def strut(a, b, low, high, material):
        axis = b - a
        bpy.ops.mesh.primitive_cone_add(vertices=32, radius1=low, radius2=high,
                                       depth=axis.length, location=(a + b) / 2)
        obj = bpy.context.object
        obj.rotation_euler = axis.to_track_quat('Z', 'Y').to_euler()
        finish(obj, material, .0018)

    for side in (-1, 1):
        for end in (-1, 1):
            a = Vector((side * .215, .35 + end * .189, .0016))
            b = Vector((side * .178, .35 + end * .147, height - .077))
            foot = a.lerp(b, .095)
            strut(a, foot, .011, .012, trim)
            strut(foot, b, .012, .023, oak)
        strut(Vector((side * .20, .526, height - .07)),
              Vector((side * .20, .589, height + .375)), .016, .013, oak)

    # A bent, laminated back rail, slightly raked and wider at the shoulders.
    verts, faces = [], []
    for i in range(41):
        u = i / 20 - 1
        for d, z in ((0, 0), (1, 0), (1, 1), (0, 1)):
            verts.append((u * (.238 + .008 * z), .614 - .066 * u**2 + .021 * d + .022 * z,
                          height + .267 + .143 * z - .012 * u**2))
        if i:
            for j in range(4):
                a, b = 4 * (i - 1) + j, 4 * (i - 1) + (j + 1) % 4
                faces.append((a, b, b + 4, a + 4))
    faces.extend([(3, 2, 1, 0), (160, 161, 162, 163)])
    data = bpy.data.meshes.new('Back rail')
    data.from_pydata(verts, [], faces)
    finish(studio.add(data), oak, .008)


def setup(take):
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.orphans_purge(do_recursive=True)
    s = bpy.context.scene
    s.world = bpy.data.worlds.new('Studio')
    s.camera = studio.add(bpy.data.cameras.new('Studio'))
    s.render.engine = 'CYCLES'
    s.cycles.device = 'GPU'
    s.cycles.samples = int(os.getenv('PLATE_SAMPLES', '24'))
    s.cycles.max_bounces = 4
    s.cycles.transparent_max_bounces = 22
    s.cycles.diffuse_bounces = 2
    s.cycles.use_denoising = True
    s.cycles.denoiser = 'OPENIMAGEDENOISE'
    s.cycles.denoising_use_gpu = True
    s.cycles.use_adaptive_sampling = True
    s.cycles.adaptive_threshold = .035
    s.cycles.adaptive_min_samples = 4
    s.render.use_persistent_data = True
    s.render.image_settings.file_format = 'PNG'
    s.render.image_settings.color_mode = 'RGB'
    s.render.image_settings.compression = 12
    s.view_settings.view_transform = 'AgX'
    s.view_settings.look = 'AgX - Medium High Contrast'
    s.render.resolution_x = round(1920 * studio.scale)
    s.render.resolution_y = round(1080 * studio.scale)
    s.render.resolution_percentage = 100
    s.render.fps = take['fps']
    curve = [(5, 0)] + [(-1.3 - math.sin(t), 1 - math.cos(t))
                         for t in np.linspace(0, math.pi / 2, 48)] + [(-2.3, 8)]
    sweep = studio.mesh('Sweep', [(x, -d, z) for d, z in curve for x in (-8, 8)],
                        [(i, i + 2, i + 3, i + 1) for i in range(0, len(curve) * 2 - 2, 2)],
                        studio.material('Limestone', (.41, .399, .38), .95))
    if take['id'] == 'S':
        height = min(shot['clearance'] for shot in take['shots'] if shot['clearance'] is not None)
        chair(height)
    return s, sweep


def dress(part, points):
    name = part['material']
    mat = studio.material(name, part['rgb'], part['rough'], part['metal'], bool(part['colors']),
                          maps=part.get('maps'), faded=min(part['colors'][3::4], default=1) < 1)
    faces = np.array(part['indices']).reshape(-1, 3)
    obj = studio.mesh(name, points.tolist(), faces.tolist(), mat)
    if name in ('Human_cornea', 'Human_tear'):
        obj.visible_shadow = False
    if part['colors']:
        paint = obj.data.color_attributes.new('Color', 'FLOAT_COLOR', 'POINT')
        paint.data.foreach_set('color', np.array(part['colors'], dtype=np.float32))
    if 'maps' in part:
        uv = np.array(part['maps']['uv'], dtype=np.float32).reshape(-1, 2)
        uv[:, 1] = 1 - uv[:, 1]
        layer = obj.data.uv_layers.new(name='UVMap')
        layer.uv.foreach_set('vector', uv[faces].ravel())
    return obj.data


def positions(take):
    size = sum(mesh['count'] for mesh in take['meshes'])
    # Undo the spatial and temporal differences in the portable stream.
    with (folder / (take['id'] + '.delta')).open('rb') as src:
        p = np.zeros((size, 3), dtype=np.int32)
        v = np.zeros_like(p)
        for shot in take['shots']:
            planes = np.fromfile(src, 'u1', count=size * 12).reshape(4, 3, size)
            change = planes.transpose(2, 1, 0).copy().view('<i4').reshape(size, 3)
            v += np.cumsum(change, axis=0, dtype=np.int32)
            p += v
            yield p.astype(np.float32) * .000004


def render(take):
    s, sweep = setup(take)
    objects = []
    for shot, frame in zip(take['shots'], positions(take), strict=True):
        if not first <= shot['frame'] <= last:
            continue
        camera = s.camera
        az, el = map(math.radians, [shot['az'], shot['el']])
        sweep.rotation_euler.z = az
        x, y, z = shot['centre']
        target = Vector((x, -z, y))
        camera.data.lens = 60 if shot['height'] > 1 else 85
        distance = camera.data.lens * shot['height'] * 16 / (36 * 9)
        camera.location = target + distance * Vector((math.sin(az) * math.cos(el),
                                                       -math.cos(az) * math.cos(el), math.sin(el)))
        studio.aim(camera, target)
        start = 0
        for i, part in enumerate(take['meshes']):
            points = frame[start:start + part['count']]
            start += part['count']
            if i == len(objects):
                objects.append(dress(part, points))
            else:
                objects[i].vertices.foreach_set('co', points.ravel())
                objects[i].update()
        s.render.filepath = str(folder / f"{take['id']}{shot['frame']:03d}.png")
        bpy.ops.render.render(write_still=True)


for key in selection:
    render(json.loads((folder / (key + '.json')).read_bytes()))
