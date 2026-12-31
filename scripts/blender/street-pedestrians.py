"""Pose Rocketbox street extras and export a compact, static GLB for each.

blender -b --factory-startup --python-exit-code 1 --python street-pedestrians.py -- SOURCE OUTPUT
SOURCE is the read-only 02-characters/export/glb directory.
"""
from pathlib import Path
import sys

import bpy
from mathutils import Vector


def aim(armature, name, direction):
    bone = armature.pose.bones[name]
    current = bone.tail - bone.head
    local = armature.matrix_world.to_3x3().inverted() @ Vector(direction)
    delta = current.rotation_difference(local).to_matrix().to_4x4()
    delta.translation = bone.head - delta @ bone.head
    bone.matrix = delta @ bone.matrix
    bpy.context.view_layer.update()


def build(source, target, person, gesture):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(source))
    armature = next(obj for obj in bpy.context.scene.objects if obj.type == 'ARMATURE')
    for side, sign in [('L', 1), ('R', -1)]:
        upper = f'Bip01 {side} UpperArm'
        forearm = f'Bip01 {side} Forearm'
        aim(armature, upper, (sign * .22, -.10, -1.0))
        aim(armature, forearm, (sign * .15, -.62, -.65) if side == gesture else (sign * -.13, -.15, -1.0))
    depsgraph = bpy.context.evaluated_depsgraph_get()
    baked = []
    for original in tuple(bpy.context.scene.objects):
        if original.type != 'MESH' or not any(mod.type == 'ARMATURE' for mod in original.modifiers):
            continue
        posed = original.evaluated_get(depsgraph)
        data = bpy.data.meshes.new_from_object(posed, preserve_all_data_layers=True, depsgraph=depsgraph)
        data.transform(posed.matrix_world)
        figure = bpy.data.objects.new(person, data)
        bpy.context.collection.objects.link(figure)
        baked.append(figure)
    assert baked, 'No posed meshes exported'
    bpy.ops.object.select_all(action='DESELECT')
    low = min(v.co.z for obj in baked for v in obj.data.vertices)
    for obj in baked:
        for v in obj.data.vertices:
            v.co.z -= low
        obj.select_set(True)
    bpy.context.view_layer.objects.active = baked[0]
    for image in bpy.data.images:
        if max(image.size) > 512:
            ratio = 512 / max(image.size)
            image.scale(round(image.size[0] * ratio), round(image.size[1] * ratio))
            image.pack()
    bpy.ops.export_scene.gltf(filepath=str(target), use_selection=True, export_animations=False,
                              export_image_format='JPEG', export_image_quality=84, export_skins=False)


if __name__ == '__main__':
    source, output = map(Path, sys.argv[sys.argv.index('--') + 1:])
    output.mkdir(parents=True, exist_ok=True)
    for person, gesture in [('CasualFemale', 'R'), ('CasualMale', 'L'), ('Elderly', None)]:
        name = f'SM_Character_Ped_{person}.glb'
        build(source / name, output / name, person, gesture)
