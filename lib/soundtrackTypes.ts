// lib/soundtrackTypes.ts
// Everything the Soundtrack page and the audio engine agree on: the settings, the
// list of layers, the presets and a validator for settings loaded from storage.
// Same settings + same seed = the same file, every time.
import { clamp } from "@/lib/soundtrackMath";

export const LAYER_IDS = [
  "pads",
  "drone",
  "subs",
  "bassline",
  "pulse",
  "motif",
  "bells",
  "choir",
  "ether",
  "shimmer",
  "tides",
  "braams",
  "impacts",
  "risers",
  "scrapes",
  "machinery",
  "movers",
  "whispers",
  "voices",
  "guitarScreech",
  "guitarMelody",
  "guitarRiff",
  "guitarDrive",
  "air",
] as const;
export type LayerId = (typeof LAYER_IDS)[number];

export const LAYERS: ReadonlyArray<{
  id: LayerId;
  label: string;
  blurb: string;
}> = [
  {
    id: "pads",
    label: "Strings & pads",
    blurb: "Huge detuned swells that breathe with the chords",
  },
  {
    id: "drone",
    label: "Sub drone",
    blurb: "A low pedal tone and a bass that follows the chords",
  },
  {
    id: "subs",
    label: "Pulsing subs",
    blurb:
      "Sub synths that throb in time, beating pairs, plus sub drops and inhales at the big moments",
  },
  {
    id: "bassline",
    label: "Bassline",
    blurb:
      "A played bass (off by default): notes that follow the chords and the arc, with its own style and tone, optionally locked to the drum kicks",
  },
  {
    id: "pulse",
    label: "Pulse",
    blurb: "The driving ostinato: arpeggio, octaves, heartbeat or sequencer",
  },
  {
    id: "motif",
    label: "Theme",
    blurb: "A simple melody that returns and grows through the piece",
  },
  {
    id: "bells",
    label: "Glass & bells",
    blurb: "Sparse, high, ghostly plinks lost in the echo",
  },
  {
    id: "choir",
    label: "Ghost choir",
    blurb: "Wordless, breathy voices that bloom and fade: texture, not a tune",
  },
  {
    id: "ether",
    label: "Ether",
    blurb:
      "Shimmering glass clouds that drift and breathe, with no melody at all",
  },
  {
    id: "shimmer",
    label: "Shimmer",
    blurb: "A swarm of tiny sparkles that thickens and thins in the dark",
  },
  {
    id: "tides",
    label: "Tides",
    blurb:
      "Breathing wind-pipes tuned to the chords, slowly rising and falling",
  },
  {
    id: "braams",
    label: "Braams",
    blurb: "Giant brassy hits at the big moments",
  },
  {
    id: "impacts",
    label: "Drums & booms",
    blurb: "Taiko, sub booms and building drum rolls",
  },
  {
    id: "risers",
    label: "Risers",
    blurb: "Endlessly rising tension and reversed swells",
  },
  {
    id: "scrapes",
    label: "Metal scrapes",
    blurb: "Bowed, dragged and screeching metal",
  },
  {
    id: "machinery",
    label: "Machinery",
    blurb: "Hum, pistons, steam, clanks and distant sonar pings",
  },
  {
    id: "movers",
    label: "Moving sounds",
    blurb: "Fly-bys, orbiting drones and panning sweeps",
  },
  {
    id: "whispers",
    label: "Whispers",
    blurb: "Alien, breathy voices drifting in the dark",
  },
  {
    id: "voices",
    label: "Murmuring voices",
    blurb:
      "Half-heard talking in the dark: sometimes clear, with an echo, mostly whispered and vague, drowned in echo and delay and slightly distorted. A few clear whispers haunt the silence after the big build-up",
  },
  {
    id: "guitarScreech",
    label: "Screeching guitars",
    blurb:
      "Distorted, feedback-like guitar screeches that swirl from side to side, in the notes of the chosen key. Rare: a few in the whole piece",
  },
  {
    id: "guitarMelody",
    label: "Haunting guitar melody",
    blurb:
      "A slow, singing, lightly overdriven lead that plays the theme in some places only, with long notes and a deep echo",
  },
  {
    id: "guitarRiff",
    label: "Riff build-up",
    blurb:
      "A repeating riff in the chosen key that starts almost silent, gets louder and heavier every bar, explodes on a big peak and is then gone: the guitar stays silent afterwards. Only one or a few in the whole piece. With Horror on it rides the build-up: the vacuum sucks it out and it explodes on the hit",
  },
  {
    id: "guitarDrive",
    label: "Driving guitar",
    blurb:
      "A distorted rhythm guitar that is really there (off by default): palm-muted chugs and grungy power chords that get louder, wider and heavier with the arc, build into every peak and explode on it. Pick the style below, from grunge to chaos",
  },
  {
    id: "air",
    label: "Air & texture",
    blurb: "Wind, rumble, tape hiss and crackle",
  },
];

export type ModeId =
  | "minor"
  | "dorian"
  | "phrygian"
  | "lydian"
  | "major"
  | "harmonicMinor";

export const MODES: ReadonlyArray<{
  id: ModeId;
  label: string;
  blurb: string;
}> = [
  { id: "minor", label: "Minor", blurb: "Sad, epic, human" },
  { id: "dorian", label: "Dorian", blurb: "Minor with a glimmer of hope" },
  { id: "phrygian", label: "Phrygian", blurb: "Dark, tense, alien" },
  { id: "harmonicMinor", label: "Harmonic minor", blurb: "Dramatic, ominous" },
  { id: "lydian", label: "Lydian", blurb: "Wonder, space, awe" },
  { id: "major", label: "Major", blurb: "Warm and open" },
];

export type ArcId = "slowburn" | "elegy" | "unease" | "crescendo" | "spiral";

export const ARC_OPTIONS: ReadonlyArray<{
  id: ArcId;
  label: string;
  blurb: string;
}> = [
  {
    id: "slowburn",
    label: "Slow burn",
    blurb: "Builds patiently to one huge climax, then glows",
  },
  {
    id: "elegy",
    label: "Elegy",
    blurb: "Intimate and fragile: one soft swell, then gone",
  },
  {
    id: "unease",
    label: "Unease",
    blurb: "Dread, then a sudden alarm, then silence",
  },
  {
    id: "crescendo",
    label: "Crescendo",
    blurb: "One long rise to the peak, then it dissolves",
  },
  {
    id: "spiral",
    label: "Descent",
    blurb:
      "Wave after wave, each build-up bigger than the last, down into the dark",
  },
];

export type MotifVoice =
  | "piano"
  | "bell"
  | "synth"
  | "cello"
  | "musicbox"
  | "kalimba"
  | "flute"
  | "voice";
export const MOTIF_VOICES: ReadonlyArray<{
  id: MotifVoice;
  label: string;
  blurb: string;
}> = [
  { id: "piano", label: "Felt piano", blurb: "Soft, slightly out of tune" },
  { id: "bell", label: "Glass bell", blurb: "FM music box and glass" },
  { id: "synth", label: "Warm lead", blurb: "A slow, singing synth horn" },
  { id: "cello", label: "Solo cello", blurb: "Bowed, woody and mournful" },
  {
    id: "musicbox",
    label: "Music box",
    blurb: "Plucked metal tines, a little sour",
  },
  { id: "kalimba", label: "Kalimba", blurb: "Soft, woody thumb piano" },
  { id: "flute", label: "Breathy flute", blurb: "Airy, lonely and cold" },
  {
    id: "voice",
    label: "Ghost voice",
    blurb: "One wordless voice, oo into ah",
  },
];

/** What the Driving guitar layer plays. All of them follow the arc: soft and muted when it is quiet, open and huge at the climax. */
export type GuitarStyle = "grunge" | "driving" | "chaos";
export const GUITAR_STYLES: ReadonlyArray<{
  id: GuitarStyle;
  label: string;
  blurb: string;
}> = [
  {
    id: "grunge",
    label: "Grunge power chords",
    blurb:
      "Big, loose, open power chords with muted chugs between them, wider and louder towards the peaks",
  },
  {
    id: "driving",
    label: "Driving chug",
    blurb:
      "A tight, relentless palm-muted eighth-note drive that opens up on the accents, with a gallop at the loudest",
  },
  {
    id: "chaos",
    label: "Chaos",
    blurb:
      "The driving chug plus dissonant tremolo bursts, stabs and dive-bomb screeches that get denser the closer it gets to the climax",
  },
];

/** How the bassline moves. Every style grows with the arc: held notes when it is quiet, its full pattern at the peaks. */
export type BassStyle =
  | "root"
  | "pulse"
  | "octave"
  | "walk"
  | "gallop"
  | "syncopated"
  | "kicklock";
export const BASS_STYLES: ReadonlyArray<{
  id: BassStyle;
  label: string;
  blurb: string;
}> = [
  {
    id: "root",
    label: "Held roots",
    blurb: "Long, patient notes on the root of each chord",
  },
  {
    id: "pulse",
    label: "Eighth pulse",
    blurb: "A steady driving eighth-note throb",
  },
  {
    id: "octave",
    label: "Octave bounce",
    blurb: "Root and octave jumping, like a sequencer",
  },
  {
    id: "walk",
    label: "Walking",
    blurb: "Quarter notes through the chord that lead into the next one",
  },
  {
    id: "gallop",
    label: "Gallop",
    blurb: "Eighth and two sixteenths, relentless and martial",
  },
  {
    id: "syncopated",
    label: "Syncopated",
    blurb: "Off-beat 3-3-2 groove that leaves room for the kick",
  },
  {
    id: "kicklock",
    label: "Kick lock",
    blurb:
      "Plays exactly where the drum kick hits (needs the drum beat; without it, an eighth pulse)",
  },
];

/** The sound of the bassline. */
export type BassTone = "sub" | "analog" | "grit" | "pluck" | "reese";
export const BASS_TONES: ReadonlyArray<{
  id: BassTone;
  label: string;
  blurb: string;
}> = [
  {
    id: "sub",
    label: "Deep sub",
    blurb: "Pure, round low end that you feel more than hear",
  },
  {
    id: "analog",
    label: "Analog",
    blurb: "A warm saw with a filter that snaps open on every note",
  },
  {
    id: "grit",
    label: "Gritty",
    blurb: "Driven saw and square, rough and forward",
  },
  {
    id: "pluck",
    label: "Pluck",
    blurb: "Short, dry and percussive, like a plucked string",
  },
  {
    id: "reese",
    label: "Reese",
    blurb: "Two detuned saws that grind against each other: dark, industrial",
  },
];

export type PulseStyle =
  | "arp"
  | "octaves"
  | "heartbeat"
  | "sequencer"
  | "triplets"
  | "ostinato"
  | "tolling"
  | "gallop";
export const PULSE_STYLES: ReadonlyArray<{
  id: PulseStyle;
  label: string;
  blurb: string;
}> = [
  { id: "arp", label: "Arpeggio", blurb: "Rolling chord tones in eighths" },
  {
    id: "octaves",
    label: "Octaves",
    blurb: "Relentless low root-and-fifth drive",
  },
  { id: "heartbeat", label: "Heartbeat", blurb: "A slow, deep lub-dub" },
  {
    id: "sequencer",
    label: "Sequencer",
    blurb: "Gritty sixteenth-note machine line",
  },
  {
    id: "triplets",
    label: "Triplets",
    blurb: "Soft, rocking rolls of three",
  },
  {
    id: "ostinato",
    label: "Minimalist",
    blurb: "A short figure that slowly slips against the beat",
  },
  {
    id: "tolling",
    label: "Tolling",
    blurb: "Single deep notes, far apart, like a distant bell",
  },
  {
    id: "gallop",
    label: "Gallop",
    blurb: "A driving da-da-dum charge",
  },
];

/**
 * The optional industrial drum beat (a play-along aid). Quantised and mechanical
 * on purpose: it always sits exactly on the grid of the bars, so a live player can
 * lock to it.
 */
export type BeatStyle =
  | "piston"
  | "halftime"
  | "assembly"
  | "ebm"
  | "foundry"
  | "march"
  | "broken"
  | "stampede";
export const BEAT_STYLES: ReadonlyArray<{
  id: BeatStyle;
  label: string;
  blurb: string;
}> = [
  {
    id: "piston",
    label: "Piston",
    blurb: "Dull press thump on 1, metal clank on 2 and 4, a ticking machine",
  },
  {
    id: "halftime",
    label: "Half-time",
    blurb: "Slow and heavy: one thump, one clank on 3, sparse ticks",
  },
  {
    id: "assembly",
    label: "Assembly line",
    blurb: "Relentless thump on every beat, a clank on 4, a fast sewing tick",
  },
  {
    id: "ebm",
    label: "Dance floor",
    blurb:
      "Four-on-the-floor kick, a clap on 2 and 4, steam hiss on the off-beats",
  },
  {
    id: "foundry",
    label: "Foundry",
    blurb: "Tribal: pitched metal-pipe toms and an anvil strike on 3",
  },
  {
    id: "march",
    label: "War march",
    blurb: "A gated, rattling snare with drags and flams over a slow thump",
  },
  {
    id: "broken",
    label: "Broken machine",
    blurb:
      "Syncopated, glitchy kicks and stuttering ticks that never quite settle",
  },
  {
    id: "stampede",
    label: "Stampede",
    blurb: "Double-time: galloping kicks and a hard snare, built to go heavy",
  },
];

/**
 * The DRUM KIT: the sound of the kick and of the snare (every backbeat, every roll and
 * every build-up into a peak). The style decides WHAT is played, the kit decides what it
 * SOUNDS like. The old high, pinging "clonk" on the backbeat is gone from every kit: the
 * backbeat is always a proper industrial snare, and each kit has its own.
 */
export type BeatKit = "press" | "gated" | "machine" | "scrap" | "anvil";
export const BEAT_KITS: ReadonlyArray<{
  id: BeatKit;
  label: string;
  blurb: string;
}> = [
  {
    id: "press",
    label: "Press Shop",
    blurb:
      "Dull press thump and a dry, rattling gated snare. The original sound",
  },
  {
    id: "gated",
    label: "Gated Slab",
    blurb:
      "80s-style gated snare: a bright crack on a short body, held, then cut off dead",
  },
  {
    id: "machine",
    label: "Cold Machine",
    blurb:
      "Hard electronic kit: a tight synth kick, a snare with a clap on top",
  },
  {
    id: "scrap",
    label: "Scrapyard",
    blurb:
      "Bit-crushed, distorted and trashy: a tight, dry crack with a little debris after each hit",
  },
  {
    id: "anvil",
    label: "Anvil Hall",
    blurb:
      "Cinematic and heavy: a sledgehammer on a steel drum, a deep sub kick",
  },
];

/**
 * How the horror build-ups are built. All three obey a rule that is counted backwards
 * from the hit, so it is chaos with logic, never random noise.
 */
export type HorrorMode = "halving" | "abyss" | "maelstrom";
export const HORROR_MODES: ReadonlyArray<{
  id: HorrorMode;
  label: string;
  blurb: string;
}> = [
  {
    id: "halving",
    label: "Halving",
    blurb:
      "The original: 16 beats, then 8, 4, 2, 1. The pulse doubles at every step, then the vacuum",
  },
  {
    id: "abyss",
    label: "Abyss",
    blurb:
      "Vast and sucking: one long build-up made of several waves, each one denser than the last and running straight into the next, ending in one long vacuum",
  },
  {
    id: "maelstrom",
    label: "Maelstrom",
    blurb:
      "Overwhelming: the steps are Fibonacci lengths (13, 8, 5, 3, 2, 1, 1) and prime rhythms (2, 3, 5, 7, 11, 13 against the beat) all landing on the same hit",
  },
];

/**
 * How heavy the beat is in a given bar. The beat climbs and falls through these
 * with the intensity of the arc, so it is sparse in the quiet parts and at its
 * heaviest at the climax.
 */
export type BeatTier = 0 | 1 | 2 | 3;
export const BEAT_TIERS: ReadonlyArray<{
  id: BeatTier;
  label: string;
  blurb: string;
}> = [
  { id: 0, label: "Sparse", blurb: "Only the main thumps and a few ticks" },
  { id: 1, label: "Steady", blurb: "The plain groove of the chosen style" },
  {
    id: 2,
    label: "Driving",
    blurb:
      "More kicks, a backbeat and busier ticks, with fills at the end of phrases",
  },
  {
    id: 3,
    label: "Climax",
    blurb:
      "Everything at once: heavy distorted hits, double-time kicks, crashes and big fills",
  },
];

/** One note of an AI-written phrase. Beats are counted on an 8-beat window. */
export interface AiNote {
  /** Where the note starts: 0 to 7.75, in quarter beats. */
  at: number;
  /** How long it lasts, in beats (at + len never goes past 8). */
  len: number;
  /** Scale degree along the mode: 0 = tonic, 1 = 2nd ... 7 = tonic an octave up, -1 = the 7th below. */
  d: number;
}

/** A melody written by the AI for one progression: four phrases, one per chord. */
export interface AiTheme {
  /** The progression it was written for. If the progression changes, it no longer fits. */
  fp: string;
  phrases: AiNote[][];
  /** One sentence from the AI about what it wrote. */
  note: string;
  /** What it was asked for (settings + prompt). Changes mean a new melody is due. */
  key?: string;
}

export const AI_THEME_PHRASES = 4;
export const AI_THEME_MAX_NOTES = 9;

/**
 * Checks a melody (from the AI or from storage) and repairs what can be repaired:
 * numbers are rounded to quarter beats and clamped, notes are sorted, they never overlap,
 * and nothing runs past the end of its window. Returns null if what is left is not a tune.
 */
export function readAiTheme(raw: unknown, fp?: string): AiTheme | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const theme = typeof r.fp === "string" ? r.fp : fp;
  if (typeof theme !== "string" || theme.length === 0 || theme.length > 60)
    return null;
  if (!Array.isArray(r.phrases) || r.phrases.length < AI_THEME_PHRASES)
    return null;

  const q = (x: number) => Math.round(x * 4) / 4;
  const phrases: AiNote[][] = [];
  for (const ph of r.phrases.slice(0, AI_THEME_PHRASES)) {
    const list: unknown =
      typeof ph === "object" && ph !== null && !Array.isArray(ph)
        ? (ph as Record<string, unknown>).notes
        : ph;
    const notes: AiNote[] = [];
    if (Array.isArray(list)) {
      for (const n of list) {
        if (typeof n !== "object" || n === null) continue;
        const o = n as Record<string, unknown>;
        if (
          typeof o.at !== "number" ||
          typeof o.len !== "number" ||
          typeof o.d !== "number" ||
          !Number.isFinite(o.at + o.len + o.d)
        )
          continue;
        const at = clamp(q(o.at), 0, 7.75);
        notes.push({
          at,
          len: clamp(q(o.len), 0.25, 8 - at),
          d: clamp(Math.round(o.d), -7, 14),
        });
      }
    }
    notes.sort((a, b) => a.at - b.at);
    // one voice: a note ends where the next one starts, and two notes never start together
    const mono: AiNote[] = [];
    for (const n of notes) {
      const last = mono[mono.length - 1];
      if (last && n.at - last.at < 0.25) continue;
      if (last && last.at + last.len > n.at) last.len = n.at - last.at;
      mono.push(n);
    }
    phrases.push(mono.slice(0, AI_THEME_MAX_NOTES));
  }

  // it must be a tune: enough notes, in at least three phrases, with some movement
  const all = phrases.flat();
  const voiced = phrases.filter((p) => p.length > 0).length;
  if (all.length < 6 || voiced < 3) return null;
  if (new Set(all.map((n) => n.d)).size < 3) return null;

  return {
    fp: theme,
    phrases,
    note: typeof r.note === "string" ? r.note.trim().slice(0, 300) : "",
    ...(typeof r.key === "string" ? { key: r.key.slice(0, 40) } : {}),
  };
}

/* ------------------------------------------------------------------------- */
/*                         AI beat director (drums by AI)                    */
/* ------------------------------------------------------------------------- */

/** The drum lanes the AI may write, in the order of the pattern grid. */
export const AI_BEAT_LANES = [
  "kick",
  "snare",
  "tom",
  "clank",
  "tick",
  "hiss",
] as const;
export type AiBeatLane = (typeof AI_BEAT_LANES)[number];
/** One bar on the sixteenth-note grid: a velocity (0 = silent, 1 = hardest) per step. */
export type AiPattern = Record<AiBeatLane, number[]>;

/** What a build-up into a peak is made of. */
export type BuildKind = "roll" | "toms" | "kicks" | "ticks" | "swell";
export const BUILD_KINDS: ReadonlyArray<{
  id: BuildKind;
  label: string;
  blurb: string;
}> = [
  {
    id: "roll",
    label: "Snare roll",
    blurb: "Quarters, eighths, then sixteenths, louder and tuned higher",
  },
  {
    id: "toms",
    label: "Rising toms",
    blurb: "Pipe toms that climb in pitch and speed up",
  },
  {
    id: "kicks",
    label: "Kick ramp",
    blurb: "Kicks that double in speed, heavy and low",
  },
  {
    id: "ticks",
    label: "Ticking machine",
    blurb:
      "Ticks that speed up like a clock running away, a snare only at the end",
  },
  {
    id: "swell",
    label: "Steam swell",
    blurb: "Hissing steam that swells, a snare only at the end",
  },
];
export type BuildRiser = "none" | "hiss" | "tick";
export type BuildLanding = "full" | "kick" | "crash";
export const BUILD_BREATHS = [0, 2, 4, 8] as const;
export const BUILD_AFTERS = [0, 4, 8] as const;

/** How the drums build into ONE peak of the arc, and how they land on it. */
export interface AiBuildup {
  kind: BuildKind;
  /** Length of the build, in beats (4 to 32). */
  beats: number;
  /** Steps of held breath (silence) right before the hit: 0, 2, 4 or 8. */
  breath: number;
  /** A second, quieter lane that rises together with the build. */
  riser: BuildRiser;
  /** What lands on the peak: everything, only a dark thud, or a snare and a crash. */
  landing: BuildLanding;
  /** Steps the groove stays out after the hit, so it can ring: 0, 4 or 8. */
  after: number;
}

/** What the AI decided for one section of the arc. */
export interface AiBeatSection {
  /** Pushes the beat one tier lighter (-1) or heavier (1) for the whole section. */
  lift: -1 | 0 | 1;
  /** A crash on the first bar of the section. */
  crash: boolean;
}

/**
 * A drum arrangement written by the AI: the grooves of the four tiers (two bars each),
 * two fills, what to do in every section of the arc and how to build into every peak.
 * Everything is on the sixteenth-note grid and is checked and repaired by readAiBeat.
 */
export interface AiBeat {
  /** The arc structure it was written for (see beatFingerprint). A different arc makes it stale. */
  fp: string;
  /** Sparse, steady, driving, climax: two bars each (a loop of A then B), or null for the style's own. */
  grooves: Array<[AiPattern, AiPattern] | null>;
  /** The last 4 and the last 8 steps of a phrase-end bar. */
  fills: { short: AiPattern | null; long: AiPattern | null };
  sections: AiBeatSection[];
  buildups: AiBuildup[];
  note: string;
  /** What it was asked for. A change means a new beat is due. */
  key?: string;
}

const emptyAiPattern = (): AiPattern => ({
  kick: new Array<number>(16).fill(0),
  snare: new Array<number>(16).fill(0),
  tom: new Array<number>(16).fill(0),
  clank: new Array<number>(16).fill(0),
  tick: new Array<number>(16).fill(0),
  hiss: new Array<number>(16).fill(0),
});

/** "9...5..." or [9,0,0,0,5,...] or [0.9, ...] to sixteen velocities. */
function readLane(raw: unknown): number[] | null {
  const out = new Array<number>(16).fill(0);
  if (typeof raw === "string") {
    for (let i = 0; i < 16 && i < raw.length; i++) {
      const c = raw[i];
      out[i] = c >= "1" && c <= "9" ? Number(c) / 9 : 0;
    }
    return out;
  }
  if (Array.isArray(raw)) {
    for (let i = 0; i < 16 && i < raw.length; i++) {
      const v = raw[i];
      if (typeof v !== "number" || !Number.isFinite(v)) continue;
      out[i] = v > 1 ? clamp(v / 9, 0, 1) : clamp(v, 0, 1);
    }
    return out;
  }
  return null;
}

function readAiPattern(raw: unknown, firstStep = 0): AiPattern | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    return null;
  const r = raw as Record<string, unknown>;
  const p = emptyAiPattern();
  let hits = 0;
  for (const lane of AI_BEAT_LANES) {
    const v = readLane(r[lane]);
    if (!v) continue;
    for (let i = firstStep; i < 16; i++) {
      p[lane][i] = v[i];
      if (v[i] > 0) hits++;
    }
  }
  // not a drum bar: nothing at all, or a wall of hits
  return hits >= 1 && hits <= 60 ? p : null;
}

const snapTo = (v: number, options: ReadonlyArray<number>, fb: number) =>
  options.reduce(
    (best, o) => (Math.abs(o - v) < Math.abs(best - v) ? o : best),
    options.includes(fb) ? fb : options[0],
  );

/**
 * Checks a drum arrangement (from the AI or from storage) and repairs what can be
 * repaired. Returns null if nothing usable is left. A groove with no kick and no snare, or
 * an unknown build-up kind, is dropped (the style's own takes over), never trusted.
 */
export function readAiBeat(raw: unknown, fp?: string): AiBeat | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    return null;
  const r = raw as Record<string, unknown>;
  const fingerprint = typeof r.fp === "string" ? r.fp : fp;
  if (
    typeof fingerprint !== "string" ||
    !fingerprint ||
    fingerprint.length > 80
  )
    return null;

  /* grooves: an array of four, or an object keyed sparse/steady/driving/climax */
  const names = ["sparse", "steady", "driving", "climax"];
  const rg = r.grooves;
  const grooves: Array<[AiPattern, AiPattern] | null> = names.map((name, i) => {
    const g: unknown = Array.isArray(rg)
      ? rg[i]
      : typeof rg === "object" && rg !== null
        ? ((rg as Record<string, unknown>)[name] ??
          (rg as Record<string, unknown>)[String(i)])
        : null;
    if (typeof g !== "object" || g === null) return null;
    const o = g as Record<string, unknown>;
    const a = readAiPattern(o.a ?? o.A ?? o);
    if (!a) return null;
    const hasBody = a.kick.some((v) => v > 0) || a.snare.some((v) => v > 0);
    if (!hasBody) return null;
    const b = readAiPattern(o.b ?? o.B) ?? a;
    return [a, b];
  });

  const rf =
    typeof r.fills === "object" && r.fills !== null
      ? (r.fills as Record<string, unknown>)
      : {};
  const fills = {
    short: readAiPattern(rf.short, 12),
    long: readAiPattern(rf.long, 8),
  };

  const sections: AiBeatSection[] = [];
  if (Array.isArray(r.sections)) {
    for (const x of r.sections.slice(0, 12)) {
      const o =
        typeof x === "object" && x !== null
          ? (x as Record<string, unknown>)
          : {};
      const lift =
        typeof o.lift === "number" ? Math.sign(Math.round(o.lift)) : 0;
      sections.push({
        lift: (lift < 0 ? -1 : lift > 0 ? 1 : 0) as -1 | 0 | 1,
        crash: o.crash === true,
      });
    }
  }

  const buildups: AiBuildup[] = [];
  if (Array.isArray(r.buildups)) {
    for (const x of r.buildups.slice(0, 8)) {
      const o =
        typeof x === "object" && x !== null
          ? (x as Record<string, unknown>)
          : {};
      const kind = BUILD_KINDS.some((k) => k.id === o.kind)
        ? (o.kind as BuildKind)
        : "roll";
      buildups.push({
        kind,
        beats: Math.round(
          clamp(typeof o.beats === "number" ? o.beats : 16, 4, 32),
        ),
        breath: snapTo(
          typeof o.breath === "number" ? o.breath : 2,
          BUILD_BREATHS,
          2,
        ),
        riser: o.riser === "hiss" || o.riser === "tick" ? o.riser : "none",
        landing:
          o.landing === "kick" || o.landing === "crash" ? o.landing : "full",
        after: snapTo(
          typeof o.after === "number" ? o.after : 0,
          BUILD_AFTERS,
          0,
        ),
      });
    }
  }

  const grooveCount = grooves.filter(Boolean).length;
  if (grooveCount < 2 && buildups.length === 0 && !fills.short && !fills.long)
    return null;

  return {
    fp: fingerprint,
    grooves,
    fills,
    sections,
    buildups,
    note: typeof r.note === "string" ? r.note.trim().slice(0, 300) : "",
    ...(typeof r.key === "string" ? { key: r.key.slice(0, 40) } : {}),
  };
}

export interface SoundtrackSettings {
  title: string;
  seed: number;
  /** Length of the piece in seconds (a reverb tail is added after it). */
  durationSec: number;
  /** Pitch class of the tonic, 0 = C ... 11 = B. */
  keyRoot: number;
  mode: ModeId;
  /**
   * Which chord progression to use: the id of one from soundtrackProgressions, or "auto"
   * to let the seed pick one that suits the mode. An id from another mode counts as "auto".
   */
  progression: string;
  tempo: number;
  arc: ArcId;
  motifVoice: MotifVoice;
  pulseStyle: PulseStyle;
  /** What the Driving guitar layer plays (it plays only when that layer is above 0). */
  guitarStyle: GuitarStyle;
  /** The pattern of the Bassline layer (it plays only when that layer is above 0). */
  bassStyle: BassStyle;
  /** The sound of the Bassline layer. */
  bassTone: BassTone;
  /** Level of every layer, 0 (off) to 1. */
  layers: Record<LayerId, number>;
  /**
   * A melody written by the AI, used instead of the built-in theme while it fits the
   * progression. Optional: without it the engine composes the theme itself.
   */
  aiTheme?: AiTheme;
  /**
   * A drum arrangement written by the AI (grooves, fills, section moves and build-ups),
   * used instead of the style's own while it fits the arc. Optional.
   */
  aiBeat?: AiBeat;
  /** Reverb size and amount, 0..1. */
  space: number;
  /** Tape wobble, saturation and bit-crush, 0..1. */
  grit: number;
  /** How dark the whole sound is (low-pass), 0..1. */
  darkness: number;
  /** How much the sounds travel across the stereo field, 0..1. */
  motion: number;
  sampleRate: 44100 | 48000;
  /**
   * Optional play-along aids. Both are OFF by default, and with them off the
   * rendered file is bit-for-bit what it was before they existed.
   */
  /** Add the industrial drum beat to the render. */
  beat: boolean;
  beatStyle: BeatStyle;
  /** The sound of the kick and snare. The style decides what is played, the kit what it sounds like. */
  beatKit: BeatKit;
  /** Level of the beat, 0..1. Kept low by design: it sits behind the music. */
  beatLevel: number;
  /**
   * How much the beat changes with the arc, 0..1. At 0 it is one steady loop; higher
   * and it thins out in the quiet parts, builds, plays fills and crashes, and lands
   * big hits where the music arrives at a peak.
   */
  beatDynamics: number;
  /** How heavy the beat gets at its peaks (extra weight, distortion and sub), 0..1. */
  beatClimax: number;
  /**
   * A dark bed of noise that breathes with the beat, 0..1: it swells through each bar like
   * a machine inhaling and is sucked out by every kick. 0 = none.
   */
  beatBreath: number;
  /**
   * How dirty the drums are, 0..1: a crushed, distorted copy of them is mixed in underneath,
   * the squashed, broken drum-machine sound of industrial rock. 0 = clean.
   */
  beatDirt: number;
  /**
   * Human feel of the beat, 0..1: a little swing on the off-sixteenths, tiny timing drift
   * and velocity variation on the lighter drums. The kick, the crashes and the big hits
   * stay on the grid. 0 = the exact machine grid (the file is then identical to before).
   */
  beatFeel: number;
  /**
   * Horror build-ups, 0..1 (0 = off). Works on top of ANY style: the composition gains
   * ONE structured build-up (a count of beats that halves while the pulse doubles, one new
   * layer entering at every step) that ends with a long vacuum, the whole mix sucked out,
   * and is then slammed back on the hit. Around it the piece gains a sparse horror
   * soundscape (groans, breaths, a far heartbeat). Higher = longer, denser, deeper vacuum.
   */
  horror: number;
  /** How the horror build-ups are built (only matters when `horror` is above 0). */
  horrorMode: HorrorMode;
  /**
   * The words the Murmuring voices layer whispers, separated by new lines or commas. Empty
   * means the built-in list. They are made by eSpeak and ARE part of the rendered file.
   */
  voiceWords: string;
  /** How much of the voices layer is real words rather than nonsense syllables, 0..1. */
  voiceWordMix: number;
  /**
   * How often a voice comes through CLEARLY (clean, with an audible echo) instead of vague
   * and slightly distorted, 0..1. 0 keeps every voice broken up and unclear.
   */
  voiceClarity: number;
  /** Show the chord of every bar, and follow the playhead, in the player. */
  showChords: boolean;
}

export const DURATION_MIN = 30;
export const DURATION_MAX = 360;
export const TEMPO_MIN = 40;
export const TEMPO_MAX = 140;
/** Seconds of reverb tail rendered after the piece. */
export const TAIL_SECONDS = 7;

export const KEY_NAMES = [
  "C",
  "C♯",
  "D",
  "E♭",
  "E",
  "F",
  "F♯",
  "G",
  "A♭",
  "A",
  "B♭",
  "B",
] as const;

const layers = (
  v: Partial<Record<LayerId, number>>,
): Record<LayerId, number> => {
  const out = {} as Record<LayerId, number>;
  for (const id of LAYER_IDS) out[id] = v[id] ?? 0;
  return out;
};

export type PresetId =
  | "dread"
  | "abyss"
  | "maelstrom"
  | "zimmer"
  | "ghosts"
  | "blackmesa"
  | "heist"
  | "drift"
  | "ether"
  | "cello"
  | "musicbox"
  | "neon"
  | "kalimba"
  | "frozen"
  | "spectral";

/** Settings that belong to the person, not to a style: a preset never changes them. */
export type KeptSettings = Pick<
  SoundtrackSettings,
  | "title"
  | "seed"
  | "durationSec"
  | "sampleRate"
  | "beat"
  | "beatStyle"
  | "beatKit"
  | "beatLevel"
  | "beatDynamics"
  | "beatClimax"
  | "beatBreath"
  | "beatDirt"
  | "beatFeel"
  | "bassStyle"
  | "bassTone"
  | "guitarStyle"
  | "horror"
  | "horrorMode"
  | "voiceWords"
  | "voiceWordMix"
  | "voiceClarity"
  | "showChords"
>;

export interface SoundtrackPreset {
  id: PresetId;
  label: string;
  tag: string;
  blurb: string;
  settings: Omit<
    SoundtrackSettings,
    keyof KeptSettings | "progression" | "horror" | "horrorMode"
  > & {
    /** A progression that suits this style. Omit for "auto". */
    progression?: string;
    /** Horror build-ups for this style. Omit to keep what the person has chosen. */
    horror?: number;
    /** How those build-ups are built. Omit to keep what the person has chosen. */
    horrorMode?: HorrorMode;
  };
}

export const PRESETS: ReadonlyArray<SoundtrackPreset> = [
  {
    id: "zimmer",
    label: "Epic swell",
    tag: "Hans Zimmer style",
    blurb:
      "Vast string-like swells, a rolling arpeggio, a tender piano theme, then braams and taiko at the peak.",
    settings: {
      progression: "minor-epic",
      keyRoot: 9,
      mode: "minor",
      tempo: 68,
      arc: "slowburn",
      motifVoice: "piano",
      pulseStyle: "arp",
      layers: layers({
        pads: 0.95,
        drone: 0.8,
        pulse: 0.65,
        motif: 0.8,
        bells: 0.12,
        braams: 0.6,
        impacts: 0.55,
        risers: 0.6,
        movers: 0.25,
        air: 0.25,
        subs: 0.6,
        choir: 0.4,
        ether: 0.3,
        shimmer: 0.25,
        tides: 0.25,
      }),
      space: 0.75,
      grit: 0.15,
      darkness: 0.35,
      motion: 0.35,
    },
  },
  {
    id: "ghosts",
    label: "Cold piano",
    tag: "NIN Ghosts style",
    blurb:
      "Sparse, detuned felt piano and glass over tape hiss, crackle, a faint machine pulse and cold drones.",
    settings: {
      progression: "minor-ghosts",
      keyRoot: 4,
      mode: "minor",
      tempo: 56,
      arc: "elegy",
      motifVoice: "piano",
      pulseStyle: "sequencer",
      layers: layers({
        pads: 0.45,
        drone: 0.55,
        pulse: 0.2,
        motif: 1,
        bells: 0.5,
        impacts: 0.12,
        risers: 0.15,
        scrapes: 0.3,
        machinery: 0.2,
        movers: 0.25,
        whispers: 0.1,
        air: 0.6,
        subs: 0.35,
        choir: 0.2,
        ether: 0.5,
        shimmer: 0.3,
        tides: 0.45,
      }),
      space: 0.65,
      grit: 0.75,
      darkness: 0.55,
      motion: 0.3,
    },
  },
  {
    id: "blackmesa",
    label: "Black Mesa",
    tag: "Half-Life style",
    blurb:
      "Dread in an abandoned facility: scraping metal, machinery, passing shapes, whispers and a sudden alarm.",
    settings: {
      progression: "phrygian-void",
      keyRoot: 2,
      mode: "phrygian",
      tempo: 52,
      arc: "unease",
      motifVoice: "bell",
      pulseStyle: "heartbeat",
      layers: layers({
        pads: 0.4,
        drone: 0.9,
        pulse: 0.3,
        motif: 0.15,
        bells: 0.25,
        braams: 0.35,
        impacts: 0.35,
        risers: 0.55,
        scrapes: 0.95,
        machinery: 0.85,
        movers: 0.9,
        whispers: 0.45,
        voices: 0.7,
        air: 0.65,
        subs: 0.8,
        choir: 0.3,
        ether: 0.55,
        shimmer: 0.15,
        tides: 0.5,
      }),
      space: 0.8,
      grit: 0.55,
      darkness: 0.6,
      motion: 0.85,
    },
  },
  {
    id: "heist",
    label: "Heist crescendo",
    tag: "Thriller / Inception style",
    blurb:
      "A relentless octave drive, giant braams, drum rolls and a Shepard riser that never stops climbing.",
    settings: {
      progression: "harmonicMinor-ominous",
      keyRoot: 0,
      mode: "harmonicMinor",
      tempo: 84,
      arc: "crescendo",
      motifVoice: "synth",
      pulseStyle: "octaves",
      layers: layers({
        pads: 0.8,
        drone: 0.8,
        pulse: 0.8,
        motif: 0.5,
        braams: 1,
        impacts: 0.8,
        risers: 0.9,
        movers: 0.5,
        air: 0.2,
        subs: 0.9,
        choir: 0.35,
        ether: 0.15,
        shimmer: 0.2,
        tides: 0.1,
      }),
      space: 0.65,
      grit: 0.3,
      darkness: 0.4,
      motion: 0.5,
    },
  },
  {
    id: "drift",
    label: "Deep space drift",
    tag: "Calm and vast",
    blurb:
      "Lydian wonder: enormous slow pads, orbiting tones, glass bells and distant voices. No drums at all.",
    settings: {
      progression: "lydian-space",
      keyRoot: 6,
      mode: "lydian",
      tempo: 48,
      arc: "elegy",
      motifVoice: "bell",
      pulseStyle: "arp",
      layers: layers({
        pads: 1,
        drone: 0.6,
        motif: 0.35,
        bells: 0.6,
        impacts: 0.1,
        risers: 0.25,
        movers: 0.7,
        whispers: 0.6,
        air: 0.5,
        subs: 0.35,
        choir: 0.7,
        ether: 0.85,
        shimmer: 0.6,
        tides: 0.7,
      }),
      space: 1,
      grit: 0.1,
      darkness: 0.3,
      motion: 0.7,
    },
  },
  {
    id: "ether",
    label: "Pulse & ether",
    tag: "Dark ambient, pulsing and ethereal",
    blurb:
      "A deep sub that throbs like a slow heart under drifting glass clouds, a ghost choir, breathing wind-pipes and a haze of sparkles.",
    settings: {
      keyRoot: 2,
      mode: "dorian",
      tempo: 60,
      arc: "slowburn",
      motifVoice: "bell",
      pulseStyle: "heartbeat",
      layers: layers({
        pads: 0.7,
        drone: 0.5,
        pulse: 0.3,
        motif: 0.3,
        bells: 0.35,
        impacts: 0.3,
        risers: 0.4,
        movers: 0.5,
        whispers: 0.35,
        air: 0.35,
        subs: 1,
        choir: 0.7,
        ether: 0.9,
        shimmer: 0.5,
        tides: 0.6,
      }),
      space: 0.9,
      grit: 0.2,
      darkness: 0.4,
      motion: 0.8,
    },
  },
  {
    id: "cello",
    label: "Cello lament",
    tag: "Arrival / Richter style",
    blurb:
      "A single bowed cello sings a grieving theme over soft pads, a slow heartbeat and a far-off choir, then everything fades away.",
    settings: {
      progression: "minor-heartbreak",
      keyRoot: 2,
      mode: "minor",
      tempo: 54,
      arc: "elegy",
      motifVoice: "cello",
      pulseStyle: "heartbeat",
      layers: layers({
        pads: 0.8,
        drone: 0.5,
        pulse: 0.12,
        motif: 1,
        bells: 0.1,
        risers: 0.15,
        air: 0.2,
        subs: 0.2,
        choir: 0.35,
        ether: 0.25,
        shimmer: 0.1,
        tides: 0.3,
      }),
      space: 0.85,
      grit: 0.3,
      darkness: 0.35,
      motion: 0.4,
    },
  },
  {
    id: "musicbox",
    label: "Haunted lullaby",
    tag: "Horror nursery style",
    blurb:
      "A tinkling music box plays a theme that is not quite right, while whispers, scrapes and cold air creep in around it.",
    settings: {
      keyRoot: 7,
      mode: "harmonicMinor",
      tempo: 72,
      arc: "unease",
      motifVoice: "musicbox",
      pulseStyle: "arp",
      layers: layers({
        pads: 0.4,
        drone: 0.5,
        pulse: 0.2,
        motif: 0.9,
        bells: 0.35,
        impacts: 0.2,
        risers: 0.3,
        scrapes: 0.15,
        movers: 0.3,
        whispers: 0.5,
        voices: 0.7,
        air: 0.45,
        subs: 0.2,
        choir: 0.2,
        ether: 0.35,
        shimmer: 0.2,
        tides: 0.3,
      }),
      space: 0.8,
      grit: 0.55,
      darkness: 0.5,
      motion: 0.6,
    },
  },
  {
    id: "neon",
    label: "Neon pulse",
    tag: "Synthwave / Blade Runner style",
    blurb:
      "A hard sequencer line, a deep throbbing sub and a singing synth lead under a night sky of glassy shimmer.",
    settings: {
      keyRoot: 9,
      mode: "dorian",
      tempo: 84,
      arc: "crescendo",
      motifVoice: "synth",
      pulseStyle: "sequencer",
      layers: layers({
        pads: 0.7,
        drone: 0.4,
        pulse: 0.8,
        motif: 0.7,
        bells: 0.15,
        braams: 0.3,
        impacts: 0.5,
        risers: 0.5,
        movers: 0.4,
        air: 0.2,
        subs: 0.9,
        choir: 0.3,
        ether: 0.35,
        shimmer: 0.3,
      }),
      space: 0.65,
      grit: 0.35,
      darkness: 0.3,
      motion: 0.7,
    },
  },
  {
    id: "kalimba",
    label: "Kalimba dawn",
    tag: "Warm and hopeful",
    blurb:
      "A soft kalimba theme over open pads and a gentle arpeggio, brightening into a sunrise of shimmer.",
    settings: {
      keyRoot: 5,
      mode: "major",
      tempo: 76,
      arc: "crescendo",
      motifVoice: "kalimba",
      pulseStyle: "arp",
      layers: layers({
        pads: 0.75,
        drone: 0.3,
        pulse: 0.5,
        motif: 0.9,
        bells: 0.35,
        air: 0.3,
        subs: 0.15,
        choir: 0.3,
        ether: 0.3,
        shimmer: 0.35,
        tides: 0.3,
      }),
      space: 0.75,
      grit: 0.2,
      darkness: 0.15,
      motion: 0.6,
    },
  },
  {
    id: "frozen",
    label: "Frozen forest",
    tag: "Cold wind, lone flute",
    blurb:
      "A lone flute calls across a frozen landscape of breathing wind, whispers and slow, icy drifting clouds.",
    settings: {
      keyRoot: 4,
      mode: "dorian",
      tempo: 58,
      arc: "slowburn",
      motifVoice: "flute",
      pulseStyle: "heartbeat",
      layers: layers({
        pads: 0.6,
        drone: 0.6,
        motif: 0.9,
        bells: 0.2,
        risers: 0.2,
        movers: 0.4,
        whispers: 0.4,
        air: 0.6,
        subs: 0.3,
        choir: 0.25,
        ether: 0.5,
        shimmer: 0.3,
        tides: 0.8,
      }),
      space: 0.9,
      grit: 0.3,
      darkness: 0.45,
      motion: 0.8,
    },
  },
  {
    id: "spectral",
    label: "Spectral choir",
    tag: "Sacred and eerie",
    blurb:
      "One ghostly voice sings over a wall of wordless choir, breathing pipes and glass clouds, ending in a distant, sacred hush.",
    settings: {
      progression: "phrygian-ghosts",
      keyRoot: 11,
      mode: "phrygian",
      tempo: 50,
      arc: "slowburn",
      motifVoice: "voice",
      pulseStyle: "heartbeat",
      layers: layers({
        pads: 0.6,
        drone: 0.7,
        motif: 0.85,
        bells: 0.2,
        braams: 0.2,
        impacts: 0.25,
        risers: 0.4,
        whispers: 0.3,
        air: 0.3,
        subs: 0.5,
        choir: 0.9,
        ether: 0.8,
        shimmer: 0.5,
        tides: 0.7,
      }),
      space: 1,
      grit: 0.15,
      darkness: 0.4,
      motion: 0.8,
    },
  },
  {
    id: "dread",
    label: "Absolute dread",
    tag: "Structured horror chaos",
    blurb:
      "A dissonant drone and a slow heartbeat, then wave after wave of build-ups that halve and double until the whole mix is sucked into silence and slammed back.",
    settings: {
      progression: "phrygian-ghosts",
      keyRoot: 6,
      mode: "phrygian",
      tempo: 60,
      arc: "spiral",
      motifVoice: "musicbox",
      pulseStyle: "heartbeat",
      horror: 0.85,
      layers: layers({
        pads: 0.35,
        drone: 0.95,
        pulse: 0.35,
        motif: 0.25,
        bells: 0.2,
        braams: 0.7,
        impacts: 0.65,
        risers: 0.6,
        scrapes: 0.55,
        machinery: 0.5,
        movers: 0.45,
        whispers: 0.6,
        voices: 0.8,
        air: 0.55,
        subs: 0.9,
        choir: 0.3,
        ether: 0.4,
        tides: 0.35,
      }),
      space: 0.9,
      grit: 0.5,
      darkness: 0.65,
      motion: 0.8,
    },
  },
  {
    id: "abyss",
    label: "The Abyss",
    tag: "Vast sucking build-ups",
    blurb:
      "A near-silent drone, then one enormous build-up made of waves that each press harder and run straight into the next, ending in a single long vacuum that swallows the mix before it is slammed back.",
    settings: {
      progression: "phrygian-ghosts",
      keyRoot: 2,
      mode: "phrygian",
      tempo: 52,
      arc: "crescendo",
      motifVoice: "musicbox",
      pulseStyle: "heartbeat",
      horror: 0.9,
      horrorMode: "abyss",
      layers: layers({
        pads: 0.3,
        drone: 1,
        pulse: 0.3,
        motif: 0.2,
        bells: 0.15,
        braams: 0.8,
        impacts: 0.7,
        risers: 0.7,
        scrapes: 0.4,
        machinery: 0.35,
        movers: 0.4,
        whispers: 0.5,
        air: 0.6,
        subs: 1,
        choir: 0.35,
        ether: 0.5,
        tides: 0.5,
      }),
      space: 1,
      grit: 0.45,
      darkness: 0.7,
      motion: 0.85,
    },
  },
  {
    id: "maelstrom",
    label: "Maelstrom",
    tag: "Logical chaos, overwhelming",
    blurb:
      "Every step is a Fibonacci length and every new layer is a prime rhythm against the beat, 2, 3, 5, 7, 11, 13, all converging on one hit. Dense, dissonant and strictly counted.",
    settings: {
      progression: "phrygian-ghosts",
      keyRoot: 6,
      mode: "phrygian",
      tempo: 66,
      arc: "spiral",
      motifVoice: "bell",
      pulseStyle: "heartbeat",
      horror: 0.95,
      horrorMode: "maelstrom",
      layers: layers({
        pads: 0.3,
        drone: 0.9,
        pulse: 0.45,
        motif: 0.3,
        bells: 0.3,
        braams: 0.75,
        impacts: 0.7,
        risers: 0.65,
        scrapes: 0.6,
        machinery: 0.65,
        movers: 0.6,
        whispers: 0.55,
        voices: 0.75,
        air: 0.5,
        subs: 0.85,
        choir: 0.25,
        ether: 0.35,
        tides: 0.3,
      }),
      space: 0.85,
      grit: 0.6,
      darkness: 0.6,
      motion: 0.9,
    },
  },
];

export function presetById(id: PresetId): SoundtrackPreset {
  return PRESETS.find((p) => p.id === id) ?? PRESETS[0];
}

export function settingsFromPreset(
  id: PresetId,
  keep?: Partial<KeptSettings>,
): SoundtrackSettings {
  const p = presetById(id);
  return {
    title: keep?.title ?? "",
    seed: keep?.seed ?? 20260101,
    durationSec: keep?.durationSec ?? 180,
    sampleRate: keep?.sampleRate ?? 44100,
    beat: keep?.beat ?? false,
    beatStyle: keep?.beatStyle ?? "piston",
    beatKit: keep?.beatKit ?? "press",
    beatLevel: keep?.beatLevel ?? 0.5,
    beatDynamics: keep?.beatDynamics ?? 0.7,
    beatClimax: keep?.beatClimax ?? 0.7,
    beatBreath: keep?.beatBreath ?? 0.4,
    beatDirt: keep?.beatDirt ?? 0,
    beatFeel: keep?.beatFeel ?? 0,
    guitarStyle: keep?.guitarStyle ?? "grunge",
    bassStyle: keep?.bassStyle ?? "pulse",
    bassTone: keep?.bassTone ?? "analog",
    voiceWords: keep?.voiceWords ?? "",
    voiceWordMix: keep?.voiceWordMix ?? 0.6,
    voiceClarity: keep?.voiceClarity ?? 0.35,
    showChords: keep?.showChords ?? false,
    ...p.settings,
    progression: p.settings.progression ?? "auto",
    // a style can switch horror on (Absolute dread); every other style leaves it as chosen
    horror: p.settings.horror ?? keep?.horror ?? 0,
    horrorMode: p.settings.horrorMode ?? keep?.horrorMode ?? "halving",
    layers: { ...p.settings.layers },
  };
}

export const DEFAULT_SETTINGS: SoundtrackSettings =
  settingsFromPreset("zimmer");

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null;

const num = (v: unknown, lo: number, hi: number, fallback: number) =>
  typeof v === "number" && Number.isFinite(v) ? clamp(v, lo, hi) : fallback;

function oneOf<T extends string>(
  v: unknown,
  options: ReadonlyArray<{ id: T }>,
  fallback: T,
): T {
  return options.some((o) => o.id === v) ? (v as T) : fallback;
}

/** Turn anything (e.g. JSON from localStorage) into valid settings. */
export function normalizeSettings(raw: unknown): SoundtrackSettings {
  const d = DEFAULT_SETTINGS;
  if (!isObj(raw)) return settingsFromPreset("zimmer");
  const rl = isObj(raw.layers) ? raw.layers : {};
  const lay = {} as Record<LayerId, number>;
  for (const id of LAYER_IDS) lay[id] = num(rl[id], 0, 1, d.layers[id]);
  return {
    title: typeof raw.title === "string" ? raw.title.slice(0, 80) : d.title,
    seed: Math.floor(num(raw.seed, 0, 2_000_000_000, d.seed)),
    durationSec: Math.round(
      num(raw.durationSec, DURATION_MIN, DURATION_MAX, d.durationSec),
    ),
    keyRoot: Math.round(num(raw.keyRoot, 0, 11, d.keyRoot)),
    mode: oneOf(raw.mode, MODES, d.mode),
    // settings saved before progressions existed get "auto"; an unknown id is checked
    // against the mode when the score is composed
    progression:
      typeof raw.progression === "string" && raw.progression.length <= 40
        ? raw.progression
        : "auto",
    tempo: Math.round(num(raw.tempo, TEMPO_MIN, TEMPO_MAX, d.tempo)),
    arc: oneOf(raw.arc, ARC_OPTIONS, d.arc),
    motifVoice: oneOf(raw.motifVoice, MOTIF_VOICES, d.motifVoice),
    pulseStyle: oneOf(raw.pulseStyle, PULSE_STYLES, d.pulseStyle),
    guitarStyle: oneOf(raw.guitarStyle, GUITAR_STYLES, "grunge"),
    bassStyle: oneOf(raw.bassStyle, BASS_STYLES, "pulse"),
    bassTone: oneOf(raw.bassTone, BASS_TONES, "analog"),
    layers: lay,
    space: num(raw.space, 0, 1, d.space),
    grit: num(raw.grit, 0, 1, d.grit),
    darkness: num(raw.darkness, 0, 1, d.darkness),
    motion: num(raw.motion, 0, 1, d.motion),
    sampleRate: raw.sampleRate === 48000 ? 48000 : 44100,
    // settings saved before the play-along options existed simply get "off"
    beat: raw.beat === true,
    beatStyle: oneOf(raw.beatStyle, BEAT_STYLES, d.beatStyle),
    beatKit: oneOf(raw.beatKit, BEAT_KITS, d.beatKit),
    beatLevel: num(raw.beatLevel, 0, 1, d.beatLevel),
    beatDynamics: num(raw.beatDynamics, 0, 1, d.beatDynamics),
    beatClimax: num(raw.beatClimax, 0, 1, d.beatClimax),
    beatBreath: num(raw.beatBreath, 0, 1, d.beatBreath),
    beatDirt: num(raw.beatDirt, 0, 1, d.beatDirt),
    beatFeel: num(raw.beatFeel, 0, 1, 0),
    horror: num(raw.horror, 0, 1, 0),
    horrorMode: oneOf(raw.horrorMode, HORROR_MODES, d.horrorMode),
    voiceWords:
      typeof raw.voiceWords === "string" ? raw.voiceWords.slice(0, 1500) : "",
    voiceWordMix: num(raw.voiceWordMix, 0, 1, 0.6),
    voiceClarity: num(raw.voiceClarity, 0, 1, 0.35),
    showChords: raw.showChords === true,
    ...(readAiTheme(raw.aiTheme) ? { aiTheme: readAiTheme(raw.aiTheme)! } : {}),
    ...(readAiBeat(raw.aiBeat) ? { aiBeat: readAiBeat(raw.aiBeat)! } : {}),
  };
}
