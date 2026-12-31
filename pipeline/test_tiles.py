"""Checks on how the Utility Network is turned into geometry. Run from the project root, with .venv active."""
import importlib.util
from pathlib import Path

import numpy as np

spec = importlib.util.spec_from_file_location("utility_tiles", Path(__file__).parent / "09_utility_tiles.py")
tiles = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tiles)


def outward(pos, nor, idx):
    t = np.asarray(idx).reshape(-1, 3)
    a, b, c = pos[t[:, 0]], pos[t[:, 1]], pos[t[:, 2]]
    return np.einsum("ij,ij->i", np.cross(b - a, c - a), nor[t[:, 0]] + nor[t[:, 1]] + nor[t[:, 2]])


def main():
    # A Pipe wound inward renders as an open trough, lit backwards. That's what this project shipped until ADR-0014.
    for name, coords in {"straight": [[0, 0], [20, 0]], "bent": [[0, 0], [10, 0], [20, 7]], "any heading": [[3, 4], [-9, 12], [-15, -2]]}.items():
        pos, nor, _, idx, _, cover = tiles.tube_mesh(coords, -2.0, -3.0, 5.0, 5.0, 0.4, 8)
        assert (outward(pos, nor, idx) > 0).all(), f"{name}: tube faces inward"
        assert (cover > 0).all() and abs(cover[0] - 7.0) < 1e-5 and abs(cover[-1] - 8.0) < 1e-5, f"{name}: cover {cover[0]} .. {cover[-1]}"
    for kind in ("manhole", "valve", "hydrant", "outfall", "pump"):
        pos, nor, idx = tiles.node_mesh(1.0, 2.0, 10.0, 7.0, kind)
        assert (outward(pos, nor, idx) > -1e-6).all(), f"{kind} faces inward"
    print("tile geometry checks passed")


if __name__ == "__main__":
    main()
