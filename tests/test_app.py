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

class SchedulerTests(unittest.TestCase):
    def setUp(self):
        app.voices = ["af_heart"]
        self.q = app.Precache()
        self.rows = [[str(i), "af_heart", 1] for i in range(18)]

    def finish(self):
        with self.q.cv:
            self.assertTrue(self.q.cv.wait_for(
                lambda: not self.q.running and not self.q.pending, timeout=8))
            return self.q.snapshot()

    def test_parallelism_and_reuse(self):
        for mode, limit in app.LIMITS.items():
            gate = app.threading.Barrier(limit)
            with patch.object(app, "audiofile", side_effect=lambda row: gate.wait(4)) as create:
                rows = self.rows[:limit] * 2
                self.q.replace(rows, False, mode)
                result = self.finish()
                self.assertEqual(result["workers"], limit)
                self.assertEqual(result["ready"], len(rows))
                self.assertEqual(create.call_count, limit)
                self.assertGreater(result["lpm"], 0)
                self.assertIsNone(result["eta"])

    def test_replace_during_work(self):
        started, release = app.threading.Event(), app.threading.Event()
        def synth(row):
            started.set()
            self.assertTrue(release.wait(4))
        with patch.object(app, "audiofile", side_effect=synth):
            self.q.replace(self.rows, False, "eco")
            self.assertTrue(started.wait(4))
            self.q.replace(self.rows[-2:], True, "balanced")
            release.set()
            with self.q.cv:
                self.assertTrue(self.q.cv.wait_for(lambda: not self.q.running, timeout=5))
                self.assertEqual(self.q.snapshot()["ready"], 0)
                self.assertEqual(len(self.q.pending), 2)
            self.q.replace(self.rows[-2:], False, "balanced")
            self.assertEqual(self.finish()["ready"], 2)

    def test_auto_settles_and_reuses_choice(self):
        with patch.object(app, "AUTO", [1, 2, 4]), patch.object(app, "audiofile"):
            self.assertTrue(self.q.replace(self.rows, False)["tuning"])
            result = self.finish()
            self.assertFalse(result["tuning"])
            self.assertEqual(result["ready"], len(self.rows))
            self.assertEqual(set(self.q.scores), {1, 2, 4})
            chosen = max(self.q.scores, key=self.q.scores.get)
            next_run = self.q.replace(self.rows, True)
            self.assertEqual(next_run["workers"], chosen)
            self.assertFalse(next_run["tuning"])

    def test_intermediate_estimate(self):
        with patch.object(app.threading.Thread, "start"):
            self.q.replace(self.rows, False, "eco")
            self.q.started -= 10
            self.q.done = 2
            self.q.pending.popitem()
            self.q.pending.popitem()
            stats = self.q.snapshot()
            self.assertAlmostEqual(stats["lpm"], 12, delta=.2)
            self.assertAlmostEqual(stats["eta"], 80, delta=1)

    def test_invalid_mode(self):
        with self.assertRaises(HTTPException):
            self.q.replace(self.rows, False, "unlimited")

    def test_overlapping_clips_share_one_file(self):
        from concurrent.futures import ThreadPoolExecutor
        row = ["Hello.", "af_heart", 1]
        with tempfile.TemporaryDirectory() as folder, patch.object(
            app, "CACHE", Path(folder)
        ), patch.object(app, "model", create=True) as engine, patch.object(app, "styles", {}):
            engine.tokenizer.phonemize.return_value = "hello"
            engine.create.return_value = (app.np.zeros(240), 24000)
            with ThreadPoolExecutor(max_workers=4) as pool:
                paths = list(pool.map(app.audiofile, [row] * 8))
            engine.create.assert_called_once()
            self.assertEqual(len(set(paths)), 1)
            with app.wave.open(str(paths[0])) as clip:
                self.assertEqual(clip.getnframes(), 240)

    def test_direction_reuses_dry_audio_and_preserves_original(self):
        base = ["Good morning", "af_heart", .95, 200]
        soft = base + [-3, -1]
        self.assertEqual(app.key(base), app.key(base + [0, 0]))
        self.assertNotEqual(app.key(base), app.key(soft))
        self.assertEqual(app.key(soft), app.key(base[:3] + [400, -3, -1]))
        with tempfile.TemporaryDirectory() as folder, patch.object(
            app, "CACHE", Path(folder)
        ), patch.object(app, "model", create=True) as engine, patch.object(app, "styles", {}):
            engine.tokenizer.phonemize.return_value = "hello"
            engine.create.return_value = (app.np.full(240, .5), 24000)
            original = app.audiofile(base).read_bytes()
            with app.wave.open(str(app.audiofile(soft))) as clip:
                samples = app.np.frombuffer(clip.readframes(240), dtype="<i2")
                self.assertTrue(11000 < samples.mean() < 11500)
            self.assertEqual(app.audiofile(base).read_bytes(), original)
            engine.create.assert_called_once()

    def test_direction_validation(self):
        with self.assertRaises(HTTPException):
            app.key(["Hi", "af_heart", 1, 200, 90, 0])
