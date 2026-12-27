"""Restore a missing cuDNN engine from the exact installed NVIDIA wheel."""
from importlib.metadata import distributions
from pathlib import Path
import subprocess
import sys
import tempfile
from accelerator import runtime
from cuda_paths import TENSOR_IR


def repair(root):
    matches = list((root / "nvidia").rglob(TENSOR_IR))
    if matches:
        print("Already present:", matches[0], "No files changed.")
        return
    for dist in distributions(path=[str(root)]):
        if dist.name.lower().replace("_", "-") != "nvidia-cudnn-cu12":
            continue
        for item in dist.files or []:
            if item.name.lower() != TENSOR_IR:
                continue
            dest = (root / item).resolve()
            if not dest.is_relative_to((root / "nvidia").resolve()):
                raise ValueError("Unexpected package path")
            package = f"nvidia-cudnn-cu12=={dist.version}"
            print("Restoring", TENSOR_IR, "from", package, flush=True)
            with tempfile.TemporaryDirectory(dir=root.parent) as tmp:
                subprocess.run([sys.executable, "-m", "pip", "install", "--only-binary=:all:",
                                "--no-deps", "--target", tmp, package], check=True)
                src = Path(tmp) / item
                if not src.is_file() or not src.stat().st_size:
                    raise ValueError("Engine missing from replacement package")
                dest.parent.mkdir(parents=True, exist_ok=True)
                src.rename(dest)
            print("Restored", dest)
            return
    raise RuntimeError("Installed cuDNN package does not list this engine. No files changed.")


if __name__ == "__main__":
    repair(runtime("cuda"))
