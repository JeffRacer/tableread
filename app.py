import os, re, json, hashlib, wave, subprocess, threading, secrets, webbrowser, time, urllib.request, shutil, socket
from pathlib import Path
from fastapi import FastAPI, Request, HTTPException
from fastapi.responses import FileResponse, HTMLResponse, PlainTextResponse
from defusedxml import ElementTree
import numpy as np
import uvicorn, imageio_ffmpeg
from kokoro_onnx import Kokoro
import onnxruntime as ort

ROOT = Path(__file__).resolve().parent
DATA = (
    Path(os.environ.get("TABLEREAD_HOME", str(Path.home() / ".tableread")))
    .expanduser()
    .resolve()
)
DATA.mkdir(parents=True, exist_ok=True)
CACHE = DATA / "cache"
OUT = DATA / "exports"
for folder in (CACHE, OUT):
    folder.mkdir(exist_ok=True)
MODEL = "kokoro-v1.0.int8.onnx"
BANK = "voices-v1.0.bin"


def setup():
    global model, voices
    for name, digest in [
        (MODEL, "6e742170d309016e5891a994e1ce1559c702a2ccd0075e67ef7157974f6406cb"),
        (BANK, "bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d"),
    ]:
        dest = DATA / name
        if not dest.exists():
            print("Downloading", name)
            tmp = dest.with_suffix(".part")
            with urllib.request.urlopen(
                "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/"
                + name,
                timeout=90,
            ) as src, tmp.open("wb") as f:
                shutil.copyfileobj(src, f)
            if hashlib.sha256(tmp.read_bytes()).hexdigest() != digest:
                raise ValueError("Incomplete model download. Restart setup.")
            tmp.replace(dest)
        if hashlib.sha256(dest.read_bytes()).hexdigest() != digest:
            raise ValueError("Damaged file. Delete " + name + " and restart.")
    options = ort.SessionOptions()
    options.intra_op_num_threads = min(4, max(1, (os.cpu_count() or 4) // 2))
    session = ort.InferenceSession(
        str(DATA / MODEL), options, providers=["CPUExecutionProvider"]
    )
    model = Kokoro.from_session(session, str(DATA / BANK))
    with np.load(DATA / BANK) as z:
        voices = sorted(
            k for k in z.files if k.startswith(("af_", "am_", "bf_", "bm_"))
        )


app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
token = secrets.token_urlsafe(24)
lock = threading.Lock()
port = 8765


@app.middleware("http")
async def local(req, call):
    if req.headers.get("host") != f"127.0.0.1:{port}" or (
        req.method != "GET" and req.headers.get("x-read") != token
    ):
        return PlainTextResponse("Local player only", 403)
    res = await call(req)
    res.headers["X-Frame-Options"] = "DENY"
    res.headers["Cache-Control"] = (
        "no-store" if req.url.path in ("/", "/player.js", "/init") else "private"
    )
    return res


@app.get("/")
def home():
    return HTMLResponse(
        (ROOT / "index.html").read_text("utf8").replace("TOKEN_HERE", token)
    )


@app.get("/player.js")
def js():
    return FileResponse(ROOT / "player.js", media_type="text/javascript")


@app.get("/init")
def init():
    return dict(voices=voices)


@app.get("/example")
def example():
    return FileResponse(ROOT / "examples/last-stop.fdx", media_type="application/xml")


@app.post("/import")
async def fdx(req: Request):
    data = await req.body()
    if len(data) > 15000000:
        raise HTTPException(413, "FDX must be under 15 MB.")
    return parse_fdx(data)


def parse_fdx(data):
    try:
        root = ElementTree.fromstring(data)
    except Exception:
        raise HTTPException(400, "Unable to read the Final Draft XML.")
    rows = []
    role = "Narrator"
    for p in root.findall("./Content//Paragraph"):
        t = "".join(x.text or "" for x in p.findall("Text")).strip()
        k = p.get("Type", "Action")
        if not t:
            continue
        if k == "Character":
            role = re.sub(r"\s*\([^)]*\)", "", t).strip().title() or "Narrator"
            if role in ("Scene", "Narrator"):
                role += " (role)"
        elif k == "Parenthetical":
            continue
        elif k == "Dialogue":
            rows.append([role, t, None])
        elif k in ("Scene Heading", "Action", "Transition", "General", "Shot"):
            rows.append(["Scene" if k == "Scene Heading" else "Narrator", t, None])
    if not rows:
        raise HTTPException(400, "No screenplay paragraphs found.")
    if rows[0][0] != "Scene":
        rows.insert(0, ["Scene", "Opening", None])
    return rows


def key(row):
    text, voice, speed = row[:3]
    if voice not in voices or not 0.65 <= speed <= 1.5 or len(text) > 4000:
        raise HTTPException(400, "Invalid voice, speed or line length.")
    return hashlib.sha256(json.dumps(row[:3], ensure_ascii=False).encode()).hexdigest()


def audiofile(row):
    dest = CACHE / (key(row) + ".wav")
    if dest.exists():
        return dest
    text, voice, speed = row[:3]
    with lock:
        if dest.exists():
            return dest
        if re.search(r"\w", text):
            a, sr = model.create(
                text,
                voice=voice,
                speed=float(speed),
                lang="en-gb" if voice.startswith("b") else "en-us",
            )
            if not len(a) or sr != 24000:
                raise RuntimeError("No speech returned")
            pcm = (np.clip(a, -1, 1) * 32000).astype("<i2").tobytes()
        else:
            pcm = bytes(4800)
        tmp = dest.with_suffix(".part")
        with wave.open(str(tmp), "wb") as w:
            w.setparams((1, 2, 24000, 0, "NONE", ""))
            w.writeframes(pcm)
        tmp.replace(dest)
    return dest


# One CPU job at a time. Playback and preview requests bypass the queue.
class Precache:
    def __init__(self):
        self.cv = threading.Condition()
        self.version = 0
        self.pending = {}
        self.waiters = 0
        self.status = {}
        self.worker = None

    def replace(self, rows, paused):
        items = {}
        for row in rows:
            code = key(row)
            if code not in items:
                items[code] = [row, 0]
            items[code][1] += 1
        missing = {
            k: v for k, v in items.items() if not (CACHE / (k + ".wav")).is_file()
        }
        with self.cv:
            self.version += 1
            self.pending = missing
            self.status = dict(
                version=self.version,
                total=len(rows),
                ready=len(rows) - sum(v[1] for v in missing.values()),
                failed=0,
                paused=paused,
            )
            if self.worker is None:
                self.worker = threading.Thread(target=self.run, daemon=True)
                self.worker.start()
            self.cv.notify_all()
            return dict(self.status)

    def run(self):
        while True:
            with self.cv:
                self.cv.wait_for(
                    lambda: self.pending
                    and not self.status["paused"]
                    and not self.waiters
                )
                version = self.version
                code = next(iter(self.pending))
                row, count = self.pending.pop(code)
            field = "ready"
            try:
                audiofile(row)
            except Exception as exc:
                print("Precache error:", repr(exc))
                field = "failed"
            with self.cv:
                if version == self.version:
                    self.status[field] += count


pre = Precache()


@app.post("/precache")
def precache(body: dict):
    return pre.replace(body["rows"], body["paused"])


@app.post("/progress")
def progress(body: dict):
    with pre.cv:
        return dict(pre.status)


@app.post("/clip")
def clip(body: dict):
    with pre.cv:
        pre.waiters += 1
    try:
        path = audiofile(body["row"])
        with pre.cv:
            item = pre.pending.pop(path.stem, None)
            if item:
                pre.status["ready"] += item[1]
        return FileResponse(path, media_type="audio/wav")
    except Exception as e:
        raise HTTPException(422, str(e))
    finally:
        with pre.cv:
            pre.waiters -= 1
            pre.cv.notify_all()


@app.post("/ready")
def ready(body: dict):
    rows = body["rows"]
    return [(CACHE / (key(row) + ".wav")).exists() for row in rows]


@app.post("/export/{fmt}")
def export(fmt: str, body: dict):
    if fmt not in ("mp3", "wav"):
        raise HTTPException(400, "Unknown format")
    name = re.sub("[^a-zA-Z0-9 _-]", "", body["title"])[:65].strip() or "Read"
    base = OUT / (
        name + " " + time.strftime("%Y%m%d-%H%M%S") + "-" + secrets.token_hex(2)
    )
    wav = base.with_suffix(".wav")
    try:
        with wave.open(str(wav), "wb") as w:
            w.setparams((1, 2, 24000, 0, "NONE", ""))
            for row in body["rows"]:
                with wave.open(str(CACHE / (key(row) + ".wav")), "rb") as f:
                    w.writeframesraw(f.readframes(f.getnframes()))
                w.writeframesraw(bytes(48 * min(6000, max(0, int(row[3])))))
        if fmt == "mp3":
            subprocess.run(
                [
                    imageio_ffmpeg.get_ffmpeg_exe(),
                    "-loglevel",
                    "error",
                    "-i",
                    str(wav),
                    "-codec:a",
                    "libmp3lame",
                    "-q:a",
                    "2",
                    str(base.with_suffix(".mp3")),
                ],
                check=True,
            )
            wav.unlink()
        return base.with_suffix("." + fmt).name
    except Exception as e:
        raise HTTPException(422, "Export failed: " + str(e))


@app.get("/download/{name}")
def download(name: str):
    if (
        not re.fullmatch(r"[a-zA-Z0-9 _-]+-[0-9a-f]{4}\.(wav|mp3)", name)
        or not (OUT / name).is_file()
    ):
        raise HTTPException(404)
    return FileResponse(OUT / name, filename=name)


if __name__ == "__main__":
    print("tableread - Local files:", DATA)
    setup()
    with socket.socket() as s:
        try:
            s.bind(("127.0.0.1", port))
        except OSError:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
    url = f"http://127.0.0.1:{port}"
    print("Open", url, "in your browser. Keep this window open. Ctrl+C to stop.")
    if not os.getenv("NO_BROWSER"):
        threading.Timer(1.4, lambda: webbrowser.open(url)).start()
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning")
