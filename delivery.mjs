// Input is an already cast cue. Keep all variation stable across previews,
// reimports and exports. The text of a stage direction is never synthesized.
export function deliver(row, raw, note, mode, dialogue = true) {
  if (mode === "standard") return row;
  let [text, voice, speed, gap, gain = 0, tone = 0] = row;
  const act = mode === "expressive" && dialogue;
  const cue = act ? (note || "").toLowerCase() : "";
  const ending = raw.trim().replace(/["”’)]+$/, "");
  const cut = /(?:—|--)$/.test(ending);
  const trail = /(?:…|\.{3,})$/.test(ending);
  const question = /\?[?!]*$/.test(ending);
  const excited = /![?!]*$/.test(ending);
  let style = "flow";
  const words = raw.match(/[\w’']+/g) || [];
  const stress = [];
  if (dialogue) {
    const scale = act ? 1.6 : 1;
    // Text-derived rather than random, so identical deliveries share a file.
    let hash = 0;
    for (const c of raw) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
    const bend = ((hash % 5) - 2) * scale;
    speed *= 1 + bend * .007;
    gain += bend * .14;
    gap += Math.round(bend * 14);
    if (question) gap += 80;
    if (excited) {
      gain += 1.3 * scale;
      speed *= 1.035;
      gap -= 35;
    }
    if (/[a-z]/.test(raw)) {
      words.forEach((w, i) => {
        if (/^[A-Z]{2,}$/.test(w) && !/^(SUV|TV|OK|USA|UK|US|FBI|CIA|DVD|GPS|PDF)$/.test(w))
          stress.push(i);
      });
    } else if (/[A-Z]{2}/.test(raw)) gain += 1.2;
    if (/whisper|under (?:her|his|their|my) breath|hushed|quietly|softly/.test(cue)) {
      gain -= 5; speed *= .93; tone = -1;
    } else if (/angry|angrily|shout|yell|furious|snaps/.test(cue)) {
      gain += 2.7; speed *= 1.07; tone = 1;
    }
    if (/nervous|anxious|panick/.test(cue)) {
      speed *= 1.07; gap += 85 + hash % 90; style = "nervous";
    } else if (/hesitat|uncertain|reluctant|tentative/.test(cue)) {
      speed *= .9; gap += 220; style = "hesitate";
    }
    if (trail) { speed *= .95; gap += 360; style = "trail"; }
    if (cut) { gap = 30; style = "cut"; }
  }
  text = text.replace(/…/g, "...").replace(/(?:—|--)\s*$/, "").trim() || text;
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  return [text, voice, clamp(+speed.toFixed(3), .65, 1.5),
    clamp(gap, 0, 6000), clamp(+gain.toFixed(2), -10, 5), tone,
    [style, stress.slice(0, 100)]];
}

export function beatMs(note, mode) {
  if (mode === "standard" || !note) return 0;
  if (/\blong (?:pause|beat|silence)\b/i.test(note)) return 1500;
  return /\b(?:beat|pause|pauses)\b/i.test(note) ? 550 : 0;
}
