import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch
import numpy as np
import app
from fast_voice import Draft, chunks


class FastTests(unittest.TestCase):
    def test_prepare_needs_consent(self):
        with tempfile.TemporaryDirectory() as path, patch("fast_voice.urllib.request.urlopen") as download:
            with self.assertRaises(RuntimeError):
                Draft(Path(path)).prepare(False)
            download.assert_not_called()

    def test_chunks(self):
        text = "A short line, and then the next one. " * 38
        split = list(chunks(text))
        self.assertGreater(len(split), 2)
        self.assertTrue(all(len(chunk) <= 230 for chunk in split))
        self.assertEqual(text.strip(), " ".join(split))

    def test_speaker_rate_and_output_format(self):
        d = Draft(Path("."))
        d.session = MagicMock()
        d.backend = MagicMock()
        d.backend.phonemize.return_value = ["hi"]
        d.session.run.return_value = [np.ones(22050, dtype=np.float32)]
        d.config = {"audio":{"sample_rate":22050}, "phoneme_id_map":{
            "^":[1], "_":[0], "$":[2], "h":[4], "i":[5]},
            "inference":{"length_scale":1,"noise_scale":.33,"noise_w":.33}}
        pcm = d.render(["Hi", "draft-012", .8], threading.Lock())
        self.assertEqual(len(pcm), 48000)
        values = d.session.run.call_args.args[1]
        self.assertEqual(values["sid"].tolist(), [11])
        self.assertEqual(values["input"].tolist(), [[1,0,4,0,5,0,2]])
        self.assertAlmostEqual(values["scales"][1], 1.25)

    def test_separate_cache_and_reuse(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(app,"CACHE",Path(tmp)), \
                patch.object(app,"voices",["af_heart"],create=True), \
                patch.object(app.draft,"render",return_value=bytes(4800)) as render:
            row = ["Talk", "draft-001", 1, 200, -3, -1]
            self.assertNotEqual(app.key(row),app.key(["Talk","af_heart",1,200,-3,-1]))
            app.audiofile(row)
            app.audiofile(row)
            render.assert_called_once()
            self.assertEqual(app.durations({"rows":[row]}),[.1])
            with self.assertRaises(app.HTTPException):
                app.key(["Talk","draft-905",1])
