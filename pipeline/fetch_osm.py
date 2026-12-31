"""The Guangdong OpenStreetMap extract. Geofabrik and Overpass both failed from here; this mirror worked."""
import shutil
import urllib.request

from common import RAW

URL = "https://download.openstreetmap.fr/extracts/asia/china/guangdong-latest.osm.pbf"
OUT = RAW / "osm/guangdong.osm.pbf"

if __name__ == "__main__":
    OUT.parent.mkdir(parents=True, exist_ok=True)
    tmp = OUT.with_suffix(".part")
    with urllib.request.urlopen(URL, timeout=120) as r, open(tmp, "wb") as f:
        shutil.copyfileobj(r, f, 1 << 20)
    tmp.replace(OUT)
    print("wrote", OUT, OUT.stat().st_size, "bytes")
