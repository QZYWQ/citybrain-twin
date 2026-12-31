"""Buildings whose function says "osm" but was set by a rule in 02_merge_buildings.classify.

classify() returns func_src "osm" whenever it ends with a declared function, including after two rules of its own: OSM
`building=commercial` taller than 40 m becomes office, and a name with 大厦|中心|广场|金融|写字楼|总部 taller than 30 m, with
nothing declared or only commercial, becomes office too. Those offices aren't open data (CONTEXT.md, Provenance), so the
Feature Card mustn't call them 开放.

This reads what 02 left in data-work (buildings.json.gz with each footprint's OSM ref, osm_buildings.json.gz with the raw
tags), matches every served building marked osm/office to its footprint, classifies it again from its tags alone, and
writes the ids where the tags alone don't say office to data/features/building_func_rule.json. The served buildings.json
is left as it is; the server reads this list (server/network.mjs). 02 itself now says "rule" for these, so a fresh build
doesn't need the list.

usage: python3 pipeline/02b_func_rule_ids.py
"""
import gzip
import json
import re
from common import OUT, WORK

FEATURES = OUT / "features"
NAME_RULE = re.compile("大厦|中心|广场|金融|写字楼|总部")


def read_gz(p):
    with gzip.open(p, "rt", encoding="utf-8") as f:
        return json.load(f)


def declared_by_tags(t):
    """classify()'s declared function from the tags alone, without its two office rules."""
    b = str(t.get("building") or t.get("building:part") or "")
    amen = t.get("amenity", "")
    if amen in ("university", "school", "college", "kindergarten") or b in ("university", "school", "college"):
        return "education"
    if amen in ("hospital", "library", "theatre", "townhall", "public_building", "arts_centre", "clinic", "museum") or b in ("public", "civic", "government", "hospital", "stadium", "museum", "sports_hall") or t.get("tourism") == "museum":
        return "public"
    if b in ("residential", "apartments", "house", "dormitory", "detached", "terrace"):
        return "residential"
    if b in ("office",) or "office" in t:
        return "office"
    if b in ("commercial", "retail", "hotel", "supermarket", "mall") or "shop" in t or t.get("tourism") == "hotel":
        return "commercial"
    if b in ("industrial", "warehouse", "factory", "service"):
        return "industrial"
    return None


def main():
    served = json.loads((FEATURES / "buildings.json").read_text(encoding="utf-8"))
    work = read_gz(WORK / "buildings.json.gz")
    tags = {x["osm"]: x.get("tags", {}) for x in read_gz(WORK / "osm_buildings.json.gz")}
    by_key = {}
    for w in work:
        by_key.setdefault((w["name"], w["h"], w["area"], w["func"]), []).append(w)

    rule, open_, unmatched = [], 0, []
    for b in served:
        if b.get("funcSrc") != "osm" or b.get("func") != "office":
            continue
        cands = by_key.get((b["name"], b["h"], b["area"], b["func"]), [])
        if not cands:
            unmatched.append(b["id"])
            continue
        t = tags.get(cands[0]["ref"], {})          # an Overture footprint has no OSM tags: nothing declared by tags
        if declared_by_tags(t) == "office":
            open_ += 1
        else:
            rule.append(b["id"])
    # Unmatched can't be shown to be open: count them with the rule-made, so nothing is called 开放 without proof.
    ids = sorted(rule + unmatched)
    out = {
        "note": "Buildings whose function 02_merge_buildings set by its office rules although marked osm (pipeline/02b_func_rule_ids.py).",
        "ids": ids,
    }
    (FEATURES / "building_func_rule.json").write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
    print(f"osm/office buildings: {open_ + len(rule) + len(unmatched)}; office from tags alone {open_}; by rule {len(rule)}; unmatched {len(unmatched)}")


if __name__ == "__main__":
    main()
