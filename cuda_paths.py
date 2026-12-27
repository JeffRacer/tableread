"""Windows library discovery, used only inside the isolated NVIDIA worker."""
import ctypes
import os
from pathlib import Path

TENSOR_IR = "cudnn_engines_tensor_ir64_9.dll"


def configure(root):
    # Python's DLL search and cuDNN's native LoadLibrary calls can use
    # different paths. Cover both without touching the user's Windows PATH.
    nvidia = Path(root) / "nvidia"
    bins = sorted({p.parent.resolve() for p in nvidia.rglob("*.dll")})
    if not bins:
        raise FileNotFoundError(f"No NVIDIA DLLs under {nvidia}. Check CUDA setup.")
    os.environ["PATH"] = os.pathsep.join([*map(str, bins), os.environ.get("PATH", "")])
    return bins, [os.add_dll_directory(str(folder)) for folder in bins]


def load_tensor_ir(bins):
    for folder in bins:
        path = folder / TENSOR_IR
        if path.is_file():
            try:
                dll = ctypes.WinDLL(str(path))
            except OSError as exc:
                raise RuntimeError(f"{TENSOR_IR} found but failed to load. {exc} "
                                   f"Check dependencies of {path}") from exc
            print("Loaded", path, flush=True)
            return dll
    # Some older cuDNN versions do not ship this engine. Let those run
    # their normal probe and report any failure from the installed runtime.
    print("No local", TENSOR_IR, "found. If required, run Repair cuDNN.bat.", flush=True)
    return None
