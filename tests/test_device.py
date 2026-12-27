import base64
import io
import unittest
from unittest.mock import MagicMock, patch
from fastapi import HTTPException

import accelerator
import app
from gpu_worker import create_session


class DeviceTests(unittest.TestCase):
    def setUp(self):
        self.engine = accelerator.Accelerator()

    def test_default_cpu_and_unsupported_device(self):
        self.assertEqual(self.engine.info()["device"], "cpu")
        with patch.object(accelerator, "supported", return_value=False):
            result = self.engine.select("gpu")
            self.assertEqual(result["device"], "cpu")
            self.assertIn("Windows", result["deviceMessage"])

    def test_no_install_without_consent(self):
        with patch.object(accelerator, "supported", return_value=True), \
             patch.object(accelerator, "installed", return_value=False), \
             patch.object(accelerator, "install") as install:
            self.assertEqual(self.engine.select("gpu")["device"], "cpu")
            install.assert_not_called()

    def test_runtime_setup_and_switch_back(self):
        proc = MagicMock()
        proc.stdout = io.BytesIO(b"TR:ready\nTR:" + base64.b64encode(b"abcd") + b"\n")
        proc.stdin = io.BytesIO()
        with patch.object(accelerator, "supported", return_value=True), \
             patch.object(accelerator, "installed", return_value=False), \
             patch.object(accelerator, "install") as install, \
             patch.object(accelerator, "ensure_model"), \
             patch.object(accelerator.subprocess, "Popen", return_value=proc):
            self.assertEqual(self.engine.select("gpu", True)["device"], "gpu")
            install.assert_called_once()
            self.assertEqual(self.engine.render(["Test", "af_heart", 1], "test"), b"abcd")
            self.assertEqual(self.engine.select("cpu")["device"], "cpu")
            self.assertIsNone(self.engine.render([], ""))

    def test_crash_retries_cpu(self):
        proc = MagicMock()
        proc.stdout = io.BytesIO()
        self.engine.worker = proc
        self.assertIsNone(self.engine.render([], ""))
        self.assertEqual(self.engine.info()["device"], "cpu")
        self.assertIn("Retrying", self.engine.message)

    def test_session_options_and_fallback_detection(self):
        ort = MagicMock()
        ort.get_available_providers.return_value = ["DmlExecutionProvider", "CPUExecutionProvider"]
        session = ort.InferenceSession.return_value
        session.get_providers.return_value = ["DmlExecutionProvider", "CPUExecutionProvider"]
        self.assertIs(create_session(ort, "model", "profile"), session)
        self.assertFalse(ort.SessionOptions.return_value.enable_mem_pattern)
        self.assertEqual(ort.SessionOptions.return_value.execution_mode,
                         ort.ExecutionMode.ORT_SEQUENTIAL)
        session.get_providers.return_value = ["CPUExecutionProvider"]
        with self.assertRaises(RuntimeError):
            create_session(ort, "model", "profile")

    def test_gpu_bypasses_auto(self):
        with patch.object(app.accelerator, "worker", object()), \
             patch.object(app, "voices", ["af_heart"], create=True):
            q = app.Precache()
            self.assertEqual(q.replace([], True, "performance")["workers"], 1)

    def test_selector_rejects_unknown_device(self):
        with self.assertRaises(HTTPException):
            app.select_device({"device": "unknown"})

    def test_cuda_and_switch_to_directml(self):
        workers = [MagicMock(), MagicMock()]
        for proc in workers:
            proc.stdout = io.BytesIO(b"TR:stage loading runtime\nTR:ready\n")
        with patch.object(accelerator, "supported", return_value=True), \
             patch.object(accelerator, "installed", return_value=True), \
             patch.object(accelerator, "ensure_model"), \
             patch.object(accelerator.subprocess, "Popen", side_effect=workers):
            self.assertEqual(self.engine.select("cuda", True)["device"], "cuda")
            self.assertEqual(self.engine.select("gpu", True)["device"], "gpu")
            workers[0].wait.assert_called_once()
            self.engine.select("cpu")

    def test_cuda_session(self):
        ort = MagicMock()
        provider = "CUDAExecutionProvider"
        ort.get_available_providers.return_value = [provider]
        ort.InferenceSession.return_value.get_providers.return_value = [provider]
        create_session(ort, "model", "profile", "cuda")
        self.assertEqual(ort.InferenceSession.call_args.kwargs["providers"][0], provider)
        self.assertNotEqual(accelerator.runtime("cuda"), accelerator.runtime("gpu"))

    def test_exit_and_error(self):
        proc = MagicMock()
        proc.wait.return_value = -1073741819
        proc.stdout = io.BytesIO(b"TR:stage loading model\n")
        with self.assertRaisesRegex(RuntimeError, "loading model .*0xC0000005"):
            self.engine.receive(proc, 1)
        proc.stdout = io.BytesIO(b"TR:stage loading runtime\nTR:error ImportError missing DLL\n")
        with self.assertRaisesRegex(RuntimeError, "loading runtime .*missing DLL"):
            self.engine.receive(proc, 1)

    def test_timeout(self):
        proc = MagicMock()
        proc.stdout = io.BytesIO()
        with patch.object(accelerator.threading, "Timer") as timer:
            timer.side_effect = lambda seconds, fn: MagicMock(start=fn)
            with self.assertRaisesRegex(RuntimeError, "Timed out after 300s"):
                self.engine.receive(proc, 300)
            proc.kill.assert_called_once()

    def test_verified_download_and_reuse(self):
        with accelerator.tempfile.TemporaryDirectory() as folder, \
             patch.object(accelerator.urllib.request, "urlopen") as fetch, \
             patch.object(accelerator, "DIGEST", accelerator.hashlib.sha256(b"ok").hexdigest()):
            path = accelerator.Path(folder) / "model"
            fetch.side_effect = [io.BytesIO(b"bad"), io.BytesIO(b"ok")]
            with self.assertRaises(ValueError):
                accelerator.ensure_model(path)
            self.assertFalse(path.exists())
            accelerator.ensure_model(path)
            accelerator.ensure_model(path)
            self.assertEqual(fetch.call_count, 2)
