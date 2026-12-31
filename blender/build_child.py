"""Build the dressed figures of children and teenagers. Run inside Blender with MPFB enabled:

blender --background --python-exit-code 1 --python blender/build_child.py -- --out build --age 7
"""
import argparse
import json
import os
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
from human import brows, export, eyes, features, finer, forearm, frown, hands, lids, lips, mesh, oral, rig, shapes, skin, smile, whole
from human.child import face, skeleton
from human.child.outfits import SLOTS, Tailor, chest_depth
from human.child.source import ChildSource
from human.source import smooth, to_gltf

CONTRACT = json.loads((HERE.parent/'contract.json').read_text())
SURVEY = HERE.parent/'src/children/survey-data.mjs'
SKIN = (.55, .34, .25)
AGES = ('2', '4', '7', '10', '13')
TEEN_KEYS = ('15_female', '15_male', '17_female', '17_male')
GROUPS = {'all': AGES, 'teens': TEEN_KEYS, 'all-ages': (*AGES, *TEEN_KEYS)}
# How male the head and hands are. Those of children are the mean of both sexes.
GENDER = {'15_female': .12, '15_male': .88, '17_female': .05, '17_male': .95}
LOOK = {'gender': .5, 'origin': {'caucasian': .34, 'asian': .33, 'african': .33}}
CLOTH = {'top': (.24, .36, .46), 'bottom': (.11, .13, .17), 'feet': (.62, .60, .56), 'sole': (.75, .74, .70), 'trim': (.20, .31, .40)}


def survey(age):
    """Mean of every dimension at one age, in metres."""
    text = SURVEY.read_text()
    data = json.loads(text[text.index('{'):].strip().rstrip(';'))
    return {name: mean for name, (mean, _) in data['dimensions'][age].items()}


def reset():
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.orphans_purge(do_recursive=True)


def head_weights(source, rest, joints):
    """Weights of the head, neck and hands: (names, matrix)."""
    names = [name for name in joints if not name.startswith('eye_')]
    column = {name: i for i, name in enumerate(names)}
    full = np.zeros((len(rest), len(names)))
    for name, pairs in source.weights.items():
        if pairs:
            ids, values = np.array(pairs).T
            full[ids.astype(int), column[name]] = values
    w = full[source.body]
    w /= w.sum(axis=1, keepdims=True).clip(1e-9)
    hands.weights(source, rest, w, column)
    for side in 'lr':
        forearm.weights(w, rest[source.body], joints, column, side)
    w = np.maximum(w-np.partition(w, -5, axis=1)[:, [-5]], 0)
    w[w < 1e-4] = 0
    return names, w/w.sum(axis=1, keepdims=True)


def dress(ctx, outfit, slots):
    """One outfit as a single mesh with a material for each slot."""
    work = 1/ctx.source.shrink
    made = ctx.tailor.make(outfit)
    obj = mesh.create('LOD0_outfit_'+outfit, made['points']*work, [list(dict.fromkeys(q)) for q in made['quads'].tolist()])
    used = [slot for slot in SLOTS if (made['slots'] == slot).any()]
    for slot in used:
        obj.data.materials.append(slots[slot])
    obj.data.polygons.foreach_set('material_index', np.array([used.index(s) for s in made['slots']]))
    obj.data.uv_layers.new(name='UVMap').uv.foreach_set(
        'vector', np.concatenate([uv[:len(set(q))] for uv, q in zip(made['uv'], made['quads'].tolist())]).astype(np.float32).ravel())
    rig.skin(obj, made['names'], made['weights'])
    return obj, {'seated': made['seated']*work}


def shrink(ctx, factor):
    """From the working size to the size of the child."""
    seen = set()
    for obj in ctx.objects:
        if obj.data.name in seen:
            continue
        seen.add(obj.data.name)
        blocks = [obj.data.vertices, *(k.data for k in (obj.data.shape_keys.key_blocks if obj.data.shape_keys else []))]
        for block in blocks:
            block.foreach_set('co', (mesh.coordinates(block)*factor).ravel())
        obj.data.update()
    bpy.context.view_layer.objects.active = ctx.armature
    bpy.ops.object.mode_set(mode='EDIT')
    for bone in ctx.armature.data.edit_bones:
        roll = bone.roll
        bone.head, bone.tail = bone.head*factor, bone.tail*factor
        bone.roll = roll
    bpy.ops.object.mode_set(mode='OBJECT')


FACE_DROP = .062   # from the eye to the corner of the mouth of the adult bases
CALM_LIDS = .09    # share of a blink in the open eye
LIP_RED = .55, .9, 1  # of an adult's, at 2, 13 and 18 years
# A small round face needs less of an adult's smile, or its cheeks bulge beside
# the mouth. Shares at 2, 13 and 18 years.
SMILE = .4, .75, 1
# The jaw targets are made for an adult. On the short jaw of a child they would turn it
# up to 47 degrees and push the chin into the collar. These shares, at 2, 13 and
# 18 years, keep it at the 30 degrees of an adult.
JAW = .64, .84, 1
SMILES = {(module, name): getattr(module, name) for module, names in (
    (lips, ('LEAN', 'THIN', 'FLAT')), (smile, ('ROUND', 'APPLE', 'DENT', 'DIMPLE', 'NOOK', 'PRESS', 'TAUT'))) for name in names}


def soften(age):
    """Fit the amounts of the smile to a face of this age."""
    skin.SOCKETS = skin.sockets(age)
    share = float(np.interp(age, (2, 13, 18), SMILE))
    for (module, name), adult in SMILES.items():
        setattr(module, name, tuple(share*v for v in adult) if isinstance(adult, tuple) else share*adult)
    skin.LIPS = float(np.interp(age, (2, 13, 18), LIP_RED))
    smile.START = .45
    # The mouth of a child rests on the shape of the source, whose line has no wave.
    lips.WAVE = 0


def scaled(value, factor):
    """Metadata lengths at the final size."""
    if isinstance(value, dict):
        return {k: scaled(v, factor) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [scaled(v, factor) for v in value]
    return round(value*factor, 7) if isinstance(value, float) else value


def build(key, out, *, assets, quality, outfits, patches=()):
    reset()
    d = survey(key)
    years, _, sex = key.partition('_')
    age, sex = float(years), sex or None
    teen = age if sex else None
    body, heights = skeleton.body(d, teen, sex)
    source = ChildSource(age, d, heights, {**LOOK, 'gender': GENDER.get(key, LOOK['gender'])}, sex)
    work = 1/source.shrink
    family = 'child_'+key
    face.register(family, age, source.shrink, sex)
    soften(age)
    ctx = SimpleNamespace(source=source, family=family, variant='standard', identity={}, signed=[], brow='eyebrow012' if sex == 'male' else 'eyebrow010')
    joints = {name: {**j, 'head': j['head']*work, 'tail': j['tail']*work} for name, j in body.items()}
    source.place(joints['head']['head'], heights['chin']*work, {s: joints['hand_'+s]['head'] for s in 'lr'})
    ctx.rest = source.rest
    ctx.expression = shapes.expression_targets(source, [n for n in CONTRACT['targets']['expression'] if n not in (*lips.TARGETS, 'expr_laugh')])
    for name in ('jaw_open', 'expr_jaw_drop'):
        ctx.expression[name] *= float(np.interp(age, (2, 13, 18), JAW))
    hands.sculpt(source, ctx.rest)
    oral.prepare(ctx)
    ctx.rest, ctx.expression, ctx.eyes = lids.seat(source, ctx.rest, ctx.expression, family)
    brows.expressions(source, ctx.rest, ctx.eyes, ctx.expression)
    # The folds of a smile and a frown are measured on an adult's longer face.
    drop = ctx.eyes['l'][0][2]-ctx.rest[ctx.lips.ring][np.argmax(ctx.rest[ctx.lips.ring, 0]), 2]
    frown.MM = smile.MM = .001*drop/FACE_DROP
    print('face scale', round(drop/FACE_DROP, 3))
    frown.draw(source, ctx.rest, ctx.eyes, ctx.expression)
    smile.lift(source, ctx.rest, ctx.eyes, ctx.lips, ctx.expression, oral.behind(ctx))
    face.spread(source, ctx.rest, ctx.lips, ctx.expression, smile.SHARE, float(np.interp(age, (2, 7, 16), (1, .8, 0))))
    # A level mouth looks sulky in a round face: children rest with the trace of a smile
    # that the smiles start from.
    ctx.rest = lids.rest(smile.start(ctx.rest, ctx.lowered, ctx.expression), ctx.expression, CALM_LIDS)
    print('lining moved back', round(lips.clear(ctx), 2), 'mm')
    turns = whole.draw(source, ctx.rest, ctx.rest, ctx.eyes, ctx.lips, ctx.expression, oral.bite(ctx), partial(oral.carry, ctx), ctx.oral.scale, source.shrink)
    finer.refine(ctx, patches)
    turns = {name: finer.over(ctx.source, turn) for name, turn in turns.items()}
    hands.joints(source, ctx.rest, joints)
    skeleton.helpers(joints)
    for side in 'lr':
        centre, radius = ctx.eyes[side]
        joints['eye_'+side] = dict(head=centre, tail=centre+[0, -radius, 0], roll=0, parent='head')
    joints.update(oral.joints(ctx)[0])
    ctx.armature = rig.armature(joints)

    materials = CONTRACT['asset']['materials']
    surface = mesh.material(materials['skin'], SKIN, .55)
    white = mesh.material(materials['eyes'], (1, 1, 1), .25, vertex_color=True)
    offsets = {name: delta[ctx.source.body] for name, delta in ctx.expression.items()}
    figure = mesh.create('LOD0_body', ctx.rest[ctx.source.body], ctx.source.faces)
    figure.data.materials.append(surface)
    appearance = dict(quality=quality, resolution=0, assetIds=[], albedoReference=1)
    if quality != 'low':
        appearance = skin.apply(ctx.source, figure, surface, assets, quality, ctx.lips)
        appearance['assetIds'].extend(['bluegreen', *features.asset_ids(ctx)])
    chart = ctx.lips.plane(len(ctx.rest))[ctx.source.body]
    lips.write(figure, chart)
    if quality != 'low':
        figure.data.uv_layers.active = figure.data.uv_layers['UVMap']
    names, weights = head_weights(source, ctx.rest, joints)
    rig.skin(figure, names, finer.over(ctx.source, weights, True))
    balls = [eyes.build(ctx.eyes, 'LOD0_eyes', 32), eyes.build(ctx.eyes, 'LOD1_eyes', 16)]
    if quality != 'low':
        eyes.texture(balls, ctx.eyes, white, assets)
    light, moves = mesh.plain(figure, ctx.source, {**offsets, 'chart': chart})
    low, low_offsets = mesh.reduce(light, 'LOD1_body', moves, 6500)
    if light is not figure:
        bpy.data.objects.remove(light, do_unlink=True)
    flat = low_offsets.pop('chart')
    corners = smooth(.09, .05, np.linalg.norm(np.abs(flat)-[.25, 0, 0], axis=1))*smooth(1, 1.03, 4*np.hypot(*flat[:, :2].T))
    mesh.relax(low, {name: low_offsets[name] for name in ctx.expression if 'smile' in name or 'laugh' in name}, corners)
    lips.write(low, flat)
    mesh.add_keys(figure, offsets)
    mesh.add_keys(low, low_offsets)
    for ball in balls:
        ball.data.materials.append(white)
    ctx.objects = [figure, balls[0], low, balls[1]]

    # Clothes, drawn at the real size of the child.
    ctx.tailor = Tailor(d, heights, body, ctx.rest[np.flatnonzero(source.head)]*source.shrink, sex)
    slots = {slot: mesh.material('Garment_'+slot, CLOTH[slot], .85 if slot != 'sole' else .6) for slot in SLOTS}
    for outfit in outfits:
        full, keys = dress(ctx, outfit, slots)
        light, light_keys = mesh.reduce(full, 'LOD1_outfit_'+outfit, keys, 5500)
        mesh.add_keys(full, keys)
        mesh.add_keys(light, light_keys)
        ctx.objects += [full, light]
    for obj in ctx.objects:
        mesh.bind(obj, ctx.armature)
    if quality != 'low':
        ctx.objects.extend(features.build(ctx, assets, quality))
        face.soften(ctx.objects, teen, sex)
    ctx.objects.extend(oral.build(ctx, quality))
    mouth = oral.metadata(ctx)
    shrink(ctx, source.shrink)

    real = lambda p: to_gltf(np.asarray(p)*source.shrink)
    lobes = {}
    for side, sign in (('l', 1), ('r', -1)):
        ear = source.groups['ears']
        ear = ear[source.rest[ear, 0]*sign > 0]
        lobes['ear_'+side] = dict(position=real(ctx.rest[ear[np.argsort(source.rest[ear, 2])[:6]]].mean(axis=0)), offsets={})
    turn = {name: [row[0], *(round(v*source.shrink, 7) for v in row[1:])] for name, row in mouth.pop('jaw').items()}
    tilt, above = mouth.pop('tilt'), mouth['tongue'].pop('above')
    mouth = {**scaled(mouth, source.shrink), 'tilt': tilt, 'jaw': turn}
    mouth['tongue']['above'] = above
    meta = dict(
        schema=CONTRACT['schema'], kind='child', family=family, variant='standard', stage='child', age=age, **({'sex': sex} if sex else {}),
        appearance=appearance, nativeHeight=round(float(ctx.rest[source.body][:, 2].max()*source.shrink)+skeleton.straightening(body), 5),
        targets=dict(identity=[], signed=[], expression=list(ctx.expression), pose=[]), jointOffsets={}, statureOffsets={},
        eyes=dict(radius=round(float(ctx.eyes['l'][1])*source.shrink, 7), irisAngle=lids.IRIS,
                  cornea=round(lids.CORNEA*lids.RADIUS*source.shrink, 7), **{s: real(ctx.eyes[s][0]) for s in 'lr'}),
        # A wall behind the shoulder blades touches the back here. Reach is measured from it.
        back=round(.004*d['stature']/1.2-chest_depth(d), 5),
        landmarks=lobes, mouth=mouth, outfits=list(outfits), survey=d,
        sockets=dict(head=export.socket(ctx.armature, 'head')))
    name = f'child_{key}.glb' if sex else f'child_{int(age):02d}.glb'
    with tempfile.TemporaryDirectory(dir=out) as folder:
        path = Path(folder)/name
        export.write(path, [ctx.armature, *ctx.objects], CONTRACT['asset']['userDataKey'], meta, export.Turns(figure.name, ctx.rest[ctx.source.body]*source.shrink, lips.flat(chart), turns))
        path.replace(out/name)
    print('Built', name, (out/name).stat().st_size//1024, 'KiB,',
          ', '.join(f'{o.name} {mesh.triangles(o)} triangles' for o in ctx.objects), flush=True)


def main():
    parser = argparse.ArgumentParser(description='Build the dressed figures of children and teenagers')
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--age', choices=[*AGES, *TEEN_KEYS, *GROUPS], default='all',
                        help="One base, 'all' for 2 to 13 years, 'teens' for 15 and 17, or 'all-ages'")
    parser.add_argument('--quality', choices=['low', 'standard', 'studio'], default='standard')
    parser.add_argument('--finer', default='all', help='parts of the face with more points: '+', '.join(finer.YOUNG)+', all or none')
    parser.add_argument('--assets-dir', type=Path, default=os.environ.get('MPFB_ASSETS_DIR'),
                        help='Root of the MakeHuman system assets pack')
    args = parser.parse_args(sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else [])
    if args.quality != 'low' and (not args.assets_dir or not (args.assets_dir/'skins').is_dir()):
        parser.error('Pass --assets-dir or set MPFB_ASSETS_DIR to the system assets folder, or use --quality low')
    args.out.mkdir(parents=True, exist_ok=True)
    from human.child.outfits import OUTFITS
    for key in GROUPS.get(args.age, [args.age]):
        build(key, args.out.resolve(), assets=args.assets_dir, quality=args.quality, outfits=list(OUTFITS), patches=finer.chosen(args.finer, finer.YOUNG))


if __name__ == '__main__':
    main()
