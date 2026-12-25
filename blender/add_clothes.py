"""Add the clothes in blender/clothes to finished bases, in place. Needs numpy, not Blender.

python blender/add_clothes.py build/female_base.glb build/male_base.glb
"""
import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))

from human import clothes

ASSET = json.loads((ROOT.parent/'contract.json').read_text(encoding='utf-8'))['asset']

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description='Add the sewn clothes to finished bases')
    parser.add_argument('bases', type=Path, nargs='+')
    for base in parser.parse_args().bases:
        print(base.name, 'wears', ', '.join(clothes.add(base, ASSET)) or 'nothing')
