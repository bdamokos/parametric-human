"""The skeleton and the skin weights.

MPFB's game rig supplies the joints and weights of the trunk and limbs, hands.py
those of the hands. Half-angle helpers and the collarbone patch spread deep bends
over more skin.
"""
import bpy
import numpy as np
from mathutils import Vector

from . import hands, shoulder
from .source import smooth

HELPERS = {'thigh_half': 'thigh', 'calf_half': 'calf', 'upperarm_half': 'upperarm',
           **{f'{digit}_0{k}_half': f'{digit}_0{k}' for digit in hands.FINGERS for k in (1, 2)}}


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
    for side in 'lr':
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
    hands.weights(source, rest, w, column)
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
        # The skin over the upper shoulder blade rises with the collarbone.
        cap = source.end(rest, source.rig['upperarm_'+side]['head'])
        blade = np.linalg.norm((p-cap-np.array([0, .06, -.02])*size)/(np.array([.12, .10, .11])*size), axis=1)
        patch = smooth(1, .1, blade)*(p[:, 0]*(1 if side == 'l' else -1) > .015*size)
        spine = [column[name] for name in ('spine_01', 'spine_02', 'spine_03')]
        w[:, column['clavicle_'+side]] += patch*w[:, spine].sum(axis=1)
        w[:, spine] *= (1-patch)[:, None]
        even(near(cap+np.array([0, .05, -.05])*size, .065, .13)*smooth(0, .03*size, p[:, 1]-cap[1]), 30)
        # Ease the whole deltoid, including the front axillary fold. Split the
        # trunk share together so that a spine weight cannot bypass the helper.
        pivot = joints['upperarm_'+side]['head']
        # Keep collar and neck vertices out of the smoothing stencil.
        lateral = p[:, 0]*(1 if side == 'l' else -1)
        neck = joints['neck_01']['head'][2]
        free = smooth(.020*size, .125*size, lateral)*smooth(neck+.035*size, neck-.010*size, p[:, 2])
        anchor = w.copy()
        even(near(pivot, .095, .165), 14)
        split([*spine, column['clavicle_'+side]], column['upperarm_'+side],
              column['upperarm_half_'+side], near(pivot, .18, .24))
        even(near(pivot, .13, .215), 32)
        # Round the peak of the helper distribution. Vertices at either
        # end stay anchored, the centre follows the arc through the fold.
        helper = column['upperarm_half_'+side]
        share = .92*w[:, helper]
        w *= (1-share)[:, None]
        w[:, helper] += share
        w = anchor+free[:, None]*(w-anchor)

        # Measure along the humerus in units of its own length. The
        # shoulder cap follows the half rotation. The full arm rotation
        # takes over gradually towards the elbow.
        axis = joints['lowerarm_'+side]['head']-pivot
        along = (p-pivot) @ axis / (axis @ axis)
        arm = column['upperarm_'+side]
        carry = smooth(.4, -.4, along)*w[:, arm]
        w[:, arm] -= carry
        w[:, helper] += carry
    shoulder.weights(w, p, joints, column, size)
    # Subtracting the fifth weight leaves four without a jump where one drops out.
    w = np.maximum(w-np.partition(w, -5, axis=1)[:, [-5]], 0)
    w[w < 1e-4] = 0
    return names, w/w.sum(axis=1, keepdims=True)


def skin(obj, names, matrix):
    for j, name in enumerate(names):
        ids = np.flatnonzero(matrix[:, j])
        if len(ids):
            group = obj.vertex_groups.new(name=name)
            for i in ids:
                group.add([int(i)], float(matrix[i, j]), 'REPLACE')
