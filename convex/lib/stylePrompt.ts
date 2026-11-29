// convex/lib/stylePrompt.ts
// Turns the user's free-text style prompt ("dark industrial like Nine Inch
// Nails - Closer", "epic operatic rock, Queen style", "mystical and hypnotic")
// into a compact STYLE BRIEF that the songwriter prompt can use.
//
// The model writes the brief from what it already knows about the artist /
// song / vibe. The brief describes musical TRAITS only. It never contains
// lyrics, so the songwriter can be inspired without copying.

export interface StyleBrief {
  /** Short genre tag, e.g. "industrial rock". Feeds the genre-based engines. */
  genre: string;
  /** One-sentence overall sound. */
  sound: string;
  tempo: string;
  meter: string;
  keyAndMode: string;
  harmony: string;
  structure: string;
  instrumentation: string;
  vocalsAndLyrics: string;
  /** Things that would make the result feel off-style. */
  avoid: string;
}

const FIELD_MAX = 260;

export function buildBriefPrompt(reference: string): {
  system: string;
  user: string;
} {
  const system = `You are a music analyst helping a songwriter capture a STYLE.

Reply with ONE JSON object and nothing else (no markdown, no fences):
{
  "genre": "2-3 word genre tag, e.g. industrial rock. Use the words industrial, metal, trance or dubstep whenever the style belongs to one of those worlds",
  "sound": "one sentence: the overall sound and feel",
  "tempo": "typical BPM range and groove, e.g. 90-105 BPM, slow and menacing",
  "meter": "usual time signature",
  "keyAndMode": "typical keys/modes, e.g. minor keys, phrygian colour",
  "harmony": "chord-progression habits in roman numerals or plain words, no melodies copied",
  "structure": "typical song structure and dynamics",
  "instrumentation": "typical instruments, textures and production",
  "vocalsAndLyrics": "vocal delivery and lyrical themes/imagery in general terms",
  "avoid": "what would make a song NOT sound like this style"
}

Rules:
- Describe musical traits only. NEVER quote, paraphrase or reproduce any lyric, and never write out a melody.
- If the request names an artist or a song, describe that artist's or song's general style and techniques; the goal is a NEW original song in that spirit, not a copy.
- If the request is a mood or genre description (e.g. "mystical"), invent a coherent, specific style for it.
- Keep every field under 220 characters.
- If you don't recognise the artist or song, say so in "sound" and describe the closest well-known style instead of inventing facts.`;

  return {
    system,
    user: `Style request: ${reference}\n\nWrite the style brief JSON.`,
  };
}

function field(x: unknown): string {
  return typeof x === "string"
    ? x.replace(/\s+/g, " ").trim().slice(0, FIELD_MAX)
    : "";
}

export function parseBrief(raw: string): StyleBrief {
  const cleaned = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/```(?:json)?/gi, "")
    .trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end <= start) throw new Error("No JSON in style brief");
  const o = JSON.parse(cleaned.slice(start, end + 1)) as Record<
    string,
    unknown
  >;
  const brief: StyleBrief = {
    genre: field(o.genre).slice(0, 40),
    sound: field(o.sound),
    tempo: field(o.tempo),
    meter: field(o.meter),
    keyAndMode: field(o.keyAndMode),
    harmony: field(o.harmony),
    structure: field(o.structure),
    instrumentation: field(o.instrumentation),
    vocalsAndLyrics: field(o.vocalsAndLyrics),
    avoid: field(o.avoid),
  };
  if (!brief.sound && !brief.harmony) throw new Error("Style brief was empty");
  return brief;
}

/** The brief as stored on the song and shown to the other AI steps. First line = overall sound. */
export function formatBrief(b: StyleBrief): string {
  const rows: [string, string][] = [
    ["Sound", b.sound],
    ["Tempo / groove", b.tempo],
    ["Meter", b.meter],
    ["Key / mode", b.keyAndMode],
    ["Harmony", b.harmony],
    ["Structure", b.structure],
    ["Instrumentation", b.instrumentation],
    ["Vocals & lyrics", b.vocalsAndLyrics],
    ["Avoid", b.avoid],
  ];
  return rows
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}: ${v}`)
    .join("\n");
}

/** One short line for the melody / arrangement steps. */
export function styleNoteOf(brief: string | undefined): string | undefined {
  if (!brief) return undefined;
  const lines = brief.split("\n");
  const pick = (label: string) =>
    lines.find((l) => l.startsWith(`${label}:`))?.slice(label.length + 2);
  const parts = [pick("Sound"), pick("Instrumentation")].filter(Boolean);
  return parts.length ? parts.join(" | ").slice(0, 400) : undefined;
}
