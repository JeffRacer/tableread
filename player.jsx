import Analysis from "./analysis.jsx";
import {deliver, beatMs} from "./delivery.mjs";
import React, {
  useState as state,
  useEffect as effect,
  useRef as ref,
  useMemo as memo,
} from "react";
import { createRoot } from "react-dom/client";
const api = async (path, body, mode = "json") => {
  const res = await fetch(
    "/" + path,
    body === undefined
      ? {}
      : {
          method: "POST",
          ...(["progress", "precache", "clear-cache", "durations"].includes(path) && {
            signal: AbortSignal.timeout(path === "progress" ? 12000 : 60000),
          }),
          headers: {
            "X-Read": window.key,
            "Content-Type":
              mode === "xml" ? "application/xml" : "application/json",
          },
          body: mode === "xml" ? body : JSON.stringify(body),
        },
  );
  if (!res.ok)
    throw Error(
      (await res.json().catch(() => ({}))).detail ||
        "Restart tableread and refresh the page.",
    );
  return mode === "sound" ? res.blob() : res.json();
};
const preferred = [
  "am_michael",
  "af_heart",
  "am_eric",
  "af_sarah",
  "am_liam",
  "af_bella",
];
const labels = (v) =>
  v.slice(3, 4).toUpperCase() +
  v.slice(4) +
  " · " +
  (v[0] === "a" ? "US" : "UK") +
  " " +
  v[1].toUpperCase();
const fmt = (s) =>
  s
    .replace(/^INT\./, "Interior.")
    .replace(/^EXT\./, "Exterior.")
    .replace(/\b[A-Z]{2,}\b/g, (x) => (x === "SUV" ? "S U V" : x.toLowerCase()))
    .replace("single- story", "single-story")
    .replace("10 min", "ten minutes");
const saved = JSON.parse(localStorage.getItem("tableread.v1") || "{}");
// Convert supported phrases to bounded controls. Notes never enter spoken text.
function direction(description = "") {
  const text = description.toLowerCase().replace(/[-‐‑–—]/g, " ").replace(/\s+/g, " ");
  const matched = [];
  let rate = 1, db = 0, tone = 0, extra = 0;
  const has = regex => {
    const word = text.match(regex)?.[0];
    if (word) matched.push(word);
    return !!word;
  };
  if (has(/\b(soft spoken|softly spoken|soft|quiet|gentle|hushed)\b/)) {
    rate = .95; db = -3; tone = -1; extra = 60;
  } else if (has(/\b(assertive|firm|loud|projecting)\b/)) {
    db = 2; tone = 1;
  }
  if (has(/\b(slow|slowly|deliberate|measured)\b/)) rate = .88;
  else if (has(/\b(fast|quick|brisk|rapid)\b/)) rate = 1.12;
  if (has(/\b(warm|mellow|muted)\b/)) tone = -1;
  else if (has(/\b(bright|crisp)\b/)) tone = 1;
  if (has(/\b(hesitant|thoughtful|long pauses)\b/)) extra = 300;
  return { rate, db, tone, extra, matched };
}

function direct(row, d) {
  if (!d.matched.length) return row;
  return [row[0], row[1], Math.round(row[2] * d.rate * 1000) / 1000,
    row[3] + d.extra, d.db, d.tone];
}

function Direction({ role, value, speed, save, preview }) {
  const [draft, edit] = state(value);
  const d = direction(draft);
  const selected = direct(["", "", speed, 0], d);
  return (
    <details className="direction">
      <summary>{value ? "Direction · " + value : "+ Character description"}</summary>
      <textarea rows="2" maxLength={400} aria-label={role + " description"}
        placeholder="44, soft spoken, thoughtful"
        value={draft} onChange={e => edit(e.target.value)} />
      <small>Try soft spoken, firm, slow, brisk, warm, bright or hesitant.
        Age and other notes are for reference. Use positive keywords.</small>
      <small className="result">{d.matched.length
        ? d.matched.join(", ") + " → " + selected[2] + "× · " +
          (d.db > 0 ? "+" : "") + d.db + " dB · " +
          ["warm", "natural", "bright"][d.tone + 1] +
          (d.extra ? " · +" + d.extra + " ms after line" : "")
        : "Base voice only"}</small>
      <div className="row">
        <button onClick={() => preview(d)}>Preview</button>
        <button disabled={!draft} onClick={() => edit("")}>Clear</button>
        <button disabled={draft.trim() === value}
          onClick={() => { edit(draft.trim()); save(draft.trim()); }}>Apply</button>
      </div>
      {draft.trim() !== value && <small>Apply to update playback and exports.</small>}
    </details>
  );
}

function DraftPicker({name, value, change}) {
  const [num, setNum] = state(+value.slice(6));
  function commit() {
    const v = Math.min(904, Math.max(1, Math.round(+num || 1)));
    setNum(v);
    const id = "draft-" + String(v).padStart(3, "0");
    if (id !== value) change(id);
  }
  return <label className="draftId">Voice
    <input type="number" min="1" max="904" aria-label={name+" draft voice"} value={num}
      onChange={e=>setNum(e.target.value)} onBlur={commit}
      onKeyDown={e=>{if(e.key==="Enter") e.target.blur()}} />
  </label>;
}

function App({ voices, hardware, draftInstalled }) {
  const [fast, setFast] = state(!!(saved.fast && draftInstalled && hardware.device==="cpu"));
  const [available, installed] = state(draftInstalled);
  const [loadingDraft, loading] = state(false);
  async function switchEngine(next) {
    if (next===fast || busy || switching || clearing) return;
    if (next && !available && !window.confirm(
      "Download the 79 MB Piper LibriTTS-R model from Hugging Face for faster local CPU reads? Draft voices sound different. Your Kokoro cast and audio will be kept."
    )) return;
    stop();
    link("");
    if (!next) { setFast(false); tell("Kokoro cast restored"); return; }
    loading(true);
    setSwitching(true);
    try {
      await api("draft", {download:!available});
      installed(true);
      setFast(true);
      tell("Fast draft ready");
    } catch(e) {
      installed(false);
      window.alert(e.message);
    } finally { loading(false); setSwitching(false); }
  }
  const [device, setDevice] = state(hardware);
  const [switching, setSwitching] = state(false);
  const gpu = device.device !== "cpu";
  const backend = id => id === "cuda" ? "NVIDIA CUDA" : "DirectML";
  effect(() => {
    if (!gpu || switching) return;
    let live = true;
    const timer = setInterval(async () => {
      try {
        const info = await api("device");
        if (live && info.device === "cpu") setDevice(info);
      } catch { /* The cache panel also reports server outages. */ }
    }, 2500);
    return () => { live = false; clearInterval(timer); };
  }, [gpu, switching]);

  async function switchDevice(next) {
    if (switching || busy || clearing) return;
    const install = next === "cuda" ? !device.cudaInstalled : next === "gpu" && !device.gpuInstalled;
    if (install && !window.confirm(
      "Download missing " + backend(next) + " packages from PyPI and the full-precision Kokoro model (326 MB) from GitHub? " +
      (next === "cuda" ? "NVIDIA libraries can take several GB. " : "") +
      "Setup may take several minutes. Your script stays local."
    )) return;
    stop();
    setSwitching(next);
    try {
      const info = await api("device", { device: next, install });
      setDevice(info);
      tell(info.device !== "cpu" ? "GPU ready for new audio" : "Using CPU");
    } catch (err) {
      try { setDevice(await api("device")); }
      catch { tell("Unable to reach the local server."); return; }
      tell("Check the device selection. " + err.message);
    } finally {
      setSwitching(false);
    }
  }
  const [script, setScript] = state([]),
    [title, name] = state(""),
    [analyzing, analyze] = state(false),
    [review, setReview] = state({}),
    [book, setBook] = state({}),
    [saveError, setSaveError] = state(false),
    [tab, selectTab] = state(0),
    [pos, at] = state(0),
    [anchor, prioritize] = state(0),
    [mode, setMode] = state(saved.mode || "auto"),
    [scope, setScope] = state(saved.scope || "all"),
    [cast, assign] = state(saved.cast || {}),
    [dict, words] = state(saved.dict || ""),
    [only, dialog] = state(false),
    [heads, head] = state(false),
    [gap, pause] = state(200),
    [delivery, setDelivery] = state(saved.delivery || "natural"),
    [msg, tell] = state("Ready to read"),
    [playing, play] = state(false),
    [busy, work] = state(false),
    [pct, percent] = state(0),
    [file, link] = state(""),
    [type, format] = state("mp3");
  const au = ref(new Audio()),
    id = ref(0),
    job = ref(0),
    picker = ref(),
    pane = ref(),
    active = ref();
  const scenes = memo(
    () => script.flatMap(([k], i) => (k === "Scene" ? [i] : [])),
    [script],
  );
  const roles = memo(
    () =>
      [
        ...new Set([
          "Narrator",
          ...script.map((r) => r[0]).filter((k) => k !== "Scene"),
        ]),
      ].sort(
        (a, b) =>
          script.filter((x) => x[0] === b).length -
          script.filter((x) => x[0] === a).length,
      ),
    [script],
  );
  const pool = [
    ...new Set([...preferred.filter((v) => voices.includes(v)), ...voices]),
  ];
  const voice = (k) => fast
      ? (cast[k]?.draft || "draft-"+String(roles.indexOf(k)%904+1).padStart(3,"0"))
      :
      voices.includes(cast[k]?.v)
        ? cast[k].v
        : pool[roles.indexOf(k) % pool.length],
    speed = (k) => cast[k]?.s ?? 1;
  const scene = Math.max(
      0,
      scenes.findLastIndex((x) => x <= pos),
    ),
    start = scenes[scene],
    end = scenes[scene + 1] ?? script.length;
  effect(() => {
    localStorage.setItem("tableread.v1", JSON.stringify({ cast, dict, mode, scope, delivery, fast }));
  }, [cast, dict, mode, scope, delivery, fast]);
  effect(() => {
    const a = active.current,
      b = pane.current;
    if (a)
      b.scrollTop =
        a.getBoundingClientRect().top -
        b.getBoundingClientRect().top +
        b.scrollTop -
        b.clientHeight * 0.28;
  }, [pos, script, analyzing]);
  function pronunciation(t) {
    for (let l of dict.split("\n")) {
      let [a, b] = l.split("=").map((s) => s.trim());
      if (a && b) t = t.split(a).join(b);
    }
    return t;
  }
  function readLine(k, t, note, profile) {
    const who = k === "Scene" ? "Narrator" : k;
    const row = direct([pronunciation(fmt(t)), voice(who), speed(who),
      k === "Scene" ? 420 : k === "Narrator" ? 135 : gap], profile);
    const result = deliver(row, t, note, delivery, k !== "Scene" && k !== "Narrator");
    // Draft uses rate, volume, tone and spacing without Kokoro timing metadata.
    return fast ? result.slice(0, 6) : result;
  }
  const cues = memo(() => {
    const profiles = new Map(roles.map(k => [k, direction(cast[k]?.description)]));
    let result = [];
    script.forEach(([k, t, note], i) => {
      let prior = result.at(-1);
      if (k === "Scene" && prior) prior.row[3] += 600;
      if (k === "Narrator" && /^(Beat\.|A pause\.|A long silence\.)$/.test(t)) {
        if (prior) prior.row[3] += t.includes("long") ? 1900 : 550;
        return;
      }
      if ((k === "Scene" && (!heads || only)) || (k === "Narrator" && only))
        return;
      let who = k === "Scene" ? "Narrator" : k;
      if (prior) prior.row[3] = Math.min(6000, prior.row[3] + beatMs(note, delivery));
      result.push({ i, row: readLine(k, t, note, profiles.get(who)) });
    });
    return result;
  }, [script, cast, dict, only, heads, gap, delivery, fast]);
  const [paused, setPaused] = state(false),
    [stats, update] = state(null),
    [clearing, setClearing] = state(false),
    [retry, again] = state(0);
  // Reorder only background work. Reading and export retain script order.
  const scopeStart = scope === "scene" ? start : 0;
  const scopeEnd = scope === "scene" ? end : script.length;
  const queue = memo(() => {
    const selected = cues.filter(c => c.i >= scopeStart && c.i < scopeEnd);
    const pivot = selected.findIndex(c => c.i >= anchor);
    if (pivot <= 0) return selected;
    return selected.slice(pivot).concat(selected.slice(0, pivot));
  }, [cues, scopeStart, scopeEnd, anchor]);
  const chain = ref(Promise.resolve());
  async function clearCache() {
    if (busy || clearing || !window.confirm(
      "Clear generated speech for ALL scripts on this computer? Playback will stop and caching will pause. Scripts, models, settings and exports are kept."
    )) return;
    stop();
    setPaused(true);
    setClearing(true);
    tell("Clearing cached speech…");
    try {
      await chain.current;
      const result = await api("clear-cache", {});
      tell("Cleared " + result.removed + " audio files." +
        (result.skipped ? " " + result.skipped + " locked files skipped." : "") +
        (script.length ? " Resume caching to rebuild." : ""));
    } catch (err) {
      tell("Could not confirm cache clear. " + err.message);
    } finally {
      setClearing(false);
    }
  }
  const clearButton = <button disabled={busy || clearing} onClick={clearCache}>
    {clearing ? "Clearing…" : "Clear cache"}
  </button>;
  effect(() => {
    if (clearing || !script.length) return;
    let stale = false,
      timer;
    const poll = async (s) => {
      if (stale) return;
      update(s);
      if (s.ready + s.failed >= s.total || (s.paused && !s.running)) return;
      timer = setTimeout(async () => {
        try {
          const now = await api("progress", {});
          if (now.version !== s.version) {
            if (!stale) update({ error: "Another tab took over." });
            return;
          }
          poll(now);
        } catch {
          if (!stale) update({ error: "Cache status unavailable." });
        }
      }, 850);
    };
    update(null);
    timer = setTimeout(
      () => {
        chain.current = chain.current.then(async () => {
          if (stale) return;
          try {
            poll(
              await api("precache", {
                rows: queue.map((c) => c.row),
                mode,
                paused: paused || busy || Boolean(switching),
              }),
            );
          } catch (e) {
            if (!stale) update({ error: String(e.message) });
          }
        });
      },
      paused || busy || switching ? 0 : 400,
    );
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [queue, mode, paused, busy, retry, clearing, switching, gpu]);
  const complete =
    stats && !stats.error && stats.ready + stats.failed === stats.total;
  function stop() {
    id.current++;
    au.current.pause();
    au.current.onended = null;
    au.current.onerror = null;
    if (au.current.src) URL.revokeObjectURL(au.current.src);
    au.current.removeAttribute("src");
    play(false);
    tell("Paused");
  }
  function fail(e) {
    stop();
    tell("Could not play. " + e.message);
  }
  const get = (c) =>
    api("clip", { row: c.row }, "sound").then(
      (blob) => ({ blob }),
      (error) => ({ error }),
    );
  function listen(p, sample) {
    stop();
    let key = id.current,
      q = sample ? [sample] : cues.slice(cues.findIndex((c) => c.i >= p));
    if (!sample && !cues.some((c) => c.i >= p)) {
      tell("No more lines in this mode.");
      return;
    }
    play(true);
    let j = 0,
      pending = get(q[0]);
    const next = async () => {
      if (key !== id.current) return;
      if (j >= q.length) {
        stop();
        tell(sample ? "Preview complete" : "End of script");
        return;
      }
      let c = q[j++];
      if (!sample) at(c.i);
      tell("Preparing voice…");
      const { blob, error } = await pending;
      if (key !== id.current) return;
      if (error) return fail(error);
      let a = au.current,
        url = URL.createObjectURL(blob);
      a.src = url;
      a.onended = () => {
        URL.revokeObjectURL(url);
        setTimeout(next, c.row[3]);
      };
      a.onerror = () => {
        if (key === id.current) fail(Error("Browser audio unavailable."));
      };
      try {
        await a.play();
        if (key !== id.current) return;
        tell(sample ? "Voice preview" : "Reading");
        if (j < q.length) pending = get(q[j]);
      } catch (e) {
        if (key === id.current) fail(e);
      }
    };
    next();
  }
  function move(n) {
    prioritize(n);
    if (playing) listen(n);
    else at(n);
  }
  function change(k, v) {
    stop();
    link("");
    assign({ ...cast, [k]: { ...cast[k], [fast?"draft":"v"]: voice(k), s: speed(k), ...v } });
  }
  function audition(k, profile) {
    const line = script.find(x => x[0] === k && x[1].length > 22) ||
      script.find(x => x[0] === k) || [k, "The room is quiet."];
    const row = readLine(k, line[1], line[2], profile);
    row[3] = 0;
    listen(0, { row });
  }
  async function render(scope) {
    let selected = cues
      .filter((c) => scope === "all" || (c.i >= start && c.i < end))
      .map((c) => c.row);
    if (!selected.length) return tell("No lines here. Turn off dialogue only.");
    const token = ++job.current;
    work(true);
    percent(0);
    link("");
    try {
      let ready = await api("ready", { rows: selected });
      for (let j = 0; j < selected.length; j++) {
        if (token !== job.current) return;
        if (!ready[j]) {
          let r = await get({ row: selected[j] });
          if (r.error) throw r.error;
        }
        percent(Math.round(((j + 1) * 100) / selected.length));
      }
      if (token !== job.current) return;
      let output = await api("export/" + type, {
        title: title + (scope === "all" ? "" : " scene " + (scene + 1)),
        rows: selected,
      });
      if (token === job.current) link(output);
    } catch (e) {
      tell(e.message);
    } finally {
      if (token === job.current) work(false);
    }
  }
  function saveReview(patch) {
    const next = {...book, ...patch};
    setBook(next);
    try {
      localStorage.setItem(review.key, JSON.stringify(next));
      setSaveError(false);
    } catch { setSaveError(true); }
  }
  async function load(f) {
    stop();
    if (!f) return;
    try {
      const {rows:s, draft, marked} = await api("import?review=1", await f.arrayBuffer(), "xml");
      const key = "tableread.review.v1." + draft;
      setReview({key, marked});
      try {
        setBook(JSON.parse(localStorage.getItem(key) || "{}") || {});
        setSaveError(false);
      } catch { setBook({}); setSaveError(true); }
      setPaused(false);
      analyze(false); selectTab(0);
      setScript(s);
      prioritize(0);
      name(f.name.replace(/\.fdx$/i, ""));
      at(0);
      link("");
      tell("Imported " + s.length + " cues");
    } catch (e) {
      tell(e.message);
    }
    picker.current.value = "";
  }
  async function demo() {
    try {
      let response = await fetch("/example");
      if (!response.ok) throw Error("Example unavailable");
      await load(new File([await response.blob()], "Last Stop.fdx"));
    } catch (e) {
      tell(e.message);
    }
  }
  function returnToReader(i) {
    if (i != null) { prioritize(i); at(i); }
    analyze(false);
    window.scrollTo(0, 0);
  }
  const header = (
    <>
    <header>
      <strong>
        <i aria-hidden="true">▮▏▍</i>tableread
      </strong>
      <label className="device">Voice engine
        <select aria-label="Voice engine" value={fast?"draft":"kokoro"}
          onChange={e=>switchEngine(e.target.value==="draft")} disabled={gpu || switching || busy || clearing}>
          <option value="kokoro">Kokoro</option>
          <option value="draft">Fast draft · CPU</option>
        </select>
      </label>
      <label className="device">Device
        <select aria-label="Device" value={device.device}
          disabled={fast || busy || clearing || switching} onChange={e => switchDevice(e.target.value)}>
          <option value="cpu">CPU</option>
          <option disabled={!device.gpuSupported} value="cuda">NVIDIA CUDA</option>
          <option disabled={!device.gpuSupported} value="gpu">
            {device.gpuSupported ? "GPU · DirectML" : "GPU · Windows only"}
          </option>
        </select>
      </label>
      <input
        hidden
        type="file"
        accept=".fdx"
        ref={picker}
        onChange={(e) => load(e.target.files[0])}
      />
      {script.length > 0 && (
        <button disabled={busy} onClick={() => picker.current.click()}>
          Open FDX
        </button>
      )}
    </header>
    {(fast || loadingDraft) && <div role="status" className="device-status">
      {loadingDraft ? "Preparing Fast draft… First use downloads 79 MB." :
        "Fast draft · Piper CPU · Separate voices 1–904. Switch to Kokoro for your original cast and word emphasis."}
    </div>}
    {!loadingDraft && (switching || device.deviceMessage || gpu) &&
      <div className="device-status" role="status">
        {switching ? (switching === "cpu" ? "Switching to CPU…" : "Setting up " + backend(switching) + " and testing speech. See terminal for progress…")
          : gpu ? "GPU active · " + backend(device.device) + " with CPU support · Cached audio is reused."
          : "Using CPU. " + device.deviceMessage}
      </div>}
    </>
  );
  if (!script.length)
    return (
      <main inert={clearing || switching ? "" : undefined}>
        {header}
        <section
          className="welcome"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            load(e.dataTransfer.files[0]);
          }}
        >
          <div className="wave" aria-hidden="true">
            {[6, 16, 33, 19, 11, 41, 58, 31, 15, 27, 42, 22, 8, 15, 6].map(
              (h, i) => (
                <i key={i} style={{ height: h }} />
              ),
            )}
          </div>
          <h1>Hear your screenplay.</h1>
          <p>
            Drop a Final Draft file here to cast the voices and start a table
            read.
          </p>
          <div className="row">
            <button className="active" onClick={() => picker.current.click()}>
              Open FDX
            </button>
            <button onClick={demo}>Try a sample scene</button>
            {clearButton}
          </div>
          <small role="status">
            {msg === "Ready to read"
              ? "Your script and audio stay on this computer."
              : msg}
          </small>
        </section>
      </main>
    );
  if (analyzing) return (
    <main inert={switching ? "" : undefined}>
      {header}
      <div className="row"><h1 className="grow">{title}</h1>
        <button onClick={()=>returnToReader()}>← Back to reader</button>
      </div>
      <Analysis book={book} save={saveReview} saveError={saveError} marked={review.marked} script={script} cues={cues} api={api} jump={returnToReader}
        only={only} heads={heads} tab={tab} selectTab={selectTab}/>
    </main>
  );
  return (
    <main inert={clearing || switching ? "" : undefined}>
      {header}
      <div className="row">
        <h1 className="grow">{title}</h1>
        <small>
          Scene {scene + 1} of {scenes.length}
        </small>
        <button className="report" disabled={busy} onClick={()=>{
          if(playing) stop(); analyze(true); window.scrollTo(0,0);
        }}>Script analysis ↗</button>
      </div>
      <div className="row">
        <select
          aria-label="Scene"
          className="grow"
          value={start}
          onChange={(e) => move(+e.target.value)}
        >
          {scenes.map((i, j) => (
            <option key={i} value={i}>
              {j + 1}. {script[i][1]}
            </option>
          ))}
        </select>
        <button onClick={() => move(start)}>Restart scene</button>
      </div>
      <div className="layout">
        <section ref={pane} className="script">
          {script.slice(start, end).map(([k, t, note], j) => (
            <button
              key={j}
              ref={pos === start + j ? active : null}
              className={
                (pos === start + j ? "now " : "") +
                (k === "Scene" ? "heading" : k === "Narrator" ? "note" : "")
              }
              onClick={() => { prioritize(start + j); listen(start + j); }}
            >
              {!["Scene", "Narrator"].includes(k) && <b>{k}</b>}
              {note && <small style={{display:"block", fontStyle:"italic"}}>{note}</small>}
              {t}
            </button>
          ))}
        </section>
        <aside className="side">
          <div className="pre">
            <div className="row">
              <h3 className="grow">Audio cache</h3>
              {clearButton}
              {!busy &&
                (stats?.error || (complete && stats.failed > 0) ? (
                  <button
                    onClick={() => {
                      setPaused(false);
                      again(retry + 1);
                    }}
                  >
                    Retry
                  </button>
                ) : !complete ? (
                  <button onClick={() => setPaused(!paused)}>
                    {paused ? "Resume caching" : "Pause caching"}
                  </button>
                ) : null)}
            </div>
            <div className="cache-controls">
              {gpu ? <label>Performance
                <select disabled aria-label="Performance"><option>GPU · 1</option></select>
              </label> : <label>Performance
                <select aria-label="Performance" value={mode} onChange={e => setMode(e.target.value)}>
                  <option value="auto">Auto</option>
                  <option value="eco">Eco · 1</option>
                  <option value="balanced">Balanced · 2</option>
                  <option value="performance">Performance · 4</option>
                </select>
              </label>}
              <label>Cache scope
                <select aria-label="Cache scope" value={scope} onChange={e => {prioritize(pos); setScope(e.target.value);}}>
                  <option value="all">Entire script</option>
                  <option value="scene">Current scene</option>
                </select>
              </label>
            </div>
            <small>
              {busy
                ? "Export has priority"
                : stats?.error ||
                  (!stats
                    ? "Checking saved audio…"
                    : !stats.total
                      ? "No spoken lines selected"
                      : complete && !stats.failed
                        ? "Ready · " + stats.total + " lines"
                        : (complete
                            ? "Finished"
                            : paused
                              ? "Paused"
                              : "Preparing") +
                          " · " +
                          stats.ready +
                          " / " +
                          stats.total +
                          " lines" +
                          (stats.failed
                            ? " · " + stats.failed + " failed"
                            : ""))}
            </small>
            {stats?.total > 0 && !busy && (
              <small>
                {Math.floor(100 * stats.ready / stats.total)}%
                {" · "}{stats.workers} worker{stats.workers === 1 ? "" : "s"}
                {!complete && !paused && stats.tuning && " · Tuning ≤" + stats.tune_left + "s"}
                {!paused && stats.lpm > 0 && " · " + stats.lpm + " lines/min"}
                {!complete && !paused && (
                  stats.eta ? " · ~" + (stats.eta < 60 ? stats.eta + "s" :
                    Math.ceil(stats.eta / 60) + " min") + " left" : ""
                )}
              </small>
            )}
            {stats?.problem && <small role="alert">{stats.problem}</small>}
            {!busy && !complete && stats?.total > 0 && (!paused || stats.running > 0) && (
              <small>
                {paused ? "Finishing active work" :
                  stats.waiting ? "Playback or preview has priority" :
                  stats.running > stats.active ? "Finishing earlier work" :
                  stats.active ? "Generating " + stats.active + (stats.active === 1 ? " clip" : " clips") :
                  "Queued"}
                {" · " + (stats.running ? stats.oldest + "s on longest job" : stats.elapsed + "s elapsed")}
                {!stats.eta && !paused && " · ETA after first clip"}
                {!paused && stats.idle >= 45 && (
                  <span style={{display:"block", marginTop:6}}>
                    No new clip for {stats.idle}s. Long lines can take minutes.
                    Try Standard delivery and Current scene. If work never finishes, restart the local server.
                  </span>
                )}
              </small>
            )}
            <progress
              aria-label="Audio cached"
              value={stats?.ready || 0}
              max={stats?.total || 1}
            />
          </div>
          <fieldset disabled={busy}>
            <h3>Reading options</h3>
            <label className="delivery">Delivery
              <select aria-label="Delivery" value={delivery} onChange={e => {
                stop(); link(""); prioritize(pos); setDelivery(e.target.value);
              }}>
                <option value="standard">Standard</option>
                <option value="natural">Natural</option>
                <option value="expressive">Expressive</option>
              </select>
            </label>
            <small>{delivery === "standard" ? "Original pacing and character settings."
              : delivery === "natural" ? "Punctuation, emphasis and timed beats."
              : "Natural pacing plus acting cues such as (whispering) or (angrily)."}</small>

            <label>
              <input
                type="checkbox"
                checked={only}
                onChange={() => {
                  stop();
                  dialog(!only);
                }}
              />{" "}
              Dialogue only
            </label>
            <label>
              <input
                type="checkbox"
                disabled={only}
                checked={heads}
                onChange={() => {
                  stop();
                  head(!heads);
                }}
              />{" "}
              Speak scene headings
            </label>
            <label>
              Between lines · {gap} ms{" "}
              <input
                type="range"
                min="0"
                max="850"
                step="50"
                value={gap}
                onChange={(e) => {
                  stop();
                  pause(+e.target.value);
                }}
              />
            </label>
            <details>
              <summary>Pronunciation guide</summary>
              <small>
                One case-sensitive substitution per line. Use Name=phonetic
                spelling.
              </small>
              <textarea
                rows="3"
                value={dict}
                onChange={(e) => {
                  stop();
                  words(e.target.value);
                }}
              />
            </details>
            <h3>Cast · Speed · Test</h3>
            {roles.map((k) => (
              <div key={k} className="role">
                <span>{k}</span>
                {fast ? <DraftPicker name={k} key={voice(k)} value={voice(k)}
                  change={draft=>change(k,{draft})}/> : <select
                  aria-label={k + " voice"}
                  value={voice(k)}
                  onChange={(e) => change(k, { v: e.target.value })}
                >
                  {voices.map((v) => (
                    <option key={v} value={v}>
                      {labels(v)}
                    </option>
                  ))}
                </select>}
                <select
                  aria-label={k + " speed"}
                  value={speed(k)}
                  onChange={(e) => change(k, { s: +e.target.value })}
                >
                  {[0.8, 0.85, 0.9, 0.95, 1, 1.05, 1.1, 1.15, 1.2].map((s) => (
                    <option key={s} value={s}>
                      {s}×
                    </option>
                  ))}
                </select>
                <button
                  aria-label={"Test " + k}
                  onClick={() => audition(k, direction(cast[k]?.description))}
                >
                  ▷
                </button>
                <Direction key={JSON.stringify([title, k, cast[k]?.description])}
                  role={k} value={cast[k]?.description || ""} speed={speed(k)}
                  preview={profile => audition(k, profile)}
                  save={description => change(k, {description})} />
              </div>
            ))}
          </fieldset>
        </aside>
      </div>
      <footer>
        <button
          className="active"
          onClick={() => (playing ? stop() : listen(pos))}
        >
          {playing ? "Pause" : "▶ Play"}
        </button>
        <small className="grow" role="status">
          {msg}
        </small>
        {busy ? (
          <>
            <span>
              {pct === 100 ? "Encoding…" : "Rendering · " + pct + "%"}
            </span>
            <button
              disabled={pct === 100}
              onClick={() => {
                job.current++;
                work(false);
              }}
            >
              Cancel
            </button>
            <progress max="100" value={pct} />
          </>
        ) : (
          <>
            <select
              aria-label="Audio format"
              value={type}
              onChange={(e) => format(e.target.value)}
            >
              <option value="mp3">MP3</option>
              <option value="wav">WAV</option>
            </select>
            <button onClick={() => render("scene")}>Export scene</button>
            <button onClick={() => render("all")}>Export all</button>
          </>
        )}
        {file && (
          <a href={"/download/" + encodeURIComponent(file)}>Download {file}</a>
        )}
      </footer>
    </main>
  );
}
api("init")
  .then((data) =>
    createRoot(document.getElementById("root")).render(<App {...data} />),
  )
  .catch((e) => (document.getElementById("root").textContent = e.message));
