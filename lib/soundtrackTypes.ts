// lib/soundtrackTypes.ts
// Everything the Soundtrack page and the audio engine agree on: the settings, the
// list of layers, the presets and a validator for settings loaded from storage.
// Same settings + same seed = the same file, every time.
import { clamp } from "@/lib/soundtrackMath";

export const LAYER_IDS = [
  "pads",
  "drone",
  "pulse",
  "motif",
  "bells",
  "braams",
  "impacts",
  "risers",
  "scrapes",
  "machinery",
  "movers",
  "whispers",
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

export type ArcId = "slowburn" | "elegy" | "unease" | "crescendo";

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
];

export type MotifVoice = "piano" | "bell" | "synth";
export const MOTIF_VOICES: ReadonlyArray<{
  id: MotifVoice;
  label: string;
  blurb: string;
}> = [
  { id: "piano", label: "Felt piano", blurb: "Soft, slightly out of tune" },
  { id: "bell", label: "Glass bell", blurb: "FM music box and glass" },
  { id: "synth", label: "Warm lead", blurb: "A slow, singing synth horn" },
];

export type PulseStyle = "arp" | "octaves" | "heartbeat" | "sequencer";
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
];

/**
 * The optional industrial drum beat (a play-along aid). Quantised and mechanical
 * on purpose: it always sits exactly on the grid of the bars, so a live player can
 * lock to it.
 */
export type BeatStyle = "piston" | "halftime" | "assembly";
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
];

export interface SoundtrackSettings {
  title: string;
  seed: number;
  /** Length of the piece in seconds (a reverb tail is added after it). */
  durationSec: number;
  /** Pitch class of the tonic, 0 = C ... 11 = B. */
  keyRoot: number;
  mode: ModeId;
  tempo: number;
  arc: ArcId;
  motifVoice: MotifVoice;
  pulseStyle: PulseStyle;
  /** Level of every layer, 0 (off) to 1. */
  layers: Record<LayerId, number>;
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
  /** Level of the beat, 0..1. Kept low by design: it sits behind the music. */
  beatLevel: number;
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

export type PresetId = "zimmer" | "ghosts" | "blackmesa" | "heist" | "drift";

/** Settings that belong to the person, not to a style: a preset never changes them. */
export type KeptSettings = Pick<
  SoundtrackSettings,
  | "title"
  | "seed"
  | "durationSec"
  | "sampleRate"
  | "beat"
  | "beatStyle"
  | "beatLevel"
  | "showChords"
>;

export interface SoundtrackPreset {
  id: PresetId;
  label: string;
  tag: string;
  blurb: string;
  settings: Omit<SoundtrackSettings, keyof KeptSettings>;
}

export const PRESETS: ReadonlyArray<SoundtrackPreset> = [
  {
    id: "zimmer",
    label: "Epic swell",
    tag: "Hans Zimmer style",
    blurb:
      "Vast string-like swells, a rolling arpeggio, a tender piano theme, then braams and taiko at the peak.",
    settings: {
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
        air: 0.65,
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
      }),
      space: 1,
      grit: 0.1,
      darkness: 0.3,
      motion: 0.7,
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
    beatLevel: keep?.beatLevel ?? 0.5,
    showChords: keep?.showChords ?? false,
    ...p.settings,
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
    tempo: Math.round(num(raw.tempo, TEMPO_MIN, TEMPO_MAX, d.tempo)),
    arc: oneOf(raw.arc, ARC_OPTIONS, d.arc),
    motifVoice: oneOf(raw.motifVoice, MOTIF_VOICES, d.motifVoice),
    pulseStyle: oneOf(raw.pulseStyle, PULSE_STYLES, d.pulseStyle),
    layers: lay,
    space: num(raw.space, 0, 1, d.space),
    grit: num(raw.grit, 0, 1, d.grit),
    darkness: num(raw.darkness, 0, 1, d.darkness),
    motion: num(raw.motion, 0, 1, d.motion),
    sampleRate: raw.sampleRate === 48000 ? 48000 : 44100,
    // settings saved before the play-along options existed simply get "off"
    beat: raw.beat === true,
    beatStyle: oneOf(raw.beatStyle, BEAT_STYLES, d.beatStyle),
    beatLevel: num(raw.beatLevel, 0, 1, d.beatLevel),
    showChords: raw.showChords === true,
  };
}
