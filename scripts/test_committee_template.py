#!/usr/bin/env python3
"""Snapshot-mode committee page: image fallback must not inject the logo URL into JS.

Builds a throw-away site (symlinked layouts/theme/assets, one committee page, a
snapshot data file) with a hostile baseURL and checks the generated <img>.
"""
import json
import os
import re
import subprocess
import tempfile
import unittest
from html import unescape
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
HOSTILE = "https://example.test/a\"b';alert(1)//</script>/"


class Imgs(HTMLParser):
    def __init__(self):
        super().__init__()
        self.imgs = []

    def handle_starttag(self, tag, attrs):
        if tag == "img":
            self.imgs.append(dict(attrs))


class CommitteeTemplateTest(unittest.TestCase):
    def test_fallback_is_not_interpolated_into_javascript(self):
        with tempfile.TemporaryDirectory() as tmp:
            site, out = Path(tmp) / "site", Path(tmp) / "out"
            (site / "content" / "committee").mkdir(parents=True)
            (site / "data").mkdir()
            for name in ("layouts", "themes", "assets", "static", "node_modules", "config"):
                if (ROOT / name).exists():
                    os.symlink(ROOT / name, site / name)
            (site / "config.toml").write_text((ROOT / "config.toml").read_text())
            (site / "content" / "committee" / "current.md").write_text(
                '---\ntitle: "t"\nlayout: "committee"\ncommittee_feed: true\n---\n'
            )
            (site / "data" / "committee_current.json").write_text(
                json.dumps({"members": [
                    {"name": "A", "title": "T", "photo_url": "https://example.org/p.png"},
                    {"name": "B", "title": "T", "photo_url": None},
                ]})
            )
            subprocess.run(
                ["hugo", "--source", str(site), "--destination", str(out), "--baseURL", HOSTILE],
                check=True, capture_output=True,
            )
            parser = Imgs()
            parser.feed((out / "committee" / "current" / "index.html").read_text())
            members = [i for i in parser.imgs if "onerror" in i]
            self.assertEqual(len(members), 2)
            for img in members:
                # Handler is a constant: no template output inside JavaScript.
                self.assertEqual(
                    img["onerror"], "this.onerror=null;this.src=this.dataset.fallback"
                )
                # The URL travels as plain (HTML-escaped) data and round-trips unchanged.
                self.assertTrue(img["data-fallback"].endswith("images/Heepa-Logo.png"))
                self.assertIn("alert(1)", unescape(img["data-fallback"]))
                self.assertNotRegex(img["onerror"], r"alert|['\"]/")


if __name__ == "__main__":
    unittest.main()
