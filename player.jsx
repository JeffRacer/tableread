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
function App({ voices }) {
  const [script, setScript] = state([]),
    [title, name] = state(""),
    [pos, at] = state(0),
    [cast, assign] = state(saved.cast || {}),
    [dict, words] = state(saved.dict || ""),
    [only, dialog] = state(false),
    [heads, head] = state(false),
    [gap, pause] = state(200),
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
  const voice = (k) =>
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
    localStorage.setItem("tableread.v1", JSON.stringify({ cast, dict }));
  }, [cast, dict]);
  effect(() => {
    const a = active.current,
      b = pane.current;
    if (a)
      b.scrollTop =
        a.getBoundingClientRect().top -
        b.getBoundingClientRect().top +
        b.scrollTop -
        b.clientHeight * 0.28;
  }, [pos, script]);
  function pronunciation(t) {
    for (let l of dict.split("\n")) {
      let [a, b] = l.split("=").map((s) => s.trim());
      if (a && b) t = t.split(a).join(b);
    }
    return t;
  }
  const cues = memo(() => {
    let result = [];
    script.forEach(([k, t], i) => {
      let prior = result.at(-1);
      if (k === "Scene" && prior) prior.row[3] += 600;
      if (k === "Narrator" && /^(Beat\.|A pause\.|A long silence\.)$/.test(t)) {
        if (prior) prior.row[3] += t.includes("long") ? 1900 : 550;
        return;
      }
      if ((k === "Scene" && (!heads || only)) || (k === "Narrator" && only))
        return;
      let who = k === "Scene" ? "Narrator" : k;
      result.push({
        i,
        row: [
          pronunciation(fmt(t)),
          voice(who),
          speed(who),
          k === "Scene" ? 420 : k === "Narrator" ? 135 : gap,
        ],
      });
    });
    return result;
  }, [script, cast, dict, only, heads, gap]);
  const [paused, setPaused] = state(false),
    [stats, update] = state(null),
    [retry, again] = state(0);
  const chain = ref(Promise.resolve());
  effect(() => {
    let stale = false,
      timer;
    const poll = async (s) => {
      if (stale) return;
      update(s);
      if (s.ready + s.failed >= s.total || s.paused) return;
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
                rows: cues.map((c) => c.row),
                paused: paused || busy,
              }),
            );
          } catch (e) {
            if (!stale) update({ error: String(e.message) });
          }
        });
      },
      paused || busy ? 0 : 400,
    );
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [cues, paused, busy, retry]);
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
    if (playing) listen(n);
    else at(n);
  }
  function change(k, v) {
    stop();
    assign({ ...cast, [k]: { v: voice(k), s: speed(k), ...v } });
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
  async function load(f) {
    stop();
    if (!f) return;
    try {
      let s = await api("import", await f.arrayBuffer(), "xml");
      setPaused(false);
      setScript(s);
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
  const header = (
    <header>
      <strong>
        <i aria-hidden="true">▮▏▍</i>tableread
      </strong>
      <small>Local audio · Kokoro CPU</small>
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
  );
  if (!script.length)
    return (
      <main>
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
          </div>
          <small role="status">
            {msg === "Ready to read"
              ? "Your script and audio stay on this computer."
              : msg}
          </small>
        </section>
      </main>
    );
  return (
    <main>
      {header}
      <div className="row">
        <h1 className="grow">{title}</h1>
        <small>
          Scene {scene + 1} of {scenes.length}{" "}
          {script[pos][2] ? " · Page " + script[pos][2] : ""}
        </small>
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
          {script.slice(start, end).map(([k, t], j) => (
            <button
              key={j}
              ref={pos === start + j ? active : null}
              className={
                (pos === start + j ? "now " : "") +
                (k === "Scene" ? "heading" : k === "Narrator" ? "note" : "")
              }
              onClick={() => listen(start + j)}
            >
              {!["Scene", "Narrator"].includes(k) && <b>{k}</b>}
              {t}
            </button>
          ))}
        </section>
        <aside className="side">
          <div className="pre">
            <div className="row">
              <h3 className="grow">Audio cache</h3>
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
            <progress
              aria-label="Audio cached"
              value={stats?.ready || 0}
              max={stats?.total || 1}
            />
          </div>
          <fieldset disabled={busy}>
            <h3>Reading options</h3>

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
                <select
                  aria-label={k + " voice"}
                  value={voice(k)}
                  onChange={(e) => change(k, { v: e.target.value })}
                >
                  {voices.map((v) => (
                    <option key={v} value={v}>
                      {labels(v)}
                    </option>
                  ))}
                </select>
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
                  onClick={() =>
                    listen(
                      0,
                      cues.find(
                        (c) => script[c.i][0] === k && c.row[0].length > 22,
                      ) || {
                        row: [
                          pronunciation(
                            fmt(
                              script.find((x) => x[0] === k)?.[1] ||
                                "The room is quiet.",
                            ),
                          ),
                          voice(k),
                          speed(k),
                          0,
                        ],
                      },
                    )
                  }
                >
                  ▷
                </button>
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
