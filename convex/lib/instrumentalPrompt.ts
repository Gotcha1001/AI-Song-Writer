// convex/lib/instrumentalPrompt.ts
// The two AI steps that come AFTER the chord chart of an instrumental piece:
//
//   "head"  the written lead melody (the theme) that the lead guitar / sax plays
//   "solo"  the improvisation over the solo sections
//
// Like the vocal melody (melodyPrompt.ts) both are composed bar by bar, in
// SCALE DEGREES (0 = tonic, 7 = the octave above), so they keep their shape when
// the song is transposed. This file builds the prompts and, just as important,
// CHECKS what comes back: every bar is fitted to exactly one bar of time, its
// pitches are kept inside the instrument's range and the notes that matter
// (long ones, notes on the beat, the end of a phrase) are moved onto notes of the
// chord that is sounding. A bar that still fails is asked for again, and the app
// finally draws a built-in tune / solo for just those bars (lib/instrumental.ts).
import {
  instrumentalGenreNotes,
  isSoloSection,
  leadInstrumentLabel,
  timeSignatureLabel,
  type LeadInstrumentKey,
  type LengthKey,
} from "./songOptions";
import {
  chordDegrees,
  chordPcs,
  NOTE_LENGTHS,
  parseKeyLite,
  restPieces,
  unitsPerBar,
  type StoredBar,
} from "./melodyPrompt";

/* --------------------------------- types ---------------------------------- */

/** Lowest / highest scale degree the lead plays (about two octaves). */
export const LEAD_MIN_DEG = -3;
export const LEAD_MAX_DEG = 11;

export type LeadMode = "head" | "solo";

interface SectionLike {
  name: string;
  bars: { segments: { chord?: string; lyric: string }[] }[];
}

export interface LeadBarSpec {
  /** Position in the whole piece (0-based, across all sections). */
  index: number;
  section: string;
  /** 1-based bar number inside its section, and the section length. */
  barInSection: number;
  barsInSection: number;
  /** "solo" for bars of a Solo / Improvisation section, else "head". */
  kind: LeadMode;
  /** Chords with the sixteenth they start on. */
  chords: { u: number; chord: string }[];
}

const mod7 = (n: number) => ((n % 7) + 7) % 7;

/* ------------------------------ layout helpers ----------------------------- */

const LAYOUT_NAMES: Record<LengthKey, string[]> = {
  short: ["Head", "Solo"],
  standard: ["Intro", "Head", "Solo 1", "Head", "Outro"],
  full: [
    "Intro",
    "Head A",
    "Head B",
    "Solo 1",
    "Bridge",
    "Solo 2",
    "Solo 3",
    "Final Head",
    "Outro",
  ],
};

/**
 * Makes sure the piece really has its solo sections. The AI is asked for an
 * exact layout; when it names its sections differently, the layout names are
 * put back (same number of sections) or, failing that, the middle section
 * becomes the solo. Then the solo sections are laid over the WHOLE song form
 * (see mirrorSoloChords), so the soloist plays a full chorus over the chords
 * of the head instead of over a new progression.
 */
export function normalizeInstrumentalSections<
  T extends { name: string; bars: SectionLike["bars"] },
>(sections: T[], lengthKey: LengthKey): T[] {
  const layout = LAYOUT_NAMES[lengthKey];
  let named: T[];
  if (sections.length === layout.length) {
    named = sections.map((s, i) => ({ ...s, name: layout[i] }));
  } else if (sections.some((s) => isSoloSection(s.name))) {
    named = sections;
  } else if (sections.length === 0) {
    return sections;
  } else {
    const at = Math.min(sections.length - 1, Math.floor(sections.length / 2));
    named = sections.map((s, i) => (i === at ? { ...s, name: "Solo" } : s));
  }
  return mirrorSoloChords(named);
}

/**
 * The "song form" the soloist plays over: the bars of the Head sections, in
 * order (Head, or Head A + Head B). When no section is called Head, every
 * written section except the Intro and the Outro counts.
 */
function formBarIndexes(specs: LeadBarSpec[]): number[] {
  const heads = specs.filter((s) => s.kind === "head");
  const named = heads.filter((s) => /head/i.test(s.section));
  const pool = named.length
    ? named
    : heads.filter((s) => !/intro|outro/i.test(s.section));
  return pool.map((s) => s.index);
}

/**
 * For every bar of a Solo section, the bar of the head it sits over. The solo
 * bars, taken in order across all the Solo sections, walk through the song
 * form and start again at its beginning when they reach the end:
 *   Head (8) + Solo (8)                     -> Solo = the whole head form
 *   Head A (8) + Head B (8), Solo 1 / 2 / 3 -> Solo 1 = A, Solo 2 = B, Solo 3 = A
 */
export function soloMirrorMap(specs: LeadBarSpec[]): Map<number, number> {
  const form = formBarIndexes(specs);
  const out = new Map<number, number>();
  if (form.length === 0) return out;
  let n = 0;
  for (const s of specs) {
    if (s.kind !== "solo") continue;
    out.set(s.index, form[n % form.length]);
    n++;
  }
  return out;
}

/**
 * Copies the chords of the song form into the Solo sections, so the solo is a
 * real second pass over the whole form (same changes, new melody) and not a
 * different progression with no tune over it. Only chords change: the number
 * of bars and sections stays the same.
 */
export function mirrorSoloChords<
  T extends { name: string; bars: SectionLike["bars"] },
>(sections: T[]): T[] {
  const specs = buildLeadSpecs(sections, 4);
  const map = soloMirrorMap(specs);
  if (map.size === 0) return sections;

  const flat: SectionLike["bars"] = sections.flatMap((s) => s.bars);
  let at = 0;
  return sections.map((section) => {
    const start = at;
    at += section.bars.length;
    if (!isSoloSection(section.name)) return section;
    return {
      ...section,
      bars: section.bars.map((bar, bi) => {
        const from = map.get(start + bi);
        const src = from === undefined ? undefined : flat[from];
        if (!src) return bar;
        return {
          ...bar,
          segments: src.segments.map((seg) => ({ ...seg, lyric: "" })),
        };
      }),
    };
  });
}

/** One entry per bar of the piece: its chords and whether it is head or solo. */
export function buildLeadSpecs(
  sections: SectionLike[],
  beatsPerBar: number,
): LeadBarSpec[] {
  const pulseUnits = beatsPerBar === 6 ? 2 : 4;
  const out: LeadBarSpec[] = [];
  let last = "";
  for (const section of sections) {
    const kind: LeadMode = isSoloSection(section.name) ? "solo" : "head";
    section.bars.forEach((bar, bi) => {
      const segs = bar.segments;
      const chords: { u: number; chord: string }[] = [];
      segs.forEach((seg, i) => {
        if (!seg.chord) return;
        const startBeat = Math.floor((i * beatsPerBar) / segs.length);
        chords.push({ u: startBeat * pulseUnits, chord: seg.chord });
      });
      if (chords.length === 0 && last) chords.push({ u: 0, chord: last });
      if (chords.length) last = chords[chords.length - 1].chord;
      out.push({
        index: out.length,
        section: section.name,
        barInSection: bi + 1,
        barsInSection: section.bars.length,
        kind,
        chords,
      });
    });
  }
  return out;
}

/* --------------------------------- prompts --------------------------------- */

const HEAD_HINTS = [
  "Open with a short motif of 3 to 4 notes and let it come back, varied, at the start of every phrase.",
  "Begin phrases with a pickup: a rest of an eighth, then a quick two-note lead-in to a long note.",
  "Make the first phrase climb in small steps and the answering phrase fall, in a different rhythm.",
  "Use one wide leap (a 4th or 5th) to reach the high point of the theme, then step back down.",
  "Let the theme breathe: a long held note in bars 2 and 4 of every phrase, followed by a rest.",
  "Use gentle syncopation: land a long note just after the beat now and then.",
  "Repeat the rhythm of the first bar in the third bar, with different pitches.",
  "End every phrase on a different chord note (0, 2 or 4) so the tune never feels stuck.",
  "Keep the theme narrow and singable (a range of about a 6th) and let the bridge open up to the octave.",
  "Use a rising sequence: the same small shape repeated a step higher on the next chord.",
];

const SOLO_HINTS = [
  "Start with a long note and a short question, answer it in the next bar, and build from there.",
  "Use a repeated lick that moves up a step each time (a sequence), then break the pattern with a long note.",
  "Alternate a burst of sixteenth notes with a long held note, so the solo breathes.",
  "Quote the first notes of the theme in the first bar of the solo, then take off.",
  "Use call and response: a two-bar phrase, a short rest, then its answer a step higher or lower.",
  "Include one fast ascending run over two beats that leads into a held high note.",
  "Begin several phrases with a small rest, as if playing slightly behind the beat.",
  "Use wide intervals (a 5th or a 6th) for drama, followed by stepwise motion.",
  "Stay low in the first half and climb to the highest note in the last two bars before the final long note.",
  "Repeat one favourite lick three times with small changes, like a real player returning to a phrase.",
];

export function pickLeadHints(mode: LeadMode, count = 2): string[] {
  const pool = [...(mode === "head" ? HEAD_HINTS : SOLO_HINTS)];
  const picked: string[] = [];
  while (picked.length < count && pool.length) {
    const i = Math.floor(Math.random() * pool.length);
    picked.push(pool.splice(i, 1)[0]);
  }
  return picked;
}

const IDIOM: Record<LeadInstrumentKey, Record<LeadMode, string>> = {
  leadGuitar: {
    head: "Think of a singing electric-guitar theme: a few long, sustained notes (the guitarist bends into them and lets them ring) answered by short licks. Simple and memorable beats busy.",
    solo: "Play like a great guitarist: build from a simple motif, lean on the pentatonic notes of the scale, hold a few long 'singing' notes, then play fast runs of sixteenth notes, repeat a lick a step higher, and reach the top register at the climax.",
  },
  sax: {
    head: "Think of a smooth, breathy sax theme: long notes that swell, smooth stepwise lines, a few leaps for colour and plenty of room to breathe between phrases.",
    solo: "Play like a great sax soloist: relaxed, lyrical phrases that follow the chords (chord notes on the strong beats), quick scale runs and arpeggios as decoration, held notes, short rests like a breath, and a build to a high point late in the solo.",
  },
};

const ENERGY = {
  only: "Build over the whole solo: sparse and melodic at first, busier and higher towards the end.",
  first:
    "The FIRST solo: start sparse and melodic with plenty of space, and climb gently.",
  middle:
    "A MIDDLE solo: busier than the one before it, with faster runs and a higher peak.",
  last: "The LAST solo: the most intense. Fast runs, the highest note of the whole piece near the end, and a long held chord note to finish.",
};

export interface LeadPromptInput {
  mode: LeadMode;
  title: string;
  key: string;
  tempo: number;
  beatsPerBar: 3 | 4 | 6;
  mood: string;
  genre: string;
  /** One-line style note (from the style prompt), if any. */
  styleNote?: string;
  lead: LeadInstrumentKey;
  specs: LeadBarSpec[];
  /** Bars the model must write in this call. */
  wanted: number[];
  /** Bars already accepted (shown so the piece stays consistent). */
  done: Map<number, StoredBar>;
  hints: string[];
  /** Solo only: the first bars of the finished head, so the solo can quote it. */
  motif?: StoredBar[];
  /**
   * Solo only: for each solo bar, the head melody that is written over the same
   * chords (the solo plays a second pass over the whole song form).
   */
  mirror?: Map<number, StoredBar>;
  /** Solo only: solo bar -> the head bar it sits over (see soloMirrorMap). */
  mirrorOf?: Map<number, number>;
}

function formatNotes(bar: StoredBar): string {
  return JSON.stringify(bar.map((n) => [n.d, n.deg ?? null]));
}

export function buildLeadPrompt(input: LeadPromptInput): {
  system: string;
  user: string;
} {
  const key = parseKeyLite(input.key);
  const U = unitsPerBar(input.beatsPerBar);
  const meter = timeSignatureLabel(input.beatsPerBar);
  const lead = leadInstrumentLabel(input.lead).toLowerCase();
  const head = input.mode === "head";

  const strongBeats =
    input.beatsPerBar === 4
      ? "units 0 and 8 are the strong beats (beats 1 and 3); units 4 and 12 are the secondary beats"
      : input.beatsPerBar === 3
        ? "unit 0 is the strong beat (beat 1); units 4 and 8 are weaker beats"
        : "units 0 and 6 are the two main pulses (ONE-two-three FOUR-five-six); the eighths in between are weaker";

  const scaleLine = key.names
    .map((n, i) => `${i}=${n}`)
    .concat(`7=${key.names[0]} (octave up)`)
    .join("  ");

  const tempoFeel =
    input.tempo <= 76
      ? "This is a SLOW piece: let the notes stretch out, with long notes and generous rests."
      : input.tempo >= 140
        ? "This is a FAST piece: phrases are compact and punchy, but a short stop at the end of each phrase is still essential."
        : "";

  const harmony = head
    ? `6. HARMONY. Over each chord, every note that is long (a quarter or longer), lands on a beat, or is the LAST note of the bar must be one of that chord's "chord notes". Any other scale note may only be a QUICK passing note (an eighth or shorter) that is reached by step and left by step. Never leap onto a non-chord note.`
    : `6. HARMONY. Over each chord, notes that land on a strong beat, notes that are held (a dotted quarter or longer) and the last note of each phrase should be "chord notes" of the chord that is sounding. Between those you are free: passing notes, scale runs and pentatonic licks are what a solo is made of. When the chord changes, the first note after the change should belong to the new chord.`;

  const recipe = head
    ? `HOW TO WRITE THE HEAD (the written theme):
1. Write in 4-bar phrases (each line says "bar 3 of 8"). Bars 1-2 state an idea, bars 3-4 answer it, and bar 4 lands on a long chord note and then rests.
2. A good theme grows from ONE short motif (3 to 5 notes) that comes back changed: on another chord, a step higher, with a different ending. Repeat on purpose. Sections with the same name share the same tune.
3. Leave air. Put rests of an eighth to a beat between ideas; never fill every bar edge to edge.
4. Vary the rhythm: mix eighths, quarters, dotted notes and held notes. Never write more than three equal notes in a row, and give every bar of three or more notes at least one clearly longer note.
5. Shape the contour: each phrase has one high point; the answering phrase may reach higher. The Bridge contrasts (higher and calmer or busier). End the last bar of the piece on 0 (or 7) as a long note.
6. The Intro is sparse (enter late, or play a quiet fragment of the theme). The Outro slows the theme down and ends on a long tonic.`
    : `HOW TO IMPROVISE THE SOLO:
0. The solo is a SECOND PASS OVER THE WHOLE SONG FORM: the chords of each solo bar are the chords of the head, bar for bar. For many bars the list shows "head melody here", the theme that was played over the very same chords. Let the theme shine through: in the first four bars of the solo, play an embellished version of it (same shape and landing notes, with added passing notes, a pickup, a fill or a changed rhythm), then take off from it and build. Do not simply copy it, and do not forget it either.
1. Tell a story in phrases of one or two bars with real rests between them, like breaths. Never play a stream of notes edge to edge for more than two bars in a row.
2. Start from a simple motif and develop it: repeat it, move it up a step, stretch it, or answer it with its mirror image.
3. Mix note values: bursts of sixteenth notes, eighth-note lines and long held notes (the "singing" notes). A held note is followed by a burst or a rest.
4. Land on a chord note when the chord changes and at the end of each phrase.
5. Build the intensity over each solo (see the energy note of each solo section). The last bar of a solo holds a long chord note (a half note or longer).
6. Sound like a person, not a scale exercise: leaps for drama, repeated notes for emphasis, one or two licks you return to.`;

  const genreNote = instrumentalGenreNotes(input.genre);

  const system = `You are a world-class ${lead} player and composer. You are given the chord chart of an instrumental piece, one bar at a time. ${
    head
      ? `Compose the HEAD: the main melody that the ${lead} plays over the chords. It must sound like a real, memorable melody played by a real musician, not a scale exercise.`
      : `IMPROVISE the SOLO that the ${lead} plays over the chords of the solo sections. It must sound like a real player taking a solo, not a scale exercise.`
  }

Reply with ONE JSON object and nothing else: no markdown, no code fences, no commentary.

JSON shape:
{ "bars": [ { "i": 12, "notes": [[4, 4], [2, 3], [2, null], [8, 2]] }, { "i": 13, "notes": [[2, 2], [2, 3], [4, 4], [8, 7]] } ] }

"i" is the bar number exactly as written in the list (#12, #13 ...). Each note is [length, degree].

HARD RULES (a bar that breaks any of these is thrown away):
1. LENGTH is counted in sixteenth notes and must be one of 1, 2, 3, 4, 6, 8, 12, 16 (2 = an eighth note, 4 = a quarter, 3 = a dotted eighth, 6 = a dotted quarter, 8 = a half note, 12 = a dotted half, 16 = a whole note).
2. The lengths in one bar must add up to EXACTLY ${U}. This piece is in ${meter}: ${strongBeats}.
3. DEGREE is a whole number: a position in the key's own scale. ${scaleLine}. 0 is the tonic, 7 is the tonic an octave higher, -1 is the scale note just below the tonic. Allowed range: ${LEAD_MIN_DEG} to ${LEAD_MAX_DEG}; most notes should live between 0 and 9. Use null for a rest.
4. Every [length, degree] is one note. A rest is [length, null]. Rests are part of the music, not decoration.
5. Write ONLY the bars asked for. Do not add bars.
${harmony}
7. RHYTHM. Use length 3 only as a dotted eighth followed by a 1 (3 then 1), and length 6 only followed by a 2 (6 then 2); never two dotted values side by side.

${IDIOM[input.lead][input.mode]}

${recipe}
${genreNote ? `\nGENRE: ${genreNote}\n` : ""}${tempoFeel ? `\n${tempoFeel}\n` : ""}
Over each chord the list shows its "chord notes" as scale degrees (0-6 are the notes of the scale; 7 is the octave of 0). Degree 8 is the same note as 1 an octave up, 9 as 2, 10 as 3, 11 as 4, and -1 is the same note as 6 an octave down, -2 as 5, -3 as 4. Use that to find the chord notes in the upper or lower octave.`;

  const wantedSet = new Set(input.wanted);
  const listed: string[] = [];
  const soloNames: string[] = [];
  for (const s of input.specs)
    if (s.kind === "solo" && !soloNames.includes(s.section))
      soloNames.push(s.section);

  const energyOf = (name: string): string => {
    const k = soloNames.indexOf(name);
    if (soloNames.length <= 1) return ENERGY.only;
    if (k === 0) return ENERGY.first;
    if (k === soloNames.length - 1) return ENERGY.last;
    return ENERGY.middle;
  };

  let currentSection = "";
  for (const spec of input.specs) {
    if (spec.kind !== input.mode) continue; // head: skip solos; solo: skip heads
    if (spec.section !== currentSection) {
      currentSection = spec.section;
      listed.push(
        `\n== ${currentSection}${head ? "" : `  (energy: ${energyOf(currentSection)})`} ==`,
      );
    }
    const chords = spec.chords
      .map(
        (c) => `${c.chord}@${c.u} (chord notes: ${chordDegrees(c.chord, key)})`,
      )
      .join(", ");
    const line = `#${spec.index} [${spec.section}, bar ${spec.barInSection} of ${spec.barsInSection}] chords: ${chords || "same as before"}`;
    const done = input.done.get(spec.index);
    const srcIndex = input.mirrorOf?.get(spec.index);
    const theme =
      !head && srcIndex !== undefined ? input.mirror?.get(srcIndex) : undefined;
    const themeLine =
      theme && theme.some((n) => n.deg !== undefined)
        ? `\n         head melody here: ${formatNotes(theme)}`
        : "";
    if (wantedSet.has(spec.index)) listed.push(`WRITE  ${line}${themeLine}`);
    else if (done)
      listed.push(`done   ${line}\n         notes: ${formatNotes(done)}`);
    else listed.push(`skip   ${line}`);
  }

  const wantedList = [...wantedSet].sort((a, b) => a - b);
  const header = [
    `Piece: "${input.title}"`,
    `Key: ${key.name} (${key.minor ? "natural minor" : "major"}) | Tempo: ${input.tempo} BPM${input.beatsPerBar === 6 ? " (dotted-quarter beats)" : ""} | Time: ${meter} (${U} sixteenths per bar)`,
    `Mood: ${input.mood} | Genre: ${input.genre} | Instrument: ${lead}`,
    ...(input.styleNote ? [`Style: ${input.styleNote}`] : []),
    ...(input.motif?.length
      ? [
          `Theme (the first bars of the head, so you can quote it): ${input.motif
            .map((b) => formatNotes(b))
            .join(" ")}`,
        ]
      : []),
    `Creative direction for this version: ${input.hints.join(" ")}`,
  ];

  const user = `${header.join("\n")}

Lines marked WRITE need notes from you. Lines marked "done" are already written (their notes are shown: keep the new bars consistent with them). Lines marked "skip" are only context.
${listed.join("\n")}

${head ? "Compose the head now." : "Improvise the solo now."} Return notes for exactly these bars: ${wantedList.map((n) => `#${n}`).join(", ")}.`;

  return { system, user };
}

/* --------------------------------- parsing --------------------------------- */

function extractJson(raw: string): unknown {
  // Reasoning models sometimes put <think>…</think> in the content.
  const cleaned = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/```(?:json)?/gi, "")
    .trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end <= start)
    throw new Error("The model did not return JSON");
  return JSON.parse(cleaned.slice(start, end + 1));
}

function asRecord(x: unknown): Record<string, unknown> {
  return x && typeof x === "object" ? (x as Record<string, unknown>) : {};
}

/**
 * Cuts a bar to exactly `U` sixteenths: notes that run past the barline are
 * shortened (the largest valid piece keeps the pitch, the rest turns into
 * rests) and a bar that comes up short is filled with rests.
 */
function fitToBar(notes: StoredBar, U: number): StoredBar {
  const out: StoredBar = [];
  let acc = 0;
  for (const n of notes) {
    if (acc >= U) break;
    const room = U - acc;
    if (n.d <= room) {
      out.push(n);
      acc += n.d;
      continue;
    }
    restPieces(room).forEach((d, k) =>
      out.push(k === 0 && n.deg !== undefined ? { d, deg: n.deg } : { d }),
    );
    acc = U;
  }
  if (acc < U) for (const d of restPieces(U - acc)) out.push({ d });
  return out;
}

/**
 * Turns one raw bar from the model into a clean stored bar, or null when it
 * can't be trusted. A head bar may be all rests; a solo bar may not.
 */
export function validateLeadBar(
  rawNotes: unknown,
  U: number,
  allowSilent: boolean,
): StoredBar | null {
  if (!Array.isArray(rawNotes) || rawNotes.length === 0 || rawNotes.length > 24)
    return null;

  const notes: StoredBar = [];
  for (const item of rawNotes) {
    let d: unknown;
    let deg: unknown;
    if (Array.isArray(item)) {
      d = item[0];
      deg = item[1];
    } else {
      const r = asRecord(item);
      d = r.d ?? r.length ?? r.len;
      deg = r.deg ?? r.degree ?? r.p ?? r.pitch;
    }
    const dur = Number(d);
    if (!Number.isFinite(dur) || !NOTE_LENGTHS.includes(dur)) return null;
    if (deg === null || deg === undefined || deg === "rest") {
      notes.push({ d: dur });
      continue;
    }
    const pitch = Math.round(Number(deg));
    if (!Number.isFinite(pitch)) return null;
    notes.push({
      d: dur,
      deg: Math.min(LEAD_MAX_DEG, Math.max(LEAD_MIN_DEG, pitch)),
    });
  }

  const fitted = fitToBar(notes, U);
  const pitched = fitted.filter((n) => n.deg !== undefined).length;
  if (pitched === 0 && !allowSilent) return null;
  return fitted;
}

/* --------------------------------- repair ---------------------------------- */

/**
 * Tidies a bar so it sounds right (length and note count never change):
 *   head  a note that is long, on a beat or the last of the bar becomes a note
 *         of the chord that is sounding (nearest one); other non-chord notes
 *         survive only as quick passing notes moved by step
 *   solo  only held notes and the end of a phrase are moved onto the chord;
 *         everything between is free (passing notes, runs, pentatonic licks)
 * In both, a huge leap is pulled an octave closer and the pitch is kept in range.
 *
 * @param prevDeg last pitched degree before this bar (null at the start)
 */
export function repairLeadBar(
  bar: StoredBar,
  chords: { u: number; chord: string }[],
  key: string,
  beatsPerBar: number,
  prevDeg: number | null,
  mode: LeadMode,
): StoredBar {
  if (!bar.length) return bar;
  const k = parseKeyLite(key);
  const beat = beatsPerBar === 6 ? 6 : 4;

  const chordPcsAt = (u: number): number[] | null => {
    let c: string | undefined;
    for (const x of chords) if (x.u <= u) c = x.chord;
    c = c ?? chords[0]?.chord;
    return c ? chordPcs(c) : null;
  };
  const isChordDeg = (deg: number, pcs: number[]) =>
    pcs.includes(k.pcs[mod7(deg)]);

  const starts: number[] = [];
  let t = 0;
  for (const n of bar) {
    starts.push(t);
    t += n.d;
  }
  const sungIdx: number[] = [];
  bar.forEach((n, i) => {
    if (n.deg !== undefined) sungIdx.push(i);
  });
  const degs: (number | undefined)[] = bar.map((n) => n.deg);
  const maxLeap = mode === "head" ? 6 : 9;

  let prev = prevDeg;
  sungIdx.forEach((i, si) => {
    let d = degs[i] as number;
    const pcs = chordPcsAt(starts[i]);
    const nextI = sungIdx[si + 1];
    const next = nextI === undefined ? null : (degs[nextI] as number);

    if (pcs && !isChordDeg(d, pcs)) {
      const isLast = si === sungIdx.length - 1;
      const must =
        mode === "head"
          ? bar[i].d >= 4 || starts[i] % beat === 0 || isLast
          : bar[i].d >= 6 || (isLast && bar[i].d >= 4);
      const stepwise =
        prev !== null &&
        next !== null &&
        Math.abs(d - prev) <= 1 &&
        Math.abs(d - next) <= 1;
      if (must || (mode === "head" && !stepwise)) {
        let best = d;
        let bestCost = Infinity;
        for (let c = LEAD_MIN_DEG; c <= LEAD_MAX_DEG; c++) {
          if (!isChordDeg(c, pcs)) continue;
          let cost = Math.abs(c - d);
          if (prev !== null) {
            cost += 0.3 * Math.abs(c - prev);
            if (c === prev) cost += 0.8;
          }
          if (next !== null && c === next) cost += 0.8;
          if (cost < bestCost - 1e-9) {
            bestCost = cost;
            best = c;
          }
        }
        d = best;
      }
    }

    // pull a huge leap an octave closer (same note name, so same harmony)
    if (prev !== null && Math.abs(d - prev) > maxLeap) {
      const alt = d > prev ? d - 7 : d + 7;
      if (
        alt >= LEAD_MIN_DEG &&
        alt <= LEAD_MAX_DEG &&
        Math.abs(alt - prev) < Math.abs(d - prev)
      )
        d = alt;
    }
    d = Math.min(LEAD_MAX_DEG, Math.max(LEAD_MIN_DEG, d));
    degs[i] = d;
    prev = d;
  });

  return bar.map((n, i) =>
    n.deg === undefined ? { d: n.d } : { d: n.d, deg: degs[i] as number },
  );
}

/**
 * Reads the model's reply and returns every bar that passed the checks (and was
 * tidied by repairLeadBar). Only bars in `wanted` are looked at.
 */
export function parseLeadJson(
  raw: string,
  specs: LeadBarSpec[],
  wanted: number[],
  beatsPerBar: number,
  key: string,
  mode: LeadMode,
  /** Last pitched degree of the bar before each wanted bar, when already known. */
  done: Map<number, StoredBar> = new Map(),
): Map<number, StoredBar> {
  const obj = asRecord(extractJson(raw));
  const list = Array.isArray(obj.bars) ? obj.bars : [];
  const U = unitsPerBar(beatsPerBar);
  const want = new Set(wanted);
  const out = new Map<number, StoredBar>();

  const lastDegOf = (bar: StoredBar | undefined): number | null => {
    if (!bar) return null;
    for (let i = bar.length - 1; i >= 0; i--) {
      const d = bar[i].deg;
      if (d !== undefined) return d;
    }
    return null;
  };

  // Process in song order so every bar can lean on the one before it.
  const parsed = new Map<number, unknown>();
  for (const b of list) {
    const r = asRecord(b);
    const index = Number(r.i ?? r.bar ?? r.index);
    if (!Number.isInteger(index) || !want.has(index) || parsed.has(index))
      continue;
    parsed.set(index, r.notes ?? r.n);
  }
  for (const index of [...parsed.keys()].sort((a, b) => a - b)) {
    const spec = specs[index];
    if (!spec) continue;
    const bar = validateLeadBar(parsed.get(index), U, mode === "head");
    if (!bar) continue;
    const before = out.get(index - 1) ?? done.get(index - 1);
    const prevSpec = specs[index - 1];
    const prevDeg =
      prevSpec && prevSpec.section === spec.section ? lastDegOf(before) : null;
    out.set(
      index,
      repairLeadBar(bar, spec.chords, key, beatsPerBar, prevDeg, mode),
    );
  }
  return out;
}
