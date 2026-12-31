# Near Vehicles the size of their Far Vehicles (docs/stop-line-iter5.md, slice 2; ADR-0031). Takes the original bus or truck and
# makes it longer and taller by cutting and moving whole sections, so nothing is scaled unevenly: wheels stay round, windows keep
# their width. Body faces get their own untextured material, so each vehicle's paint reaches them; the bus gets lamps.
# All positions below are the model's own glTF coordinates: x across, y up, z along with the nose at +z.
# usage: blender -b --factory-startup -P scripts/blender/vehicles.py -- <bus|truck> <original.glb> <out.glb> <cuts.json>
import json
import math
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Vector

KIND, SOURCE, OUT, CUTS = sys.argv[sys.argv.index('--') + 1:]

SHARP = math.radians(40)         # truck: edges creased more than this stay hard (the bus's file has no normals: flat, as before)

BUS = {
    'cut_y': 16.5,               # above the wheels' tops (14.0) and the lamps (14.6), below every window's sill (18.6)
    'slab': (-15.95, 8.37),      # window pillar to window pillar between the axles: one whole pane and one whole roof hatch
    'copies': 2,
    'far_length': 11.5,          # the Far Vehicle's, and what fit: 'inside' scales the result to
    'far_width': 2.5,
    'height': 3.11,              # the hatches' top: the roof itself ends up at 2.97, either side of the Far Vehicle's 3.05
    'eps': 0.01,
}
TRUCK = {
    'cut_y': 1.086,              # above both wheel arches (0.94) and the headlights (1.075), below the door and the rear shutter
    'cut_z': -1.40,              # between the axles, behind the side stripe, ahead of the rear arch: only the load box gets longer
    'width_limit': 1.296,        # the load box's own rail: the fuel tanks and their straps come inside it
    'far_length': 8.4,
    'far_width': 2.4,
    'height': 3.21,              # the raised roof panel's top: the main flat roof ends up at 3.02, either side of the Far Vehicle's 3.15
    'eps': 0.0005,
}
GLASS = (0.03, 0.045, 0.06)      # the Far Vehicles' glass (layers/traffic.js)


def b_co(x, y, z):               # glTF to Blender
    return Vector((x, -z, y))


def g_co(v):                     # Blender to glTF
    return (v.x, v.z, -v.y)


def new_material(name, color):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    p.inputs['Base Color'].default_value = (*color, 1)
    p.inputs['Roughness'].default_value = 0.6
    p.inputs['Metallic'].default_value = 0
    return m


def palette_of(mesh):
    """Each textured material's pixels, for face_hex to look up."""
    images = {}
    for i, m in enumerate(mesh.materials):
        tex = next((n for n in (m.node_tree.nodes if m and m.node_tree else []) if n.type == 'TEX_IMAGE' and n.image), None)
        if tex:
            w, h = tex.image.size
            images[i] = (np.array(tex.image.pixels[:]).reshape(h, w, tex.image.channels), w, h)
    return images


def face_hex(f, uv, images):
    if f.material_index not in images:
        return None
    a, w, h = images[f.material_index]
    u = sum(l[uv].uv.x for l in f.loops) / len(f.loops) % 1
    v = sum(l[uv].uv.y for l in f.loops) / len(f.loops) % 1
    r, g, b = a[min(h - 1, int(v * h)), min(w - 1, int(u * w))][:3]
    return '%02x%02x%02x' % (round(r * 255), round(g * 255), round(b * 255))


def islands(bm, cell):
    """Faces joined by a shared position (the file repeats a vertex at every seam). Returns a list of lists of faces."""
    parent = {}

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    at = {}
    for f in bm.faces:
        parent[f.index] = f.index
    for f in bm.faces:
        for v in f.verts:
            k = tuple(round(c / cell) for c in v.co)
            if k in at:
                parent[find(f.index)] = find(at[k])
            else:
                at[k] = f.index
    groups = {}
    for f in bm.faces:
        groups.setdefault(find(f.index), []).append(f)
    return list(groups.values())


def box_of(faces):
    pts = [g_co(v.co) for f in faces for v in f.verts]
    return [min(p[i] for p in pts) for i in range(3)], [max(p[i] for p in pts) for i in range(3)]


def centre(f):
    return g_co(f.calc_center_median())


def plane_cut(bm, axis, at, eps):
    pt = [0, 0, 0]
    pt[axis] = at
    no = [0, 0, 0]
    no[axis] = 1
    bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], dist=eps * 1e-3, plane_co=b_co(*pt), plane_no=b_co(*no))


def band_cut(bm, axis, at, eps):
    """Two planes a hair apart. Everything past the second moves as one piece; the hair between becomes the new body."""
    plane_cut(bm, axis, at, eps)
    plane_cut(bm, axis, at + eps, eps)


def move(verts, x=0, y=0, z=0):
    d = b_co(x, y, z)
    for v in verts:
        v.co += d


def stay_flat_or_soft(bm, flat):
    if flat:
        for f in bm.faces:
            f.smooth = False
        return
    for f in bm.faces:
        f.smooth = True
    for e in bm.edges:
        e.smooth = not (len(e.link_faces) == 2 and e.calc_face_angle() > SHARP)


def finish(o, bm, flat):
    stay_flat_or_soft(bm, flat)
    bm.to_mesh(o.data)
    bm.free()
    o.data.update()


def load():
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)
    bpy.ops.import_scene.gltf(filepath=SOURCE)
    meshes = [o for o in bpy.data.objects if o.type == 'MESH']
    for o in meshes:
        o.data.transform(o.matrix_world)
        o.parent = None
        o.matrix_world.identity()
        bpy.context.view_layer.objects.active = o
        if o.data.has_custom_normals:
            bpy.ops.mesh.customdata_custom_splitnormals_clear()
    for o in list(bpy.data.objects):
        if o.type != 'MESH':
            bpy.data.objects.remove(o)
    return meshes


def bbox(objects):
    pts = [g_co(v.co) for o in objects for v in o.data.vertices]
    return [min(p[i] for p in pts) for i in range(3)], [max(p[i] for p in pts) for i in range(3)]


def make_bus(meshes):
    p = BUS
    o = meshes[0]
    me = o.data
    (lo, hi) = bbox([o])
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.faces.ensure_lookup_table()
    uv = bm.loops.layers.uv.active
    images = palette_of(me)
    # Materials: what the file paints with its palette and what is now its own.
    for name, color in (('Body', (1, 1, 1)), ('Window', GLASS), ('Headlights', (1, 1, 1)), ('TailLights', (1, 0.05, 0.03))):
        me.materials.append(new_material(name, color))
    index = {m.name: i for i, m in enumerate(me.materials)}

    groups = islands(bm, 0.02)
    report = {'islands': len(groups)}
    wheels, mirrors = [], []
    shell = max(groups, key=len)
    for g in groups:
        (a, b) = box_of(g)
        if b[1] <= 14.2 and a[1] < 0.2:
            wheels.append(g)
        elif max(abs(a[0]), abs(b[0])) > 23:
            mirrors.append(g)
        elif g is not shell and 11 < a[1] and b[1] < 15 and abs(a[2]) > 70 and abs(b[2]) > 70:
            if face_hex(g[0], uv, images) == 'eeeeee':              # the amber indicators stay as they are
                for f in g:
                    f.material_index = index['Headlights' if a[2] > 0 else 'TailLights']
    report.update(wheels=len(wheels), mirrors=len(mirrors))
    assert len(wheels) == 4 and len(mirrors) == 2, report

    body = window = 0
    for f in shell:
        c = face_hex(f, uv, images)
        if c == 'eeeeee':
            f.material_index = index['Body']; body += 1
        elif c == 'bfeaff':
            f.material_index = index['Window']; window += 1
    report.update(body_faces=body, window_faces=window)

    wheel_verts = {v for g in wheels for f in g for v in f.verts}

    # Width. The widest things are the mirrors and, by a little, two strips low on the tail's sides, and fit: 'inside' scales the
    # widest to the street's 2.5 m, which would leave the body narrow. Mirrors move in whole; those strips' 8 outermost vertices
    # give up at most 0.15 of a unit (8 mm when drawn). They are the only vertices anywhere that aren't moved as a whole section.
    z0, z1 = p['slab']
    module = z1 - z0
    added = module * p['copies'] - p['eps']
    length = hi[2] - lo[2] + added + p['eps']
    scale = p['far_length'] / length
    limit = p['far_width'] / scale / 2
    across = max(abs(lo[0]), abs(hi[0])) - limit
    moved = []
    for g in mirrors:
        (a, b) = box_of(g)
        side = 1 if a[0] > 0 else -1
        move({v for f in g for v in f.verts}, x=-side * across)
        moved.append({'side': side, 'from': [18.7, 26, 69.8], 'to': [25.1, 38.5, 78.8], 'by': across})
    clamped = 0
    for v in {v for f in shell for v in f.verts}:
        x = v.co.x
        if abs(x) > limit:
            v.co.x = limit if x > 0 else -limit
            clamped += 1
    raised = p['height'] / scale - (hi[1] - lo[1])

    # Higher: the whole upper part, on the plain panel below the sills.
    band_cut(bm, 1, p['cut_y'], p['eps'])
    bm.faces.ensure_lookup_table()
    move([v for v in bm.verts if v not in wheel_verts and g_co(v.co)[1] > p['cut_y'] + p['eps'] / 2], y=raised)

    # Longer: whole window panes copied in. The plane behind the slab is doubled and the sliver between the two taken out, so
    # the part behind can move off without pulling a face after it.
    for at in (z0 - p['eps'], z0, z1):
        plane_cut(bm, 2, at, p['eps'])
    bm.faces.ensure_lookup_table()
    sliver = [f for f in bm.faces if z0 - p['eps'] < centre(f)[2] < z0]
    bmesh.ops.delete(bm, geom=sliver, context='FACES_ONLY')
    bm.verts.ensure_lookup_table(); bm.faces.ensure_lookup_table()
    slab = [f for f in bm.faces if z0 < centre(f)[2] < z1 and not set(f.verts) & wheel_verts]
    behind = [v for v in bm.verts if g_co(v.co)[2] <= z0 - p['eps'] * 0.5]
    # Copies first, then the part behind makes room: otherwise a copy lands on verts still to be moved.
    made = []
    for k in range(1, p['copies'] + 1):
        ret = bmesh.ops.duplicate(bm, geom=slab + list({e for f in slab for e in f.edges}) + list({v for f in slab for v in f.verts}))
        made.append([g for g in ret['geom'] if isinstance(g, bmesh.types.BMVert)])
    move(behind, z=-added)
    for k, verts in enumerate(made, 1):
        move(verts, z=-module * k)
    rings = [v for v in bm.verts if any(abs(g_co(v.co)[2] - (z0 - module * k)) < p['eps'] * 2 for k in range(p['copies'] + 1))]
    bmesh.ops.remove_doubles(bm, verts=rings, dist=p['eps'] * 0.5)
    bm.faces.ensure_lookup_table()

    # The wheels go out as their own meshes, so they can be measured.
    wheel_set = {f for g in wheels for f in g}
    names = {}
    for g in wheels:
        (a, b) = box_of(g)
        names[('Wheel_' + ('F' if a[2] > 0 else 'R') + ('L' if a[0] > 0 else 'R'))] = g
    for name, g in names.items():
        part = bm.copy()
        part.faces.ensure_lookup_table()
        keep = {f.index for f in g}
        bmesh.ops.delete(part, geom=[f for f in part.faces if f.index not in keep], context='FACES')
        mesh = me.copy()
        mesh.name = name
        wheel = bpy.data.objects.new(name, mesh)
        bpy.context.collection.objects.link(wheel)
        finish(wheel, part, True)
    bmesh.ops.delete(bm, geom=list(wheel_set), context='FACES')
    finish(o, bm, True)
    report.update(scale=scale, across=across, clamped=clamped, raised=raised, added=added, module=module)
    json.dump({'cutY': p['cut_y'], 'raised': raised, 'slab': list(p['slab']), 'added': added, 'module': module, 'clampX': limit, 'movedAcross': moved, 'scale': scale}, open(CUTS, 'w'), indent=1)
    return report


def make_truck(meshes):
    p = TRUCK
    by = {o.name: o for o in meshes}
    t = by['Truck']
    wheels = [o for o in meshes if 'Wheel' in o.name]
    (lo, hi) = bbox(meshes)
    me = t.data
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=1e-5)
    bm.faces.ensure_lookup_table()
    uv = bm.loops.layers.uv.active
    images = palette_of(me)
    for name, color in (('Body', (1, 1, 1)), ('Window', GLASS)):
        me.materials.append(new_material(name, color))
    index = {m.name: i for i, m in enumerate(me.materials)}

    body = window = 0
    for f in bm.faces:
        c = face_hex(f, uv, images)
        x, y, z = centre(f)
        if c in ('c0bfbc', '939e3e') or (c == '757a6a' and y > 2.3):
            f.material_index = index['Body']; body += 1
        elif c == '2a2929' and z > 0.45 and y > 1.45:
            f.material_index = index['Window']; window += 1
    report = {'body_faces': body, 'window_faces': window}

    # Width. Nothing but the fuel tanks and their straps stands outside the load box; they move in whole.
    limit = p['width_limit']
    across = max(abs(lo[0]), abs(hi[0])) - limit
    moved = []
    for g in islands(bm, 0.0005):
        (a, b) = box_of(g)
        if max(abs(a[0]), abs(b[0])) > limit + 1e-3:
            side = 1 if a[0] > 0 else -1
            move({v for f in g for v in f.verts}, x=-side * across)
            moved.append({'side': side, 'from': [0.79, 0.38, -0.51], 'to': [1.36, 0.87, 0.40], 'by': across})
    report['moved_across'] = len(moved)
    scale = p['far_width'] / (limit * 2)
    length = p['far_length'] / scale
    added = length - (hi[2] - lo[2])
    raised = p['height'] / scale - (hi[1] - lo[1])

    band_cut(bm, 1, p['cut_y'], p['eps'])
    move([v for v in bm.verts if g_co(v.co)[1] > p['cut_y'] + p['eps'] / 2], y=raised)
    # The new height is all body: the lamp surrounds are cut here, and left alone would become tall black strips up the nose.
    bm.faces.ensure_lookup_table()
    for f in bm.faces:
        ys = [g_co(v.co)[1] for v in f.verts]
        if min(ys) >= p['cut_y'] - 1e-6 and max(ys) <= p['cut_y'] + p['eps'] + raised + 1e-6 and max(ys) - min(ys) > p['eps']:
            f.material_index = index['Body']
    band_cut(bm, 2, p['cut_z'] - p['eps'], p['eps'])
    move([v for v in bm.verts if g_co(v.co)[2] < p['cut_z'] - p['eps'] / 2], z=-added)
    for w in wheels:
        if w.name == 'BackWheels':
            for v in w.data.vertices:
                v.co += b_co(0, 0, -added)
    finish(t, bm, False)
    for w in wheels:
        wb = bmesh.new()
        wb.from_mesh(w.data)
        bmesh.ops.remove_doubles(wb, verts=wb.verts[:], dist=1e-5)
        finish(w, wb, False)
    report.update(scale=scale, across=across, raised=raised, added=added)
    json.dump({'cutY': p['cut_y'], 'raised': raised, 'cutZ': p['cut_z'], 'added': added, 'clampX': None, 'movedAcross': moved, 'scale': scale}, open(CUTS, 'w'), indent=1)
    return report


meshes = load()
report = (make_bus if KIND == 'bus' else make_truck)(meshes)
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', use_selection=False, export_image_format='AUTO', export_yup=True,
                          export_apply=False, export_morph=False, export_animations=False, export_skins=False)
print('REPORT ' + json.dumps(report))
