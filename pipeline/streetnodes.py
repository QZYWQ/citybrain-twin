"""Point features along the streets, from the OSM extract. Real positions for signals, stops and subway entrances."""
import numpy as np
import osmium

from common import DISTRICT, RAW, WORK, read_json, to_scene, write_json

W, S, E, N = DISTRICT
CACHE = WORK / "osm_street_nodes.json"
WANTED = {
    ("highway", "traffic_signals"): "traffic_signals",
    ("highway", "crossing"): "crossing",
    ("highway", "bus_stop"): "bus_stop",
    ("railway", "subway_entrance"): "subway_entrance",
    ("amenity", "post_box"): "post_box",
}


def street_nodes():
    """{kind: [[x, y] in the Scene Frame]}"""
    if CACHE.exists():
        return read_json(CACHE)
    out = {v: [] for v in WANTED.values()}

    class Handler(osmium.SimpleHandler):
        def node(self, n):
            if not n.tags or not (W <= n.location.lon <= E and S <= n.location.lat <= N):
                return
            for (k, v), kind in WANTED.items():
                if n.tags.get(k) == v:
                    x, y = to_scene(n.location.lon, n.location.lat)
                    out[kind].append([round(float(x), 2), round(float(y), 2)])

    Handler().apply_file(str(RAW / "osm" / "guangdong.osm.pbf"))
    write_json(CACHE, out)
    return out
