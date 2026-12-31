"""Record or verify the local CityBrain runtime and its public resources."""
import argparse
import hashlib
import json
from pathlib import Path
import sys
from urllib.parse import quote
from urllib.request import urlopen


TREES = ("server", "dist", "data")
REQUIRED = ("start.sh", "server/index.mjs", "dist/index.html", "data/features/buildings.json",
            "data/next-prototypes/T11/glb/SM_Paving_Curb_4m.glb")
def fingerprint(stream):
    checksum = hashlib.file_digest(stream, "sha256")
    return checksum.hexdigest()


def inventory(root):
    files = {}
    for name in TREES:
        directory = root / name
        if not directory.is_dir() or directory.resolve(strict=True) != directory:
            raise ValueError(f"expected physical runtime directory: {name}")
    names = [root / "start.sh"]
    for tree in TREES:
        names.extend((root / tree).rglob("*"))
    for path in sorted(names):
        rel = path.relative_to(root).as_posix()
        if path.name.startswith("._") or path.name == ".DS_Store":
            continue
        if path.is_symlink():
            raise ValueError(f"unexpected runtime symlink: {rel}")
        if path.is_file():
            with path.open("rb") as stream:
                files[rel] = fingerprint(stream)
        elif not path.is_dir():
            raise ValueError(f"unexpected runtime entry: {rel}")
    for name in REQUIRED:
        if name not in files:
            raise ValueError(f"missing runtime file: {name}")
    return {"files": files, "links": {}}


def public_url(name):
    if name.startswith("dist/"):
        return "/" + name.removeprefix("dist/")
    if name.startswith("data/"):
        return "/" + name
    return None


def verify_http(base, files):
    count = 0
    for name, expected in files.items():
        route = public_url(name)
        if route is None:
            continue
        with urlopen(base.rstrip("/") + quote(route), timeout=30) as response:
            if response.status != 200:
                raise ValueError(f"HTTP {response.status}: {route}")
            actual = fingerprint(response)
        if actual != expected:
            raise ValueError(f"HTTP fingerprint mismatch: {route}")
        count += 1
    return count


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["create", "verify"])
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--version")
    parser.add_argument("--provenance", type=Path)
    parser.add_argument("--http")
    args = parser.parse_args()
    try:
        current = inventory(args.root.resolve(strict=True))
        if args.action == "create":
            if not args.version:
                parser.error("create requires --version")
            provenance = json.loads(args.provenance.read_text()) if args.provenance else {}
            with args.manifest.open("x") as stream:
                json.dump({"version": args.version, "provenance": provenance, **current}, stream, indent=2, sort_keys=True)
                stream.write("\n")
        else:
            recorded = json.loads(args.manifest.read_text())
            actual_files, expected_files = current["files"], recorded["files"]
            changed = sorted(name for name in actual_files.keys() | expected_files.keys()
                             if actual_files.get(name) != expected_files.get(name))
            if changed or current["links"] != recorded["links"]:
                raise ValueError(f"runtime inventory mismatch: {changed}")
        print(f"{len(current['files'])} disk files, {len(current['links'])} release link")
        if args.http:
            print(f"{verify_http(args.http, current['files'])} HTTP 200 responses match SHA-256")
    except (OSError, ValueError) as error:
        print(error, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
