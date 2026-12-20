"""Load with -P before wardrobe-render.py for the full-length studio setup."""
import bpy
from bpy.app.handlers import persistent
from mathutils import Vector


@persistent
def dress_studio(scene):
    # The camera orbits the model. Rotate the modifiers with it but leave
    # their heights and distances to the model unchanged for detail shots.
    camera = scene.camera
    if camera.data.type == 'ORTHO':
        scene.objects['Sweep light'].data.color = (1, .97, .94)
        surface = scene.objects['Sweep'].data.materials[0].node_tree.nodes['Principled BSDF']
        surface.inputs['Base Color'].default_value = (.13, .125, .118, 1)
        return
    rotation = camera.rotation_euler.to_quaternion()
    up = Vector((0, 0, 1))
    right = rotation @ Vector((1, 0, 0))
    front = right.cross(up).normalized()

    def place(name, offset, target, power, size, colour, reflect=True):
        obj = scene.objects.get(name)
        if obj is None:
            obj = bpy.data.objects.new(name, bpy.data.lights.new(name, 'AREA'))
            scene.collection.objects.link(obj)
        obj.location = offset
        obj.rotation_euler = (target - offset).to_track_quat('-Z', 'Y').to_euler()
        obj.visible_glossy = reflect
        light = obj.data
        light.energy, light.color = power, colour
        light.shape = 'RECTANGLE' if len(size) == 2 else 'DISK'
        light.size = size[0]
        if len(size) == 2:
            light.size_y = size[1]

    # Feather a tall key across the chest and down to the toe. The large
    # fill opens the shadows without a second white reflection in the eyes.
    place('Key', front * 1.39 - right * 2.32 + up * 2.68, up * 1.1 + right * .25,
          202, (1.06, 2.21), (1, .945, .89))
    place('Fill', front * 2.05 + right * 1.85 + up * 1.5, up * .94,
          18, (2.5,), (.90, .94, 1), reflect=False)
    place('Rim', -front * 1.3 + right * 1.22 + up * 1.98, up * 1.05,
          68, (.40, 1.95), (.98, .99, 1))
    place('Catchlight', front * 1.85 - right * .28 + up * 1.79, up * 1.62,
          4.5, (.30,), (1, .96, .91))
    place('Sweep light', -front * 1.23 - right * .43 + up * 1.16, -front * 2.30 + up * 1.61,
          34, (2.0,), (1, .985, .96))

    scene.world.color = (.049, .048, .047)
    sweep = scene.objects['Sweep'].data.materials[0]
    surface = sweep.node_tree.nodes['Principled BSDF'].inputs
    surface['Base Color'].default_value = (.41, .399, .38, 1)
    surface['Specular IOR Level'].default_value = .17

    # Focus on the front panel. Stop down for close work to hold the
    # buttons and both lapels inside the depth of field.
    distance = camera.location.dot(front)
    detail = distance < 3
    # Keep both turned edges in focus for textile studies. On the macro
    # lens they can be several centimetres apart along the optical axis.
    camera.data.dof.use_dof = camera.data.ortho_scale > .3
    camera.data.dof.focus_distance = distance - (.09 if detail else .075)
    camera.data.dof.aperture_fstop = 13 if detail else 8
    camera.data.dof.aperture_blades = 9
    print('Worn studio:', camera.data.lens, 'mm, f/', camera.data.dof.aperture_fstop, flush=True)


bpy.app.handlers.render_init.append(dress_studio)
