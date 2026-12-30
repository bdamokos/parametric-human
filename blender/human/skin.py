"""Bake the adult skin maps from the fitted base and MakeHuman system assets."""
import json

import bpy
import numpy as np


def _copy_uv(source, mesh):
    """Match the exact polygon selection in Source.faces, preserving UV seams."""
    raw = source.object.data
    inside = np.zeros(len(raw.vertices), bool)
    inside[source.body] = True
    vertex = np.empty(len(raw.loops), np.int32)
    raw.loops.foreach_get('vertex_index', vertex)
    starts = np.empty(len(raw.polygons), np.int32)
    raw.polygons.foreach_get('loop_start', starts)
    faces = np.logical_and.reduceat(inside[vertex], starts)
    loops = np.repeat(faces, np.diff(starts, append=len(raw.loops)))
    local = np.empty(len(mesh.loops), np.int32)
    mesh.loops.foreach_get('vertex_index', local)
    if not np.array_equal(source.body[local], vertex[loops]):
        raise ValueError('Skin must be applied before reducing or reordering the mesh')
    uv = np.empty((len(raw.loops), 2), np.float32)
    raw.uv_layers.active.uv.foreach_get('vector', uv.ravel())
    uv = uv[loops]
    mesh.uv_layers.new(name='UVMap', do_init=False).uv.foreach_set('vector', uv.ravel())
    return uv, source.body[local]


def _smooth(x):
    t = np.clip(x, 0, 1)
    return t*t*(3-2*t)


def _ear_shadow(source):
    """Approximate ambient occlusion from the local horizon of each pinna."""
    shadow = np.zeros(len(source.rest))
    ears = source.groups['ears']
    for sign in (-1, 1):
        ids = ears[source.rest[ears, 0]*sign > 0]
        ear = source.rest[ids]*[sign, 1, 1]
        # Look out through a set of azimuthal wedges around each sample.
        # The canal sees a high rim on all sides. The helix sees open sky.
        x, y, z = (ear[None, :, :]-ear[:, None, :]).transpose(2, 0, 1)
        distance = np.hypot(y, z)
        horizon = _smooth(x/.006)*_smooth((.018-distance)/.014)
        sector = np.floor(6*np.arctan2(y, z)/np.pi).astype(int) % 12
        shadow[ids] = np.mean([np.where(sector == k, horizon, 0).max(axis=1) for k in range(12)], axis=0)
    return shadow


def _match_hands(hands, xyz, mesh, uv, vertices, colour):
    """Photographs of the back and the palm meet along the side of the hand in
    different colours. Bring both sides to their mean at the seam and let the
    correction fade over a centimetre. Returns one gain per texel."""
    size = len(colour)
    hand = hands > 0
    gain = np.ones((len(uv), 3), np.float32)
    starts = np.empty(len(mesh.polygons), np.int32)
    mesh.polygons.foreach_get('loop_start', starts)
    count = np.diff(starts, append=len(mesh.loops))
    centre = np.add.reduceat(uv, starts)/count[:, None]
    face = np.repeat(np.arange(len(starts)), count)
    # Sample inside each face, away from the edge of the island.
    inner = uv+.4*(centre[face]-uv)
    pick = np.clip((inner*size).astype(int), 0, size-1)
    sample = colour[pick[:, 1], pick[:, 0]]
    for sign in (-1, 1):
        loops = np.flatnonzero(hand & (xyz[:, 0]*sign > 0) & (sample.min(axis=1) > 0))
        # A vertex with two places on the sheet lies on the seam.
        ids = vertices[loops]
        order = np.lexsort((ids,))
        loops, ids = loops[order], ids[order]
        first = np.flatnonzero(np.r_[True, ids[1:] != ids[:-1]])
        spread = np.maximum.reduceat(uv[loops], first)-np.minimum.reduceat(uv[loops], first)
        seams = [loops[a:b] for a, b, d in zip(first, np.r_[first[1:], len(loops)], spread.max(axis=1)) if d > .004]
        if not seams:
            continue
        place = np.array([xyz[group[0]] for group in seams])
        mean = np.array([sample[group].mean(axis=0) for group in seams])
        # Both sides of the seam lie apart on the sheet, so a loop belongs to
        # the side whose seam loops are closest to it there.
        for chunk in np.array_split(loops, max(1, len(loops)//400)):
            near = np.exp(-((np.linalg.norm(xyz[chunk][:, None]-place[None], axis=2)/.009)**2))
            own = np.empty((len(chunk), len(seams), 3), np.float32)
            for k, group in enumerate(seams):
                nearest = np.linalg.norm(uv[chunk][:, None]-uv[group][None], axis=2).argmin(axis=1)
                own[:, k] = sample[group][nearest]
            ratio = np.log(np.maximum(mean, .02))[None]-np.log(np.maximum(own, .02))
            weight = near/(near.sum(axis=1, keepdims=True)+1e-9)
            gain[chunk] = np.exp((ratio*weight[:, :, None]).sum(axis=1)*near.max(axis=1, keepdims=True))
    values = np.column_stack((np.where(hand, 1, 0), gain)).astype(np.float32)
    drawn = _raster(mesh, uv, values, size)
    return np.where(drawn[:, :, :1] > 0, drawn[:, :, 1:], 1)


def _rim(field, inside, trim=3):
    """The source sheet turns dark in the last texels of some islands. Drop
    those, and carry the colours further in out to the edge and past it."""
    inside = inside.copy()
    for _ in range(trim):
        inside &= np.logical_and.reduce([np.roll(inside, step, axis) for axis in (0, 1) for step in (1, -1)])
    field[~inside] = 0
    for _ in range(trim+5):
        edge = np.zeros_like(inside)
        for axis in (0, 1):
            for step in (1, -1):
                y, x = np.nonzero(np.roll(inside, step, axis) & ~inside)
                field[y, x] = field[y-(1-axis)*step, x-axis*step]
                edge[y, x] = True
        inside |= edge


def _at(field, uv):
    """Bilinear samples of a map, as the renderer takes them."""
    pos = np.clip(uv*len(field)-.5, 0, len(field)-1.001)
    i = pos.astype(int)
    x, y = i[..., 0], i[..., 1]
    u, v = np.moveaxis(pos-i, -1, 0)[..., None]
    return (field[y, x]*(1-u)+field[y, x+1]*u)*(1-v)+(field[y+1, x]*(1-u)+field[y+1, x+1]*u)*v


def _close_hands(field, hands, mesh, uv, vertices, reach=5):
    """Gains by the vertex leave the finer differences along the seam of the
    hand, which show as a straight edge. Give both sides the same colour all
    along it, and let the change fade within a few texels."""
    size = len(field)
    starts = np.empty(len(mesh.polygons), np.int32)
    mesh.polygons.foreach_get('loop_start', starts)
    count = np.diff(starts, append=len(uv))
    after = np.arange(1, len(uv)+1)
    after[starts+count-1] = starts
    edges = np.column_stack((np.arange(len(uv)), after))[(hands > 0) & (hands[after] > 0)]
    ends = vertices[edges]
    turned = ends[:, 0] > ends[:, 1]
    edges[turned], ends[turned] = edges[turned][:, ::-1], ends[turned][:, ::-1]
    order = np.lexsort(ends.T)
    edges, ends = edges[order], ends[order]
    pair = np.flatnonzero((ends[1:] == ends[:-1]).all(axis=1))
    sides = uv[np.stack((edges[pair], edges[pair+1]))]
    sides = sides[:, np.abs(sides[0]-sides[1]).max(axis=(1, 2)) > .004]
    t = np.linspace(0, 1, 6)[:, None]
    sides = sides[:, :, None, 0]*(1-t)+sides[:, :, None, 1]*t
    wide = int(2.5*reach)
    # The samples lie between texels, so a second round takes up the rest.
    for _ in range(2):
        own = _at(field, sides)
        miss = (own.mean(axis=0)-own).reshape(-1, field.shape[2])
        change = np.zeros_like(field)
        weight = np.full((size, size, 1), 1e-20)
        near = np.zeros((size, size, 1), np.float32)
        for (px, py), value in zip((sides*size-.5).reshape(-1, 2), miss):
            box = tuple(slice(max(0, int(p)-wide), int(p)+wide+2) for p in (py, px))
            y, x = np.ogrid[box[0].start:min(size, box[0].stop), box[1].start:min(size, box[1].stop)]
            far = ((x-px)**2+(y-py)**2)[:, :, None]
            fade = np.exp(-far/(2*reach**2))
            # The nearest samples decide, those further off only fill in.
            share = np.exp(-far/2.9)+1e-6*fade
            change[box] += share*value
            weight[box] += share
            near[box] = np.maximum(near[box], fade)
        field += change/weight*near


LIPS = 1.       # strength of the red of the lips
SOCKETS = .35   # and of the brown and the fine lines round the eyes of an adult


def sockets(age):
    """The same share at any age. The lids of the youngest are pale and smooth."""
    return float(np.interp(age, (2, 13, 20), (min(.3, SOCKETS), SOCKETS, SOCKETS)))


def _lips(source, chart):
    """Distance from the line between the lips in mm, and the angle around it."""
    out = np.tile([30., 0, 0], (len(source.rest), 1))
    ok = chart.known
    out[chart.ids[ok], 0] = np.clip(chart.d[ok], -20, 30)
    out[chart.ids[ok], 1:] = chart.wave[ok]
    return out


def _regions(source, chart):
    """Only sample the head, upper neck and hands. Fade to neutral at the joins."""
    xyz = source.rest
    neck = source.marker(xyz, 'joint-neck')
    head = (xyz[:, 2]-neck[2])/.043
    head[np.abs(xyz[:, 0]) > .135] = 0
    hand = np.zeros(len(xyz))
    for side in 'lr':
        wrist = source.marker(xyz, f'joint-{side}-hand')
        axis = wrist-source.marker(xyz, f'joint-{side}-elbow')
        axis /= np.linalg.norm(axis)
        along = (xyz-wrist) @ axis
        close = np.linalg.norm(xyz-wrist-along[:, None]*axis, axis=1) < .085
        hand[close] = np.maximum(hand[close], along[close]/.036)
    mask = np.maximum(_smooth(head), _smooth(hand))
    lips, ears = np.zeros(len(xyz)), np.zeros(len(xyz))
    lips[source.groups['lips']] = 1
    ears[source.groups['ears']] = 1
    # Measure the source tint on the cheeks. The forehead and bridge of
    # the nose are slightly glossier. Soften baked stubble under hairstyles.
    eye = source.marker(xyz, 'joint-l-eye')
    x, y, z = np.abs(xyz[:, 0]), xyz[:, 1]-eye[1], xyz[:, 2]-eye[2]
    front = _smooth((.05-y)/.05)
    cheek = front*np.exp(-((x-.044)/.025)**2-((z+.025)/.023)**2)
    nose = front*np.exp(-(x/.019)**2-((z+.006)/.055)**2)
    lids = _smooth((.025-np.sqrt((x-abs(eye[0]))**2+y*y+z*z))/.006)
    socket = front*_smooth((1-np.hypot((x-abs(eye[0]))/.036, z/.028))/.4)
    scalp = _smooth((z+.03)/.084)*_smooth((y+.015)/.06)
    mask *= 1-.86*scalp*(1-ears)
    return np.column_stack((mask, lips, ears, _smooth(hand), cheek, nose, _ear_shadow(source), lids, socket,
                            _lips(source, chart))).astype(np.float32)


def _raster(mesh, uv, values, size):
    """Barycentric masks in texel centres, in Blender's bottom-up order."""
    image = np.zeros((size, size, values.shape[1]), np.float32)
    mesh.calc_loop_triangles()
    faces = np.empty((len(mesh.loop_triangles), 3), np.int32)
    mesh.loop_triangles.foreach_get('loops', faces.ravel())
    texels = uv*size-.5
    for ids in faces[(values[faces, 0] > 0).all(axis=1)]:
        points = texels[ids]
        x0, y0 = np.maximum(0, np.ceil(points.min(axis=0)).astype(int))
        x1, y1 = np.minimum(size, np.floor(points.max(axis=0)).astype(int)+1)
        if x0 >= x1 or y0 >= y1:
            continue
        a, b, c = points
        bx, by = b-a
        cx, cy = c-a
        area = bx*cy-by*cx
        if abs(area) < 1e-8:
            continue
        y, x = np.ogrid[y0:y1, x0:x1]
        u = ((x-a[0])*cy-(y-a[1])*cx)/area
        v = (-(x-a[0])*by+(y-a[1])*bx)/area
        inside = (u >= 0) & (v >= 0) & (u+v <= 1)
        p, q, r = values[ids]
        image[y0:y1, x0:x1][inside] = p+u[inside, None]*(q-p)+v[inside, None]*(r-p)
    return image


def _sample(assets, asset, mask):
    """Limit the source to the CC0 adult entries in the system pack."""
    info = json.loads((assets/'packs/makehuman_system_assets.json').read_text(encoding='utf-8'))[asset]
    if (info['license'], info['author'], info['type']) != ('CC0', 'makehuman_system', 'skins'):
        raise ValueError('Expected the CC0 MakeHuman system skin '+asset)
    filename = asset.replace('caucasian', 'lightskinned')+'_diffuse.png'
    image = bpy.data.images.load(str(assets/'skins'/asset/filename), check_existing=False)
    try:
        if tuple(image.size) != mask.shape[::-1]:
            raise ValueError('Expected the 2048 px MakeHuman system map')
        image.colorspace_settings.name = 'Non-Color'
        pixels = np.empty((*mask.shape, 4), np.float32)
        image.pixels.foreach_get(pixels.ravel())
        return pixels[mask, :3]
    finally:
        bpy.data.images.remove(image)


def _detail(assets, asset, regions, gain=None):
    """Normalise the sampled pigment to a common tint, preserving local colour."""
    inside = regions[:, :, 0] > 0
    colour = _sample(assets, asset, inside)
    if gain is not None:
        colour *= gain[inside]
    fade, lips, ears, hand, cheek, nose, shadow, lids, socket, reach, cos, sin = regions[inside].T
    # Match the hand and face to the same neutral reference independently.
    reference = np.median(colour[cheek > .55], axis=0)
    hands = np.median(colour[hand > .95], axis=0)
    colour /= np.where((hand > 0)[:, None], hands, reference)
    pigment = np.maximum(colour, .06)**1.42
    pigment[:, 0] *= 1+.038*cheek+.044*ears
    pigment[:, 1] *= 1-.036*cheek-.05*ears-.095*lips
    pigment[:, 2] *= 1-.013*cheek-.025*ears
    pigment *= 1-.68*shadow[:, None]
    # The source paints the slit of a closed eye where the lids meet. Keep it
    # to the pink of a lid margin, since the skin there shows at the corners.
    pigment = np.clip(pigment, lids[:, None]*[.82, .67, .64], 2-.98*lids[:, None])
    pigment = 1+(pigment-1)*(1-(1-SOCKETS)*socket)[:, None]
    # Behind the line where the lips meet the skin turns into wet mucosa.
    lining = _smooth((-1.5-reach)/5)[:, None]
    pigment = pigment*(1-lining)+lining*[.98, .43, .42]
    pigment[:, 1:] *= 1-.10*(lips*_smooth((9-reach)/9)*(1-lining[:, 0]))[:, None]
    pigment = 1+(pigment-1)*(1-(1-LIPS)*lips*(1-lining[:, 0]))[:, None]
    # Channels 0..2 are linear RGB. Channel 3 adjusts the roughness, channel 4
    # is relief and channel 5 mutes the pores.
    detail = np.zeros((*inside.shape, 6), np.float32)
    detail[inside, :3] = (pigment-1)*fade[:, None]
    near = np.maximum(lips, _smooth((2-reach)/3))
    gloss = np.interp(reach, (-6, -1.5, 2, 6, 11, 16), (-.41, -.38, -.28, -.16, -.09, -.03))
    detail[inside, 3] = (near*gloss-.08*nose+.015*hand+.025*(1-pigment[:, 1])*(1-near))*fade
    # Furrows run across the red of the lips, deepest in the middle.
    angle = np.arctan2(sin, cos)
    furrow = sum(a*np.abs(np.sin(n*angle+phase+.10*reach*np.sin(3*angle+phase)))**.6
                 for a, n, phase in ((.5, 23, .4), (.3, 37, 1.9), (.2, 61, 4.1)))
    band = lips*_smooth((reach+1)/4)*_smooth((15-reach)/6)
    detail[inside, 4] = .13*band*furrow
    detail[inside, 5] = near

    # Colours a few texels past the edge, so mipmaps and bilinear filtering
    # cannot expose it.
    _rim(detail, inside)
    return detail


def _resize(field, size):
    """Bilinear interpolation at texel centres, one scalar channel at a time."""
    if len(field) == size:
        return field
    pos = (np.arange(size, dtype=np.float32)+.5)*(len(field)/size)-.5
    i = np.clip(pos, 0, len(field)-1).astype(int)
    j = np.minimum(i+1, len(field)-1)
    w = np.clip(pos-i, 0, 1).astype(np.float32)
    row = field[:, i]*(1-w)+field[:, j]*w
    return row[i]*(1-w[:, None])+row[j]*w[:, None]


def _maps(detail, size):
    """Generate tonal variation and fine pores at the output resolution."""
    rng = np.random.default_rng(625)
    variation = _resize(rng.standard_normal((144, 144), dtype=np.float32), size)
    # Repeat only the sub-millimetre grain. The broader variation and
    # portrait detail remain unique. Repetition compresses well in PNG.
    grain = np.tile(rng.standard_normal((size, 384), dtype=np.float32), (1, size//384+1))[:, :size]
    pixels = np.ones((size, size, 4), np.float32)
    tint = .8+.009*variation-.012*np.maximum(grain-1.6, 0)
    for channel in range(3):
        value = tint*(1+_resize(detail[:, :, channel], size))
        # Byte-backed Blender images take encoded samples.
        pixels[:, :, channel] = 1.055*np.clip(value, .0032, 1)**(1/2.4)-.055
    yield 'Albedo', pixels
    pixels[:, :, 0] = 1
    pixels[:, :, 1] = .57+.018*variation+_resize(detail[:, :, 3], size)
    pixels[:, :, 2] = 0
    yield 'Roughness', pixels

    # A sparse field of pinpricks surrounded by finer relief. Derivatives
    # use increasing U and V for the glTF tangent-space normal convention.
    # Extract shallow creases, excluding the broader colour variations.
    field = detail[:, :, 1]
    creases = field-sum(np.roll(field, step, axis) for axis in (0, 1) for step in (2, -2))*.25
    # The rarest grains would square into lone holes, so depth ends at 2.5.
    pores = .012*np.minimum(grain, 2.5)-.045*np.clip(grain-1.1, 0, 1.4)**2+.13*_resize(creases, size)
    height = pores*(1-.92*np.clip(_resize(detail[:, :, 5], size), 0, 1))+_resize(detail[:, :, 4], size)
    du = np.roll(height, 1, 1)-np.roll(height, -1, 1)
    dv = np.roll(height, 1, 0)-np.roll(height, -1, 0)
    scale = .5/np.sqrt(1+du*du+dv*dv)
    pixels[:, :, 0] = .5+du*scale
    pixels[:, :, 1] = .5+dv*scale
    pixels[:, :, 2] = .5+scale
    yield 'Normal', pixels


def _material(material, maps):
    nodes, links = material.node_tree.nodes, material.node_tree.links
    bs = next(n for n in nodes if n.type == 'BSDF_PRINCIPLED')
    textures = {}
    for i, (name, pixels) in enumerate(maps):
        image = bpy.data.images.new('Skin_'+name, width=len(pixels), height=len(pixels), alpha=False)
        image.colorspace_settings.name = 'sRGB' if name == 'Albedo' else 'Non-Color'
        image.pixels.foreach_set(pixels.ravel())
        image.update()
        image.pack()
        tex = nodes.new('ShaderNodeTexImage')
        tex.image = image
        tex.location = (-750, 300-350*i)
        textures[name] = tex.outputs['Color']

    mix = nodes.new('ShaderNodeMix')
    mix.location = (-380, 300)
    mix.data_type = 'RGBA'
    mix.blend_type = 'MULTIPLY'
    mix.inputs[0].default_value = 1
    mix.inputs[6].default_value = (*[v/.8 for v in bs.inputs['Base Color'].default_value[:3]], 1)
    links.new(textures['Albedo'], mix.inputs[7])
    links.new(mix.outputs[2], bs.inputs['Base Color'])
    channels = nodes.new('ShaderNodeSeparateColor')
    channels.location = (-380, -50)
    links.new(textures['Roughness'], channels.inputs['Color'])
    links.new(channels.outputs['Green'], bs.inputs['Roughness'])
    normal = nodes.new('ShaderNodeNormalMap')
    normal.location = (-380, -400)
    links.new(textures['Normal'], normal.inputs['Color'])
    links.new(normal.outputs['Normal'], bs.inputs['Normal'])


def apply(source, body, material, assets, quality, chart):
    """Assign the skin before decimating so both meshes retain the same UVs."""
    uv, vertices = _copy_uv(source, body.data)
    if quality == 'low':
        return dict(quality=quality, resolution=0, assetIds=[], albedoReference=1)
    size = {'standard': 2048, 'studio': 4096}[quality]
    if assets is None:
        raise ValueError('Textured skin requires the MakeHuman system assets or --quality low')
    family = 'female' if source.macro['gender'] < .5 else 'male'
    asset = getattr(source, 'skin', 'middleage_caucasian_'+family)
    values = _regions(source, chart)[vertices]
    regions = _raster(body.data, uv, values, 2048)
    sheet = np.zeros((*regions.shape[:2], 3), np.float32)
    sheet[regions[:, :, 0] > 0] = _sample(assets, asset, regions[:, :, 0] > 0)
    # Both sides of a seam are matched by the colours that will show there.
    _rim(sheet, regions[:, :, 0] > 0)
    detail = _detail(assets, asset, regions, _match_hands(values[:, 3], source.rest[vertices], body.data, uv, vertices, sheet))
    _close_hands(detail[:, :, :3], values[:, 3], body.data, uv, vertices)
    _material(material, _maps(detail, size))
    return dict(quality=quality, resolution=size, assetIds=[asset], albedoReference=.8)
