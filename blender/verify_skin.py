"""Check the skin masks independently against the installed MPFB rig.

blender --background --python-exit-code 1 --python blender/verify_skin.py -- "$MPFB_ASSETS_DIR"
"""
import json
import sys
from pathlib import Path

import bpy
import numpy as np

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from human import lips, mesh, proportions, shapes, skin
from human.source import Source


def allowed_weight(source):
    """Use joint influences, independent of the baker's landmark planes."""
    weight = np.zeros(len(source.rest))
    prefixes = ('neck_', 'hand_', 'thumb_', 'index_', 'middle_', 'ring_', 'pinky_')
    for name, pairs in source.weights.items():
        if pairs and (name == 'head' or name.startswith(prefixes)):
            ids, values = np.array(pairs).T
            weight[ids.astype(int)] += values
    return weight


def verify(family, variant, assets):
    source = Source(variant)
    if 'proportions' in variant:
        proportions.apply(source, variant['proportions'])
    rest = shapes.Neutral(source)(source.rest)
    body = mesh.create('LOD0_body', rest[source.body], source.faces)
    uv, vertices = skin._copy_uv(source, body.data)
    regions = skin._regions(source, lips.Chart(source, rest))[vertices]
    weights = allowed_weight(source)[vertices]
    if np.any((regions[:, 0] > 0) & (weights < .25)):
        raise AssertionError('The source mask extends outside the neck, head and hands')

    # Check the final colours, too. Island overlap or excessive edge padding
    # could transfer sampled colour to an area excluded by the source mask.
    atlas = skin._raster(body.data, uv, regions, 2048)
    shadow = atlas[:, :, 6]
    if shadow.max() < .18 or np.any(shadow[atlas[:, :, 2] == 0] > 1e-5):
        raise AssertionError('The ear recesses lost occlusion or it crossed the rim')
    protected = skin._raster(body.data, uv, (weights[:, None] == 0).astype(np.float32), 2048)
    detail = skin._detail(assets, 'middleage_caucasian_'+family, atlas)
    if not np.any(protected) or np.any(detail[protected[:, :, 0] > 0]):
        raise AssertionError('Sampled detail crossed a UV boundary into the procedural region')
    for i, label in enumerate(('lips', 'ears', 'hands'), 1):
        pigment = detail[atlas[:, :, i] > .8, :3]
        if not len(pigment) or not np.isfinite(pigment).all() or np.ptp(pigment) < .02:
            raise AssertionError('Missing skin detail on the '+label)

    low, _ = mesh.reduce(body, 'LOD1_body', {}, mesh.triangles(body)//2)
    for obj in (body, low):
        coords = np.empty((len(obj.data.loops), 2), np.float32)
        obj.data.uv_layers.active.uv.foreach_get('vector', coords.ravel())
        if not np.isfinite(coords).all() or np.any(np.ptp(coords, axis=0) < .8):
            raise AssertionError('Missing or collapsed UVs on '+obj.name)
        bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.objects.remove(source.object, do_unlink=True)
    print(f'{family}: checked both UV layers and {np.count_nonzero(protected)} procedural texels', flush=True)


if __name__ == '__main__':
    folder = Path(sys.argv[sys.argv.index('--')+1])
    contract = json.loads((HERE.parent/'contract.json').read_text())
    for name, family in contract['families'].items():
        if family['status'] == 'core':
            verify(name, family['variants'][family['defaultVariant']], folder)
