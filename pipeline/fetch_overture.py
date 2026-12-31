"""Overture building footprints for the District, clipped by bounding box from the public release.

Output: data-raw/overture/buildings.parquet (or --out). Licence: see README, section Data.
"""
import argparse
import os
import time

import duckdb

from common import DISTRICT, RAW

RELEASE = "2026-10-21.0"


def proxy_setting():
    # DuckDB takes host:port with no scheme.
    url = os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy") or ""
    host = url.split("://")[-1].rstrip("/")
    return f"SET http_proxy='{host}';" if host else ""


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(RAW / "overture/buildings.parquet"))
    args = ap.parse_args()
    box = DISTRICT
    con = duckdb.connect()
    con.execute(f"INSTALL httpfs; LOAD httpfs; INSTALL spatial; LOAD spatial; {proxy_setting()} SET http_timeout=180000; SET http_retries=10; SET threads=4;")
    index = con.execute(f"""SELECT assets FROM read_parquet('https://stac.overturemaps.org/{RELEASE}/collections.parquet')
        WHERE collection='building' AND bbox.xmin<{box[2]} AND bbox.xmax>{box[0]} AND bbox.ymin<{box[3]} AND bbox.ymax>{box[1]}""").fetchall()
    urls = ",".join(f"'{r[0]['aws']['href']}'" for r in index)
    print(len(index), "parquet files", flush=True)
    t = time.time()
    con.execute(f"""COPY (
        SELECT id, height, num_floors, class, subtype, roof_shape, min_height, names.primary AS name, sources[1].dataset AS src, geometry
        FROM read_parquet([{urls}])
        WHERE bbox.xmin<{box[2]} AND bbox.xmax>{box[0]} AND bbox.ymin<{box[3]} AND bbox.ymax>{box[1]}
    ) TO '{args.out}' (FORMAT parquet, COMPRESSION zstd)""")
    print("footprints", con.execute(f"SELECT count(*) FROM '{args.out}'").fetchone()[0],
          con.execute(f"SELECT src, count(*) FROM '{args.out}' GROUP BY 1 ORDER BY 2 DESC").fetchall(), round(time.time() - t), "s", flush=True)


if __name__ == "__main__":
    main()
