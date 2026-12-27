"""Optional Windows GPU runner. The main process always retains CPU inference."""
import base64
import hashlib
import urllib.request
import shutil
import json
import platform
from pathlib import Path
import subprocess
import sys
import tempfile
import threading

VERSION = "1.24.4"
ROOT = Path(__file__).resolve().parent
RUNTIME = ROOT / ".venv" / f"dml-{VERSION}-py{sys.version_info.minor}"


def supported():
    return (sys.platform == "win32" and platform.machine().lower() in ("amd64", "x86_64")
            and sys.maxsize > 2**32 and 11 <= sys.version_info.minor <= 14)


GPU_MODEL = "kokoro-v1.0.onnx"
DIGEST = "beb0d1848dee9a49da392cc3df26958d46cfa35d321edf434f52949153f0df3a"
LABEL = {"gpu": "DirectML", "cuda": "CUDA"}


def runtime(device):
    return RUNTIME if device == "gpu" else RUNTIME.with_name(
        f"cuda-{VERSION}-py{sys.version_info.minor}")


def installed(device):
    return (runtime(device) / "onnxruntime" / "__init__.py").is_file()


def ensure_model(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    def verified(file):
        with file.open("rb") as stream:
            return hashlib.file_digest(stream, "sha256").hexdigest() == DIGEST

    if path.exists() and verified(path):
        return
    print("Downloading GPU model", GPU_MODEL, flush=True)
    url = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.1/"
    with tempfile.TemporaryDirectory(dir=path.parent) as tmp:
        part = Path(tmp) / GPU_MODEL
        with urllib.request.urlopen(url + GPU_MODEL, timeout=120) as src, part.open("wb") as f:
            shutil.copyfileobj(src, f)
        if not verified(part):
            raise ValueError("GPU model failed verification. Retry setup.")
        part.replace(path)


def install(device):
    dest = runtime(device)
    dest.parent.mkdir(exist_ok=True)
    packages = ([f"onnxruntime-gpu[cuda,cudnn]=={VERSION}", "nvidia-cublas-cu12"]
                if device == "cuda" else [f"onnxruntime-directml=={VERSION}"])
    with tempfile.TemporaryDirectory(dir=dest.parent) as tmp:
        target = Path(tmp) / "runtime"
        subprocess.run([
            sys.executable, "-m", "pip", "install", "--disable-pip-version-check",
            "--only-binary=:all:", "--target", str(target), *packages,
        ], check=True, timeout=3600)
        target.rename(dest)


class Accelerator:
    def __init__(self, data=None):
        self.path = (data or Path.home() / ".tableread") / "v1.1" / GPU_MODEL
        self.active = "gpu"
        self.worker = None
        self.control = threading.Lock()
        self.run_lock = threading.Lock()
        self.message = ""

    def info(self):
        return dict(device=self.active if self.worker else "cpu", gpuSupported=supported(),
                    gpuInstalled=installed("gpu") and self.path.is_file(),
                    cudaInstalled=installed("cuda") and self.path.is_file(), deviceMessage=self.message)

    @staticmethod
    def stop(proc):
        if proc is None:
            return
        if proc.poll() is None:
            proc.kill()
        proc.wait()
        proc.stdin.close()
        proc.stdout.close()

    @staticmethod
    def receive(proc, seconds, stage="speech generation"):
        expired = threading.Event()
        def expire():
            expired.set()
            proc.kill()

        timer = threading.Timer(seconds, expire)
        timer.daemon = True
        timer.start()
        try:
            while True:
                line = proc.stdout.readline()
                if not line:
                    if expired.is_set():
                        raise RuntimeError(f"Timed out after {seconds}s during {stage}.")
                    code = proc.wait(timeout=3)
                    raise RuntimeError(f"Worker exited during {stage} (0x{int(code) & 0xffffffff:08X}).")
                if line.startswith(b"TR:stage "):
                    stage = line[9:].decode("utf-8", "replace").strip()
                    print("GPU startup:", stage, flush=True)
                    continue
                if line.startswith(b"TR:error "):
                    raise RuntimeError(stage + " - " + line[9:].decode("utf-8", "replace").strip())
                if line.startswith(b"TR:"):
                    return line[3:].strip()
        finally:
            timer.cancel()

    def select(self, device, consent=False):
        with self.control:
            if device == "cpu":
                old, self.worker = self.worker, None
                self.message = ""
                self.stop(old)
                return self.info()
            if self.worker and self.active == device:
                return self.info()
            old, self.worker = self.worker, None
            self.stop(old)
            proc = None
            label = LABEL[device]
            try:
                if not supported():
                    raise RuntimeError("GPU requires Windows x64 with 64-bit Python 3.11–3.14.")
                if not consent and (not installed(device) or not self.path.is_file()):
                    raise RuntimeError("Setup was not approved.")
                if not installed(device):
                    install(device)
                ensure_model(self.path)
                proc = subprocess.Popen(
                    [sys.executable, "-X", "faulthandler", "-u", str(ROOT / "gpu_worker.py"),
                     str(runtime(device)), device, str(self.path)],
                    stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                )
                if self.receive(proc, 300, "worker launch") != b"ready":
                    raise RuntimeError("Speech test failed.")
                self.active = device
                self.worker = proc
                self.message = ""
            except Exception as exc:
                self.stop(proc)
                print(label, "startup:", exc, flush=True)
                self.message = label + " - " + ("Setup failed. See terminal for details."
                                if isinstance(exc, subprocess.SubprocessError) else str(exc)[:350])
            return self.info()

    def render(self, row, phones):
        # DML allows one Run per session. CPU jobs do not share this lock.
        if not self.worker:
            return None
        with self.run_lock:
            proc = self.worker
            if not proc:
                return None
            try:
                proc.stdin.write(json.dumps([row, phones]).encode() + b"\n")
                proc.stdin.flush()
                pcm = base64.b64decode(self.receive(proc, 300), validate=True)
                if not pcm or len(pcm) % 2:
                    raise RuntimeError("Invalid GPU audio")
                return pcm
            except Exception as exc:
                with self.control:
                    if self.worker is proc:
                        self.worker = None
                        self.stop(proc)
                        self.message = "GPU stopped. Retrying on CPU. " + str(exc)[:120]
                return None
