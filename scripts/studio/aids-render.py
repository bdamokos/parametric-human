"""Three people with their mobility aids in one real place, from aids-capture.mjs.

blender -b --factory-startup --python-exit-code 1 --python scripts/studio/aids-render.py -- <scene> <out.png> [options]

`--place` takes a panorama file or a name from photo.py, `--turn` what lies
behind the people, in degrees from the left edge of the panorama. `--view` is
azimuth, elevation, distance, lens in mm and the point to look at. Set
PLATE_DEVICE to OPTIX, METAL or ONEAPI to render on a graphics processor.
"""
import argparse
import json
import math
import sys
from pathlib import Path

import bpy
from mathutils import Matrix, Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
import film
import photo

args = argparse.ArgumentParser(prog='aids-render.py')
args.add_argument('scene', type=Path)
args.add_argument('out', type=Path)
args.add_argument('--place', default='city')
args.add_argument('--turn', type=float)
args.add_argument('--view', type=lambda s: [float(x) for x in s.split(',')], default=[-8, 3, 5.7, 50, .1, .8, -.1])
args.add_argument('--size', type=lambda s: [int(x) for x in s.split('x')], default=[1800, 1200])
args.add_argument('--samples', type=int, default=200)
args.add_argument('--level', default='still')
args.add_argument('--hang', default='', help='who gets clothes that fall as cloth, such as rims,frame; the others keep the folds they came with')
args.add_argument('--brighter', type=float, default=.4, help='stops above the light meter')
args.add_argument('--aperture', type=float, default=4)
args.add_argument('--crop', type=lambda s: [float(x) for x in s.split(',')], help='left, bottom, right, top of a detail, as shares of the picture')
args.add_argument('--move', action='append', default=[], help='id=x,z,yaw instead of the place in places.json')
args = args.parse_args(sys.argv[sys.argv.index('--')+1:])


def up(p):
    """From +Y up to +Z up."""
    return Vector((p[0], -p[2], p[1]))


bpy.ops.wm.read_factory_settings(use_empty=True)
settled = film.levels[args.level]['hang']
scene, shot = bpy.context.scene, bpy.context.scene.render
film.settings(scene, args.level, args.samples)
shot.resolution_x, shot.resolution_y = args.size
shot.resolution_percentage = 100
# Large pictures in tiles, which takes less memory.
scene.cycles.tile_size = 1024
if args.crop:
    shot.use_border = shot.use_crop_to_border = True
    shot.border_min_x, shot.border_min_y, shot.border_max_x, shot.border_max_y = args.crop

azimuth, elevation, distance, lens, *point = args.view
azimuth, elevation, target = math.radians(azimuth), math.radians(elevation), up(point)
eye = target+distance*Vector((math.sin(azimuth)*math.cos(elevation), -math.cos(azimuth)*math.cos(elevation), math.sin(elevation)))
camera = bpy.data.objects.new('Camera', bpy.data.cameras.new('Camera'))
scene.collection.objects.link(camera)
camera.matrix_world = Matrix.Translation(eye) @ (target-eye).to_track_quat('-Z', 'Y').to_matrix().to_4x4()
camera.data.lens, camera.data.sensor_width, scene.camera = lens, 36, camera
photo.soften(scene)
camera.data.dof.aperture_fstop = args.aperture
photo.bright += args.brighter
photo.surround(scene, photo.visit(args.place, args.turn), target)

places = json.loads((args.scene/'places.json').read_text())
for text in args.move:
    name, values = text.split('=')
    x, z, yaw = map(float, values.split(','))
    places[name].update(at=[x, z], yaw=yaw)
for name, spot in places.items():
    start, end = (up((spot[key][0], 0, spot[key][1])) for key in ('from', 'at'))
    # With a yaw of 0 they face the camera.
    place = Matrix.Translation(end) @ Matrix.Rotation(math.radians(spot['yaw']), 4, 'Z') @ Matrix.Translation(-start)
    film.levels[args.level]['hang'] = settled if name in args.hang.split(',') else 0
    film.load_figure(film.Folder(args.scene/name), 0, args.level, camera, 36/lens*distance/args.size[0], place=place)
    print(name, 'stands', flush=True)

out, stored = args.out.resolve(), shot.image_settings
linear = out.with_suffix('.exr')
stored.file_format, stored.color_depth = 'OPEN_EXR', '16'
shot.filepath = str(linear)
bpy.ops.render.render(write_still=True)
light = photo.read(linear)
linear.unlink()
stored.file_format, stored.color_mode, stored.color_depth = 'PNG', 'RGB', '8'
photo.develop(scene, light, out)
print('Saved', out.name, flush=True)
