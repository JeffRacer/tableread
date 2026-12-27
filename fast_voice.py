"""Optional CPU draft voices via the Piper LibriTTS-R ONNX model."""
import hashlib
import json
import os
import shutil
import tempfile
import threading
import unicodedata
import urllib.request
from pathlib import Path
import numpy as np
import onnxruntime as ort
from phonemizer.backend import EspeakBackend

BASE = "https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/libritts_r/medium/"
MODEL = "en_US-libritts_r-medium.onnx"
FILES = {
    MODEL: "10bb85e071d616fcf4071f369f1799d0491492ab3c5d552ec19fb548fac13195",
    MODEL + ".json": "b471dc60d2d8335e819c393d196d6fbf792817f40051257b269878505bc9afb3",
}
NAMES = tuple(f"draft-{i:03}" for i in range(1, 905))


def chunks(text):
    remaining = " ".join(text.split())
    while len(remaining) > 230:
        head = remaining[:230]
        cut = max(head.rfind(p) for p in (". ", "? ", "! ", "; ", ", "))
        if cut < 70:
            cut = head.rfind(" ")
        size = cut + 1 if cut > 0 else 230
        yield remaining[:size].strip()
        remaining = remaining[size:].strip()
    if remaining:
        yield remaining


class Draft:
    def __init__(self, data):
        self.folder = data / "fast"
        self.session = None
        self.lock = threading.Lock()
        self.backend = None

    def installed(self):
        return all((self.folder / name).is_file() for name in FILES)

    def prepare(self, allow_download):
        with self.lock:
            if self.session is not None:
                return
            self.folder.mkdir(exist_ok=True)
            for name, digest in FILES.items():
                dest = self.folder / name
                if dest.is_file() and hashlib.sha256(dest.read_bytes()).hexdigest() == digest:
                    continue
                if not allow_download:
                    raise RuntimeError("Draft model missing or damaged. Choose Fast draft again to download.")
                with tempfile.TemporaryDirectory(dir=self.folder) as temp:
                    path = Path(temp) / name
                    with urllib.request.urlopen(BASE + name, timeout=120) as src, path.open("wb") as f:
                        shutil.copyfileobj(src, f)
                    if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
                        raise RuntimeError("Draft download failed verification.")
                    path.replace(dest)
            self.config = json.loads((self.folder / (MODEL + ".json")).read_text("utf8"))
            opt = ort.SessionOptions()
            opt.intra_op_num_threads = min(2, max(1, (os.cpu_count() or 2)//2))
            opt.add_session_config_entry("session.intra_op.allow_spinning", "0")
            self.session = ort.InferenceSession(str(self.folder / MODEL), opt,
                                                providers=["CPUExecutionProvider"])

    def render(self, row, phoneme_lock):
        self.prepare(False)
        text, name, speed = row[:3]
        speaker = NAMES.index(name)
        vocab = self.config["phoneme_id_map"]
        sr = self.config["audio"]["sample_rate"]
        config = self.config["inference"]
        segments = []
        for chunk in chunks(text):
            with phoneme_lock:
                if self.backend is None:
                    self.backend = EspeakBackend("en-us", preserve_punctuation=True,
                                                 with_stress=True, language_switch="remove-flags")
                phones = self.backend.phonemize([chunk], strip=True)[0]
            ids = vocab["^"] + vocab["_"]
            for c in unicodedata.normalize("NFD", phones):
                if c in vocab:
                    ids.extend(vocab[c])
                    ids.extend(vocab["_"])
            ids.extend(vocab["$"])
            inputs = {
                "input": np.array([ids], dtype=np.int64),
                "input_lengths": np.array([len(ids)], dtype=np.int64),
                "scales": np.array([config["noise_scale"],config["length_scale"]/speed,
                                    config["noise_w"]],dtype=np.float32),
                "sid": np.array([speaker], dtype=np.int64),
            }
            audio = self.session.run(None, inputs)[0].reshape(-1)
            if not audio.size or not np.isfinite(audio).all():
                raise RuntimeError("Invalid draft audio")
            if segments:
                segments.append(np.zeros(round(sr*.09), np.float32))
            segments.append(audio)
        samples = np.concatenate(segments)
        peak = float(np.max(np.abs(samples)))
        if peak <= 1e-6:
            raise RuntimeError("No draft speech returned")
        # Keep the existing 24 kHz mono player, cache and export contract.
        out = np.interp(np.arange(round(len(samples)*24000/sr))*(sr/24000),
                        np.arange(len(samples)), samples)
        return (out * (26000/peak)).astype("<i2").tobytes()
