"""Private pipe worker. Each runtime and its dependencies live in an isolated directory."""
import os
import base64
import json
import sys
import tempfile
import time
from pathlib import Path


PROVIDERS = {"gpu": "DmlExecutionProvider", "cuda": "CUDAExecutionProvider"}


def create_session(ort, path, profile, device="gpu"):
    provider = PROVIDERS[device]
    if provider not in ort.get_available_providers():
        raise RuntimeError(provider + " is unavailable")
    opts = ort.SessionOptions()
    opts.enable_mem_pattern = False
    opts.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
    opts.enable_profiling = True
    opts.profile_file_prefix = str(profile)
    session = ort.InferenceSession(str(path), opts,
        providers=[provider, "CPUExecutionProvider"])
    session.disable_fallback()
    if provider not in session.get_providers():
        raise RuntimeError(provider + " fell back to CPU. See terminal for DLL or driver errors.")
    return session


def read_profile(path):
    # A Windows scanner may briefly hold the file after ONNX closes it.
    for attempt in range(6):
        try:
            return json.loads(Path(path).read_text(encoding="utf-8"))
        except PermissionError:
            if attempt == 5:
                raise
            time.sleep(0.1 * (attempt + 1))


def probe(app, np, model_path, device):
    # Never let Windows cleanup replace an inference error with WinError 32.
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as temp:
        session = create_session(app.ort, model_path, Path(temp) / "probe", device)
        try:
            print("TR:stage initializing voices", flush=True)
            app.model = app.Kokoro.from_session(session, str(app.DATA / app.BANK))
            print("TR:stage synthesizing test speech", flush=True)
            # Match normal requests, which arrive already phonemized.
            style = app.model.get_voice_style("af_heart")
            audio, sr = app.model.create("ɹˈɛdi.", voice=style, is_phonemes=True)
        except Exception:
            try:
                session.end_profiling()
            except Exception as cleanup:
                print("Unable to finalize GPU profile:", cleanup, file=sys.stderr)
            raise
        print("TR:stage checking GPU use", flush=True)
        profile = read_profile(session.end_profiling())
        if not any(e.get("args", {}).get("provider") == PROVIDERS[device]
                   for e in profile):
            raise RuntimeError("No model operations ran on GPU")
        if sr != 24000 or not np.isfinite(audio).all() or not np.any(audio):
            raise RuntimeError("GPU speech probe failed")


def main():
    sys.path.insert(0, sys.argv[1])
    device = sys.argv[2]
    print("TR:stage loading runtime", flush=True)
    if device == "cuda":
        from cuda_paths import configure, load_tensor_ir
        bins, handles = configure(sys.argv[1])
    import app
    import numpy as np
    if device == "cuda":
        print("TR:stage loading CUDA and cuDNN libraries", flush=True)
        app.ort.preload_dlls(directory="")
        print("TR:stage loading cuDNN tensor engine", flush=True)
        # Keep directory registrations and the DLL alive through inference.
        handles.append(load_tensor_ir(bins))
    print("TR:stage loading GPU model", flush=True)
    probe(app, np, sys.argv[3], device)
    print("TR:ready", flush=True)
    for line in sys.stdin.buffer:
        row, phones = json.loads(line)
        text, voice, speed = row[:3]
        if voice not in app.styles:
            app.styles[voice] = app.model.get_voice_style(voice)
        style = app.styles[voice]
        if app.delivery(row):
            audio, sr = app.perform(text, phones, style, speed, row[6])
        else:
            audio, sr = app.model.create(phones, voice=style, speed=float(speed),
                                         is_phonemes=True)
        if sr != 24000 or not np.isfinite(audio).all() or not np.any(audio):
            raise RuntimeError("GPU returned invalid audio")
        pcm = (np.clip(audio, -1, 1) * 32000).astype("<i2").tobytes()
        sys.stdout.buffer.write(b"TR:" + base64.b64encode(pcm) + b"\n")
        sys.stdout.buffer.flush()


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        message = " ".join(str(exc).splitlines())
        sys.stdout.buffer.write(f"TR:error {type(exc).__name__} {message}\n".encode())
        sys.stdout.buffer.flush()
        raise
