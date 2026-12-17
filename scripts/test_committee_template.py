#!/usr/bin/env python3
"""Snapshot-mode committee page: image fallback must not inject the logo URL into JS.

Also checks members are grouped by position (secretary and treasurer pairs separate).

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


class Groups(HTMLParser):
    """Collect (group heading id, [member .cn text]) in document order."""

    def __init__(self):
        super().__init__()
        self.groups, self._cls = [], None

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "h2" and "group-title" in a.get("class", ""):
            self.groups.append((a["id"], []))
        self._cls = a.get("class")

    def handle_data(self, data):
        if self._cls == "cn" and data.strip():
            self.groups[-1][1].append(data.strip())
            self._cls = None


def build(tmp, members, base_url="/"):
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
    (site / "data" / "committee_current.json").write_text(json.dumps({"members": members}))
    subprocess.run(
        ["hugo", "--source", str(site), "--destination", str(out), "--baseURL", base_url],
        check=True, capture_output=True,
    )
    return (out / "committee" / "current" / "index.html").read_text()


class CommitteeTemplateTest(unittest.TestCase):
    def test_groups_by_position(self):
        with tempfile.TemporaryDirectory() as tmp:
            html = build(tmp, [
                {"name": "测试甲 TEST A", "title": "理事 COMMITTEE", "photo_url": None},
                {"name": "测试乙 TEST B", "title": "财政 TREASURER", "photo_url": None},
                {"name": "测试丙 TEST C", "title": "总务 SECRETARY", "photo_url": None},
                {"name": "测试丁 TEST D", "title": "副财政 DEPUTY TREASURER", "photo_url": None},
                {"name": "测试戊 TEST E", "title": "副总务 DEPUTY SECRETARY", "photo_url": None},
                {"name": "测试己 TEST F", "title": "会长 PRESIDENT", "photo_url": None},
                {"name": "测试庚 TEST G", "title": "顾问 ADVISOR", "photo_url": None},
                {"name": "TEST H", "title": "AUDITOR", "photo_url": None},
            ])
            parser = Groups()
            parser.feed(html)
            self.assertEqual(parser.groups, [
                ("group-president", ["测试己"]),
                ("group-secretary", ["测试丙", "测试戊"]),
                ("group-treasurer", ["测试乙", "测试丁"]),
                ("group-member", ["测试甲"]),
                ("group-auditor", ["TEST H"]),
                ("group-other", ["测试庚"]),
            ])

    def test_fallback_is_not_interpolated_into_javascript(self):
        with tempfile.TemporaryDirectory() as tmp:
            html = build(tmp, [
                {"name": "A", "title": "T", "photo_url": "https://example.org/p.png"},
                {"name": "B", "title": "T", "photo_url": None},
            ], HOSTILE)
            parser = Imgs()
            parser.feed(html)
            members = [i for i in parser.imgs if "onerror" in i]
            self.assertEqual(len(members), 2)
            for img in members:
                # Handler is a constant: no template output inside JavaScript.
                self.assertEqual(
                    img["onerror"],
                    "this.onerror=null;this.classList.add('ph-logo');"
                    "this.src=this.dataset.fallback",
                )
                # The URL travels as plain (HTML-escaped) data and round-trips unchanged.
                self.assertTrue(img["data-fallback"].endswith("images/Heepa-Logo.png"))
                self.assertIn("alert(1)", unescape(img["data-fallback"]))
                self.assertNotRegex(img["onerror"], r"alert|['\"]/")


if __name__ == "__main__":
    unittest.main()
