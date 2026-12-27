import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

import gpu_worker


class ProbeTests(unittest.TestCase):
    def setUp(self):
        self.app = MagicMock()
        self.session = MagicMock()
        self.model = self.app.Kokoro.from_session.return_value
        self.model.create.return_value = ([1.0], 24000)
        self.np = MagicMock()
        self.session.end_profiling.return_value = 'probe.json'
        self.enterContext(patch.object(gpu_worker, 'create_session', return_value=self.session))

    def test_speech_failure_closes_profile_even_when_close_fails(self):
        self.model.create.side_effect = RuntimeError("original CUDA error")
        self.session.end_profiling.side_effect = PermissionError("locked")
        with self.assertRaisesRegex(RuntimeError, "original CUDA error"):
            gpu_worker.probe(self.app, self.np, 'model', 'cuda')
        self.session.end_profiling.assert_called_once()

    def test_voice_failure_closes_profile(self):
        self.app.Kokoro.from_session.side_effect = ValueError("voices")
        with self.assertRaisesRegex(ValueError, "voices"):
            gpu_worker.probe(self.app, self.np, 'model', 'gpu')
        self.session.end_profiling.assert_called_once()

    def test_transient_lock_and_valid_cuda(self):
        profile = '[{"args":{"provider":"CUDAExecutionProvider"}}]'
        with patch.object(Path, 'read_text', side_effect=[PermissionError(), profile]), \
             patch.object(gpu_worker.time, 'sleep') as wait:
            gpu_worker.probe(self.app, self.np, 'model', 'cuda')
            wait.assert_called_once()
        self.session.end_profiling.assert_called_once()
        self.assertTrue(self.model.create.call_args.kwargs['is_phonemes'])

    def test_cpu_only_profile_rejected(self):
        with patch.object(Path, 'read_text', return_value='[{"args":{"provider":"CPUExecutionProvider"}}]'):
            with self.assertRaisesRegex(RuntimeError, "No model operations"):
                gpu_worker.probe(self.app, self.np, 'model', 'cuda')

    def test_persistent_lock_fails_safely(self):
        with patch.object(Path, 'read_text', side_effect=PermissionError("locked")), \
             patch.object(gpu_worker.time, 'sleep'):
            with self.assertRaises(PermissionError):
                gpu_worker.probe(self.app, self.np, 'model', 'cuda')
