import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch, MagicMock

import cuda_paths
import repair_cudnn


class Paths(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory())).resolve()
        self.dll = self.root / "nvidia" / "cudnn" / "bin" / "12" / cuda_paths.TENSOR_IR
        self.dll.parent.mkdir(parents=True)
        self.enterContext(patch.dict(os.environ, PATH="original"))

    def test_nested_paths_and_native_load(self):
        self.dll.touch()
        other = self.root / "nvidia" / "cublas" / "bin"
        other.mkdir(parents=True)
        (other / "other.dll").touch()
        with patch.object(os, "add_dll_directory", create=True) as add, \
             patch.object(cuda_paths.ctypes, "WinDLL", create=True) as load:
            bins, handles = cuda_paths.configure(self.root)
            self.assertEqual(set(bins), {other, self.dll.parent})
            self.assertEqual(os.environ["PATH"].split(os.pathsep), [*map(str,bins), "original"])
            self.assertEqual(add.call_count, 2)
            self.assertEqual(len(handles), 2)
            self.assertIs(cuda_paths.load_tensor_ir(bins), load.return_value)
            load.assert_called_once_with(str(self.dll))

    def test_missing_and_unloadable(self):
        self.assertIsNone(cuda_paths.load_tensor_ir([self.dll.parent]))
        self.dll.touch()
        with patch.object(cuda_paths.ctypes, "WinDLL", create=True, side_effect=OSError("126")):
            with self.assertRaisesRegex(RuntimeError, "found but failed to load.*126"):
                cuda_paths.load_tensor_ir([self.dll.parent])

    def test_repair_only_missing_engine(self):
        item = self.dll.relative_to(self.root)
        dist = MagicMock()
        dist.name = "nvidia-cudnn-cu12"
        dist.version = "9.10.0"
        dist.files = [item]
        def install(cmd, check):
            self.assertEqual(cmd[-1], "nvidia-cudnn-cu12==9.10.0")
            target = Path(cmd[-2]) / item
            target.parent.mkdir(parents=True)
            target.write_bytes(b"test")
        with patch.object(repair_cudnn, "distributions", return_value=[dist]), \
             patch.object(repair_cudnn.subprocess, "run", side_effect=install) as run:
            repair_cudnn.repair(self.root)
            repair_cudnn.repair(self.root)
            run.assert_called_once()
            self.assertEqual(self.dll.read_bytes(), b"test")

    def test_unknown_version_no_download(self):
        with self.assertRaises(RuntimeError):
            repair_cudnn.repair(self.root)
