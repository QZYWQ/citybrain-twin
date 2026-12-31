"""Shared constants and helpers for the data build. See docs/adr/0003 for the Scene Frame."""
from __future__ import annotations

import gzip
import json
import math
import struct
import os
from pathlib import Path

import numpy as np
from pyproj import Transformer

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data-raw"
WORK = Path(os.environ.get("TWIN_WORK", ROOT / "data-work"))          # intermediate, safe to delete
OUT = Path(os.environ.get("TWIN_OUT", ROOT / "data"))                # runtime bundle

# District: lon/lat bounds of the detailed scene.
DISTRICT = (113.280, 23.082, 113.350, 23.140)
ORIGIN_LON, ORIGIN_LAT = 113.315, 23.111
ORIGIN_H = 0.0

SCENE_PROJ = (
    f"+proj=tmerc +lat_0={ORIGIN_LAT} +lon_0={ORIGIN_LON} +k=1 +x_0=0 +y_0=0 "
    "+ellps=GRS80 +units=m +no_defs"
)
_to_scene = Transformer.from_crs("EPSG:4326", SCENE_PROJ, always_xy=True)
_to_geo = Transformer.from_crs(SCENE_PROJ, "EPSG:4326", always_xy=True)


def load_crop():
    """The Scene Frame polygon this twin is cut to (ADR-0013), from 01b_boundary.py."""
    import shapely
    return shapely.from_wkt(read_json(WORK / "crop.json")["wkt"])


def to_scene(lon, lat):
    """lon/lat -> (east, north) metres in the Scene Frame's map plane."""
    return _to_scene.transform(lon, lat)


def to_geo(east, north):
    return _to_geo.transform(east, north)


def enu_to_ecef_matrix(lon=ORIGIN_LON, lat=ORIGIN_LAT, h=ORIGIN_H):
    """Column-major 4x4 ENU->ECEF at the origin, for the tileset root transform."""
    a, f = 6378137.0, 1 / 298.257222101
    e2 = f * (2 - f)
    lam, phi = math.radians(lon), math.radians(lat)
    n = a / math.sqrt(1 - e2 * math.sin(phi) ** 2)
    x = (n + h) * math.cos(phi) * math.cos(lam)
    y = (n + h) * math.cos(phi) * math.sin(lam)
    z = (n * (1 - e2) + h) * math.sin(phi)
    e = (-math.sin(lam), math.cos(lam), 0.0)
    nn = (-math.sin(phi) * math.cos(lam), -math.sin(phi) * math.sin(lam), math.cos(phi))
    u = (math.cos(phi) * math.cos(lam), math.cos(phi) * math.sin(lam), math.sin(phi))
    return [e[0], e[1], e[2], 0, nn[0], nn[1], nn[2], 0, u[0], u[1], u[2], 0, x, y, z, 1]


def write_json(path: Path, obj, gz: bool = False):
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(obj, ensure_ascii=False, separators=(",", ":"))
    if gz:
        with gzip.open(path, "wt", encoding="utf8") as f:
            f.write(text)
    else:
        path.write_text(text, encoding="utf8")


def read_json(path: Path):
    if str(path).endswith(".gz"):
        with gzip.open(path, "rt", encoding="utf8") as f:
            return json.load(f)
    return json.loads(Path(path).read_text(encoding="utf8"))


# ------------------------------------------------------------------ glTF


_CT = {
    np.float32: 5126,
    np.uint32: 5125,
    np.uint16: 5123,
    np.uint8: 5121,
    np.int16: 5122,
    np.int8: 5120,
}
_TYPE = {1: "SCALAR", 2: "VEC2", 3: "VEC3", 4: "VEC4"}


class GlbBuilder:
    """Minimal glTF 2.0 binary writer: one node per mesh, explicit attributes, optional metadata."""

    def __init__(self):
        self.bin = bytearray()
        self.gltf = {
            "asset": {"version": "2.0", "generator": "citybrain-twin pipeline"},
            "scene": 0,
            "scenes": [{"nodes": []}],
            "nodes": [],
            "meshes": [],
            "accessors": [],
            "bufferViews": [],
            "buffers": [{"byteLength": 0}],
            "materials": [],
        }
        self.extensions = set()

    def _view(self, data: bytes, target=None) -> int:
        while len(self.bin) % 4:
            self.bin.append(0)
        view = {"buffer": 0, "byteOffset": len(self.bin), "byteLength": len(data)}
        if target:
            view["target"] = target
        self.bin.extend(data)
        self.gltf["bufferViews"].append(view)
        return len(self.gltf["bufferViews"]) - 1

    def accessor(self, arr: np.ndarray, target=None, minmax=False, normalized=False) -> int:
        arr = np.asarray(arr)
        comps = 1 if arr.ndim == 1 else arr.shape[1]
        acc = {
            "bufferView": self._view(arr.tobytes(), target),
            "componentType": _CT[arr.dtype.type],
            "count": int(arr.shape[0]),
            "type": _TYPE[comps],
        }
        if normalized:
            acc["normalized"] = True
        if minmax and arr.shape[0]:
            mn, mx = arr.min(axis=0), arr.max(axis=0)
            acc["min"] = np.atleast_1d(mn).astype(float).tolist()
            acc["max"] = np.atleast_1d(mx).astype(float).tolist()
        self.gltf["accessors"].append(acc)
        return len(self.gltf["accessors"]) - 1

    def material(self, name, color=(1, 1, 1, 1), metallic=0.0, roughness=0.9, **extra) -> int:
        self.gltf["materials"].append(
            {
                "name": name,
                "doubleSided": False,
                "pbrMetallicRoughness": {
                    "baseColorFactor": list(color),
                    "metallicFactor": metallic,
                    "roughnessFactor": roughness,
                },
                **extra,
            }
        )
        return len(self.gltf["materials"]) - 1

    def mesh(self, name, attrs: dict[str, np.ndarray], indices: np.ndarray, material: int, prim_ext=None, normalized=()):
        prim_attrs = {}
        for key, arr in attrs.items():
            prim_attrs[key] = self.accessor(
                arr, target=34962, minmax=(key == "POSITION"), normalized=key in normalized
            )
        idx_dtype = np.uint32 if int(indices.max(initial=0)) > 65534 else np.uint16
        prim = {
            "attributes": prim_attrs,
            "indices": self.accessor(indices.astype(idx_dtype).ravel(), target=34963),
            "material": material,
            "mode": 4,
        }
        if prim_ext:
            prim["extensions"] = prim_ext
        self.gltf["meshes"].append({"name": name, "primitives": [prim]})
        self.gltf["nodes"].append({"name": name, "mesh": len(self.gltf["meshes"]) - 1})
        self.gltf["scenes"][0]["nodes"].append(len(self.gltf["nodes"]) - 1)

    def write(self, path: Path):
        path.parent.mkdir(parents=True, exist_ok=True)
        while len(self.bin) % 4:
            self.bin.append(0)
        self.gltf["buffers"][0]["byteLength"] = len(self.bin)
        if self.extensions:
            self.gltf["extensionsUsed"] = sorted(self.extensions)
        js = json.dumps(self.gltf, ensure_ascii=False, separators=(",", ":")).encode("utf8")
        js += b" " * ((4 - len(js) % 4) % 4)
        total = 12 + 8 + len(js) + 8 + len(self.bin)
        with open(path, "wb") as f:
            f.write(struct.pack("<III", 0x46546C67, 2, total))
            f.write(struct.pack("<II", len(js), 0x4E4F534A))
            f.write(js)
            f.write(struct.pack("<II", len(self.bin), 0x004E4942))
            f.write(bytes(self.bin))


def property_table(builder: GlbBuilder, schema_class: str, class_props: dict, rows: dict[str, list]) -> None:
    """Attach EXT_structural_metadata with one property table. Strings get an offsets view."""
    count = len(next(iter(rows.values())))
    table_props = {}
    for name, spec in class_props.items():
        vals = rows[name]
        if spec["type"] == "STRING":
            blobs = [str(v).encode("utf8") for v in vals]
            offs = np.zeros(count + 1, dtype=np.uint32)
            offs[1:] = np.cumsum([len(b) for b in blobs], dtype=np.uint64).astype(np.uint32)
            table_props[name] = {
                "values": builder._view(b"".join(blobs)),
                "stringOffsets": builder._view(offs.tobytes()),
                "stringOffsetType": "UINT32",
            }
        else:
            dtype = {"FLOAT32": np.float32, "UINT32": np.uint32, "UINT16": np.uint16, "UINT8": np.uint8}[
                spec["componentType"]
            ]
            table_props[name] = {"values": builder._view(np.asarray(vals, dtype=dtype).tobytes())}
    builder.gltf.setdefault("extensions", {})["EXT_structural_metadata"] = {
        "schema": {"id": "citybrain", "classes": {schema_class: {"properties": class_props}}},
        "propertyTables": [{"class": schema_class, "count": count, "properties": table_props}],
    }
    builder.extensions.update({"EXT_structural_metadata", "EXT_mesh_features"})
