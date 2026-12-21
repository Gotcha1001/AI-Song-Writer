// lib/soundtrackAiCatalog.ts
// "Describe it" for the Soundtrack page, the browser half:
//
//   buildCatalog()        the list of every choice the engine knows (modes, arcs, voices,
//                         layers, progressions ...), written from the real constants, so the
//                         AI is only ever offered things that exist and can never drift
//                         out of date when a layer or a mode is added
//   applyAiSuggestion()   turns the AI's JSON into valid settings. Whatever the AI says is
//                         only ever a SUGGESTION: every field goes through the same
//                         validator as settings loaded from storage, so a wrong id, a number
//                         out of range or a missing layer can never break the page.
//
// The server half is convex/soundtrackAi.ts. No audio in here.
import { randomSeed } from "@/lib/soundtrackMath";
import { progressionsForMode } from "@/lib/soundtrackProgressions";
import {
  ARC_OPTIONS,
  BASS_STYLES,
  BASS_TONES,
  GUITAR_STYLES,
  BEAT_KITS,
  BEAT_STYLES,
  LAYERS,
  LAYER_IDS,
  MODES,
  MOTIF_VOICES,
  normalizeSettings,
  presetById,
  PRESETS,
  PULSE_STYLES,
  type LayerId,
  type SoundtrackSettings,
} from "@/lib/soundtrackTypes";

/** The longest idea we send (the server checks it too). */
export const MAX_IDEA_CHARS = 400;

/** Every choice the engine offers, as plain text for the AI. */
export function buildCatalog(): string {
  const lines: string[] = [];
  const section = (title: string, rows: string[]) => {
    lines.push("", `${title}:`, ...rows);
  };

  section(
    "MODES (id: feel)",
    MODES.map((m) => `- ${m.id}: ${m.blurb}`),
  );
  section(
    'PROGRESSIONS per mode (id: feel). Use only an id that belongs to the chosen mode, or "auto"',
    MODES.flatMap((m) =>
      progressionsForMode(m.id).map((p) => `- ${p.id}: ${p.feel}`),
    ),
  );
  section(
    "ARCS (id: shape of the piece)",
    ARC_OPTIONS.map((a) => `- ${a.id}: ${a.blurb}`),
  );
  section(
    "MOTIF VOICES (id: what the theme is played on)",
    MOTIF_VOICES.map((v) => `- ${v.id}: ${v.blurb}`),
  );
  section(
    "PULSE STYLES (id: the driving pattern under the music)",
    PULSE_STYLES.map((p) => `- ${p.id}: ${p.blurb}`),
  );
  section(
    "GUITAR STYLES (id: what the driving guitar layer plays, used only when its level is above 0)",
    GUITAR_STYLES.map((g) => `- ${g.id}: ${g.label}. ${g.blurb}`),
  );
  section(
    "BASS STYLES (id: the pattern of the bassline layer, used only when its level is above 0)",
    BASS_STYLES.map((b) => `- ${b.id}: ${b.label}. ${b.blurb}`),
  );
  section(
    "BASS TONES (id: the sound of the bassline layer)",
    BASS_TONES.map((b) => `- ${b.id}: ${b.label}. ${b.blurb}`),
  );
  section(
    "BEAT STYLES (id: the drum pattern, used only when beat is true)",
    BEAT_STYLES.map((b) => `- ${b.id}: ${b.label}. ${b.blurb}`),
  );
  section(
    "BEAT KITS (id: how the drums sound, used only when beat is true)",
    BEAT_KITS.map((k) => `- ${k.id}: ${k.label}. ${k.blurb}`),
  );
  section(
    "LAYERS (id: what it is). Every layer takes a level from 0 (off) to 1",
    LAYERS.map((l) => `- ${l.id}: ${l.label}. ${l.blurb}`),
  );
  section(
    "STYLES the engine already ships, for inspiration",
    PRESETS.map((p) => `- ${p.label} (${p.tag}): ${p.blurb}`),
  );

  // one complete, valid example, taken from a real style
  const ex = presetById("ghosts").settings;
  const example = {
    title: "Cold piano in an empty house",
    keyRoot: ex.keyRoot,
    mode: ex.mode,
    progression: "auto",
    tempo: ex.tempo,
    arc: ex.arc,
    motifVoice: ex.motifVoice,
    pulseStyle: ex.pulseStyle,
    space: ex.space,
    grit: ex.grit,
    darkness: ex.darkness,
    motion: ex.motion,
    layers: ex.layers,
    note: "A lonely felt piano theme, sinking slowly into a cold, breathing room.",
  };
  lines.push("", "EXAMPLE of a complete answer:", JSON.stringify(example));

  return lines.join("\n");
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Fields the AI may set, copied only when it actually gave a value. */
const PLAIN_FIELDS = [
  "title",
  "keyRoot",
  "mode",
  "progression",
  "tempo",
  "arc",
  "motifVoice",
  "pulseStyle",
  "space",
  "grit",
  "darkness",
  "motion",
  "durationSec",
  "guitarStyle",
  "bassStyle",
  "bassTone",
  "beatStyle",
  "beatKit",
  "beatLevel",
  "beatDynamics",
  "beatClimax",
  "beatFeel",
] as const;

/**
 * The person's current settings + the AI's suggestion = the new settings.
 *
 * - everything the AI does not mention stays as it was (length, sample rate, beat kit ...)
 * - the layers are taken whole: a layer the AI left out is OFF, because the AI was asked to
 *   list every layer and a leftover level from the previous piece would not fit the idea
 * - horror is off unless the AI asks for it, voice words are the AI's or empty
 * - the beat is only switched on or off when the AI says so (its style, kit, weight and feel
 *   are only copied when it asks for one)
 * - a new idea drops the AI melody and the AI drums: they were written for the old piece
 * - a new idea gets a new seed, so it gets a new theme
 */
export function applyAiSuggestion(
  current: SoundtrackSettings,
  raw: unknown,
): SoundtrackSettings {
  const r = isObj(raw) ? raw : {};
  const rl = isObj(r.layers) ? r.layers : {};

  const layers = {} as Record<LayerId, number>;
  for (const id of LAYER_IDS) {
    const v = rl[id];
    layers[id] = typeof v === "number" && Number.isFinite(v) ? v : 0;
  }
  // an answer with every layer off would render nothing: fall back to a quiet theme and pads
  if (!LAYER_IDS.some((id) => layers[id] >= 0.01)) {
    layers.motif = 0.8;
    layers.pads = 0.5;
  }

  const merged: Record<string, unknown> = { ...current };
  for (const key of PLAIN_FIELDS) {
    if (r[key] !== undefined) merged[key] = r[key];
  }
  merged.layers = layers;
  merged.seed = randomSeed();
  merged.horror = typeof r.horror === "number" ? r.horror : 0;
  merged.voiceWords = typeof r.voiceWords === "string" ? r.voiceWords : "";
  if (typeof r.beat === "boolean") merged.beat = r.beat;
  // an AI melody and AI drums belong to the piece they were written for
  delete merged.aiTheme;
  delete merged.aiBeat;

  return normalizeSettings(merged);
}
