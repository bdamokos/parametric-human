"""Build parametric human bases. Run inside Blender with MPFB enabled:

blender --background --python-exit-code 1 --python blender/build_base.py -- --out build --family female
"""
import argparse
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
from functools import partial
from pathlib import Path
from types import SimpleNamespace

import bpy
import numpy as np

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from human import brows, clothes, export, eyes, features, finer, frown, hands, lids, lips, mesh, nostrils, oral, proportions, relief, rig, shapes, skin, smile, toes, whole
from human.source import Source, smooth, to_gltf

CONTRACT = json.loads((HERE.parent/'contract.json').read_text())
ASSET = CONTRACT['asset']
SKIN = (.55, .34, .25)


def load_extension(path):
    spec = importlib.util.spec_from_file_location('human_extension_'+path.stem, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def reset():
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.orphans_purge(do_recursive=True)


def landmarks(ctx):
    """Attachment points on the skin, with their shift under each identity target."""
    points = {}
    for side, sign in (('l', 1), ('r', -1)):
        ear = ctx.source.groups['ears']
        ear = ear[ctx.source.rest[ear, 0]*sign > 0]
        lobe = ear[np.argsort(ctx.source.rest[ear, 2])[:6]]
        shifts = {name: delta[lobe].mean(axis=0) for name, delta in ctx.identity.items()}
        points['ear_'+side] = dict(position=to_gltf(ctx.rest[lobe].mean(axis=0)),
                                   offsets={name: to_gltf(d) for name, d in shifts.items() if abs(d).max() > 1e-6})
    return points


def build(family_id, variant_id, out, extensions=(), *, assets=None, quality='low', patches=(), rounding='finer'):
    reset()
    family = CONTRACT['families'][family_id]
    variant = family['variants'][variant_id]
    # The bases are unclothed, so they are adults. MakeHuman puts age 25 at 0.5.
    if family['stage'] != 'adult' or variant['macro']['age'] < .5:
        raise ValueError(f'{family_id}/{variant_id} does not describe an adult')
    source = Source(variant)
    # MakeHuman sliders that give the family a face of its own.
    source.rest = source.rest+source.mix(variant.get('features', {}))
    if 'proportions' in variant:
        proportions.apply(source, variant['proportions'])
    ctx = SimpleNamespace(source=source, family=family_id, variant=variant_id)

    def hook(name, *args):
        for extension in extensions:
            if hasattr(extension, name):
                getattr(extension, name)(ctx, *args)

    # 1. Shapes, all as offsets over the same vertices. Extensions may edit them.
    ctx.neutral = shapes.Neutral(source)
    ctx.rest = ctx.neutral(source.rest)
    ctx.identity = {k: ctx.neutral(v) for k, v in shapes.identity_targets(source, family['identity']).items()}
    ctx.expression = {k: ctx.neutral(v) for k, v in shapes.expression_targets(
        source, [name for name in CONTRACT['targets']['expression'] if name not in (*lips.TARGETS, 'expr_laugh')]).items()}
    relief.apply(source, ctx.rest, ctx.identity)
    hands.sculpt(source, ctx.rest)
    toes.part(source, ctx.rest)
    oral.prepare(ctx)
    ctx.signed = list(CONTRACT['targets']['signed'])
    hook('shape')
    hook('targets')

    # 2. Eyes and skeleton. An eyeball moves rigidly with the middle of its socket.
    ctx.rest, shifted, ctx.eyes = lids.seat(source, ctx.rest, {**ctx.identity, **ctx.expression}, family_id)
    ctx.identity = {name: shifted[name] for name in ctx.identity}
    ctx.expression = {name: shifted[name] for name in ctx.expression}
    brows.expressions(source, ctx.rest, ctx.eyes, ctx.expression)
    frown.draw(source, ctx.rest, ctx.eyes, ctx.expression)
    smile.lift(ctx.source, ctx.rest, ctx.eyes, ctx.lips, ctx.expression, oral.behind(ctx))
    # From here on `source` is the plain body for joints and weights, and `ctx.source` the one that is drawn.
    finer.refine(ctx, patches)
    if 'nose' in patches:
        tubes = nostrils.hollow(ctx.source, ctx.rest)
    turns = whole.draw(ctx.source, ctx.rest, smile.start(ctx.rest, ctx.lowered, ctx.expression), ctx.eyes, ctx.lips, ctx.expression, oral.bite(ctx), partial(oral.carry, ctx), ctx.oral.scale, patches=patches, rounding=rounding)
    if 'nose' in patches:
        nostrils.hold(ctx.source, tubes, {**ctx.identity, **ctx.expression})
    joints = rig.joints(source, ctx.rest, ctx.eyes)
    eye_shift = {name: {s: delta[source.groups[f'helper-{s}-eye']].mean(axis=0) for s in 'lr'} for name, delta in ctx.identity.items()}
    anchors = hands.anchors(source, ctx.rest, joints)
    anchors.update({name: (joint['skin'], np.full(len(joint['skin']), 1/len(joint['skin']))) for name, joint in joints.items() if 'skin' in joint})
    joint_shift = {name: rig.offsets(source, delta, eye_shift[name], anchors) for name, delta in ctx.identity.items()}
    chain, chain_shift = oral.joints(ctx)
    joints.update(chain)
    for name, shift in chain_shift.items():
        joint_shift[name].update(shift)
    hook('rig', joints, joint_shift)
    ctx.armature = rig.armature(joints)

    # 3. Meshes at both levels of detail.
    surface = mesh.material(ASSET['materials']['skin'], SKIN, .55)
    white = mesh.material(ASSET['materials']['eyes'], (1, 1, 1), .25, vertex_color=True)
    offsets = {name: delta[ctx.source.body] for name, delta in {**ctx.identity, **ctx.expression}.items()}
    body = mesh.create('LOD0_body', ctx.rest[ctx.source.body], ctx.source.faces)
    body.data.materials.append(surface)
    appearance = skin.apply(ctx.source, body, surface, assets, quality, ctx.lips)
    if quality != 'low':
        appearance['assetIds'].extend(['bluegreen', *features.asset_ids(ctx)])
    chart = ctx.lips.plane(len(ctx.rest))[ctx.source.body]
    names, weights = rig.weights(source, ctx.rest, joints)
    rig.skin(body, names, finer.over(ctx.source, weights, True))
    hook('body_mesh', body, offsets)
    chart, offsets = mesh.lengthen(body, chart, lips.AWAY), {name: mesh.lengthen(body, offset) for name, offset in offsets.items()}
    lips.write(body, chart)
    body.data.uv_layers.active = body.data.uv_layers['UVMap']
    balls = [eyes.build(ctx.eyes, 'LOD0_eyes', 32), eyes.build(ctx.eyes, 'LOD1_eyes', 16)]
    if quality != 'low':
        eyes.texture(balls, ctx.eyes, white, assets)
    # The light body gets what the other light surfaces leave. It is made without the finer patches.
    mouth = oral.build(ctx, quality)
    light, moves = mesh.plain(body, ctx.source, {**offsets, 'chart': chart})
    if light is not body:
        hook('body_mesh', light, moves)
        moves = {name: mesh.lengthen(light, rows, lips.AWAY if name == 'chart' else (0., 0., 0.)) for name, rows in moves.items()}
    low, low_offsets = mesh.reduce(light, 'LOD1_body', moves, ASSET['lod1MaxTriangles']-sum(map(mesh.triangles, [balls[1], *(part for part in mouth if part.name.startswith('LOD1'))]))-40)
    if light is not body:
        bpy.data.objects.remove(light, do_unlink=True)
    flat = low_offsets.pop('chart')
    # Beside the corners of the mouth a smile would fold large triangles.
    corners = smooth(.09, .05, np.linalg.norm(np.abs(flat)-[.25, 0, 0], axis=1))*smooth(1, 1.03, 4*np.hypot(*flat[:, :2].T))
    mesh.relax(low, {name: low_offsets[name] for name in ctx.expression if 'smile' in name or 'laugh' in name}, corners)
    lips.write(low, flat)
    mesh.add_keys(body, offsets)
    mesh.add_keys(low, low_offsets)
    for ball in balls:
        ball.data.materials.append(white)
        right = mesh.coordinates(ball.data.vertices)[:, [0]] < 0
        moves = {name: np.where(right, shift['r'], shift['l']) for name, shift in eye_shift.items()}
        mesh.add_keys(ball, {name: move for name, move in moves.items() if abs(move).max() > 1e-6})
    ctx.objects = [body, balls[0], low, balls[1]]
    for obj in ctx.objects:
        mesh.bind(obj, ctx.armature)
    if quality != 'low':
        ctx.objects.extend(features.build(ctx, assets, quality))
    ctx.objects.extend(mouth)
    hook('surfaces')

    # 4. Metadata and export.
    top = lambda xyz: xyz[source.body, 2].max()
    meta = dict(
        schema=CONTRACT['schema'], kind='body', family=family_id, variant=variant_id, stage=family['stage'],
        appearance=appearance,
        nativeHeight=source.height,
        targets=dict(identity=list(ctx.identity), signed=[n for n in ctx.signed if n in ctx.identity], expression=list(ctx.expression), pose=[]),
        jointOffsets={name: {bone: to_gltf(d) for bone, d in shift.items() if abs(d).max() > 1e-6} for name, shift in joint_shift.items()},
        statureOffsets={name: round(float(top(ctx.rest+d)-top(ctx.rest)), 6) for name, d in ctx.identity.items()},
        eyes=dict(radius=round(float(ctx.eyes['l'][1]), 7), irisAngle=lids.IRIS, cornea=round(lids.CORNEA*lids.RADIUS, 7), **{s: to_gltf(ctx.eyes[s][0]) for s in 'lr'}),
        landmarks=landmarks(ctx),
        mouth={**oral.metadata(ctx), **({'rounded': True} if 'lips' in patches else {})},
        sockets=dict(head=export.socket(ctx.armature, 'head')))
    hook('metadata', meta)
    with tempfile.TemporaryDirectory(dir=out) as folder:
        path = Path(folder)/variant['file']
        export.write(path, [ctx.armature, *ctx.objects], ASSET['userDataKey'], meta, export.Turns(body.name, mesh.coordinates(body.data.vertices).astype(float), lips.flat(chart), turns))
        clothes.add(path, ASSET)
        # The shapes that a pose drives are worked out on the finished figure, by the runtime.
        subprocess.run(['node', str(HERE/'shoulder/raised.mjs'), str(path)], check=True)
        path.replace(out/path.name)
    print('Built', variant['file'], (out/variant['file']).stat().st_size//1024, 'KiB,',
          ', '.join(f'{o.name} {mesh.triangles(o)} triangles' for o in ctx.objects), flush=True)


def main():
    families = CONTRACT['families']
    parser = argparse.ArgumentParser(description='Build parametric human bases')
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--quality', choices=['low', 'standard', 'studio'], default='standard')
    parser.add_argument('--assets-dir', type=Path, default=os.environ.get('MPFB_ASSETS_DIR'),
                        help='Root of the MakeHuman system assets pack')
    parser.add_argument('--family', choices=[*families, 'core'], default='core', help='core builds every family with status core')
    parser.add_argument('--variant', help="defaults to the family's default variant")
    parser.add_argument('--stature', type=float, help='choose a variant by its native height in metres')
    parser.add_argument('--finer', default='all', help='parts of the face with more points: '+', '.join(finer.PATCHES)+', all or none')
    parser.add_argument('--rounding', choices=['finer', 'source'], default='finer', help='whose lips oo and o have: drawn for the finer lips, or those of MakeHuman')
    parser.add_argument('--extension', type=Path, action='append', default=[], help='Python file with builder hooks')
    args = parser.parse_args(sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else [])
    if args.family == 'core' and (args.variant or args.stature):
        parser.error('--variant and --stature need a single --family')
    if args.quality != 'low' and (not args.assets_dir or not (args.assets_dir/'skins').is_dir()):
        parser.error('Pass --assets-dir or set MPFB_ASSETS_DIR to the system assets folder, or use --quality low')
    args.out.mkdir(parents=True, exist_ok=True)
    extensions = [load_extension(path.resolve()) for path in args.extension]
    for name in [k for k, f in families.items() if f['status'] == 'core'] if args.family == 'core' else [args.family]:
        variants = families[name]['variants']
        variant = args.variant or families[name]['defaultVariant']
        if args.stature:
            variant = next((k for k, v in variants.items() if abs(v['nativeHeight']-args.stature) < .005), None)
        if variant not in variants:
            parser.error(f'{name} has the variants ' + ', '.join(f"{k} ({v['nativeHeight']} m)" for k, v in variants.items()))
        build(name, variant, args.out.resolve(), extensions, assets=args.assets_dir, quality=args.quality, patches=finer.chosen(args.finer), rounding=args.rounding)


if __name__ == '__main__':
    main()
