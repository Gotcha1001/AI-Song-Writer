// lib/soundtrackProgressions.ts
// The HARMONY of the soundtrack generator, pure: no audio, no browser APIs.
//
// The rule that makes every chord belong to its mode: a chord is never typed in as
// "semitones from the tonic + major or minor". It is BUILT FROM THE SCALE, by stacking
// notes of that very scale in thirds (degree 1, 3, 5 and so on). So in A Phrygian
// (A B♭ C D E F G) the chord on the seventh degree is G B♭ D = G minor, never G major,
// because G major would need a B natural that the mode does not have. The same code that
// builds the chords also builds the melody's scale, so they can never disagree.
//
// A progression is a list of scale DEGREES (like roman numerals), so one progression works
// in every key and every mode that has those degrees, and the quality of each chord
// (minor, major, diminished ...) comes out of the mode by itself.
import { mod } from "@/lib/soundtrackMath";
import { KEY_NAMES, type ModeId } from "@/lib/soundtrackTypes";

/** Semitones above the tonic of the seven notes of every mode. */
export const MODE_SCALES: Record<ModeId, number[]> = {
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  major: [0, 2, 4, 5, 7, 9, 11],
  harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
};

/* ------------------------------------------------------------------------- */
/*                                 chord types                               */
/* ------------------------------------------------------------------------- */

export type ChordQuality =
  | "m"
  | "M"
  | "sus2"
  | "susb2"
  | "sus4"
  | "m7"
  | "madd9"
  | "Madd9"
  | "5"
  | "maj7"
  | "7"
  | "m7b5"
  | "mMaj7"
  | "dim"
  | "dim7"
  | "aug";

/** Chord shapes by their intervals above the root: how to name them. */
const CHORD_TYPES: Record<string, { quality: ChordQuality; suffix: string }> = {
  "0,4,7": { quality: "M", suffix: "" },
  "0,3,7": { quality: "m", suffix: "m" },
  "0,3,6": { quality: "dim", suffix: "dim" },
  "0,4,8": { quality: "aug", suffix: "aug" },
  "0,2,7": { quality: "sus2", suffix: "sus2" },
  "0,1,7": { quality: "susb2", suffix: "sus♭2" },
  "0,5,7": { quality: "sus4", suffix: "sus4" },
  "0,7": { quality: "5", suffix: "5" },
  "0,4,7,11": { quality: "maj7", suffix: "maj7" },
  "0,3,7,10": { quality: "m7", suffix: "m7" },
  "0,4,7,10": { quality: "7", suffix: "7" },
  "0,3,6,10": { quality: "m7b5", suffix: "m7♭5" },
  "0,3,7,11": { quality: "mMaj7", suffix: "m(maj7)" },
  "0,3,6,9": { quality: "dim7", suffix: "dim7" },
  "0,2,4,7": { quality: "Madd9", suffix: "add9" },
  "0,2,3,7": { quality: "madd9", suffix: "m(add9)" },
};

/** The written suffix of a quality: "m", "sus2", "maj7" ... */
export function suffixOfQuality(q: ChordQuality): string {
  for (const t of Object.values(CHORD_TYPES))
    if (t.quality === q) return t.suffix;
  return "";
}

/** How a chord is coloured on top of its plain triad. */
export type Ext = "add9" | "sus2" | "sus4" | "7" | "5";

export interface DerivedChord {
  rootPc: number;
  /** Pitch classes, root first, then stacked upwards. */
  pcs: number[];
  quality: ChordQuality;
  suffix: string;
  /** The scale degree (0-6) it was built on. */
  degree: number;
}

/**
 * Build the chord on a scale degree out of the notes of the scale itself.
 * A colour that the mode cannot give honestly (an add9 that would be a flat ninth, a
 * sus4 on a raised fourth) quietly stays a plain triad instead of leaving the mode.
 */
export function deriveChord(
  tonicPc: number,
  scale: number[],
  degree: number,
  ext?: Ext,
): DerivedChord {
  const at = (k: number) => {
    const i = degree + k;
    return scale[i % 7] + 12 * Math.floor(i / 7);
  };
  const root = at(0);
  const up = (k: number) => at(k) - root;
  const third = up(2);
  const fifth = up(4);
  const second = up(1);
  const fourth = up(3);
  let ivs = [0, third, fifth];
  switch (ext) {
    case "7":
      ivs = [0, third, fifth, up(6)];
      break;
    case "add9":
      if (second === 2 && fifth === 7) ivs = [0, third, fifth, second];
      break;
    case "sus2":
      if (second === 2 || second === 1) ivs = [0, second, fifth];
      break;
    case "sus4":
      if (fourth === 5) ivs = [0, fourth, fifth];
      else if (second === 2) ivs = [0, second, fifth];
      break;
    case "5":
      ivs = [0, fifth];
      break;
  }
  const key = [...new Set(ivs.map((x) => mod(x, 12)))]
    .sort((a, b) => a - b)
    .join(",");
  const type =
    CHORD_TYPES[key] ??
    (third === 3 ? CHORD_TYPES["0,3,7"] : CHORD_TYPES["0,4,7"]);
  const rootPc = mod(tonicPc + root, 12);
  return {
    rootPc,
    pcs: ivs.map((x) => mod(tonicPc + root + x, 12)),
    quality: type.quality,
    suffix: type.suffix,
    degree,
  };
}

/* ------------------------------------------------------------------------- */
/*                           spelling and roman numerals                     */
/* ------------------------------------------------------------------------- */

const LETTERS = ["C", "D", "E", "F", "G", "A", "B"];
const NATURAL_PC = [0, 2, 4, 5, 7, 9, 11];

/**
 * Names for the twelve pitch classes, spelled the way the MODE spells them: one letter
 * per scale degree, so A Lydian reads A B C♯ D♯ E F♯ G♯ (never E♭ or A♭). Notes outside
 * the scale fall back to the plain key names.
 */
export function spellNotes(tonicPc: number, scale: number[]): string[] {
  const names: string[] = KEY_NAMES.map((n) => n as string);
  const tonicLetter = Math.max(
    0,
    LETTERS.indexOf(KEY_NAMES[mod(tonicPc, 12)][0]),
  );
  scale.forEach((semi, i) => {
    const li = (tonicLetter + i) % 7;
    const pc = mod(tonicPc + semi, 12);
    const diff = mod(pc - NATURAL_PC[li] + 6, 12) - 6;
    if (diff === 0) names[pc] = LETTERS[li];
    else if (diff === 1) names[pc] = `${LETTERS[li]}♯`;
    else if (diff === -1) names[pc] = `${LETTERS[li]}♭`;
  });
  return names;
}

const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII"];
const MAJOR_SCALE = [0, 2, 4, 5, 7, 9, 11];

/** "i", "♭VI", "♭vii", "v°" ...: the chord's place in the mode, as a roman numeral. */
export function romanOf(scale: number[], chord: DerivedChord): string {
  const d = chord.degree;
  const acc = scale[d] - MAJOR_SCALE[d];
  const minorish =
    chord.quality === "m" ||
    chord.quality === "m7" ||
    chord.quality === "madd9" ||
    chord.quality === "mMaj7" ||
    chord.quality === "dim" ||
    chord.quality === "dim7" ||
    chord.quality === "m7b5";
  let r = (acc < 0 ? "♭" : acc > 0 ? "♯" : "") + ROMAN[d];
  if (minorish) r = r.replace(ROMAN[d], ROMAN[d].toLowerCase());
  if (chord.quality === "dim" || chord.quality === "dim7") r += "°";
  if (chord.quality === "aug") r += "+";
  const tail: Partial<Record<ChordQuality, string>> = {
    maj7: "maj7",
    m7: "7",
    "7": "7",
    m7b5: "ø7",
    mMaj7: "(maj7)",
    madd9: "(add9)",
    Madd9: "(add9)",
    sus2: "sus2",
    susb2: "sus♭2",
    sus4: "sus4",
    "5": "5",
  };
  return r + (tail[chord.quality] ?? "");
}

/* ------------------------------------------------------------------------- */
/*                         the library of progressions                       */
/* ------------------------------------------------------------------------- */

export interface ProgStep {
  /** Scale degree, 0 = the tonic ... 6 = the seventh. */
  d: number;
  ext?: Ext;
}

export interface ProgressionDef {
  id: string;
  mode: ModeId;
  label: string;
  /** What it feels like, one short line. */
  feel: string;
  /** Always four steps: the theme repeats once per step. */
  steps: ProgStep[];
  /**
   * A held home note under all the chords. The harmony drifts and shifts on top while the
   * bass never moves: a sparse, hovering sound.
   */
  pedal: boolean;
}

export const AUTO_PROGRESSION = "auto";

/** "0 5 2:add9 6:sus2" -> steps. */
function steps(spec: string): ProgStep[] {
  return spec.split(/\s+/).map((tok) => {
    const [d, ext] = tok.split(":");
    return { d: Number(d), ext: ext as Ext | undefined };
  });
}
function prog(
  mode: ModeId,
  key: string,
  label: string,
  feel: string,
  spec: string,
  pedal = false,
): ProgressionDef {
  return { id: `${mode}-${key}`, mode, label, feel, steps: steps(spec), pedal };
}

const GHOSTS =
  "Sparse chords hovering over one held home note, in the spirit of Nine Inch Nails' Ghosts I-IV";

export const PROGRESSIONS: ReadonlyArray<ProgressionDef> = [
  /* ---- minor ---- */
  prog(
    "minor",
    "epic",
    "Epic rise",
    "The big heroic film-score climb",
    "0 5 2 6",
  ),
  prog(
    "minor",
    "march",
    "Dark march",
    "Grim and steady, like something approaching",
    "0 6 5 6",
  ),
  prog("minor", "heartbreak", "Heartbreak", "Sad, human, aching", "0 3 5 6"),
  prog("minor", "dread", "Slow dread", "Weight that keeps sinking", "0 5 3 4"),
  prog(
    "minor",
    "float",
    "Floating",
    "Open and unresolved, full of air",
    "0:add9 2:add9 5 6:sus2",
  ),
  prog(
    "minor",
    "ghosts",
    "Ghostly drift",
    GHOSTS,
    "0:add9 6:sus2 5:7 6:sus2",
    true,
  ),

  /* ---- dorian ---- */
  prog(
    "dorian",
    "hope",
    "Glimmer of hope",
    "Minor, with the light coming in",
    "0 3 0 6",
  ),
  prog("dorian", "glow", "Warm glow", "Rich and a little jazzy", "0:7 3 2 6"),
  prog("dorian", "drift", "Night drive", "Cool and rolling", "0 6 3 0"),
  prog("dorian", "lift", "Lift", "A slow upward turn", "0 2 3 0"),
  prog(
    "dorian",
    "ghosts",
    "Ghostly drift",
    GHOSTS,
    "0:add9 3:add9 0:sus2 6:sus2",
    true,
  ),

  /* ---- phrygian ---- */
  prog(
    "phrygian",
    "drag",
    "Phrygian drag",
    "Heavy, one step above the floor, then back",
    "0 1 0 6",
  ),
  prog("phrygian", "spanish", "Dark dance", "Tense and ritual", "0 1 2 1"),
  prog(
    "phrygian",
    "fall",
    "The fall",
    "A sinking line that lands back home",
    "0 5 1 0",
  ),
  prog("phrygian", "void", "Into the void", "Cold and alien", "0 1 3 6"),
  prog("phrygian", "ghosts", "Ghostly drift", GHOSTS, "0:sus2 1:7 0 2:7", true),

  /* ---- harmonic minor ---- */
  prog(
    "harmonicMinor",
    "ominous",
    "Ominous",
    "A threat, then the dominant, then home",
    "0 5 4 0",
  ),
  prog(
    "harmonicMinor",
    "andalusian",
    "Andalusian",
    "The falling line of flamenco and film noir",
    "0 3 5 4",
  ),
  prog(
    "harmonicMinor",
    "villain",
    "Villain",
    "Dramatic and cornered",
    "0 3 4 0",
  ),
  prog(
    "harmonicMinor",
    "doom",
    "Doom",
    "A heavy descent that cannot rest",
    "0 5 3 4",
  ),
  prog(
    "harmonicMinor",
    "ghosts",
    "Ghostly drift",
    GHOSTS,
    "0:7 5:7 3:sus4 4:sus4",
    true,
  ),

  /* ---- lydian ---- */
  prog(
    "lydian",
    "wonder",
    "Wonder",
    "The bright raised-fourth lift of space and awe",
    "0 1 0 4",
  ),
  prog("lydian", "awe", "Awe", "Vast and rising", "0 1 5 4"),
  prog("lydian", "glow", "Glow", "Slow light spreading", "0:add9 4 2 1"),
  prog(
    "lydian",
    "space",
    "Open space",
    "Suspended and weightless",
    "0:7 1 0:7 4:sus2",
  ),
  prog(
    "lydian",
    "ghosts",
    "Ghostly drift",
    GHOSTS,
    "0:add9 1 0:7 4:sus2",
    true,
  ),

  /* ---- major ---- */
  prog(
    "major",
    "warm",
    "Warm and open",
    "The familiar, uplifting turn",
    "0 4 5 3",
  ),
  prog(
    "major",
    "hopeful",
    "Hopeful",
    "Rising, with a question left open",
    "0 3 5 4",
  ),
  prog(
    "major",
    "lift",
    "Cinematic lift",
    "Starts in the shadow, ends in the light",
    "5 3 0 4",
  ),
  prog("major", "gentle", "Gentle", "Soft steps up the scale", "0 2 3 4"),
  prog(
    "major",
    "ghosts",
    "Ghostly drift",
    GHOSTS,
    "0:add9 3:7 5:add9 4:sus4",
    true,
  ),
];

export function progressionsForMode(mode: ModeId): ProgressionDef[] {
  return PROGRESSIONS.filter((p) => p.mode === mode);
}

export function progressionById(id: string): ProgressionDef | undefined {
  return PROGRESSIONS.find((p) => p.id === id);
}

export interface ProgressionPreview {
  /** "i - ♭VI - ♭III - ♭VII" */
  roman: string;
  /** "Am - F - C - G" in the chosen key, spelled by the mode */
  chords: string;
}

/** What a progression looks like in a given key and mode, for the picker. */
export function previewProgression(
  def: ProgressionDef,
  tonicPc: number,
  mode: ModeId,
): ProgressionPreview {
  const scale = MODE_SCALES[mode];
  const names = spellNotes(tonicPc, scale);
  const built = def.steps.map((st) =>
    deriveChord(tonicPc, scale, st.d, st.ext),
  );
  return {
    roman: built.map((c) => romanOf(scale, c)).join(" – "),
    chords: built.map((c) => `${names[c.rootPc]}${c.suffix}`).join(" – "),
  };
}

/** The seven notes of a mode in a key, in scale order: ["A", "B♭", "C", ...]. */
export function scaleNotes(tonicPc: number, mode: ModeId): string[] {
  const scale = MODE_SCALES[mode];
  const names = spellNotes(tonicPc, scale);
  return scale.map((semi) => names[mod(tonicPc + semi, 12)]);
}

/** The chord on each of the seven degrees of a mode: everything the mode can honestly play. */
export function modePalette(
  tonicPc: number,
  mode: ModeId,
): Array<{ roman: string; name: string }> {
  const scale = MODE_SCALES[mode];
  const names = spellNotes(tonicPc, scale);
  return scale.map((_, d) => {
    const c = deriveChord(tonicPc, scale, d);
    return { roman: romanOf(scale, c), name: `${names[c.rootPc]}${c.suffix}` };
  });
}
