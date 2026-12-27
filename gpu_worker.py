"""Private pipe worker. DirectML and its dependencies live in an isolated directory."""
import base64
import json
import sys
import tempfile
from pathlib import Path


def create_session(ort, path, profile):
    if "DmlExecutionProvider" not in ort.get_available_providers():
        raise RuntimeError("DirectML is unavailable")
    opts = ort.SessionOptions()
    opts.enable_mem_pattern = False
    opts.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
    opts.enable_profiling = True
    opts.profile_file_prefix = str(profile)
    session = ort.InferenceSession(str(path), opts,
        providers=["DmlExecutionProvider", "CPUExecutionProvider"])
    session.disable_fallback()
    if "DmlExecutionProvider" not in session.get_providers():
        raise RuntimeError("DirectML session fell back to CPU")
    return session


def main():
    sys.path.insert(0, sys.argv[1])
    import app
    import numpy as np
    with tempfile.TemporaryDirectory() as temp:
        session = create_session(app.ort, app.DATA / "v1.1" / app.MODEL, Path(temp) / "probe")
        app.model = app.Kokoro.from_session(session, str(app.DATA / app.BANK))
        audio, sr = app.model.create("Ready.", voice="af_heart")
        profile = json.loads(Path(session.end_profiling()).read_text(encoding="utf-8"))
        if not any(e.get("args", {}).get("provider") == "DmlExecutionProvider"
                   for e in profile):
            raise RuntimeError("No model operations ran on DirectML")
        if sr != 24000 or not np.isfinite(audio).all() or not np.any(audio):
            raise RuntimeError("GPU speech probe failed")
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
    main()
