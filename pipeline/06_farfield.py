"""Step 6: the Far Field. One flat picture from Sentinel-2, which the app shows as a muted plate under the District (ADR-0013).

Output: data/ground/far.webp, data/ground/far_meta.json
"""
import json

import numpy as np
import rasterio
from PIL import Image
from rasterio.warp import Resampling, reproject
from rasterio.transform import Affine

from common import OUT, RAW, SCENE_PROJ, write_json

HALF = 27000.0          # Far Field half-size in metres
IMG = 4096


def far_image():
    with rasterio.open(RAW / "s2" / "far_rgb.tif") as src:
        data = src.read().astype(np.float32)
        tr = Affine((2 * HALF) / IMG, 0, -HALF, 0, -(2 * HALF) / IMG, HALF)
        dst = np.zeros((3, IMG, IMG), np.float32)
        reproject(data, dst, src_transform=src.transform, src_crs=src.crs, dst_transform=tr, dst_crs=SCENE_PROJ, resampling=Resampling.bilinear, src_nodata=0, dst_nodata=0)
    valid = dst.sum(axis=0) > 0
    # Earth Search COGs already have the +1000 BOA offset removed (earthsearch:boa_offset_applied).
    refl = np.clip(dst / 10000, 0, 1)
    refl = refl ** 0.92 * 0.95
    veg = np.clip((refl[1] - refl[0]) * 22 + 0.35, 0, 1) * np.clip(1.5 - refl.mean(axis=0) * 6, 0, 1)
    refl = refl * (1 - veg) + veg * refl * np.array([0.62, 1.12, 0.58])[:, None, None]
    # Fill the small uncovered corners with the mean, so nothing is black on the horizon.
    for i in range(3):
        refl[i][~valid] = np.mean(refl[i][valid])
    srgb = np.where(refl <= 0.0031308, 12.92 * refl, 1.055 * np.power(np.maximum(refl, 1e-6), 1 / 2.4) - 0.055)
    img = (np.clip(srgb, 0, 1) * 255).astype(np.uint8).transpose(1, 2, 0)
    Image.fromarray(img).save(OUT / "ground" / "far.webp", quality=88, method=5)
    print("far image: valid fraction", round(float(valid.mean()), 3), "mean refl", refl.mean(axis=(1, 2)).round(3))


def main():
    (OUT / "ground").mkdir(parents=True, exist_ok=True)
    far_image()
    write_json(OUT / "ground" / "far_meta.json", {"half": HALF, "imagery": json.loads((RAW / "s2" / "used.json").read_text())})


if __name__ == "__main__":
    main()
