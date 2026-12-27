"""Optional Windows DirectML runner. The main process always retains CPU inference."""
import base64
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


def installed():
    return (RUNTIME / "onnxruntime" / "__init__.py").is_file()


def install():
    # Keep the CPU and DirectML wheels out of each other's import paths.
    RUNTIME.parent.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=RUNTIME.parent) as tmp:
        target = Path(tmp) / "runtime"
        subprocess.run([
            sys.executable, "-m", "pip", "install", "--disable-pip-version-check",
            "--only-binary=:all:", "--target", str(target),
            f"onnxruntime-directml=={VERSION}",
        ], check=True, timeout=300)
        target.rename(RUNTIME)


class Accelerator:
    def __init__(self):
        self.worker = None
        self.control = threading.Lock()
        self.run_lock = threading.Lock()
        self.message = ""

    def info(self):
        return dict(device="gpu" if self.worker else "cpu", gpuSupported=supported(),
                    gpuInstalled=installed(), deviceMessage=self.message)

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
    def receive(proc, seconds):
        timer = threading.Timer(seconds, proc.kill)
        timer.daemon = True
        timer.start()
        try:
            while True:
                line = proc.stdout.readline()
                if not line:
                    raise RuntimeError("DirectML stopped or timed out. Check the graphics driver.")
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
            if self.worker:
                return self.info()
            proc = None
            try:
                if not supported():
                    raise RuntimeError("GPU requires Windows x64 and a DirectX 12 adapter.")
                if not installed():
                    if not consent:
                        raise RuntimeError("DirectML setup was not approved.")
                    install()
                proc = subprocess.Popen(
                    [sys.executable, "-u", str(ROOT / "gpu_worker.py"), str(RUNTIME)],
                    stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                )
                if self.receive(proc, 120) != b"ready":
                    raise RuntimeError("DirectML did not pass the speech test.")
                self.worker = proc
                self.message = ""
            except Exception as exc:
                self.stop(proc)
                print("GPU startup:", exc, flush=True)
                self.message = ("GPU setup failed. See the terminal for details."
                                if isinstance(exc, subprocess.SubprocessError) else str(exc)[:180])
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
                    raise RuntimeError("Invalid DirectML audio")
                return pcm
            except Exception as exc:
                with self.control:
                    if self.worker is proc:
                        self.worker = None
                        self.stop(proc)
                        self.message = "GPU stopped. Retrying on CPU. " + str(exc)[:120]
                return None
