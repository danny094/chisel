"""Copy a range of versions from one Chisel project into a new project (the source stays untouched).

  split_project.py --root "C:/Users/<you>/Documents/Chisel" --source default --name Stadthaus \
                   --from v0029 --to v0032 [--references r0001 r0002] [--keep-ids] [--current]

Versions are renumbered from v0001 unless --keep-ids. Parents are rewritten; annotations made on the
copied versions come along. --current makes the new project the one Chisel opens next.
"""

import argparse
import json
import shutil
import sys
from pathlib import Path

MILESTONE_TOOLS = {None, "build", "asset_generate", "version_checkpoint", "project_new", "file_import"}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", required=True)
    ap.add_argument("--source", required=True)
    ap.add_argument("--name", required=True)
    ap.add_argument("--from", dest="first", required=True)
    ap.add_argument("--to", dest="last", required=True)
    ap.add_argument("--references", nargs="*", default=[])
    ap.add_argument("--keep-ids", action="store_true")
    ap.add_argument("--current", action="store_true")
    args = ap.parse_args()

    root = Path(args.root)
    src = root / args.source
    dst = root / args.name
    if not (src / "state.json").is_file():
        sys.exit(f"source project not found: {src}")
    if dst.exists():
        sys.exit(f"target already exists, nothing changed: {dst}")
    state = json.loads((src / "state.json").read_text(encoding="utf-8"))
    picked = [v for v in state["versions"] if args.first <= v["id"] <= args.last]
    if not picked:
        sys.exit("no versions in that range")

    mapping = {}
    for i, v in enumerate(picked, 1):
        mapping[v["id"]] = v["id"] if args.keep_ids else "v%04d" % i
    versions = []
    previous = None
    for v in picked:
        new = dict(v, id=mapping[v["id"]])
        new.setdefault("kind", "milestone" if (v.get("author") == "user" or v.get("tool") in MILESTONE_TOOLS)
                       else "step")
        parent = v.get("parent", previous)
        new["parent"] = mapping.get(parent) if parent in mapping else (versions[-1]["id"] if versions else None)
        versions.append(new)
        previous = v["id"]
        target = dst / "versions" / new["id"]
        shutil.copytree(src / "versions" / v["id"], target)

    refs = [dict(r) for r in state.get("references", []) if r["id"] in args.references]
    (dst / "references").mkdir(parents=True, exist_ok=True)
    for r in refs:
        for f in (src / "references").glob(f"{r['id']}*"):
            shutil.copy2(f, dst / "references" / f.name)
    notes = [dict(n, version=mapping[n["version"]]) for n in state.get("annotations", [])
             if n.get("version") in mapping]
    for folder in ("renders", "exports"):
        (dst / folder).mkdir(exist_ok=True)

    new_state = {
        "versions": versions, "annotations": notes, "references": refs,
        "next_version": int(versions[-1]["id"][1:]) + 1, "next_note": len(notes) + 1,
        "next_ref": max([int(r["id"][1:]) for r in refs], default=0) + 1, "active": versions[-1]["id"],
    }
    (dst / "state.json").write_text(json.dumps(new_state, indent=2, ensure_ascii=False), encoding="utf-8")
    if args.current:
        (root / ".chisel.json").write_text(json.dumps({"current": args.name}), encoding="utf-8")
    milestones = sum(v["kind"] == "milestone" for v in versions)
    print(f"{args.name}: {len(versions)} versions ({milestones} milestones), {len(notes)} annotations, "
          f"{len(refs)} references -> {dst}")


if __name__ == "__main__":
    main()
