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
                (app.CACHE / (app.key(a) + ".wav")).write_bytes(bytes(48))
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


class DeliveryTests(unittest.TestCase):
    def test_parenthetical_scope(self):
        xml = b"""<FinalDraft><Content>
        <Paragraph Type="Character"><Text>JUNE</Text></Paragraph>
        <Paragraph Type="Parenthetical"><Text>(beat)</Text></Paragraph>
        <Paragraph Type="Parenthetical"><Text>(softly)</Text></Paragraph>
        <Paragraph Type="Dialogue"><Text>Hi.</Text></Paragraph>
        <Paragraph Type="Dialogue"><Text>Okay.</Text></Paragraph>
        <Paragraph Type="Parenthetical"><Text>(angrily)</Text></Paragraph>
        <Paragraph Type="Character"><Text>LEO</Text></Paragraph>
        <Paragraph Type="Dialogue"><Text>Hello.</Text></Paragraph>
        </Content></FinalDraft>"""
        rows = app.parse_fdx(xml)
        self.assertEqual(rows[1:], [["June", "Hi.", "(beat) (softly)"],
                                   ["June", "Okay.", None], ["Leo", "Hello.", None]])

    def test_timing_and_cache(self):
        app.voices = ["af_heart"]
        r = ["Hello.", "af_heart", 1, 120, 0, 0]
        self.assertNotEqual(app.key(r), app.key(r + [["flow", []]]))
        self.assertNotEqual(app.key(r + [["flow", [0]]]), app.key(r + [["flow", []]]))
        with patch.object(app, "model", create=True) as engine:
            engine.has_timings = True
            engine.create_timed.return_value = (app.np.zeros(20), 24000, [])
            for size in [10, 410]:
                app.perform("Hello.", "a" * size, None, 1, ["flow", []])
                self.assertEqual(engine.create_timed.call_args.kwargs["continuous"], size >= 360)

    def test_stress_alignment(self):
        from types import SimpleNamespace
        marks = [SimpleNamespace(phoneme=c, start=i, end=i+1)
                 for i, c in enumerate("a b")]
        raw = app.np.full(300, .3)
        shaped = app.shape_words(raw, 100, marks, "a B", [1])
        self.assertGreater(shaped[250], raw[250])
        self.assertEqual(shaped[50], raw[50])
        self.assertIs(app.shape_words(raw, 100, marks, "only", [0]), raw)


class CacheRecoveryTests(unittest.TestCase):
    def setUp(self):
        app.voices = ["af_heart"]
        self.q = app.Precache()
        self.rows = [[f"Line {n}", "af_heart", 1] for n in range(18)]
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        directory = Path(folder.name) / "cache"
        directory.mkdir()
        self.enterContext(patch.object(app, "CACHE", directory))

    def test_clear_only_generated_audio(self):
        stem = app.key(self.rows[0])
        keep = [app.CACHE / "personal.wav", app.CACHE / "download.part",
                app.CACHE.parent / (stem + ".wav"), app.CACHE / "voices.bin"]
        for path in keep:
            path.write_bytes(b"keep")
        for ext in [".wav", ".part"]:
            (app.CACHE / (stem + ext)).write_bytes(b"delete")
        self.q.replace(self.rows, True)
        self.q.best = 4
        self.assertEqual(self.q.clear(), {"removed": 2, "skipped": 0})
        self.assertFalse(self.q.pending)
        self.assertIsNone(self.q.best)
        self.assertTrue(all(p.read_bytes() == b"keep" for p in keep))

    def test_clear_during_synthesis(self):
        started, release = app.threading.Event(), app.threading.Event()
        def slow(*args, **kwargs):
            started.set()
            release.wait(4)
            return app.np.zeros(240), 24000
        with patch.object(app, "model", create=True) as engine, patch.object(app, "styles", {}):
            engine.create.side_effect = slow
            self.q.replace([self.rows[0] + [200, -3, -1]], False, "eco")
            self.assertTrue(started.wait(3))
            self.q.clear()
            release.set()
            with self.q.cv:
                self.assertTrue(self.q.cv.wait_for(lambda: not self.q.running, timeout=4))
            self.assertFalse(list(app.CACHE.iterdir()))
            self.q.replace(self.rows[:1], False)
            with self.q.cv:
                self.assertTrue(self.q.cv.wait_for(lambda: self.q.status["ready"] == 1, timeout=4))

    def test_slow_trial_releases_queue(self):
        release = app.threading.Event()
        with patch.object(app, "AUTO", [1, 2, 4]), patch.object(app, "TUNE_SECONDS", .1), \
                patch.object(app, "audiofile", side_effect=lambda row: release.wait(4)):
            self.assertTrue(self.q.replace(self.rows, False)["tuning"])
            with self.q.cv:
                self.assertTrue(self.q.cv.wait_for(lambda: not self.q.trials, timeout=2))
                status = self.q.snapshot()
                self.assertEqual(status["workers"], 2)
                self.assertGreater(status["active"], 0)
                self.assertIsNone(status["eta"])
                release.set()
                self.assertTrue(self.q.cv.wait_for(lambda: self.q.status["ready"] == 18, timeout=4))

    def test_empty_file_is_a_cache_miss(self):
        (app.CACHE / (app.key(self.rows[0]) + ".wav")).touch()
        self.assertEqual(self.q.replace(self.rows[:1], True)["ready"], 0)

    def test_export_blocks_clear(self):
        with app.export_lock, self.assertRaises(HTTPException) as error:
            app.clear_cache()
        self.assertEqual(error.exception.status_code, 409)


class DurationTests(unittest.TestCase):
    def test_cached_times_match_export_with_duplicates_and_pauses(self):
        app.voices = ["af_heart"]
        with tempfile.TemporaryDirectory() as folder, patch.object(
            app, "CACHE", Path(folder)
        ), patch.object(app, "OUT", Path(folder)):
            row = ["Hello.", "af_heart", 1, 200]
            rows = [row, row[:3] + [400]]
            path = app.CACHE / (app.key(row) + ".wav")
            self.assertEqual(app.durations({"rows": rows}), [None, None])
            with app.wave.open(str(path), "wb") as clip:
                clip.setparams((1, 2, 24000, 0, "NONE", ""))
                clip.writeframes(bytes(60000))
            measured = app.durations({"rows": rows})
            self.assertEqual(measured, [1.25, 1.25])
            output = app.export("wav", {"title":"Timing", "rows": rows})
            with app.wave.open(str(app.OUT / output)) as clip:
                self.assertAlmostEqual(clip.getnframes() / clip.getframerate(),
                                       sum(measured) + .6)
            path.write_bytes(path.read_bytes()[:64])
            self.assertEqual(app.durations({"rows": rows}), [None, None])


class ReviewMetadataTests(unittest.TestCase):
    def test_page_boundary_and_draft_key(self):
        source = b"""<FinalDraft><Content>
        <Paragraph Type="Scene Heading"><Text>EXT. BUS STOP - DAY</Text></Paragraph>
        <Paragraph Type="Action"><Text>Rain.</Text></Paragraph>
        <Paragraph Type="Character" PageNumber="11"><Text>JO</Text></Paragraph>
        <Paragraph Type="Dialogue"><Text>Hello.</Text></Paragraph>
        </Content></FinalDraft>"""
        result = app.parse_fdx(source, meta=True)
        self.assertEqual(result["rows"], app.parse_fdx(source))
        self.assertEqual(result["marked"], 2)
        self.assertEqual(result["draft"], app.parse_fdx(source, meta=True)["draft"])
        self.assertNotEqual(result["draft"], app.parse_fdx(source.replace(b"Rain",b"Sun"), meta=True)["draft"])
        self.assertIsNone(app.parse_fdx(source.replace(b'PageNumber="11"',b''), meta=True)["marked"])
