import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from fastapi import HTTPException

sandbox = tempfile.TemporaryDirectory()
os.environ["TABLEREAD_HOME"] = sandbox.name
import app


class ReaderTests(unittest.TestCase):
    def setUp(self):
        app.voices = ["af_heart", "am_eric"]

    def test_sample(self):
        rows = app.parse_fdx((app.ROOT / "examples/last-stop.fdx").read_bytes())
        self.assertEqual(sum(row[0] == "Scene" for row in rows), 2)
        self.assertEqual(rows[-1][0], "June")
        self.assertEqual(
            set(row[0] for row in rows), {"Scene", "Narrator", "June", "Leo"}
        )

    def test_missing_heading_and_styled_text(self):
        data = b'<FinalDraft><Content><Paragraph Type="Character"><Text>PAT (V.O.)</Text></Paragraph><Paragraph Type="Dialogue"><Text>Two </Text><Text Style="Bold">words.</Text></Paragraph></Content></FinalDraft>'
        self.assertEqual(
            app.parse_fdx(data),
            [["Scene", "Opening", None], ["Pat", "Two words.", None]],
        )

    def test_reject_invalid(self):
        for data in (
            b"broken",
            b"<FinalDraft/>",
            b'<!DOCTYPE x [<!ENTITY x "a">]><x>&x;</x>',
        ):
            with self.assertRaises(HTTPException):
                app.parse_fdx(data)

    def test_cache_identity(self):
        row = ["Hello", "am_eric", 1]
        self.assertEqual(app.key(row + [50]), app.key(row + [700]))
        for other in (
            ["Hi", "am_eric", 1],
            ["Hello", "af_heart", 1],
            ["Hello", "am_eric", 1.1],
        ):
            self.assertNotEqual(app.key(row), app.key(other))

    def test_queue_reuses_files_and_groups_duplicates(self):
        a = ["One", "af_heart", 1]
        b = ["Two", "am_eric", 1]
        with tempfile.TemporaryDirectory() as folder, patch.object(
            app, "CACHE", Path(folder)
        ):
            q = app.Precache()
            with patch.object(app.threading.Thread, "start"):
                status = q.replace([a, a, b], True)
                self.assertEqual(len(q.pending), 2)
                self.assertEqual(status["total"], 3)
                (app.CACHE / (app.key(a) + ".wav")).touch()
                self.assertEqual(q.replace([a, a, b], True)["ready"], 2)
                self.assertEqual(len(q.pending), 1)

    def test_storage(self):
        self.assertEqual(app.CACHE.parent, Path(sandbox.name).resolve())
        self.assertEqual(app.OUT.parent, app.CACHE.parent)
