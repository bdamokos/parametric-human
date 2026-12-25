"""Cut, sew, hang and pack the shirt for one adult base:

python blender/clothes/build.py --bases build --family female --out build/clothes

Needs Node and Python with numpy, scipy, matplotlib and warp-lang, not Blender.
"""
import argparse
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.append(str(HERE.parent/'human'))
import clothes
from figure import Figure
from hang import hang
from measures import measure
from pack import pack
from shirt import draft

SPACING = .010         # between the points of the cloth, in metres


def build(base, family):
    with tempfile.TemporaryDirectory() as folder:
        subprocess.run(['node', HERE/'poses.mjs', base, family, folder], check=True)
        figure = Figure(folder)
    measures = measure(figure)
    garment = draft(measures, SPACING, 1 if family == 'male' else -1)
    arrays = pack(figure, garment, hang(figure, garment, measures))
    # By these points the body is recognised when the shirt joins its base.
    skin = clothes.skin(*clothes.read(base))
    return dict(arrays, skin=clothes.sample(skin, arrays['position']).astype('<f4'))


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--bases', type=Path, required=True, help='folder with female_base.glb and male_base.glb')
    parser.add_argument('--family', choices=('female', 'male'), required=True)
    parser.add_argument('--out', type=Path, required=True)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    path = args.out/f'shirt_{args.family}.npz'
    arrays = build(args.bases/f'{args.family}_base.glb', args.family)
    np.savez_compressed(path, **arrays)
    print(f"{path}: {len(arrays['position'])} points, {len(arrays['index'])} triangles, {path.stat().st_size/1e6:.2f} MB")


if __name__ == '__main__':
    main()
