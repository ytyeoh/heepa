#!/usr/bin/env python3
"""Fetch only public display fields, atomically replace snapshot, optionally build."""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import urllib.request
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]

def validate(data):
    if not isinstance(data, dict) or not isinstance(data.get("members"), list):
        raise ValueError("Expected members array")
    if not data["members"] or len(data["members"]) > 200:
        raise ValueError("Expected 1–200 members; empty feed will not replace the snapshot")
    members = []
    for row in data["members"]:
        if not isinstance(row, dict):
            raise ValueError("Invalid member row")
        clean = {}
        for key in ("name", "title"):
            value = row.get(key)
            if not isinstance(value, str) or not value.strip() or len(value) > 255:
                raise ValueError("Invalid display field")
            clean[key] = value
        photo = row.get("photo_url")
        if photo is not None:
            if not isinstance(photo, str):
                raise ValueError("Invalid photo URL")
            url = urlsplit(photo)
            if url.scheme != "https" or not url.hostname or url.username or url.password:
                raise ValueError("Photos require public HTTPS URLs")
        clean["photo_url"] = photo
        members.append(clean)
    return {"members": members}

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--backend", required=True, help="Public HTTPS backend origin")
    parser.add_argument("--term", required=True)
    parser.add_argument("--build", action="store_true")
    args = parser.parse_args()
    origin = urlsplit(args.backend)
    if origin.scheme != "https" or not origin.hostname or origin.username or origin.password or origin.query or origin.fragment or origin.path not in ("", "/"):
        parser.error("backend must be an HTTPS origin without credentials")
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,40}", args.term):
        parser.error("Invalid term")
    request = urllib.request.Request(args.backend.rstrip("/") + "/api/committee/" + args.term, headers={"Accept": "application/json"})
    with urllib.request.urlopen(request, timeout=30) as response:
        if urlsplit(response.url).scheme != "https":
            raise ValueError("HTTPS required")
        payload = response.read(1024 * 1024 + 1)
    if len(payload) > 1024 * 1024:
        raise ValueError("Feed exceeds 1 MiB")
    snapshot = validate(json.loads(payload))
    snapshot["term"] = args.term
    target = ROOT / "data/committee_current.json"
    target.parent.mkdir(exist_ok=True)
    previous = target.read_bytes() if target.exists() else None
    with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as temp:
        temp.write((json.dumps(snapshot, ensure_ascii=False, indent=2) + "\n").encode())
        temporary = temp.name
    os.replace(temporary, target)
    try:
        if args.build:
            subprocess.run(["hugo", "--minify"], cwd=ROOT, check=True, timeout=1200, env={**os.environ, "PATH": str(ROOT / "node_modules/.bin") + os.pathsep + os.environ.get("PATH", "")})
    except Exception:
        if previous is None:
            target.unlink()
        else:
            target.write_bytes(previous)
        raise
    print("Updated public committee snapshot. Review the diff; nothing was pushed or deployed.")

if __name__ == "__main__":
    main()
