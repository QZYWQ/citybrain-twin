"""Shared Rocketbox mesh preparation, clip encoding and distribution metadata."""
import hashlib
import json
import struct
import subprocess
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector as V, Quaternion as Q, Matrix

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / 'design-motion-library/02-characters/export/glb/SM_Character_Ped_CasualFemale.glb'
SIDES = ('Left', 'Right')


def prepare(path, *, articulated=False):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(SRC))
    rig = next(x for x in bpy.context.scene.objects if x.type == 'ARMATURE')
    mesh = next(x for x in bpy.context.scene.objects if x.type == 'MESH' and x.vertex_groups)
    bpy.ops.object.select_all(action='DESELECT')
    for obj in (rig, mesh):
        obj.select_set(True)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    rig.name, mesh.name = 'Humanoid', 'CityRunner'
    names = {'Pelvis': 'Hips', **{k:k for k in ('Spine','Spine1','Spine2','Neck','Head')}}
    for side in SIDES:
        for old, new in zip(('Thigh','Calf','Foot','Clavicle','UpperArm','Forearm','Hand'),
                            ('UpLeg','Leg','Foot','Shoulder','Arm','ForeArm','Hand')):
            names[side[0]+' '+old] = side+new
        for i, digit in enumerate(('Thumb','Index','Middle','Ring','Pinky')):
            for suffix, joint in (('',1), ('1',2)):
                names[f'{side[0]} Finger{i}{suffix}'] = f'{side}Hand{digit}{joint}'
    for old, new in names.items():
        rig.data.bones['Bip01 '+old].name = new
    bpy.ops.object.mode_set(mode='EDIT')
    bones = rig.data.edit_bones
    for side in SIDES:
        bones[side+'UpLeg'].parent = bones['Hips']
        bones[side+'Shoulder'].parent = bones['Spine2']
        if articulated:
            foot = bones[side+'Foot']
            toe = bones.new(side+'Toe0')
            toe.parent = foot
            toe.head = foot.head + V((.022 if side=='Left' else -.022, -.108, -.075))
            toe.tail = toe.head + V((0,0,.05))
    for b in bones:
        b.tail = b.head + V((0,0,.05))
        b.roll = 0
    bpy.ops.object.mode_set(mode='OBJECT')
    bpy.context.view_layer.objects.active = mesh
    # Weld coincident split normals before subdivision, retaining UV seams.
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.remove_doubles(threshold=.00001)
    bpy.ops.object.mode_set(mode='OBJECT')
    if mesh.data.has_custom_normals:
        bpy.ops.mesh.customdata_custom_splitnormals_clear()
    for kind in ('SUBSURF','DECIMATE'):
        mod = mesh.modifiers.new(kind,kind)
        if kind == 'SUBSURF':
            mod.levels = 1
        else:
            mod.ratio = .435
            mod.use_collapse_triangulate = True
        mesh.modifiers.move(len(mesh.modifiers)-1,0)
        bpy.ops.object.modifier_apply(modifier=mod.name)
    for poly in mesh.data.polygons:
        poly.use_smooth = True
    # Flat shoes have a rigid outsole. Keep the upper ankle blend.
    for v in mesh.data.vertices:
        p = mesh.matrix_world @ v.co
        if p.z < .09:
            for g in list(v.groups):
                mesh.vertex_groups[g.group].remove([v.index])
            side = 'Left' if p.x>0 else 'Right'
            weight = 0
            if articulated:
                name = side+'Toe0'
                group = mesh.vertex_groups.get(name) or mesh.vertex_groups.new(name=name)
                dz = -p.y + rig.data.bones[name].head_local.y
                weight = max(0, min(1, .5 + dz/.045))
                if weight:
                    group.add([v.index],weight,'REPLACE')
            if weight < 1:
                mesh.vertex_groups[side+'Foot'].add([v.index],1-weight,'REPLACE')
    for m in mesh.data.materials:
        tree = m.node_tree
        bsdf = next(n for n in tree.nodes if n.type=='BSDF_PRINCIPLED')
        for name, value in [('Metallic',0), ('Specular IOR Level',.5), ('Roughness',.74)]:
            socket = bsdf.inputs[name]
            for link in list(socket.links):
                tree.links.remove(link)
            socket.default_value = value
        for node in list(tree.nodes):
            if node.type=='NORMAL_MAP':
                node.inputs['Strength'].default_value = .76
            if node.type=='SEPARATE_COLOR':
                # Preserve source fabric/skin contrast within dielectric roughness ranges.
                image = node.inputs[0].links[0].from_node.image
                image.scale(1024,1024)
                pixels = np.empty(len(image.pixels),dtype=np.float32)
                image.pixels.foreach_get(pixels)
                pixels[1::4] = (.42 if 'head' in m.name else .55) + .30*pixels[1::4]
                pixels[2::4] = 0
                image.pixels.foreach_set(pixels)
                image.pack()
                tree.links.new(node.outputs[1],bsdf.inputs['Roughness'])
        if 'opacity' in m.name:
            m.surface_render_method = 'DITHERED'
    bpy.ops.export_scene.gltf(filepath=str(path),use_selection=True,export_animations=False,
                              export_format='GLB',export_yup=True, export_all_influences=False)
    return [(p.x,p.z,-p.y) for v in mesh.data.vertices if (p:=mesh.matrix_world@v.co).z<.055]


def unpack(path):
    b = path.read_bytes()
    end = 20 + struct.unpack_from('<I',b,12)[0]
    return json.loads(b[20:end]),bytearray(b[end+8:])


def pack(path,doc,data):
    js = json.dumps(doc,separators=(',',':')).encode()
    js += b' '*(-len(js)%4)
    path.write_bytes(struct.pack('<4s4I',b'glTF',2,len(js)+28+len(data),len(js),0x4e4f534a)
                     +js+struct.pack('<II',len(data),0x004e4942)+data)


def rest(doc):
    nodes = doc['nodes']
    matrices, parents = {}, {}
    def visit(i, parent=None):
        n = nodes[i]
        name = n['name']
        x,y,z,w = n.get('rotation',[0,0,0,1])
        local = Matrix.LocRotScale(n.get('translation',[0,0,0]),Q((w,x,y,z)),n.get('scale',[1,1,1]))
        matrices[name] = matrices[parent] @ local if parent else local
        parents[name] = parent
        for j in n.get('children',[]):
            visit(j,name)
    for i in doc['scenes'][0]['nodes']:
        visit(i)
    return {k:m.translation for k,m in matrices.items()}, {k:m.to_quaternion() for k,m in matrices.items()}, parents


def bake(doc,data,name,frames,parents,rest_rot,duration):
    nodes = {n['name']:i for i,n in enumerate(doc['nodes'])}
    def accessor(rows,kind):
        a = np.asarray(rows,dtype='<f4')
        entry = dict(bufferView=len(doc['bufferViews']),componentType=5126,count=len(rows),type=kind)
        if kind=='SCALAR':
            entry.update(min=[float(a.min())],max=[float(a.max())])
        doc['bufferViews'].append(dict(buffer=0,byteOffset=len(data),byteLength=a.nbytes))
        data.extend(a.tobytes())
        doc['accessors'].append(entry)
        return len(doc['accessors'])-1
    anim = dict(name=name,channels=[],samplers=[])
    doc['animations'].append(anim)
    clock = accessor(np.linspace(0,duration,len(frames)),'SCALAR')
    def channel(bone,path,values,kind):
        anim['channels'].append(dict(sampler=len(anim['samplers']),target=dict(node=nodes[bone],path=path)))
        anim['samplers'].append(dict(input=clock,output=accessor(values,kind),interpolation='LINEAR'))
    channel('Hips','translation',[list(p) for p,_ in frames],'VEC3')
    for bone in frames[0][1]:
        values = []
        for _,rot in frames:
            parent = parents[bone]
            while parent and parent not in rot:
                parent = parents[parent]
            q = (rot.get(parent,Q())@rest_rot[parents[bone]]).inverted()@rot[bone]@rest_rot[bone]
            q.normalize()
            if values and q.dot(last)<0:
                q.negate()
            last = q
            values.append([q.x,q.y,q.z,q.w])
        channel(bone,'rotation',values,'VEC4')


def sole_geometry(vertices, bind):
    soles = {s: [V(pt) - bind[s + 'Foot'] for pt in vertices if (pt[0] > 0) == (s == 'Left')] for s in SIDES}
    legs = []
    for side, points in soles.items():
        flat = [v for v in points if v.y < min(p.y for p in points) + 0.009]
        legs.append(dict(
            bones=[side + k for k in ('UpLeg', 'Leg', 'Foot')],
            heel=list(min(flat, key=lambda v: v.z)),
            toe=list(max(flat, key=lambda v: v.z)),
        ))
    return soles, legs


def encode_webp(tmp, raw, target, doc, data):
    doc['buffers'][0]['byteLength'] = len(data)
    for m in doc['materials']:
        if m.get('alphaMode') == 'BLEND':
            m.update(alphaMode='MASK', alphaCutoff=0.37)
    pack(raw, doc, data)
    subprocess.run(['gltf-transform', 'dedup', raw, tmp / 'clean.glb'], check=True)
    subprocess.run(['gltf-transform', 'webp', tmp / 'clean.glb', target, '--quality', '90'], check=True)
    return unpack(target)


def write_manifest(target, doc, data, profile, durations, speeds, **motion):
    doc['asset']['extras'] = dict(citybrainPlayer=profile)
    pack(target, doc, data)

    textures = {}
    for i, img in enumerate(doc['images']):
        offset = doc['bufferViews'][img['bufferView']].get('byteOffset', 0)
        chunk = data[offset:offset + 32]
        if chunk[12:16] == b'VP8X':
            dims = [1 + int.from_bytes(chunk[k:k + 3], 'little') for k in (24, 27)]
        else:
            dims = struct.unpack_from('<HH', chunk, 26)
        textures[img.get('name', str(i))] = dims

    manifest = dict(
        file=target.name,
        bytes=target.stat().st_size,
        sha256=hashlib.sha256(target.read_bytes()).hexdigest(),
        source=str(SRC.relative_to(ROOT)),
        sourceSha256=hashlib.sha256(SRC.read_bytes()).hexdigest(),
        upstream='https://github.com/microsoft/Microsoft-Rocketbox/ Adults/Female_Adult_17',
        geometry='MIT, Microsoft 2020. See Rocketbox-LICENSE.md. Subdivision, decimation, new Humanoid bind axes, shoe weights and dielectric PBR.',
        **motion,
        axes='metres, +Y up, +Z forward',
        texturesWebP=textures,
        triangles=sum(doc['accessors'][p['indices']]['count'] // 3 for m in doc['meshes'] for p in m['primitives']),
        profile=profile,
        durationSeconds=durations,
        metresPerSecond=speeds,
        supportOrder='Left, Right. Normalized touchdown, flat, push, release.',
        tools=[
            'Blender ' + bpy.app.version_string,
            'gltf-transform ' + subprocess.check_output(['gltf-transform', '--version'], text=True).strip(),
        ],
    )
    target.with_name('MANIFEST.json').write_text(json.dumps(manifest, indent=2) + '\n')
    return manifest
