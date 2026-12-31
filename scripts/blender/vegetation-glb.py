"""Rebuild the sample planting from Poly Haven's 1K glTF packages.

blender -b --factory-startup --python-exit-code 1 --python scripts/blender/vegetation-glb.py -- SOURCE OUTPUT BARK_DIRECTORY
SOURCE contains island_tree_01 and island_tree_02 directories. Both tree texture
folders also contain leaves_diff.png and leaves_alpha.png from the asset APIs.
The underplanting is generated without a source model. BARK_DIRECTORY contains
Poly Haven bark_brown_02 Diffuse, Normal GL and ARM JPGs. Requires ImageMagick.
"""
import copy
import hashlib
import json
from pathlib import Path
import struct
import subprocess
import sys

import bpy
import numpy as np

SPECS = {
    "island_tree_01": ("canopy-spreading.glb", 8.7, 4.55, 0.155, 15800),
    "island_tree_02": ("canopy-upright.glb", 10.4, 3.5, 0.145, 14600),
    "shrub_01": ("underplanting.glb", 0.56, 0.17, 0, 0),
}
BRANCH_CLEARANCE = 3.05


class Source:
    def __init__(self, root, name):
        self.root = root / name
        self.doc = json.loads((self.root / f"{name}_1k.gltf").read_text())
        self.binary = (self.root / f"{name}.bin").read_bytes()
        self.parts = self.doc["meshes"][0]["primitives"]

    def read(self, index):
        accessor = self.doc["accessors"][index]
        view = self.doc["bufferViews"][accessor["bufferView"]]
        dtype = {5123: "<u2", 5125: "<u4", 5126: "<f4"}[accessor["componentType"]]
        width = {"SCALAR": 1, "VEC2": 2, "VEC3": 3}[accessor["type"]]
        offset = view.get("byteOffset", 0) + accessor.get("byteOffset", 0)
        return np.frombuffer(self.binary, dtype, count=accessor["count"] * width,
                             offset=offset).reshape(-1, width)

    def mesh(self, part):
        attrs = self.parts[part]["attributes"]
        return (self.read(attrs["POSITION"]), self.read(attrs["TEXCOORD_0"]),
                self.read(self.parts[part]["indices"]).reshape(-1, 3))


def normalized_crown(source, height, radius):
    trunk, leaves, branches = [source.mesh(i) for i in range(3)]
    ground = float(trunk[0][:, 1].min())
    crown_base = min(float(part[0][:, 1].min()) for part in [leaves, branches])
    crown_top = max(float(part[0][:, 1].max()) for part in [leaves, branches])
    origin = np.median(trunk[0][trunk[0][:, 1] < ground + 0.13], axis=0)[[0, 2]]
    crown_reach = max(np.linalg.norm(part[0][:, [0, 2]] - origin, axis=1).max()
                      for part in [trunk, leaves, branches])
    parts = []
    for position, uv, faces in [leaves, branches]:
        pos = position.copy()
        pos[:, [0, 2]] = (pos[:, [0, 2]] - origin) * (radius / crown_reach)
        pos[:, 1] = np.interp(pos[:, 1], [ground, crown_base, crown_top], [0, BRANCH_CLEARANCE, height])
        parts.append((pos, uv, faces))
    return parts


def decimate(part, target):
    """Use Blender's collapse modifier and keep the per-loop UV seams."""
    positions, uv, faces = part
    mesh = bpy.data.meshes.new("vegetation source")
    mesh.vertices.add(len(positions))
    mesh.vertices.foreach_set("co", positions.astype(np.float32).ravel())
    mesh.loops.add(faces.size)
    mesh.loops.foreach_set("vertex_index", faces.astype(np.int32).ravel())
    mesh.polygons.add(len(faces))
    mesh.polygons.foreach_set("loop_start", np.arange(0, faces.size, 3, dtype=np.int32))
    texcoords = mesh.uv_layers.new().uv
    texcoords.foreach_set("vector", uv[faces].astype(np.float32).ravel())
    mesh.update(calc_edges=True)
    mesh.polygons.foreach_set("use_smooth", np.ones(len(faces), dtype=bool))
    obj = bpy.data.objects.new("vegetation source", mesh)
    bpy.context.collection.objects.link(obj)
    modifier = obj.modifiers.new("Curvature-preserving collapse", "DECIMATE")
    modifier.ratio = min(1, target / len(faces))
    result = obj.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
    result.calc_loop_triangles()
    # Key by vertex and UV so Blender normals can stay smooth at texture seams.
    points, normals, uvs, triangles = [], [], [], []
    remap = {}
    for triangle in result.loop_triangles:
        for loop in triangle.loops:
            vertex = result.loops[loop].vertex_index
            tex = tuple(result.uv_layers.active.uv[loop].vector)
            key = (vertex, *tex)
            if key not in remap:
                remap[key] = len(points)
                points.append(tuple(result.vertices[vertex].co))
                normals.append(tuple(result.corner_normals[loop].vector))
                uvs.append(tex)
            triangles.append(remap[key])
    bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.meshes.remove(mesh)
    return np.asarray(points), np.asarray(normals), np.asarray(uvs), np.asarray(triangles)


def leaf_islands(part, target, minimum_height):
    """Keep a seeded subset of actual leaf islands as textured quads."""
    position, uv, faces = part
    a = np.concatenate((faces[:, 0], faces[:, 0], faces[:, 1])).astype(np.int32)
    b = np.concatenate((faces[:, 1], faces[:, 2], faces[:, 2])).astype(np.int32)
    roots = np.arange(len(position), dtype=np.int32)
    while True:
        low = np.minimum(roots[a], roots[b])
        high = np.maximum(roots[a], roots[b])
        if np.array_equal(low, high):
            break
        np.minimum.at(roots, high, low)
        while not np.array_equal(roots, roots[roots]):
            roots = roots[roots]
    order = np.argsort(roots, kind="stable")
    islands = np.split(order, np.flatnonzero(np.diff(roots[order])) + 1)
    rng = np.random.default_rng(1129)
    positions, normals, texcoords, indices = [], [], [], []
    for island in rng.permutation(len(islands)):
        ids = islands[island]
        if len(ids) < 6 or len(ids) > 160:
            continue
        leaf_uv = uv[ids]
        center_uv = leaf_uv.mean(axis=0)
        _, values, axes = np.linalg.svd(leaf_uv - center_uv, full_matrices=False)
        if values[1] < 0.003:
            continue
        local_uv = (leaf_uv - center_uv) @ axes.T
        lo, hi = local_uv.min(axis=0), local_uv.max(axis=0)
        points_uv = np.array([[lo[0], lo[1]], [hi[0], lo[1]], [hi[0], hi[1]], [lo[0], hi[1]]])
        mapping = np.column_stack((local_uv, np.ones(len(ids))))
        fit, *_ = np.linalg.lstsq(mapping, position[ids], rcond=None)
        points = np.column_stack((points_uv, np.ones(4))) @ fit
        normal = np.cross(fit[0], fit[1])
        length = np.linalg.norm(normal)
        if length < 1e-5:
            continue
        normal /= length
        center = position[ids].mean(axis=0)
        # Project a fuller interior and irregular edge from the measured leaf islands.
        enlargement = 2.02 + 0.22 * rng.random()
        points = center + (points - center) * enlargement
        points[:, 1] = np.maximum(minimum_height, points[:, 1])
        base = len(positions)
        positions.extend(points)
        texcoords.extend(points_uv @ axes + center_uv)
        normals.extend([normal] * 4)
        indices.extend(base + i for i in (0, 1, 2, 0, 2, 3))
        if base // 4 + 1 >= target:
            break
    return np.asarray(positions), np.asarray(normals), np.asarray(texcoords), np.asarray(indices)


def wood_tube(rings, sides, tiles):
    """Lay out a continuous metric UV seam along a smooth woody centreline."""
    points, normals, texcoords, faces = [], [], [], []
    distance = 0.0
    repeat = 2 * np.pi * rings[2][3] / tiles
    for j, (x, y, z, radius) in enumerate(rings):
        center = np.array([x, y, z])
        forward = np.array(rings[min(j + 1, len(rings) - 1)][:3])
        back = np.array(rings[max(j - 1, 0)][:3])
        axis = forward - back
        axis /= np.linalg.norm(axis)
        side = np.cross(axis, [0, 0, 1])
        side /= np.linalg.norm(side)
        other = np.cross(side, axis)
        if j:
            distance += np.linalg.norm(center - previous)
        for i in range(sides + 1):
            angle = i * 2 * np.pi / sides
            radial = np.cos(angle) * side + np.sin(angle) * other
            shape = 1 + 0.045 * np.cos(3 * angle + y * 0.85) + 0.022 * np.cos(7 * angle - y)
            point = center + radial * radius * shape
            if j == 0 and y == 0:
                point[1] = 0
            points.append(point)
            normals.append(radial)
            texcoords.append([tiles * i / sides, distance / repeat])
            if j and i:
                a = (j - 1) * (sides + 1) + i - 1
                b = j * (sides + 1) + i - 1
                faces.extend([a, b, a + 1, b, b + 1, a + 1])
        previous = center
    return np.asarray(points), np.asarray(normals), np.asarray(texcoords), np.asarray(faces)


def woody_frame(radius, upright):
    # The scans' stretched boles had broken slivers below the canopy. Use an
    # independent closed profile and a few tapered scaffolds inside the leaf mass.
    bend = .028 if upright else -.028
    spec = [
        (0, 0, 0, .91), (0, .16, -.006, .89), (0, .42, -.009, .76),
        (bend * .55, .95, .006, .71), (bend, 1.58, .016, .68),
        (bend * .75, 2.15, .021, .64), (bend * .50, 2.75, .016, .61),
        (bend * .2, 3.12, .004, .59), (.03, 3.70, -.03, .49),
        (.13, 4.45, .08, .35), (.19, 5.38, .19, .22), (.33, 6.22, .31, .05),
    ]
    bole = wood_tube([(x, y, z, radius * r) for x, y, z, r in spec], 22, 2)
    branches = []
    for i, (reach, end_y, heading) in enumerate([
        (1.05, 5.15, .52), (1.46, 5.20, 2.43), (1.24, 5.72, 4.72), (1.1, 6.43, 5.94),
    ]):
        if upright:
            reach *= .72
            end_y += .73
        x, z = np.cos(heading) * reach, np.sin(heading) * reach
        y = 3.27 + i * .51
        branches.append(wood_tube([
            (.02, y, .016, .081 - .01 * i), (x * .21, y + .28, z * .20, .061 - .008 * i),
            (x * .52, (y + end_y) * .51, z * .54, .04 - .004 * i),
            (x * .81, end_y - .23, z * .78, .024), (x, end_y, z, .006),
        ], 10, 1))
    return bole, combine_meshes(branches)


def combine_meshes(parts):
    offsets = np.cumsum([0, *[len(part[0]) for part in parts[:-1]]])
    return tuple(np.vstack([p[i] for p in parts]) for i in (0, 1, 2)) + (
        np.concatenate([p[3] + offset for p, offset in zip(parts, offsets)]),)


def metric_twigs(mesh):
    """Project the forks into evenly scaled, metre-based bark charts."""
    positions, normals, _, indices = mesh
    points = positions[indices.reshape(-1, 3)]
    face_normal = np.cross(points[:, 1] - points[:, 0], points[:, 2] - points[:, 0])
    direction = np.argmax(np.abs(face_normal), axis=1)
    texcoords = np.empty((len(points), 3, 2))
    for normal_axis, uv_axes in enumerate(((2, 1), (0, 2), (0, 1))):
        mask = direction == normal_axis
        texcoords[mask] = points[mask][:, :, uv_axes] / 0.36
    vertices, remapped = np.unique(np.column_stack((indices, texcoords.reshape(-1, 2))),
                                   axis=0, return_inverse=True)
    ids = vertices[:, 0].astype(np.int32)
    return positions[ids], normals[ids], vertices[:, 1:], remapped


def shrub_patch(height):
    """Evergreen leaf clusters: a full low mass, open at the soil collar."""
    rng = np.random.default_rng(2927)
    vertices, normals, uv, faces, colors = [], [], [], [], []
    palette = np.array([[44, 68, 34], [62, 90, 43], [77, 108, 51], [100, 125, 59]]) / 255
    palette = ((palette + .055) / 1.055) ** 2.4
    shape = [(-.49, 0, -.03), (-.33, -.24, -.10), (-.11, -.34, -.12), (.17, -.33, -.10),
             (.38, -.22, -.07), (.57, 0, -.01), (.34, .20, -.06),
             (.09, .32, -.11), (-.19, .30, -.09), (-.38, .16, -.08), (.03, 0, .031)]
    for j, (cx, cy, cz, rx, ry, rz) in enumerate([
        (-.108, .22, -.03, .117, .199, .131), (.102, .25, .024, .115, .204, .126),
        (-.02, .329, .017, .153, .226, .124), (.064, .14, -.026, .138, .104, .127),
    ]):
        for i in range([168, 168, 246, 160][j]):
            angle = rng.random() * 2 * np.pi
            y = rng.uniform(-.98, .98)
            r = np.sqrt(max(0, 1 - y * y)) * rng.uniform(.44, .99)
            center = np.array([cx + np.cos(angle) * r * rx, cy + y * ry, cz + np.sin(angle) * r * rz])
            tilt = angle + rng.uniform(-1.7, 1.7)
            forward = np.array([np.cos(tilt), rng.uniform(-1.12, 1.31), np.sin(tilt)])
            forward /= np.linalg.norm(forward)
            across = np.cross(forward, [0, 1, 0])
            across /= np.linalg.norm(across)
            normal = np.cross(across, forward)
            roll = rng.uniform(-1.45, 1.45)
            across = across * np.cos(roll) + normal * np.sin(roll)
            normal = np.cross(across, forward)
            width = rng.uniform(.083, .116) * (1.02 - center[1] * .13)
            color = palette[rng.choice(4, p=[.18, .45, .29, .08])] * (.71 + center[1] * .50 + rng.uniform(0, .19))
            base = len(vertices)
            for x, z, lift in shape:
                p = center + width * (forward * x + across * z + normal * lift)
                p[0] = min(.224, max(-.224, p[0]))
                p[1] = min(height, max(.027, p[1]))
                p[2] = min(.169, max(-.169, p[2]))
                vertices.append(p)
                curved = normal + across * z * .73 - forward * x * .17
                normals.append(curved / np.linalg.norm(curved))
                uv.append([(x + .49) / 1.06, .5 + z / .74])
                colors.append(color * (.97 if z > 0 else 1.06))
            rim = len(shape) - 1
            for k in range(rim):
                faces.extend([base + rim, base + k, base + (k + 1) % rim])
    # Interlaced twigs rather than a visible vertical central stem.
    stems = []
    for x, z in [(-.092, .04), (.086, -.035), (.007, -.052), (-.021, .07)]:
        branch = wood_tube([(x * .22, 0, z * .25, .005), (x * .52, .104, z * .47, .0045),
                            (x * .85, .26, z * .9, .0025), (x, .39, z, .0012)], 5, 1)
        stems.append(branch)
        colors.extend([[.083, .058, .031]] * len(branch[0]))
    mesh = combine_meshes([(np.asarray(vertices), np.asarray(normals), np.asarray(uv), np.asarray(faces)), *stems])
    return *mesh, np.asarray(colors)


def leaf_veins_image():
    # A tile for the authored leaf UVs. Veins converge along the central rib.
    rng = np.random.default_rng(2026)
    v, u = np.mgrid[-1:1:128j, 0:1:256j]
    vein = np.exp(-((u * 7 - np.abs(v) * 1.33) % 1 - .40) ** 2 * 150)
    midrib = np.exp(-v * v * 310) * (1 - .39 * u)
    tone = .82 - .13 * v * v + .11 * midrib + .045 * vein + rng.uniform(-.018, .018, u.shape)
    pixels = np.repeat((255 * tone).clip(0, 255).astype(np.uint8)[:, :, None], 3, axis=2)
    return subprocess.check_output(["magick", "-size", "256x128", "-depth", "8", "RGB:-",
                                    "-strip", "-quality", "92", "JPEG:-"], input=pixels.tobytes())


class Glb:
    def __init__(self, source, bark, shrub=False):
        self.doc = dict(asset={"version": "2.0", "generator": "CityBrain vegetation asset processing"},
                        scenes=[{"nodes": [0]}], scene=0, nodes=[{"mesh": 0}], meshes=[{"primitives": []}],
                        accessors=[], bufferViews=[], buffers=[], images=[],
                        textures=[], materials=[])
        self.binary = bytearray()
        if shrub:
            self.doc["materials"] = [dict(name="Clipped evergreen shrub", doubleSided=True,
                                          pbrMetallicRoughness=dict(metallicFactor=0, roughnessFactor=.90))]
            self.doc["images"].append(dict(name="evergreen-leaf-veins", mimeType="image/jpeg",
                                           bufferView=self.view(leaf_veins_image())))
            self.doc["textures"].append(dict(source=0))
        else:
            # Bark and twigs share the same seamless PBR map set. Their UVs are
            # authored directly in metres, without the vendor UV transforms.
            leaf = copy.deepcopy(source.doc["materials"][1])
            self.doc["materials"] = [None, leaf, None]
        if not shrub and source.doc.get("samplers"):
            self.doc["samplers"] = source.doc["samplers"]
        texture_refs = []
        for material in self.doc["materials"]:
            if material is None:
                continue
            pbr = material["pbrMetallicRoughness"]
            pbr["metallicFactor"] = 0
            if not shrub:
                pbr["roughnessFactor"] = .94
            texture_refs.extend(pbr[key] for key in ("baseColorTexture", "metallicRoughnessTexture") if key in pbr)
            if "normalTexture" in material:
                texture_refs.append(material["normalTexture"])
            if material.get("alphaMode") in ("MASK", "BLEND"):
                material.update(alphaMode="MASK", alphaCutoff=0.42)
            else:
                material["doubleSided"] = False

        extensions = sorted({name for ref in texture_refs for name in ref.get("extensions", {})})
        if extensions:
            self.doc["extensionsUsed"] = extensions
        old_indices = sorted({ref["index"] for ref in texture_refs})
        for ref in texture_refs:
            ref["index"] = old_indices.index(ref["index"])
        for old_index in old_indices:
            texture = source.doc["textures"][old_index]
            image = source.doc["images"][texture["source"]]
            self.doc["textures"].append({**texture, "source": len(self.doc["images"])})
            name = image["name"]
            path = source.root / image["uri"]
            is_foliage = "leaves_diff" in name
            if is_foliage or (shrub and name.endswith("_diff")):
                rgb = path.parent / "leaves_diff.png" if is_foliage else path
                alpha = path.parent / ("leaves_alpha.png" if is_foliage else "Alpha.png")
                args = [str(rgb), "-alpha", "off", "(", str(alpha), "-colorspace", "Gray", ")",
                        "-compose", "CopyOpacity", "-composite", "-colorspace", "sRGB",
                        "-resize", "512x512", "-strip", "PNG32:-"]
                mime_type = "image/png"
            else:
                # Keep trunk bark at 1K. Small twigs, leaves and shrubs use 512 px.
                size = "1024x1024" if not shrub and "_branches_" not in name and "_leaves_" not in name else "512x512"
                args = [str(path), "-resize", size, "-strip", "-quality", "83", "JPEG:-"]
                mime_type = "image/jpeg"
            encoded = subprocess.check_output(["magick", *args])
            self.doc["images"].append(dict(name=name, mimeType=mime_type, bufferView=self.view(encoded)))

        if shrub:
            self.doc["materials"][0]["pbrMetallicRoughness"]["baseColorTexture"] = dict(index=0)
        else:
            textures = {}
            for key, suffix, resolution in [("map", "diff", 1024), ("arm", "arm", 512), ("normal", "nor_gl", 1024)]:
                file = next(bark.glob(f"*_{suffix}_2k.jpg"))
                data = subprocess.check_output(["magick", str(file), "-resize", f"{resolution}x{resolution}",
                                                "-strip", "-quality", "87", "JPEG:-"])
                image = len(self.doc["images"])
                self.doc["images"].append(dict(name=file.stem, mimeType="image/jpeg", bufferView=self.view(data)))
                textures[key] = len(self.doc["textures"])
                self.doc["textures"].append(dict(source=image))
            for index in (0, 2):
                material = dict(name="Metric tiled bark", pbrMetallicRoughness=dict(
                    baseColorTexture=dict(index=textures["map"]), metallicRoughnessTexture=dict(index=textures["arm"]),
                    metallicFactor=0, roughnessFactor=0.97))
                if index == 0:
                    material["normalTexture"] = dict(index=textures["normal"], scale=0.8)
                self.doc["materials"][index] = material

    def view(self, data, target=None):
        self.binary.extend(bytes(-len(self.binary) % 4))
        view = dict(buffer=0, byteOffset=len(self.binary), byteLength=len(data))
        if target is not None:
            view["target"] = target
        self.binary.extend(data)
        self.doc["bufferViews"].append(view)
        return len(self.doc["bufferViews"]) - 1

    def accessor(self, array, dtype, attribute, bounds=False):
        if dtype == "<f4":
            kind = 5126
        else:
            kind = 5125
        components = array.shape[-1] if attribute else 1
        accessor = dict(bufferView=self.view(array.astype(dtype).tobytes(), 34962 if attribute else 34963),
                        componentType=kind, count=len(array), type={1: "SCALAR", 2: "VEC2", 3: "VEC3"}[components])
        if bounds:
            accessor.update(min=array.min(axis=0).tolist(), max=array.max(axis=0).tolist())
        self.doc["accessors"].append(accessor)
        return len(self.doc["accessors"]) - 1

    def add_mesh(self, mesh, material):
        pos, normal, uv, indices, *color = mesh
        primitive = dict(attributes={
            "POSITION": self.accessor(pos, "<f4", True, bounds=True),
            "NORMAL": self.accessor(normal, "<f4", True),
            "TEXCOORD_0": self.accessor(uv, "<f4", True),
        }, indices=self.accessor(indices, "<u4", False), material=material)
        if color:
            primitive["attributes"]["COLOR_0"] = self.accessor(color[0], "<f4", True)
        self.doc["meshes"][0]["primitives"].append(primitive)

    def write(self, file):
        self.binary.extend(bytes(-len(self.binary) % 4))
        self.doc["buffers"] = [dict(byteLength=len(self.binary))]
        json_bytes = json.dumps(self.doc, separators=(",", ":")).encode()
        json_bytes += b" " * (-len(json_bytes) % 4)
        with file.open("wb") as stream:
            stream.write(struct.pack("<4sIIII", b"glTF", 2, 28 + len(json_bytes) + len(self.binary),
                                     len(json_bytes), 0x4E4F534A))
            stream.write(json_bytes)
            stream.write(struct.pack("<II", len(self.binary), 0x004E4942))
            stream.write(self.binary)


def build(root, out, bark, name):
    file, height, radius, trunk_radius, leaves = SPECS[name]
    source = Source(root, name) if leaves else None
    if leaves:
        foliage, branches = normalized_crown(source, height, radius)
        bole, scaffolds = woody_frame(trunk_radius, name == "island_tree_02")
        leaves_mesh = leaf_islands(foliage, leaves, BRANCH_CLEARANCE)
        leaf_top = leaves_mesh[0][:, 1].max()
        above_clearance = (height - BRANCH_CLEARANCE) / (leaf_top - BRANCH_CLEARANCE)
        leaves_mesh[0][:, 1] = BRANCH_CLEARANCE + (leaves_mesh[0][:, 1] - BRANCH_CLEARANCE) * above_clearance
        twigs = metric_twigs(decimate(branches, 3600))
        # Put the scaffolds with the primary bark rather than with the twig cards.
        parts = [combine_meshes([bole, scaffolds]), leaves_mesh, twigs]
    else:
        parts = [shrub_patch(height)]
    glb = Glb(source, bark, shrub=not leaves)
    for i, part in enumerate(parts):
        glb.add_mesh(part, i)
    target = out / file
    glb.write(target)
    print(json.dumps(dict(asset=file, triangles=[len(part[3]) // 3 for part in parts],
                          bytes=target.stat().st_size, sha256=hashlib.sha256(target.read_bytes()).hexdigest(),
                          bounds=[[part[0].min(axis=0).tolist(), part[0].max(axis=0).tolist()] for part in parts])))


if __name__ == "__main__":
    args = sys.argv[sys.argv.index("--") + 1:]
    src, output, bark = map(Path, args[:3])
    output.mkdir(parents=True, exist_ok=True)
    for name in args[3:] or SPECS:
        build(src, output, bark, name)
