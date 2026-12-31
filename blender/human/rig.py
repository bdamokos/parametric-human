"""The skeleton and the skin weights.

MPFB's game rig supplies the joints and weights of the trunk and limbs, hands.py
those of the hands. Half-angle helpers and the collarbone patch spread deep bends
over more skin, forearm.py those of the turn of the palm.
"""
import bpy
import numpy as np
from mathutils import Vector

from . import even_hinges, forearm, hands, hinge, shoulder
from .source import smooth

HELPERS = {'thigh_half': 'thigh', 'calf_half': 'calf', 'upperarm_half': 'upperarm', 'lowerarm_half': 'lowerarm',
           **{f'{digit}_0{k}_half': f'{digit}_0{k}' for digit in hands.FINGERS for k in (1, 2)},
           **{f'{digit}_01_pad': f'{digit}_02' for digit in hands.FINGERS}}


def joints(source, rest, eyes):
    """Rest head, tail, roll and parent for every joint, in metres."""
    result = {}
    for name, info in source.rig.items():
        result[name] = dict(head=source.joint(rest, info['head']), tail=source.joint(rest, info['tail']),
                            roll=info['roll'], parent=info['parent'] or None)
    hands.joints(source, rest, result)
    shoulder.joints(source, result)
    for helper, bone in HELPERS.items():
        for side in 'lr':
            result[f'{helper}_{side}'] = dict(result[f'{bone}_{side}'])
    forearm.joints(result)
    size = source.height/1.745
    for side in 'lr':
        lower = result['lowerarm_'+side]
        for bone, ids in zip(('upperarm', 'lowerarm'), hinge.anchors(rest[source.body], result, side, size)):
            points = source.body[ids]
            middle = rest[points].mean(axis=0)
            result[f'{bone}_fold_{side}'] = dict(lower, parent=f'{bone}_{side}', skin=points, head=middle, tail=middle+lower['tail']-lower['head'])
        centre, radius = eyes[side]
        result['eye_'+side] = dict(head=centre, tail=centre+[0, -radius, 0], roll=0, parent='head')
    return result


def offsets(source, delta, eye_centres, anchors):
    """How far one target moves each joint."""
    moved = {name: source.end(delta, info['head']) for name, info in source.rig.items()}
    moved.update({name: weight @ delta[ids] for name, (ids, weight) in anchors.items()})
    shoulder.offsets(moved)
    for helper, bone in HELPERS.items():
        for side in 'lr':
            moved[f'{helper}_{side}'] = moved[f'{bone}_{side}']
    moved.update({f'{name}_{side}': moved['lowerarm_'+side] for name in forearm.STATIONS for side in 'lr'})
    return {**moved, **{'eye_'+side: value for side, value in eye_centres.items()}}


def armature(joints):
    data = bpy.data.armatures.new('Human')
    obj = bpy.data.objects.new('Human', data)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.mode_set(mode='EDIT')
    for name, joint in joints.items():
        bone = data.edit_bones.new(name)
        bone.head, bone.tail, bone.roll = joint['head'], joint['tail'], joint['roll']
        if 'pad' in joint:
            # +Y runs along the digit and +X is its flexion axis.
            bone.align_roll(Vector(joint['pad']))
    for name, joint in joints.items():
        if joint['parent']:
            data.edit_bones[name].parent = data.edit_bones[joint['parent']]
    bpy.ops.object.mode_set(mode='OBJECT')
    return obj


def weights(source, rest, joints):
    """Weights per body vertex: (names, matrix)."""
    names = [name for name in joints if not name.startswith('eye_')]
    column = {name: i for i, name in enumerate(names)}
    full = np.zeros((len(rest), len(names)))
    for name, pairs in source.weights.items():
        if pairs:
            ids, values = np.array(pairs).T
            full[ids.astype(int), column[name]] = values
    w, p = full[source.body], rest[source.body]
    w /= w.sum(axis=1, keepdims=True).clip(1e-9)
    hands.weights(source, rest, w, column, broad=True)
    size, edges = source.height/1.745, source.edges
    degree = np.bincount(edges.ravel(), minlength=len(w)).clip(1)[:, None]

    def even(region, passes):
        nonlocal w
        active = np.flatnonzero((w[region > 0] > 1e-5).any(axis=0))
        for _ in range(passes):
            part = w[:, active]
            total = np.zeros_like(part)
            np.add.at(total, edges[:, 0], part[edges[:, 1]])
            np.add.at(total, edges[:, 1], part[edges[:, 0]])
            w[:, active] = part+.5*region[:, None]*(total/degree-part)

    def near(centre, inner, outer):
        return smooth(outer*size, inner*size, np.linalg.norm(p-centre, axis=1))

    def split(parents, bone, helper, reach):
        """Route the blend between two joints through the half-angle helper."""
        a, b = w[:, parents].sum(axis=1), w[:, bone].copy()
        total = a+b
        share = np.divide(b, total, out=np.zeros_like(b), where=total > 1e-9)
        both = (reach > 0) & (a > 1e-4) & (b > 1e-4)
        keep = np.divide(total*np.maximum(0, 1-2*share), a, out=np.zeros_like(a), where=a > 1e-9)
        w[both, helper] = (total*(1-abs(2*share-1)))[both]
        for parent in parents:
            w[both, parent] *= keep[both]
        w[both, bone] = (total*np.maximum(0, 2*share-1))[both]

    hips = {s: joints['thigh_'+s]['head'] for s in 'lr'}
    middle = .5*(hips['l']+hips['r'])
    # The centre of the pelvis stays with the pelvis, the crease around it softens.
    centre = smooth(.05*size, .012*size, abs(p[:, 0]))*smooth(middle[2]+.06*size, middle[2], p[:, 2])
    centre *= smooth(middle[2]-.16*size, middle[2]-.11*size, p[:, 2])
    w *= (1-centre)[:, None]
    w[:, column['pelvis']] += centre
    even((1-centre**2)*np.maximum(near(hips['l'], .10, .19), near(hips['r'], .10, .19)), 28)
    for side in 'lr':
        knee = joints['calf_'+side]['head']
        even(near(knee, .05, .085), 12)
        split([column['pelvis']], column['thigh_'+side], column['thigh_half_'+side], near(hips[side], .2, .25))
        split([column['thigh_'+side]], column['calf_'+side], column['calf_half_'+side], near(knee, .1, .15))
    shoulder.weights(source, w, names)
    for side in 'lr':
        hinge.weights(w, p, edges, joints, column, side, size)
        forearm.weights(w, p, joints, column, side)
    even_hinges.weights(w, p, {name: np.array(joint['head']) for name, joint in joints.items()}, column, size, np.array([0, 0, 1.]), np.array([0, -1., 0]))
    return names, four(w)


def four(w):
    """At most four weights a point. Subtracting the fifth leaves them without a jump where one drops out."""
    if w.shape[1] > 4:
        w = np.maximum(w-np.partition(w, -5, axis=1)[:, [-5]], 0)
    w[w < 1e-4] = 0
    return w/w.sum(axis=1, keepdims=True).clip(1e-9)


def skin(obj, names, matrix):
    # A point of the finer face lies between others and may have the joints of all.
    matrix = four(matrix.copy())
    for j, name in enumerate(names):
        ids = np.flatnonzero(matrix[:, j])
        if len(ids):
            group = obj.vertex_groups.new(name=name)
            for i in ids:
                group.add([int(i)], float(matrix[i, j]), 'REPLACE')
