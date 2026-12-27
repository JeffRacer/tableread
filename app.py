import os, re, json, hashlib, wave, subprocess, threading, secrets, webbrowser, time, urllib.request, shutil, socket
from pathlib import Path
from weakref import WeakValueDictionary
from fastapi import FastAPI, Request, HTTPException
from fastapi.responses import Response, FileResponse, HTMLResponse, PlainTextResponse
from defusedxml import ElementTree
import numpy as np
import uvicorn, imageio_ffmpeg
from kokoro_onnx import Kokoro
import onnxruntime as ort
from accelerator import Accelerator
from fast_voice import Draft, NAMES as DRAFT_NAMES

# Apply before initializing any inference session, including the GPU worker.
ort.disable_telemetry_events()

ROOT = Path(__file__).resolve().parent
DATA = (
    Path(os.environ.get("TABLEREAD_HOME", str(Path.home() / ".tableread")))
    .expanduser()
    .resolve()
)
DATA.mkdir(parents=True, exist_ok=True)
accelerator = Accelerator(DATA)
draft = Draft(DATA)
CACHE = DATA / "cache"
OUT = DATA / "exports"
for folder in (CACHE, OUT):
    folder.mkdir(exist_ok=True)
MODEL = "kokoro-v1.0.int8.onnx"
BANK = "voices-v1.0.bin"


def setup():
    global model, voices
    for name, digest in [
        (MODEL, "ae315a79b623f244700e4afb9246c46a26066782e049ba174bf3ba433970ee9c"),
        (BANK, "bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d"),
    ]:
        dest = (DATA / "v1.1" if name == MODEL else DATA) / name
        dest.parent.mkdir(exist_ok=True)
        if not dest.exists():
            print("Downloading", name)
            tmp = dest.with_suffix(".part")
            with urllib.request.urlopen(
                "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.1/"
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
        str(DATA / "v1.1" / MODEL), options, providers=["CPUExecutionProvider"]
    )
    model = Kokoro.from_session(session, str(DATA / BANK))
    with np.load(DATA / BANK) as z:
        voices = sorted(
            k for k in z.files if k.startswith(("af_", "am_", "bf_", "bm_"))
        )


app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
token = secrets.token_urlsafe(24)
phoneme_lock = threading.Lock()
# Same-line requests share a lock, including previews and stale queues.
guards = WeakValueDictionary()
guard_lock = threading.Lock()
styles = {}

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
        "no-store" if req.url.path in ("/", "/player.js", "/init", "/device") else "private"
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
    return dict(voices=voices, hardware=accelerator.info(), draftInstalled=draft.installed())


@app.post("/draft")
def setup_draft(body: dict):
    try:
        draft.prepare(body.get("download") is True)
        return {"ready": True}
    except Exception as exc:
        raise HTTPException(503, "Fast draft unavailable. " + str(exc)[:180])


@app.get("/device")
def device_status():
    return accelerator.info()


@app.post("/device")
def select_device(body: dict):
    if body.get("device") not in ("cpu", "gpu", "cuda"):
        raise HTTPException(400, "Select CPU or GPU.")
    return accelerator.select(body["device"], body.get("install") is True)


@app.get("/example")
def example():
    return FileResponse(ROOT / "examples/last-stop.fdx", media_type="application/xml")


@app.post("/import")
async def fdx(req: Request):
    data = await req.body()
    if len(data) > 15000000:
        raise HTTPException(413, "FDX must be under 15 MB.")
    return parse_fdx(data, meta=req.query_params.get("review") == "1")


def parse_fdx(data, meta=False):
    try:
        root = ElementTree.fromstring(data)
    except Exception:
        raise HTTPException(400, "Unable to read the Final Draft XML.")
    rows = []
    cutoff = None
    role = "Narrator"
    instructions = []
    for p in root.findall("./Content//Paragraph"):
        if meta and cutoff is None and p.get("PageNumber", p.get("Page")) == "11":
            cutoff = len(rows)
        t = "".join(x.text or "" for x in p.findall("Text")).strip()
        k = p.get("Type", "Action")
        if not t:
            continue
        if k not in ("Parenthetical", "Dialogue"):
            instructions.clear()
        if k == "Character":
            role = re.sub(r"\s*\([^)]*\)", "", t).strip().title() or "Narrator"
            if role in ("Scene", "Narrator"):
                role += " (role)"
        elif k == "Parenthetical":
            instructions.append(t)
        elif k == "Dialogue":
            rows.append([role, t, " ".join(instructions) or None])
            instructions.clear()
        elif k in ("Scene Heading", "Action", "Transition", "General", "Shot"):
            rows.append(["Scene" if k == "Scene Heading" else "Narrator", t, None])
    if not rows:
        raise HTTPException(400, "No screenplay paragraphs found.")
    if rows[0][0] != "Scene":
        rows.insert(0, ["Scene", "Opening", None])
        if cutoff:
            cutoff += 1
    if meta:
        draft = hashlib.sha256(json.dumps(rows, ensure_ascii=False).encode()).hexdigest()
        return {"rows": rows, "draft": draft, "marked": cutoff or None}
    return rows


def delivery(row):
    if len(row) <= 6:
        return None
    spec = row[6]
    if (len(row) != 7 or not isinstance(spec, list) or len(spec) != 2
            or spec[0] not in ("flow", "hesitate", "nervous", "cut", "trail")
            or not isinstance(spec[1], list) or len(spec[1]) > 100
            or any(type(i) is not int or i < 0 or i > 4000 for i in spec[1])):
        raise HTTPException(400, "Invalid delivery")
    return spec


def shape_words(samples, sr, marks, text, indices):
    # Only align word stress if phoneme groups match the written word count.
    # Numbers, acronyms and contractions can change that count.
    if not marks or not indices:
        return samples
    groups = list(re.finditer(r"\S+", "".join(m.phoneme for m in marks)))
    groups = [g for g in groups if any(c.isalpha() for c in g.group())]
    if len(groups) != len(re.findall(r"\b[\w’']+\b", text)):
        return samples
    shaped = samples.copy()
    for i in set(indices):
        if i >= len(groups):
            continue
        word = groups[i]
        a = max(0, round(marks[word.start()].start * sr))
        b = min(len(samples), round(marks[word.end()-1].end * sr))
        if b > a:
            shaped[a:b] *= 1 + .24 * np.hanning(b-a)
    return shaped


def perform(text, phones, style, speed, spec):
    kind, stress = spec
    sentence, clause = {
        "hesitate": (.46, .26), "nervous": (.21, .16),
        "trail": (.4, .17), "cut": (.15, .07), "flow": (.23, .11)
    }[kind]
    if "..." in text or "…" in text:
        sentence = max(sentence, .42)
    samples, sr, marks = model.create_timed(
        phones, voice=style, speed=float(speed), is_phonemes=True,
        continuous=model.has_timings and len(phones) >= 360,
        sentence_pause=sentence, clause_pause=clause,
    )
    samples = shape_words(samples, sr, marks, text, stress)
    if kind == "cut" and len(samples):
        # Shorten trailing silence only. Keep the final consonant intact.
        voiced = np.flatnonzero(abs(samples) > .006)
        if len(voiced):
            samples = samples[:voiced[-1] + int(.025 * sr)].copy()
            n = min(len(samples), int(.005 * sr))
            samples[-n:] *= np.linspace(1, 0, n)
    return samples, sr


def color_controls(row):
    if len(row) <= 4:
        return 0, 0
    if (len(row) not in (6, 7) or type(row[4]) not in (float, int)
            or not -10 <= row[4] <= 5 or row[5] not in (-1, 0, 1)):
        raise HTTPException(400, "Invalid voice direction")
    return float(row[4]) if row[4] % 1 else int(row[4]), int(row[5])


def key(row):
    text, voice, speed = row[:3]
    if (voice not in voices and voice not in DRAFT_NAMES) or not 0.65 <= speed <= 1.5 or len(text) > 4000:
        raise HTTPException(400, "Invalid voice, speed or line length.")
    db, tone = color_controls(row)
    identity = row[:3] + (["color1", db, tone] if db or tone else [])
    if delivery(row):
        identity += ["delivery1", row[6]]
    return hashlib.sha256(json.dumps(identity, ensure_ascii=False).encode()).hexdigest()


def color_pcm(source, db, tone):
    # Gentle treble cut or lift around a symmetrical smoothing filter.
    samples = np.frombuffer(source, dtype="<i2").astype(np.float32)
    if tone and len(samples) > 4:
        smooth = np.convolve(np.pad(samples, 2, mode="edge"),
                             [1/16, 4/16, 6/16, 4/16, 1/16], mode="valid")
        samples += (0.7 if tone < 0 else -0.35) * (smooth - samples)
    samples *= 10 ** (db / 20)
    if db > 0 or tone > 0:
        # Soft knee for loud peaks.
        over = np.abs(samples) > 26000
        peaks = samples[over]
        samples[over] = np.sign(peaks) * (26000 + 6700 * np.tanh((abs(peaks)-26000)/6700))
    return np.clip(samples, -32768, 32767).astype("<i2").tobytes()


# A clear invalidates the output of in-flight native calls without trying
# to kill CPU threads inside ONNX. Only final publication holds this lock.
cache_io = threading.Lock()
cache_epoch = 0
job_context = threading.local()
export_lock = threading.Lock()


class CacheCleared(Exception):
    pass


def cached(path):
    try:
        return path.stat().st_size > 44
    except FileNotFoundError:
        return False


def generate(row, epoch):
    job_context.epoch = epoch
    try:
        return audiofile(row)
    finally:
        del job_context.epoch


def audiofile(row):
    epoch = getattr(job_context, "epoch", cache_epoch)
    if epoch != cache_epoch:
        raise CacheCleared()

    dest = CACHE / (key(row) + ".wav")
    if cached(dest):
        return dest
    text, voice, speed = row[:3]
    with guard_lock:
        guard = guards.setdefault(dest, threading.Lock())
    with guard:
        if epoch != cache_epoch:
            raise CacheCleared()
        if cached(dest):
            return dest
        db, tone = color_controls(row)
        if db or tone:
            # Reuse dry speech across different tones and volumes.
            base = row[:3] + ([0, 0, 0, row[6]] if delivery(row) else [])
            path = audiofile(base)
            with cache_io, wave.open(str(path), "rb") as source:
                pcm = color_pcm(source.readframes(source.getnframes()), db, tone)
        elif voice.startswith("draft-") and re.search(r"\w", text):
            pcm = draft.render(row, phoneme_lock)
        elif re.search(r"\w", text):
            # eSpeak uses shared native state. Protect phonemization and
            # voice bank reads, then release before calling ONNX Runtime.
            with phoneme_lock:
                if voice not in styles:
                    styles[voice] = model.get_voice_style(voice)
                phones = model.tokenizer.phonemize(
                    text, "en-gb" if voice.startswith("b") else "en-us"
                )
            pcm = accelerator.render(row, phones)
            if pcm is None:
                if delivery(row):
                    a, sr = perform(text, phones, styles[voice], speed, row[6])
                else:
                    a, sr = model.create(phones, voice=styles[voice], speed=float(speed),
                                         is_phonemes=True)
                if not len(a) or sr != 24000:
                    raise RuntimeError("No speech returned")
                pcm = (np.clip(a, -1, 1) * 32000).astype("<i2").tobytes()
        else:
            pcm = bytes(4800)
        with cache_io:
            if epoch != cache_epoch:
                raise CacheCleared()
            tmp = dest.with_suffix(".part")
            with wave.open(str(tmp), "wb") as w:
                w.setparams((1, 2, 24000, 0, "NONE", ""))
                w.writeframes(pcm)
            tmp.replace(dest)
    return dest


# One thread pool shared by all jobs. Only model inference runs in parallel.
CPU = os.cpu_count() or 2
LIMITS = {"eco": 1, "balanced": 2, "performance": 4}
AUTO = [1] + ([2] if CPU >= 4 else []) + ([4] if CPU >= 8 else [])


TUNE_SECONDS = 20


class Precache:
    def __init__(self):
        self.cv = threading.Condition()
        self.version = 0
        self.pending = {}
        self.waiters = 0
        self.running = 0
        self.status = {}
        self.threads = []
        self.best = None
        self.jobs = {}
        self.fast = False
        self.fast_running = 0
        self.trials = []

    def replace(self, rows, paused, mode="auto"):
        fast = bool(rows and rows[0][1] in DRAFT_NAMES)
        if fast and mode == "auto":
            mode = "balanced" if CPU >= 4 else "eco"
        elif not fast and accelerator.worker:
            mode = "eco"
        if mode not in (*LIMITS, "auto"):
            raise HTTPException(400, "Invalid cache mode")
        items = {}
        for row in rows:
            code = key(row)
            if code not in items:
                items[code] = [row, 0]
            items[code][1] += 1
        with self.cv:
            self.version += 1
            self.fast = fast
            self.pending = {
                k: v for k, v in items.items() if not cached(CACHE / (k + ".wav"))
            }
            self.status = dict(
                version=self.version, total=len(rows),
                ready=len(rows) - sum(v[1] for v in self.pending.values()),
                failed=0, paused=paused,
            )
            self.started = time.monotonic()
            self.done = self.active = 0
            self.misses = len(self.pending)
            # Short queues use a conservative default. Tune on longer reads.
            candidates = sorted(AUTO, key=lambda n: n != 2)
            self.trials = (candidates if mode == "auto" and not self.best and not paused
                           and len(AUTO) > 1 and self.misses >= 4 * len(AUTO) + 2 else [])
            self.deadline = self.started + TUNE_SECONDS
            self.last_success = self.started
            self.problem = None
            self.scores = {}
            self.limit = (self.trials[0] if self.trials else
                          LIMITS.get(mode, self.best or min(2, AUTO[-1])))
            self.reset_trial()
            # Let draft jobs start even while old Kokoro calls finish.
            while len(self.threads) < (8 if fast else 4) and self.pending and not paused:
                t = threading.Thread(target=self.run, daemon=True)
                self.threads.append(t)
                t.start()
            self.cv.notify_all()
            return self.snapshot()

    def reset_trial(self):
        self.trial_start = None
        self.trial_weight = self.dispatched = 0

    def clear(self):
        global cache_epoch
        with self.cv, cache_io:
            cache_epoch += 1
            self.version += 1
            self.pending.clear()
            self.trials.clear()
            self.best = None
            self.status = {}
            self.active = 0
            self.cv.notify_all()
            removed = skipped = 0
            # Never follow directories or delete arbitrary WAVs, model downloads or exports.
            for path in CACHE.iterdir():
                if not re.fullmatch(r"[0-9a-f]{64}\.(wav|part)", path.name):
                    continue
                try:
                    if path.is_file() and not path.is_symlink():
                        path.unlink()
                        removed += 1
                except OSError:
                    skipped += 1
            return dict(removed=removed, skipped=skipped)

    def check_budget(self):
        if self.trials and time.monotonic() >= self.deadline:
            self.trials.clear()
            self.best = self.limit = min(2, AUTO[-1])
            self.cv.notify_all()

    def snapshot(self):
        self.check_budget()
        now = time.monotonic()
        elapsed = max(.001, now - self.started)
        rate = self.done / elapsed if not self.status["paused"] else 0
        remaining = len(self.pending) + self.active
        return dict(self.status, workers=self.limit, tuning=bool(self.trials and remaining),
                    tune_left=max(0, int(self.deadline-now)+1),
                    running=self.running, active=self.active, waiting=self.waiters,
                    elapsed=int(elapsed), idle=int(now-self.last_success),
                    oldest=int(now-min(self.jobs.values(), default=now)),
                    problem=self.problem,
                    lpm=round(rate * 60, 1),
                    eta=max(1, round(remaining / rate)) if rate and remaining else None)

    def runnable(self):
        in_use = self.fast_running if self.fast else self.running - self.fast_running
        return (self.pending and not self.status["paused"] and (self.fast or not self.waiters)
                and in_use < self.limit and (not self.trials or self.dispatched < 4))

    def run(self):
        while True:
            with self.cv:
                while not self.runnable():
                    self.check_budget()
                    if not self.runnable():
                        self.cv.wait(timeout=max(.01, self.deadline-time.monotonic())
                                     if self.trials else None)
                self.check_budget()
                epoch = cache_epoch
                self.jobs[threading.get_ident()] = time.monotonic()
                version = self.version
                row, count = self.pending.pop(next(iter(self.pending)))
                fast = self.fast
                self.fast_running += int(fast)
                self.running += 1
                self.active += 1
                if self.trial_start is None:
                    self.trial_start = time.monotonic()
                self.dispatched += 1
            field = "ready"
            try:
                generate(row, epoch)
            except CacheCleared:
                pass
            except Exception as exc:
                problem = type(exc).__name__ + (": " + str(exc)[:140] if str(exc) else "")
                print("Precache error:", repr(exc))
                field = "failed"
            with self.cv:
                del self.jobs[threading.get_ident()]
                self.fast_running -= int(fast)
                self.running -= 1
                self.check_budget()
                if version == self.version:
                    self.active -= 1
                    self.status[field] += count
                    if field == "ready":
                        self.last_success = time.monotonic()
                        self.done += 1
                        self.trial_weight += 20 + len(row[0])
                    else:
                        self.problem = problem
                    if self.trials and not self.active and self.dispatched == 4:
                        # Compare approximate text throughput over complete groups.
                        dt = max(.001, time.monotonic() - self.trial_start)
                        self.scores[self.limit] = self.trial_weight / dt
                        self.trials.pop(0)
                        if self.trials:
                            self.limit = self.trials[0]
                        else:
                            self.limit = max(self.scores, key=self.scores.get)
                            if not self.status["failed"]:
                                self.best = self.limit
                        self.reset_trial()
                self.cv.notify_all()


pre = Precache()


@app.post("/clear-cache")
def clear_cache():
    if not export_lock.acquire(blocking=False):
        raise HTTPException(409, "Wait for the export to finish.")
    try:
        return pre.clear()
    finally:
        export_lock.release()


@app.post("/precache")
def precache(body: dict):
    return pre.replace(body["rows"], body["paused"], body.get("mode", "auto"))


@app.post("/progress")
def progress(body: dict):
    with pre.cv:
        return pre.snapshot() if pre.status else {}


@app.post("/clip")
def clip(body: dict):
    with pre.cv:
        pre.waiters += 1
        epoch = cache_epoch
    try:
        path = generate(body["row"], epoch)
        with pre.cv:
            if epoch != cache_epoch:
                raise CacheCleared()
            data = path.read_bytes()
            item = pre.pending.pop(path.stem, None)
            if item:
                pre.status["ready"] += item[1]
        return Response(data, media_type="audio/wav")
    except CacheCleared:
        raise HTTPException(409, "Audio cache cleared.")
    except Exception as e:
        raise HTTPException(422, str(e))
    finally:
        with pre.cv:
            pre.waiters -= 1
            pre.cv.notify_all()


@app.post("/durations")
def durations(body: dict):
    """Read WAV headers only. A missing or incomplete clip remains an estimate."""
    result = {}
    times = []
    for row in body["rows"]:
        code = key(row)
        if code not in result:
            result[code] = None
            path = CACHE / (code + ".wav")
            try:
                if cached(path):
                    with wave.open(str(path), "rb") as clip:
                        frames = clip.getnframes()
                        if (clip.getframerate() == 24000 and clip.getnchannels() == 1
                                and clip.getsampwidth() == 2 and frames > 0
                                and path.stat().st_size >= 44 + frames * 2):
                            result[code] = frames / 24000
            except (wave.Error, OSError, EOFError):
                pass
        times.append(result[code])
    return times


@app.post("/ready")
def ready(body: dict):
    rows = body["rows"]
    return [cached(CACHE / (key(row) + ".wav")) for row in rows]


@app.post("/export/{fmt}")
def export(fmt: str, body: dict):
    with export_lock:
        return write_export(fmt, body)


def write_export(fmt, body):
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
    print("tableread 0.8.3 - Local files:", DATA)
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
    try:
        uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning")
    finally:
        accelerator.select("cpu")
        # Let native inference finish before Python unloads the runtime.
        with pre.cv:
            pre.pending.clear()
            pre.cv.wait_for(lambda: not pre.running)
