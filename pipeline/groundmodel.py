"""The one bare-ground height function every layer shares, so that everything sits on the same surface."""
from __future__ import annotations

import numpy as np
import rasterio.transform
from scipy import ndimage as ndi
from scipy.ndimage import map_coordinates

from common import WORK, to_geo

WATER_LEVEL = 0.6        # Pearl River surface in the Scene Frame (m)
LAND_MIN = 3.0           # top of quay / lowest land (m)


class GroundModel:
    def __init__(self):
        d = np.load(WORK / "dtm.npz")
        self.tr = rasterio.transform.Affine(*d["transform"][:6])
        self.inv = ~self.tr
        dtm = d["dtm"].astype(np.float64)
        # Land never drops below quay level. Heavier smoothing removes radar speckle in the flat core.
        dtm = np.maximum(dtm, LAND_MIN)
        self.grid = ndi.gaussian_filter(dtm, 2.0)

    def h(self, east, north):
        """Bilinear ground height at Scene Frame map coordinates."""
        east, north = np.atleast_1d(east), np.atleast_1d(north)
        lon, lat = to_geo(east, north)
        col, row = self.inv * (np.asarray(lon), np.asarray(lat))
        return map_coordinates(self.grid, [np.asarray(row) - 0.5, np.asarray(col) - 0.5], order=1, mode="nearest")
