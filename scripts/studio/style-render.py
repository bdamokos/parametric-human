"""Render frames from style-capture.mjs with the gallery's studio and lights.

blender -b --factory-startup --python scripts/studio/style-render.py -- <frames> [pattern]

Adds the finishes that jewellery and eyewear need to render.py's materials:
lens, vinyl, gem, pearl, enamel, leather, polished metal and lit screens. Strand cards (of the
hairstyles and of the facial hair example) become
individual hair fibres: every card is combed into as many curves as its
atlas lane covers, shaded with the Principled Hair BSDF.

PLATE_FIBRES caps the fibres of one hairstyle (default 140000, 0 keeps cards).
"""
import json
import os
import re
import runpy
import sys
from pathlib import Path

import bpy
import numpy as np

args = sys.argv[sys.argv.index('--')+1:]
folder = Path(args[0]).resolve()
select = re.compile(args[1] if len(args) > 1 else '.')
# Load the gallery renderer without rendering anything yet.
sys.argv = sys.argv[:sys.argv.index('--')+1]+[str(folder), '^$']
studio = runpy.run_path(str(Path(__file__).with_name('render.py')))['render'].__globals__
plain = studio['material']
parts = {}
budget = int(os.getenv('PLATE_FIBRES', '140000'))
footprint = .0007
view = None


def comb(part):
    """Fibres of a strand-card mesh: (points per fibre, xyz, radius, tint).

    A mesh can mix cards two and three vertices wide, such as coiled cards
    with the fine hairs of their hairline. Comb each width on its own."""
    uv = np.asarray(part['maps']['uv'], dtype=np.float32).reshape(-1, 2)
    first = np.r_[0, np.flatnonzero(np.abs(np.diff(uv[:, 1])) > 1e-6)+1]
    across = np.diff(np.r_[first, len(uv)])
    if len(np.unique(across)) < 2:
        return comb_cards(part)
    width = np.repeat(across, across)
    faces = np.asarray(part['indices'], dtype=np.int64).reshape(-1, 3)
    colours = np.asarray(part['colors'], dtype=np.float32).reshape(-1, 4) if part['colors'] else None
    xyz = np.asarray(part['positions'], dtype=np.float32).reshape(-1, 3)
    grooms = []
    for size in (2, 3):
        keep = width == size
        if not keep.any():
            continue
        index = np.full(len(uv), -1)
        index[keep] = np.arange(keep.sum())
        mine = faces[keep[faces].all(axis=1)]
        sub = dict(part, positions=xyz[keep].ravel().tolist(), indices=index[mine].ravel().tolist(),
                   colors=colours[keep].ravel().tolist() if colours is not None else None,
                   maps=dict(part['maps'], uv=uv[keep].ravel().tolist()))
        groom = comb_cards(sub)
        if groom:
            grooms.append(groom)
    if not grooms:
        return None
    sizes = [g[0] for g in grooms for _ in range(len(g[1]))]
    return (sizes, [q for g in grooms for q in g[1]], np.concatenate([g[2].reshape(len(g[1]), -1).ravel() for g in grooms]),
            np.concatenate([g[3] for g in grooms]))


def comb_cards(part):
    """Fibres of strand cards of one width."""
    xyz = np.asarray(part['positions'], dtype=np.float32).reshape(-1, 3)
    uv = np.asarray(part['maps']['uv'], dtype=np.float32).reshape(-1, 2)
    # A ribbon is a run of rows from root (v = 0) to tip. Rows share one v.
    first = np.r_[0, np.flatnonzero(np.abs(np.diff(uv[:, 1])) > 1e-6)+1]
    across = np.diff(np.r_[first, len(uv)])
    if len(first) < 4 or across.min() != across.max() or across[0] not in (2, 3):
        return None
    across = across[0]
    rows = xyz.reshape(-1, across, 3)
    v = uv[first, 1]
    # A fitted accessory can part a ribbon into separate runs. Only comb
    # across a pair of rows if the faces spanning their width still exist.
    faces = np.asarray(part['indices'], dtype=np.int64).reshape(-1, 3)
    spans = np.bincount(faces.min(axis=1)//across, minlength=len(v))[:-1]
    joined = (np.diff(v) > 0) & (spans == 2*(across-1))
    begin = np.flatnonzero(joined & ~np.r_[False, joined[:-1]])
    if not len(begin):
        return None
    end = np.flatnonzero(joined & ~np.r_[joined[1:], False])+1
    length = end+1-begin
    # Resample every ribbon to the same number of rows.
    k = int(np.clip(length.max(), 28, 96))
    at = begin[:, None]+np.linspace(0, 1, k)[None]*(length[:, None]-1)
    low = np.minimum(at.astype(int), (begin+length-2)[:, None])
    mix = (at-low)[..., None, None]
    grid = rows[low]*(1-mix)+rows[low+1]*mix
    left, right = grid[:, :, 0], grid[:, :, -1]
    middle = grid[:, :, 1] if across == 3 else (left+right)/2
    width = (np.linalg.norm(middle-left, axis=2)+np.linalg.norm(right-middle, axis=2)).mean(axis=1)
    lane = np.clip((uv[:, 0].reshape(-1, across).mean(axis=1)[begin+1]*4).astype(int), 0, 3)
    colour = np.asarray(part['colors'], dtype=np.float32).reshape(-1, 4)[:, :3] if part['colors'] \
        else np.ones((len(xyz), 3), dtype=np.float32)
    tone = colour.reshape(-1, across, 3)[begin+length//2].mean(axis=1)
    tone /= tone.mean(axis=0).clip(1e-6)

    # As many fibres as the lane of the atlas covers at this magnification.
    # Ribbons well outside the picture keep their cards.
    cover = np.array([1.5, 1, .4, .1])[lane]
    # Baby hairs at the hairline and flyaways: narrow cards of the sparsest
    # lane. They carry a few fibres each, finer and lighter than the lengths.
    span = np.linalg.norm(np.diff(middle, axis=1), axis=2).sum(axis=1)
    fine = (lane == 3) & (width < .0025)
    cover = np.where(fine, np.where(span < .02, .45, .15), cover)
    if view:
        cover = cover*(np.linalg.norm(middle-view[0], axis=2).min(axis=1) < view[1])
    thick = float(np.clip(.3*footprint, 6e-5, 2.2e-4))
    count = cover*width/thick
    if count.sum() > budget:
        thick *= count.sum()/budget
        count = cover*width/thick
    random = np.random.default_rng(151)
    count = np.floor(count+random.random(len(count))).astype(int)
    ribbon = np.repeat(np.arange(len(count)), count)
    n = len(ribbon)
    if not n:
        return None
    order = np.arange(n)-np.repeat(np.cumsum(count)-count, count)
    centre = (order+random.random(n))/count[ribbon]
    phase, curl = 2*np.pi*random.random(n), .012+.04*random.random(n)
    edge = np.abs(centre-.5)
    # Stagger a share of the roots so that no ribbon starts as a row of stubs.
    start = random.random(n)*(.02+.08*edge)+np.where(random.random(n) < .4, .3*random.random(n), 0)
    end = 1-(random.random(n)*.13+.16*edge)*np.where(lane[ribbon] == 0, .3, 1)
    # Many fibres run on past the ribbon's tip, across a crown or into ragged ends.
    reach = np.linalg.norm(np.diff(middle, axis=1), axis=2).sum(axis=1)[ribbon]
    # Others root a few millimetres ahead of the ribbon, each ribbon by its own
    # measure, so that a hairline is a ragged fringe and not a row of teeth.
    ahead = (.0015+.003*random.random(len(count)))[ribbon]*random.random(n)**2*~fine[ribbon]
    start = np.where(start < .05, start-np.minimum(.12, ahead/reach.clip(1e-4)), start)
    end = end+np.where(random.random(n) < .6, random.random(n)*np.minimum(.3, .016/reach.clip(1e-4)), 0)
    # Stray fibres leave the lock for part of their length.
    stray = np.where(random.random(n) < .06, 1+3*random.random(n), .35*random.random(n))
    depth = (2*random.random(n)-1)[:, None]
    p = int(np.clip(.7*k, 18, 48))
    t = start[:, None]+(end-start)[:, None]*np.linspace(0, 1, p)[None]
    bend = curl[:, None]*(np.sin(6*t+phase[:, None])+.35*np.sin(18*t+phase[:, None])+.12*np.sin(32*t-phase[:, None]))
    # Neighbouring fibres gather into a few strands towards their tips.
    strands = np.maximum(1, np.round(count/np.clip(9+8*random.random(len(count)), 1, None))).astype(int)[ribbon]
    gather = (np.floor(centre*strands)+.3+.4*random.random(n))/strands
    pull = (.25+.45*random.random(n))[:, None]*np.linspace(0, 1, p)[None]**1.6
    # Spill over the ribbon's edges into its neighbours, most of all at the
    # root, where ribbons narrow and would leave skin between them.
    spill = 1.25+.75*(1-np.clip(t/.2, 0, 1))**2
    u = (spill*(2*(centre[:, None]*(1-pull)+gather[:, None]*pull+bend)-1))[..., None]
    at = t*(k-1)
    low = np.clip(at.astype(int), 0, k-2)
    mix = (at-low)[..., None]
    index = ribbon[:, None]

    def along(a):
        return a[index, low]*(1-mix)+a[index, low+1]*mix

    a, b, c = along(left), along(middle), along(right)
    point = b+u*(c-a)/2+u*u*((a+c)/2-b)
    forward = np.gradient(middle, axis=1)
    out = np.cross(forward, right-left)
    out /= np.linalg.norm(out, axis=2, keepdims=True).clip(1e-9)
    # A ribbon that winds (a curl, a coil) carries a round bundle, a straight one a flat layer.
    path = np.linalg.norm(np.diff(middle, axis=1), axis=2).sum(axis=1)
    winding = np.clip((path/np.linalg.norm(middle[:, -1]-middle[:, 0], axis=1).clip(1e-5)-1.2)/.6, 0, 1)
    shell = (np.clip(.11*width, 2e-4, 1.4e-3)*(1-winding)+.42*width*winding)[ribbon][:, None, None]
    lift = (np.sin(np.pi*np.linspace(0, 1, p))[None]*stray[:, None]*np.sin(3*t+phase[:, None]))[..., None]
    point = point+along(out)*shell*(depth[..., None]*(1-.5*pull[..., None])+lift)
    # Frizz: a smooth random walk that grows from the root.
    walk = np.cumsum(random.normal(size=(n, p, 3)).astype(np.float32), axis=1)
    walk -= np.linspace(0, 1, p)[None, :, None]*walk[:, -1:]*.5
    frizz = (6e-5+2.2e-4*random.random(n)**3)[:, None, None]
    point = point+walk*frizz*np.linspace(.15, 1, p)[None, :, None]
    taper = np.linspace(0, 1, p)[None]
    radius = thick/2*(.75+.5*random.random(n))[:, None]*np.sqrt(1-.92*taper**2.5)*np.clip(.35+8*taper, 0, 1)
    radius *= np.where(fine[ribbon], .55, 1)[:, None]
    tint = tone[ribbon]*(.5+.62*random.random(n)**.8)[:, None]*np.where(fine[ribbon], 1.15, 1)[:, None]
    return p, point.astype(np.float32), radius.astype(np.float32), tint.astype(np.float32)


def fibre_material(name, rgb):
    m = bpy.data.materials.new(name+'_fibres')
    m.use_nodes = True
    nodes, link = m.node_tree.nodes, m.node_tree.links.new
    nodes.clear()
    hair = nodes.new('ShaderNodeBsdfHairPrincipled')
    hair.model, hair.parametrization = 'CHIANG', 'COLOR'
    hair.inputs['Roughness'].default_value = .26
    hair.inputs['Radial Roughness'].default_value = .42
    hair.inputs['Coat'].default_value = .12
    hair.inputs['IOR'].default_value = 1.55
    hair.inputs['Random Roughness'].default_value = .22
    info = nodes.new('ShaderNodeHairInfo')
    link(info.outputs['Random'], hair.inputs['Random'])
    tint = nodes.new('ShaderNodeAttribute')
    tint.attribute_name = 'tint'
    # Roots are a little deeper in colour than the weathered tips.
    age = nodes.new('ShaderNodeMapRange')
    link(info.outputs['Intercept'], age.inputs['Value'])
    age.inputs['To Min'].default_value, age.inputs['To Max'].default_value = .78, 1.22
    shade = nodes.new('ShaderNodeVectorMath')
    shade.operation = 'SCALE'
    link(tint.outputs['Color'], shade.inputs[0])
    link(age.outputs['Result'], shade.inputs['Scale'])
    # Shade at the very root, where the fibre leaves the scalp.
    root = nodes.new('ShaderNodeMapRange')
    link(info.outputs['Intercept'], root.inputs['Value'])
    root.inputs['From Max'].default_value = .1
    root.inputs['To Min'].default_value = .55
    deep = nodes.new('ShaderNodeVectorMath')
    deep.operation = 'SCALE'
    link(shade.outputs['Vector'], deep.inputs[0])
    link(root.outputs['Result'], deep.inputs['Scale'])
    base = nodes.new('ShaderNodeVectorMath')
    base.operation = 'MULTIPLY'
    link(deep.outputs['Vector'], base.inputs[0])
    base.inputs[1].default_value = [min(.9, .36*c) for c in rgb]
    link(base.outputs['Vector'], hair.inputs['Color'])
    link(hair.outputs['BSDF'], nodes.new('ShaderNodeOutputMaterial').inputs['Surface'])
    return m


def soften(fibres):
    """Fibres catch the rim light edge-on. Give them a third of it."""
    rim = bpy.data.objects.get('Rim')
    if not rim:
        return
    gentle = bpy.data.objects.get('Hair rim')
    if not gentle:
        gentle = rim.copy()
        gentle.data = rim.data.copy()
        gentle.name = 'Hair rim'
        gentle.data.energy *= .3
        bpy.context.collection.objects.link(gentle)
        rim.light_linking.receiver_collection = bpy.data.collections.new('Without rim')
        gentle.light_linking.receiver_collection = bpy.data.collections.new('With hair rim')
    for light, state in ((rim, 'EXCLUDE'), (gentle, 'INCLUDE')):
        group = light.light_linking.receiver_collection
        group.objects.link(fibres)
        group.collection_objects[-1].light_linking.link_state = state


def feather(obj, xyz, faces):
    """Dissolve the solid underlayer towards its open edges, where hair thins to skin."""
    xyz, faces = np.asarray(xyz, dtype=np.float64), np.asarray(faces)
    _, weld = np.unique(np.round(xyz, 5), axis=0, return_inverse=True)
    weld = weld.ravel()
    edges = np.sort(weld[faces[:, [0, 1, 1, 2, 2, 0]]].reshape(-1, 2), axis=1)
    edges, uses = np.unique(edges, axis=0, return_counts=True)
    rim = np.zeros(weld.max()+1, dtype=bool)
    rim[edges[uses == 1].ravel()] = True
    if not rim[weld].any():
        return
    edge = xyz[rim[weld]]
    distance = np.full(len(xyz), np.inf)
    for i in range(0, len(edge), 256):
        distance = np.minimum(distance, np.linalg.norm(xyz[:, None]-edge[None, i:i+256], axis=2).min(axis=1))
    obj.data.attributes.new('inset', 'FLOAT', 'POINT').data.foreach_set('value', distance.astype(np.float32))
    nodes, link = obj.active_material.node_tree.nodes, obj.active_material.node_tree.links.new
    inset = nodes.new('ShaderNodeAttribute')
    inset.attribute_name = 'inset'
    grain = nodes.new('ShaderNodeTexNoise')
    grain.inputs['Scale'].default_value = 900
    cover = nodes.new('ShaderNodeMapRange')
    link(inset.outputs['Fac'], cover.inputs['Value'])
    cover.inputs['From Min'].default_value, cover.inputs['From Max'].default_value = .001, .016
    cover.inputs['To Min'].default_value, cover.inputs['To Max'].default_value = -.15, 1.25
    test = nodes.new('ShaderNodeMath')
    test.operation = 'GREATER_THAN'
    link(cover.outputs['Result'], test.inputs[0])
    link(grain.outputs['Fac'], test.inputs[1])
    link(test.outputs[0], nodes['Principled BSDF'].inputs['Alpha'])


def mesh(name, xyz, faces, mat):
    obj = shell(name, xyz, faces, mat)
    if name.startswith('Hair_') and name+'_cards' in parts and budget:
        feather(obj, xyz, faces)
    part = parts.get(name, {})
    # Clear glass casts no shadow on the eyes behind it.
    if part.get('finish') == 'lens' and part.get('opacity', 1) < .3:
        obj.visible_shadow = False
    cards = part['cards'].pop(0) if part.get('cards') and budget else None
    groom = cards and comb(cards)
    if groom:
        p, point, radius, tint = groom
        sizes = p if isinstance(p, list) else [p]*len(point)
        curves = bpy.data.hair_curves.new(name+'_fibres')
        curves.add_curves(sizes)
        curves.attributes['position'].data.foreach_set('vector', np.concatenate([np.asarray(q).ravel() for q in point]))
        (curves.attributes.get('radius') or curves.attributes.new('radius', 'FLOAT', 'POINT')) \
            .data.foreach_set('value', radius.ravel())
        curves.attributes.new('tint', 'FLOAT_COLOR', 'CURVE').data.foreach_set(
            'color', np.c_[tint, np.ones(len(tint), dtype=np.float32)].ravel())
        curves.materials.append(fibre_material(name, cards['rgb']))
        soften(studio['add'](curves))
        obj.hide_render = True
        print('Fibres', name, len(point), flush=True)
    return obj


def tent(world):
    """A light tent that only reflections see: strip lights around, a soft top."""
    world.use_nodes = True
    nodes, link = world.node_tree.nodes, world.node_tree.links.new
    nodes.clear()

    def math(operation, a, b=None, c=None):
        node = nodes.new('ShaderNodeMath')
        node.operation = operation
        for socket, value in zip(node.inputs, (a, b, c)):
            if value is None:
                continue
            if isinstance(value, (int, float)):
                socket.default_value = value
            else:
                link(value, socket)
        return node.outputs[0]

    def ramp(value, low, high, a=0, b=1):
        node = nodes.new('ShaderNodeMapRange')
        node.interpolation_type = 'SMOOTHSTEP'
        link(value, node.inputs['Value'])
        for key, number in (('From Min', low), ('From Max', high), ('To Min', a), ('To Max', b)):
            node.inputs[key].default_value = number
        return node.outputs['Result']

    axes = nodes.new('ShaderNodeSeparateXYZ')
    link(nodes.new('ShaderNodeTexCoord').outputs['Generated'], axes.inputs[0])
    x, y, z = axes.outputs
    around = math('ARCTAN2', y, x)
    strips = math('POWER', math('MAXIMUM', math('SINE', math('MULTIPLY_ADD', around, 3, .9)), 0), 5)
    strips = math('MULTIPLY', strips, ramp(math('ABSOLUTE', z), .55, .8, 1, 0))
    light = math('ADD', math('MULTIPLY', strips, 1.7), math('MULTIPLY', ramp(z, .62, .9), 2.2))
    light = math('ADD', light, ramp(z, -.2, .1, .03, .2))
    seen, glow = nodes.new('ShaderNodeBackground'), nodes.new('ShaderNodeBackground')
    seen.inputs['Color'].default_value = (*world.color, 1)
    glow.inputs['Color'].default_value = (1, .97, .93, 1)
    link(light, glow.inputs['Strength'])
    mix = nodes.new('ShaderNodeMixShader')
    link(nodes.new('ShaderNodeLightPath').outputs['Is Glossy Ray'], mix.inputs[0])
    link(seen.outputs[0], mix.inputs[1])
    link(glow.outputs[0], mix.inputs[2])
    link(mix.outputs[0], nodes.new('ShaderNodeOutputWorld').inputs['Surface'])


def material(name, rgb, rough=.55, metal=0, *rest, **more):
    # render() has set up the scene by the time it asks for materials.
    scene = bpy.context.scene
    scene.cycles.denoising_use_gpu = studio['device'] != 'CPU'
    scene.cycles.max_bounces, scene.cycles.glossy_bounces = 8, 6
    if not scene.world.get('tent'):
        scene.world['tent'] = True
        tent(scene.world)
    if name == 'Limestone':
        # The catalog is shot against a neutral warm grey sweep.
        rgb = (.13, .125, .118)
    m = plain(name, rgb, rough, metal, *rest, **more)
    part = parts.get(name, {})
    finish, opacity = part.get('finish'), part.get('opacity', 1)
    bs = m.node_tree.nodes.get('Principled BSDF')
    if finish == 'lens':
        bs.inputs['Transmission Weight'].default_value = 1
        bs.inputs['IOR'].default_value = 1.5
        bs.inputs['Roughness'].default_value = .02
        # A darker tint for a more opaque lens.
        bs.inputs['Base Color'].default_value = (*[c**(1+4*opacity) for c in rgb], 1)
        bs.inputs['Coat Weight'].default_value = .3
    elif finish == 'vinyl':
        bs.inputs['Transmission Weight'].default_value = 1 - opacity * .45
        bs.inputs['IOR'].default_value = 1.47
        bs.inputs['Roughness'].default_value = .12
        bs.inputs['Coat Weight'].default_value = .12
    elif finish == 'gem':
        bs.inputs['Transmission Weight'].default_value = .85
        bs.inputs['IOR'].default_value = 1.76
        bs.inputs['Roughness'].default_value = .03
        bs.inputs['Coat Weight'].default_value = .5
    elif finish == 'pearl':
        bs.inputs['Coat Weight'].default_value = 1
        bs.inputs['Coat Roughness'].default_value = .16
        bs.inputs['Sheen Weight'].default_value = .25
        bs.inputs['Subsurface Weight'].default_value = .15
        bs.inputs['Subsurface Radius'].default_value = (.6, .5, .4)
        bs.inputs['Subsurface Scale'].default_value = .001
    elif finish == 'enamel':
        bs.inputs['Coat Weight'].default_value = 1
        bs.inputs['Coat Roughness'].default_value = .05
    elif finish == 'leather':
        bs.inputs['Specular IOR Level'].default_value = .35
    elif finish == 'screen':
        # A lit display: its picture glows from under a glass coat.
        picture = bs.inputs['Base Color'].links
        if picture:
            m.node_tree.links.new(picture[0].from_socket, bs.inputs['Emission Color'])
            m.node_tree.links.remove(bs.inputs['Base Color'].links[0])
        else:
            bs.inputs['Emission Color'].default_value = (*rgb[:3], 1)
        bs.inputs['Base Color'].default_value = (.004, .004, .004, 1)
        bs.inputs['Emission Strength'].default_value = 1.5
        bs.inputs['Roughness'].default_value = .04
        bs.inputs['Coat Weight'].default_value = 1
        bs.inputs['Coat Roughness'].default_value = .02
    elif opacity < 1:
        bs.inputs['Alpha'].default_value = opacity
    if name.startswith('Hair_') and name+'_cards' in parts and budget:
        # Under the fibres the solid underlayer is the shadow between them.
        nodes, link = m.node_tree.nodes, m.node_tree.links.new
        shade = nodes.new('ShaderNodeMixRGB')
        shade.blend_type = 'MULTIPLY'
        shade.inputs[0].default_value = 1
        shade.inputs[1].default_value = (*rgb, 1)
        for painted in bs.inputs['Base Color'].links:
            link(painted.from_socket, shade.inputs[1])
        shade.inputs[2].default_value = (.5, .5, .5, 1)
        link(shade.outputs[0], bs.inputs['Base Color'])
        bs.inputs['Specular IOR Level'].default_value = .05
    return m


def softbox(name, *rest, **more):
    # The light on the sweep is neutral as well.
    if name == 'Sweep light':
        rest = (*rest[:-1], (1, .97, .94))
    return lamp(name, *rest, **more)


shell, lamp = studio['mesh'], studio['softbox']
studio['material'], studio['mesh'], studio['softbox'] = material, mesh, softbox
for path in sorted(folder.glob('*.json')):
    if not select.search(path.stem):
        continue
    frame = json.loads(path.read_text())
    parts = {part['material']: {key: part.get(key) for key in ('finish', 'opacity') if part.get(key) is not None}
             for part in frame['meshes']}
    for part in frame['meshes']:
        name = part['material']
        if (name.startswith('Hair_') and name.endswith('_cards') or name == 'Facial_hair') and part.get('maps'):
            parts[name].setdefault('cards', []).append(part)
    footprint = frame['height']/(frame['pixels']*studio['scale'])
    # The frame is Y-up, the cards are already in Blender's Z-up.
    cx, cy, cz = frame['centre']
    view = np.array((cx, -cz, cy), dtype=np.float32), .75*frame['height']*float(np.hypot(1, frame['width']/frame['pixels']))
    studio['render'](path)
