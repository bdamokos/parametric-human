"""Build the dressed infant figure. Run inside Blender with MPFB enabled:

blender --background --python-exit-code 1 --python blender/build_baby.py -- --out build
"""
import argparse
import json
import os
import re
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
import build_child as child
from human import brows, export, eyes, features, finer, frown, hands, lids, lips, mesh, oral, rig, shapes, skin, smile, whole
from human.baby import face, hair, skeleton
from human.baby.outfits import OUTFITS, SLOTS, BabyTailor, cap
from human.baby.source import BabySource
from human.child.face import spread
from human.source import smooth, to_gltf

CONTRACT = child.CONTRACT
SURVEY = HERE.parent/'src/babies/survey-data.mjs'
MONTHS = 6
LOOK = child.LOOK
SKIN = (.60, .39, .30)
CLOTH = {'main': (.40, .54, .52), 'trim': (.80, .76, .68), 'cap': (.70, .56, .40)}
JAW = .36           # share of an adult's jaw opening
LIPS = .55          # red of the lips against an adult's
SMILE = .04         # share of a polite smile in the face at rest
LEVEL = .4          # share of the curve of the source's lips that the resting mouth keeps
LIGHT = {'body': 5000, 'suit': 5500, 'cap': 1600}      # triangles at LOD1


def survey(months):
    """Mean of every body dimension at one age and the measures of the face, in metres."""
    text = SURVEY.read_text()
    script = text[text.index('export default')+len('export default'):].strip().rstrip(';')
    plain = '\n'.join(line.split('//')[0] for line in script.splitlines())
    data = json.loads(relaxed(plain))
    return {name: mean for name, (mean, _) in data['dimensions'][str(months)].items()}, data['face']


def relaxed(text):
    """The object literal of the survey module as JSON."""
    text = re.sub(r"'([^']*)'", lambda m: json.dumps(m[1]), text)
    text = re.sub(r'([{,]\s*)(\w+)\s*:', r'\1"\2":', text)
    return re.sub(r',(\s*[}\]])', r'\1', text)


def garment(name, points, quads, slot_names, uv, materials, factor):
    """One mesh with a material for each slot in use."""
    obj = mesh.create(name, points*factor, [list(dict.fromkeys(q)) for q in quads.tolist()])
    used = [slot for slot in SLOTS if (slot_names == slot).any()]
    for slot in used:
        obj.data.materials.append(materials[slot])
    obj.data.polygons.foreach_set('material_index', np.array([used.index(s) for s in slot_names]))
    obj.data.uv_layers.new(name='UVMap').uv.foreach_set(
        'vector', np.concatenate([chart[:len(set(q))] for chart, q in zip(uv, quads.tolist())]).astype(np.float32).ravel())
    return obj


def dress(ctx, materials, work):
    """All outfits and the cap, at both levels of detail."""
    objects = []
    for outfit in OUTFITS:
        made = ctx.tailor.make(outfit)
        full = garment('LOD0_outfit_'+outfit, made['points'], made['quads'], made['slots'], made['uv'], materials, work)
        rig.skin(full, made['names'], made['weights'])
        light, _ = mesh.reduce(full, 'LOD1_outfit_'+outfit, {}, LIGHT['suit'])
        objects += [full, light]
    real = ctx.rest*ctx.source.shrink
    centre = ctx.eyes['l'][0]*ctx.source.shrink
    points, quads, uv = cap(real[np.flatnonzero(ctx.source.head)], real[ctx.source.groups['ears']], centre[1:])
    full = garment('LOD0_cap', points, quads, np.full(len(quads), 'cap'), uv, materials, work)
    full.vertex_groups.new(name='head').add(list(range(len(points))), 1, 'REPLACE')
    light, _ = mesh.reduce(full, 'LOD1_cap', {}, LIGHT['cap'])
    return [*objects, full, light]


def tuck(ctx, joints):
    """Offsets that draw each hand into its wrist, for a wrap that holds the arms."""
    out = np.zeros_like(ctx.rest)
    for side in 'lr':
        ids = np.flatnonzero(ctx.source.hands[side] & ctx.source.hand)
        out[ids] = joints['hand_'+side]['head']-ctx.rest[ids]
    return out


def neck_weights(source, rest, joints, chin):
    """As for a child, but the rim inside the collar stays with the chest when the head turns, and the
    underside of the jaw keeps its round shape over the neck."""
    names, w = child.head_weights(source, rest, joints)
    column, p = {name: i for i, name in enumerate(names)}, rest[source.body]*source.shrink
    # The chin hangs as low, but further from the middle of the neck.
    off, z = np.hypot(p[:, 0], p[:, 1]-joints['neck_01']['head'][1]*source.shrink), p[:, 2]-chin
    trunk = [column[name] for name in ('head', 'neck_01', 'spine_03', 'clavicle_l', 'clavicle_r')]
    near = (w[:, trunk].sum(axis=1) > .5)*smooth(.060, .044, off)
    turn, still = near*smooth(.014, -.004, z), near*smooth(.003, -.009, z)
    w[:, column['neck_01']] += turn*w[:, column['head']]
    w[:, column['head']] *= 1-turn
    moved = still[:, None]*w
    w -= moved
    w[:, column['spine_03']] += moved.sum(axis=1)
    jaw = smooth(.046, .056, off)*smooth(.1, .4, w[:, column['head']])
    w *= 1-jaw[:, None]
    w[:, column['head']] += jaw
    return names, w


def build(out, *, assets, quality, patches=()):
    child.reset()
    d, measures = survey(MONTHS)
    size = skeleton.measures(d)
    body, heights = skeleton.body(d)
    source = BabySource(MONTHS/12, size, heights, LOOK)
    work, family = 1/source.shrink, 'baby'
    child.soften(MONTHS/12)
    skin.LIPS, smile.START = LIPS, SMILE
    smile.LID *= .4
    face.register(family, measures, source.shrink)
    ctx = SimpleNamespace(source=source, family=family, variant='standard', identity={}, signed=[], brow='eyebrow010')
    joints = {name: {**j, 'head': j['head']*work, 'tail': j['tail']*work} for name, j in body.items()}
    source.place(joints['head']['head'], heights['chin']*work, {s: joints['hand_'+s]['head'] for s in 'lr'})
    ctx.rest = source.rest
    ctx.expression = shapes.expression_targets(source, [n for n in CONTRACT['targets']['expression'] if n not in (*lips.TARGETS, 'expr_laugh')])
    for name in ('jaw_open', 'expr_jaw_drop'):
        ctx.expression[name] *= JAW
    hands.sculpt(source, ctx.rest)
    oral.prepare(ctx)
    ctx.rest, ctx.expression, ctx.eyes = lids.seat(source, ctx.rest, ctx.expression, family)
    brows.expressions(source, ctx.rest, ctx.eyes, ctx.expression)
    # The folds of a smile and a frown are measured on an adult's longer face.
    drop = ctx.eyes['l'][0][2]-ctx.rest[ctx.lips.ring][np.argmax(ctx.rest[ctx.lips.ring, 0]), 2]
    frown.MM = smile.MM = .001*drop/child.FACE_DROP
    print('face scale', round(drop/child.FACE_DROP, 3))
    frown.draw(source, ctx.rest, ctx.eyes, ctx.expression)
    smile.lift(source, ctx.rest, ctx.eyes, ctx.lips, ctx.expression, oral.behind(ctx))
    spread(source, ctx.rest, ctx.lips, ctx.expression, smile.SHARE, 1.)
    ctx.rest = smile.start(ctx.rest, LEVEL*ctx.lowered, ctx.expression)
    face.rest_lips(ctx)
    print('lining moved back', round(lips.clear(ctx), 2), 'mm')
    turns = whole.draw(source, ctx.rest, ctx.rest, ctx.eyes, ctx.lips, ctx.expression, oral.bite(ctx), partial(oral.carry, ctx), ctx.oral.scale, source.shrink)
    ctx.expression = face.settle(ctx.expression, ctx.rest, heights['chin']*work, source.shrink)
    ctx.oral.jaw = {name: row for name, row in ctx.oral.jaw.items() if name in ctx.expression}
    turns = {name: turn for name, turn in turns.items() if name in ctx.expression}
    finer.refine(ctx, patches)
    turns = {name: finer.over(ctx.source, turn) for name, turn in turns.items()}
    hands.joints(source, ctx.rest, joints)
    skeleton.helpers(joints)
    for side in 'lr':
        centre, radius = ctx.eyes[side]
        joints['eye_'+side] = dict(head=centre, tail=centre+[0, -radius, 0], roll=0, parent='head')
    joints.update(oral.joints(ctx)[0])
    ctx.armature = rig.armature(joints)

    names = CONTRACT['asset']['materials']
    surface = mesh.material(names['skin'], SKIN, .55)
    white = mesh.material(names['eyes'], (1, 1, 1), .25, vertex_color=True)
    offsets = {name: delta[ctx.source.body] for name, delta in ctx.expression.items()}
    offsets['swaddled'] = tuck(ctx, joints)[ctx.source.body]
    figure = mesh.create('LOD0_body', ctx.rest[ctx.source.body], ctx.source.faces)
    figure.data.materials.append(surface)
    appearance = dict(quality=quality, resolution=0, assetIds=[], albedoReference=1)
    if quality != 'low':
        appearance = skin.apply(ctx.source, figure, surface, assets, quality, ctx.lips)
        appearance['assetIds'].extend(['bluegreen', *features.asset_ids(ctx)])
        appearance['resolution'] //= 2
        face.lean(bpy.data.images, appearance['resolution'])
    chart = ctx.lips.plane(len(ctx.rest))[ctx.source.body]
    lips.write(figure, chart)
    if quality != 'low':
        figure.data.uv_layers.active = figure.data.uv_layers['UVMap']
    names, weights = neck_weights(source, ctx.rest, joints, heights['chin'])
    rig.skin(figure, names, finer.over(ctx.source, weights, True))
    balls = [eyes.build(ctx.eyes, 'LOD0_eyes', 32), eyes.build(ctx.eyes, 'LOD1_eyes', 16)]
    if quality != 'low':
        eyes.texture(balls, ctx.eyes, white, assets)
    light, moves = mesh.plain(figure, ctx.source, {**offsets, 'chart': chart})
    low, low_offsets = mesh.reduce(light, 'LOD1_body', moves, LIGHT['body'], face.lidded(ctx)[:len(light.data.vertices)])
    if light is not figure:
        bpy.data.objects.remove(light, do_unlink=True)
    flat = low_offsets.pop('chart')
    corners = smooth(.09, .05, np.linalg.norm(np.abs(flat)-[.25, 0, 0], axis=1))*smooth(1, 1.03, 4*np.hypot(*flat[:, :2].T))
    mesh.relax(low, {name: low_offsets[name] for name in ctx.expression if 'smile' in name}, corners)
    lips.write(low, flat)
    mesh.add_keys(figure, offsets)
    mesh.add_keys(low, low_offsets)
    for ball in balls:
        ball.data.materials.append(white)
    ctx.objects = [figure, balls[0], low, balls[1]]

    # Clothes, drawn at the real size of the infant.
    ctx.tailor = BabyTailor(size, heights, body, ctx.rest[np.flatnonzero(source.head)]*source.shrink)
    ctx.objects += dress(ctx, {slot: mesh.material('Garment_'+slot, CLOTH[slot], .9) for slot in SLOTS}, work)
    ctx.objects += hair.wisps(source, ctx.rest)
    for obj in ctx.objects:
        mesh.bind(obj, ctx.armature)
    if quality != 'low':
        ctx.objects.extend(features.build(ctx, assets, quality))
        face.soften(ctx.objects)
    ctx.objects.extend(face.mouth(ctx, quality))
    mouth = oral.metadata(ctx)
    child.shrink(ctx, source.shrink)

    real = lambda p: to_gltf(np.asarray(p)*source.shrink)
    lobes = {}
    for side, sign in (('l', 1), ('r', -1)):
        ear = source.groups['ears']
        ear = ear[source.rest[ear, 0]*sign > 0]
        lobes['ear_'+side] = dict(position=real(ctx.rest[ear[np.argsort(source.rest[ear, 2])[:6]]].mean(axis=0)), offsets={})
    turn = {name: [row[0], *(round(v*source.shrink, 7) for v in row[1:])] for name, row in mouth.pop('jaw').items()}
    tilt, above = mouth.pop('tilt'), mouth['tongue'].pop('above')
    mouth = {**child.scaled(mouth, source.shrink), 'tilt': tilt, 'jaw': turn, 'teeth': False}
    mouth['tongue']['above'] = above
    meta = dict(
        schema=CONTRACT['schema'], kind='baby', family=family, variant='standard', stage='baby', ageMonths=MONTHS,
        appearance=appearance, nativeHeight=round(float(ctx.rest[source.body][:, 2].max()*source.shrink)+skeleton.straightening(body), 5),
        targets=dict(identity=[], signed=[], expression=list(ctx.expression), pose=[]), jointOffsets={}, statureOffsets={},
        # A wrap that holds the arms also needs this target of the body at 1.
        outfitTargets=dict(swaddle=dict(swaddled=1)),
        eyes=dict(radius=round(float(ctx.eyes['l'][1])*source.shrink, 7), irisAngle=lids.IRIS,
                  cornea=round(lids.CORNEA*lids.RADIUS*source.shrink, 7), **{s: real(ctx.eyes[s][0]) for s in 'lr'}),
        landmarks=lobes, mouth=mouth, outfits=list(OUTFITS), hasCap=True, survey=d,
        sockets=dict(head=export.socket(ctx.armature, 'head')))
    name = 'baby.glb'
    with tempfile.TemporaryDirectory(dir=out) as folder:
        path = Path(folder)/name
        export.write(path, [ctx.armature, *ctx.objects], CONTRACT['asset']['userDataKey'], meta,
                     export.Turns(figure.name, ctx.rest[ctx.source.body]*source.shrink, lips.flat(chart), turns))
        path.replace(out/name)
    print('Built', name, (out/name).stat().st_size//1024, 'KiB,',
          ', '.join(f'{o.name} {mesh.triangles(o)} triangles' for o in ctx.objects), flush=True)


def main():
    parser = argparse.ArgumentParser(description='Build the dressed infant figure')
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--quality', choices=['low', 'standard', 'studio'], default='standard')
    parser.add_argument('--finer', default='all', help='parts of the face with more points: '+', '.join(finer.YOUNG)+', all or none')
    parser.add_argument('--assets-dir', type=Path, default=os.environ.get('MPFB_ASSETS_DIR'),
                        help='Root of the MakeHuman system assets pack')
    args = parser.parse_args(sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else [])
    if args.quality != 'low' and (not args.assets_dir or not (args.assets_dir/'skins').is_dir()):
        parser.error('Pass --assets-dir or set MPFB_ASSETS_DIR to the system assets folder, or use --quality low')
    args.out.mkdir(parents=True, exist_ok=True)
    build(args.out.resolve(), assets=args.assets_dir, quality=args.quality, patches=finer.chosen(args.finer, finer.YOUNG))


if __name__ == '__main__':
    main()
