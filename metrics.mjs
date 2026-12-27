// Text counts use the original script. Timing follows the active export cues.
export function words(text) {
  return text.toLowerCase().replaceAll("’", "'").match(/[\p{L}\p{N}]+(?:'[\p{L}\p{N}]+)*/gu) || [];
}

export function clock(seconds) {
  const n = Math.round(seconds);
  const pad = v => String(v).padStart(2, "0");
  return (n >= 3600 ? Math.floor(n / 3600) + ":" + pad(Math.floor(n / 60) % 60)
    : Math.floor(n / 60)) + ":" + pad(n % 60);
}

export function analyze(script, cues, durations = []) {
  const scenes = [], roles = new Map(), lines = [];
  const timings = new Map(cues.map(({i, row}, j) => [i, [row, durations[j]]]));
  let scene, seconds = 0, measured = 0, spoken = 0, action = 0;
  script.forEach(([name, text], i) => {
    if (name === "Scene" || !scene) {
      scene = {i, n: scenes.length + 1, title: name === "Scene" ? text : "Opening",
        seconds: 0, missing: 0, dialogue: 0, action: 0, cast: new Set()};
      scenes.push(scene);
    }
    let person;
    if (name !== "Scene") {
      const tokens = words(text);
      if (name === "Narrator") {
        action += tokens.length;
        scene.action += tokens.length;
      } else {
        if (!roles.has(name)) roles.set(name, {name, first:i, words:0, lines:0,
          seconds:0, missing:0, scenes:[]});
        person = roles.get(name);
        if (!scene.cast.has(name)) person.scenes.push(scene);
        scene.cast.add(name);
        person.words += tokens.length;
        person.lines++;
        spoken += tokens.length;
        scene.dialogue += tokens.length;
        lines.push({name, i, n:scene.n, text, tokens});
      }
    }
    if (!timings.has(i)) return;
    const [row, wav] = timings.get(i);
    const known = Number.isFinite(wav) && wav >= 0;
    const speech = known ? wav : Math.max(.35, words(row[0]).length * .4 / row[2]);
    const duration = speech + Math.min(6000, Math.max(0, Math.trunc(row[3]))) / 1000;
    seconds += duration;
    scene.seconds += duration;
    if (known) measured++;
    else scene.missing++;
    if (person) {
      person.seconds += speech;
      if (!known) person.missing++;
    }
  });
  return {scenes, cast:[...roles.values()].sort((a,b) => b.words - a.words),
    seconds, measured, total:cues.length, spoken, action, lines};
}

export function connections(person) {
  const others = new Map();
  for (const scene of person?.scenes || []) {
    for (const name of scene.cast) {
      if (name === person.name) continue;
      if (!others.has(name)) others.set(name, {name, scenes:[]});
      others.get(name).scenes.push(scene);
    }
  }
  return [...others.values()].sort((a,b) => b.scenes.length - a.scenes.length);
}

// Index unique phrases per cue, keeping the longest match for the same
// occurrences. Whole lines may be longer than the eight-word phrase window.
export function repeats(lines, minimum = 3, speaker = "") {
  const found = new Map();
  for (const line of lines) {
    if (speaker && line.name !== speaker) continue;
    const tokens = line.tokens;
    if (tokens.length < minimum) continue;
    const phrases = new Set([tokens.join(" ")]);
    for (let size = minimum; size <= Math.min(8,tokens.length); size++) {
      for (let i = 0; i + size <= tokens.length; i++)
        phrases.add(tokens.slice(i, i + size).join(" "));
    }
    for (const phrase of phrases) {
      if (!found.has(phrase)) found.set(phrase, []);
      found.get(phrase).push(line);
    }
  }
  const groups = new Map(), result = [];
  const candidates = [...found].filter(([,hits]) => hits.length >= 2)
    .sort(([a],[b]) => b.length - a.length);
  for (const [phrase,hits] of candidates) {
    const key = hits.map(h => h.i).join(",");
    const longer = groups.get(key) || [];
    if (longer.some(p => (" "+p+" ").includes(" "+phrase+" "))) continue;
    longer.push(phrase);
    groups.set(key, longer);
    result.push({phrase,hits});
  }
  return result.sort((a,b) => b.hits.length - a.hits.length);
}
