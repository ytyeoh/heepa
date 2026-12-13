#!/usr/bin/env python3
"""Check the generated footer points directly to the canonical disclaimer URL."""
import subprocess
import tempfile
import unittest
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self.hrefs = []

    def handle_starttag(self, tag, attrs):
        if tag == "a":
            self.hrefs.append(dict(attrs).get("href"))


class FooterLinksTest(unittest.TestCase):
    def test_disclaimer_uses_canonical_path(self):
        with tempfile.TemporaryDirectory() as output:
            subprocess.run(["hugo", "--destination", output], cwd=ROOT, check=True)
            self.assertTrue((Path(output) / "disclaimer" / "index.html").is_file())
            parser = Links()
            parser.feed((Path(output) / "index.html").read_text())
            self.assertIn("/disclaimer/", parser.hrefs)
            self.assertNotIn("/disclaimer", parser.hrefs)


if __name__ == "__main__":
    unittest.main()
