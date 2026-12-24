"""Build the wheelchair, the power chair and the scooters:

blender --background --factory-startup --python-exit-code 1 --python blender/build_aids.py -- --out build/aids
"""
import argparse
import sys
from pathlib import Path

import bpy

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from aids import MODELS, draw, export


def triangles():
    return sum(len(f.vertices)-2 for o in bpy.data.objects if o.type == 'MESH' for f in o.data.polygons)


def build(name, out):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    export.nodes(name, draw(name))
    path = out/f'{name}.glb'
    export.write(path)
    print('Built', path.name, path.stat().st_size//1024, 'KiB,', triangles(), 'triangles', flush=True)


def main():
    parser = argparse.ArgumentParser(description='Build models of aids that people sit in')
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--aid', choices=MODELS, action='append', help='may be repeated; all of them by default')
    args = parser.parse_args(sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else [])
    args.out.mkdir(parents=True, exist_ok=True)
    for name in args.aid or MODELS:
        build(name, args.out.resolve())


if __name__ == '__main__':
    main()
