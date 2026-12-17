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


def build(tmp, members, base_url="/", page="committee/current", api=None, extra=None):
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
    if members is not None:
        (site / "data" / "committee_current.json").write_text(
            json.dumps({"term": 29, "members": members})
        )
    for rel, text in (extra or {}).items():
        (site / "content" / rel).write_text(text)
    env = dict(os.environ)
    env.pop("HUGO_PARAMS_COMMITTEEAPI", None)
    if api:
        env["HUGO_PARAMS_COMMITTEEAPI"] = api
    subprocess.run(
        ["hugo", "--source", str(site), "--destination", str(out), "--baseURL", base_url],
        check=True, capture_output=True, env=env,
    )
    return (out / page / "index.html").read_text()


class Tags(HTMLParser):
    """Collect (tag, attrs) in order, plus text inside the element with a given id."""

    def __init__(self, within=None):
        super().__init__()
        self.tags, self.text, self.within, self._depth = [], [], within, 0

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        self.tags.append((tag, a, self._depth > 0))
        if self._depth or (self.within and a.get("id") == self.within):
            self._depth += 1

    def handle_endtag(self, tag):
        if self._depth:
            self._depth -= 1

    def handle_data(self, data):
        if self._depth and data.strip():
            self.text.append(data.strip())


SNAPSHOT = [
    {"name": "测试己 TEST F", "title": "会长 PRESIDENT", "photo_url": "https://example.org/f.png"},
    {"name": "测试丙 TEST C", "title": "总务 SECRETARY", "photo_url": None},
    {"name": "测试乙 TEST B", "title": "财政 TREASURER", "photo_url": "https://example.org/b.png"},
    {"name": "测试甲 TEST A", "title": "理事 COMMITTEE", "photo_url": None},
    {"name": "TEST H", "title": "AUDITOR", "photo_url": None},
]


class CommitteeTemplateTest(unittest.TestCase):
    def test_home_preview_from_snapshot_is_text_only(self):
        with tempfile.TemporaryDirectory() as tmp:
            html = build(tmp, SNAPSHOT, page="")
            parser = Tags(within="council")
            parser.feed(html)
            inside = [(t, a) for t, a, inner in parser.tags if inner]
            self.assertTrue(inside, "council preview rendered")
            self.assertFalse([t for t, _ in inside if t == "img"], "no portraits on home")
            self.assertNotIn("example.org", html, "photo URLs never reach the home page")
            self.assertIn("第29届理事会", parser.text)
            # Officers only (position, Chinese name, English name), in group order.
            self.assertEqual(parser.text[2:11], [
                "会长", "测试己", "TEST F", "总务", "测试丙", "TEST C", "财政", "测试乙", "TEST B",
            ])
            self.assertIn("另有理事 1 位、查账 1 位，共 5 位。", parser.text)

    def test_home_preview_without_feed_invents_nobody(self):
        with tempfile.TemporaryDirectory() as tmp:
            html = build(tmp, None, page="")
            parser = Tags(within="council")
            parser.feed(html)
            self.assertIn("现届名单更新中。", parser.text)
            self.assertFalse([a for t, a, inner in parser.tags if inner and t == "dl"])

    def test_live_mode_wiring(self):
        api = "https://example.invalid/api/committee/29"
        with tempfile.TemporaryDirectory() as tmp:
            home = build(tmp, None, page="", api=api)
            committee = (Path(tmp) / "out" / "committee" / "current" / "index.html").read_text()
        for html, mode in ((home, "preview"), (committee, "full")):
            parser = Tags()
            parser.feed(html)
            root = [a for t, a, _ in parser.tags if a.get("id") == "committee-live"]
            self.assertEqual(len(root), 1)
            self.assertEqual(root[0]["data-mode"], mode)
            self.assertEqual(root[0]["data-endpoint"], api)
            # The roster container is not a live region (no mass re-announcement).
            self.assertNotIn("aria-live", root[0])
            self.assertNotIn("role", root[0])
        parser = Tags()
        parser.feed(committee)
        status = [a for t, a, _ in parser.tags if a.get("id") == "committee-live-status"]
        self.assertEqual(status[0].get("role"), "status")

    def test_check_form_sends_nothing_without_javascript(self):
        with tempfile.TemporaryDirectory() as tmp:
            html = build(tmp, None, page="check", extra={
                "check.md": '---\ntitle: "会员查询"\nlayout: "check"\n---\n'
            })
            parser = Tags(within="form")
            parser.feed(html)
            form = [a for t, a, _ in parser.tags if t == "form"]
            self.assertEqual(len(form), 1)
            self.assertNotIn("action", form[0])
            self.assertNotIn("method", form[0])
            named = [a for t, a, inner in parser.tags
                     if inner and t in ("input", "select", "textarea", "button") and "name" in a]
            self.assertEqual(named, [], "no named fields: a no-JS GET submit carries no IC")
            self.assertIn("js/member-check.js", html)

    def test_logo_fallbacks_are_decorative(self):
        with tempfile.TemporaryDirectory() as tmp:
            html = build(tmp, SNAPSHOT)
            parser = Imgs()
            parser.feed(html)
            alts = {i["src"].rsplit("/", 1)[-1]: i["alt"] for i in parser.imgs if "onerror" in i}
            self.assertEqual(alts["f.png"], "测试己 TEST F")
            self.assertEqual(alts["Heepa-Logo.png"], "")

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
                    "this.onerror=null;this.alt='';this.classList.add('ph-logo');"
                    "this.src=this.dataset.fallback",
                )
                # The URL travels as plain (HTML-escaped) data and round-trips unchanged.
                self.assertTrue(img["data-fallback"].endswith("images/Heepa-Logo.png"))
                self.assertIn("alert(1)", unescape(img["data-fallback"]))
                self.assertNotRegex(img["onerror"], r"alert|['\"]/")


if __name__ == "__main__":
    unittest.main()
