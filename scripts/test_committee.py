import unittest
import tempfile
from pathlib import Path
from unittest.mock import patch, MagicMock
import update_committee
from update_committee import validate

class CommitteeTests(unittest.TestCase):
    def test_public_projection(self):
        result = validate({"members": [{"name": "测试 Member", "title": "会长 PRESIDENT", "photo_url": "https://example.org/photo.png", "email": "private", "ic": "private"}]})
        self.assertEqual(set(result["members"][0]), {"name", "title", "photo_url"})
    def test_versioned_photo_url_accepted_and_http_rejected(self):
        url = "https://backend.example.org/api/committee-photo/7?v=0123456789abcdef"
        self.assertEqual(validate({"members": [{"name": "A", "title": "T", "photo_url": url}]})["members"][0]["photo_url"], url)
        with self.assertRaises(ValueError):
            validate({"members": [{"name": "A", "title": "T", "photo_url": "http://backend.example.org/p"}]})
    def test_failed_build_restores_snapshot(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "data").mkdir()
            target = root / "data/committee_current.json"
            target.write_text('previous')
            response = MagicMock()
            response.url = 'https://example.org/api/committee/29'
            response.read.return_value = b'{"members":[{"name":"Member","title":"President","photo_url":null}]}'
            response.__enter__.return_value = response
            with patch.object(update_committee, 'ROOT', root), patch('sys.argv', ['update', '--backend', 'https://example.org', '--term', '29', '--build']), patch('urllib.request.urlopen', return_value=response), patch('subprocess.run', side_effect=RuntimeError('build failed')):
                with self.assertRaises(RuntimeError):
                    update_committee.main()
            self.assertEqual(target.read_text(), 'previous')

    def test_invalid_payloads(self):
        for data in ({}, {"members": []}, {"members": [{"name": "x", "title": "y", "photo_url": "javascript:alert(1)"}]}):
            with self.assertRaises(ValueError):
                validate(data)

if __name__ == "__main__":
    unittest.main()
