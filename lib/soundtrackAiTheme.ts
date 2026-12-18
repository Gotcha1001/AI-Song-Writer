// lib/soundtrackAiTheme.ts
// "Write a melody with AI": the browser half. The person has already chosen the key, the
// mode, the progression and the instrument by hand. This file describes exactly that to
// the AI (the scale, the four chords and which notes belong to each), and checks what
// comes back. The AI writes NOTES only: four short phrases, one per chord, in scale
// degrees. It never touches a setting. The engine plays the phrases with the instrument
// the person chose, so the same settings + seed always give the same file.
//
// The server half is convex/soundtrackAi.ts. No audio in here.
import { mod } from "@/lib/soundtrackMath";
import { buildScore } from "@/lib/soundtrackScore";
import {
  AI_THEME_PHRASES,
  ARC_OPTIONS,
  BEAT_STYLES,
  DURATION_MAX,
  LAYERS,
  MOTIF_VOICES,
  PULSE_STYLES,
  readAiTheme,
  type AiTheme,
  type SoundtrackSettings,
} from "@/lib/soundtrackTypes";

/** What the AI is told about one chord of the progression. */
export interface ChordBrief {
  step: number;
  /** "Am", "Fmaj7", "Csus2" ... */
  name: string;
  /** The scale degrees (0 = tonic ... 6 = 7th) whose notes are in this chord. */
  tones: number[];
}

/** Everything the AI is told. All of it comes from the person's own settings. */
export interface MelodyBrief {
  /** "A natural minor: A B C D E F G" */
  scale: string;
  mode: string;
  tempo: number;
  /** Who plays it: a motif voice id, or "guitar" when the guitar carries the tune. */
  voice: string;
  voiceLabel: string;
  chords: ChordBrief[];
  /** The rest of the song: arc, layers, space, darkness, beat, guitar ... */
  context: string;
  /** The progression these phrases are written for. */
  fp: string;
}

/** Who will play the melody: the theme's own voice, or the guitar when the theme layer is off. */
function voiceOf(s: SoundtrackSettings): { id: string; label: string } {
  if (s.layers.motif < 0.01 && s.layers.guitarMelody >= 0.01) {
    return { id: "guitar", label: "Haunting electric/clean guitar" };
  }
  const v = MOTIF_VOICES.find((m) => m.id === s.motifVoice);
  return {
    id: s.motifVoice,
    label: v ? `${v.label}: ${v.blurb}` : s.motifVoice,
  };
}

/** Words, not numbers: a small slider nudge should not call for a new melody. */
const amount = (n: number) => (n < 0.34 ? "low" : n < 0.67 ? "medium" : "high");

/** How the rest of the song is set up, so that the melody can suit it. */
export function contextOf(s: SoundtrackSettings): string {
  const arc = ARC_OPTIONS.find((a) => a.id === s.arc);
  const pulse = PULSE_STYLES.find((p) => p.id === s.pulseStyle);
  const on = LAYERS.filter((l) => s.layers[l.id] >= 0.01);
  const guitar = on.filter((l) => /guitar/i.test(l.id));
  const beat = BEAT_STYLES.find((b) => b.id === s.beatStyle);
  return [
    `Arc (shape of the whole piece): ${arc ? `${arc.label}. ${arc.blurb}` : s.arc}`,
    `Layers playing with the melody (level): ${
      on.map((l) => `${l.label} (${amount(s.layers[l.id])})`).join(", ") ||
      "none"
    }`,
    `Pulse: ${
      s.layers.pulse >= 0.01 && pulse
        ? `${pulse.label}. ${pulse.blurb}`
        : "none"
    }`,
    `Space (reverb): ${amount(s.space)}. Darkness: ${amount(s.darkness)}. Grit: ${amount(s.grit)}. Stereo motion: ${amount(s.motion)}.`,
    `Drum beat: ${
      s.beat
        ? `yes, ${beat ? beat.label : s.beatStyle}, ${amount(s.beatLevel)} level`
        : "no"
    }`,
    `Guitar: ${guitar.map((l) => l.label).join(", ") || "none"}`,
    `Horror: ${s.horror >= 0.01 ? amount(s.horror) : "none"}`,
  ].join("\n");
}

/** A short fingerprint of everything the melody was asked to fit. */
export function melodyKey(brief: MelodyBrief, mood: string): string {
  const text = JSON.stringify([brief, mood.replace(/\s+/g, " ").trim()]);
  let h = 5381;
  for (let i = 0; i < text.length; i++) {
    h = (Math.imul(h, 33) ^ text.charCodeAt(i)) >>> 0;
  }
  return h.toString(36);
}

/** True when the theme layer or the guitar melody can actually play a tune. */
export function hasMelodyVoice(s: SoundtrackSettings): boolean {
  return s.layers.motif >= 0.01 || s.layers.guitarMelody >= 0.01;
}

/** Describes the whole song, as chosen, for the AI. */
export function briefFor(s: SoundtrackSettings): MelodyBrief {
  // a long piece, so that every step of the progression has a chord in it
  const score = buildScore({
    ...s,
    aiTheme: undefined,
    durationSec: DURATION_MAX,
  });
  const voice = voiceOf(s);
  const chords: ChordBrief[] = [];
  for (const c of score.chords) {
    if (c.round !== 0 || chords.length >= AI_THEME_PHRASES) continue;
    const tones = score.scale
      .map((off, i) => (c.pcs.includes(mod(off + score.tonicPc, 12)) ? i : -1))
      .filter((i) => i >= 0);
    chords.push({
      step: c.step,
      name: `${score.noteNames[c.rootPc]}${c.suffix}`,
      tones,
    });
  }
  return {
    scale: `${score.noteNames[score.tonicPc]} ${s.mode}: ${score.scale
      .map((off) => score.noteNames[mod(off + score.tonicPc, 12)])
      .join(" ")}`,
    mode: s.mode,
    tempo: s.tempo,
    voice: voice.id,
    voiceLabel: voice.label,
    chords,
    context: contextOf(s),
    fp: score.progressionId,
  };
}

/** Checks the AI's answer against the brief; null if it is not a usable tune. */
export function acceptAiMelody(
  brief: MelodyBrief,
  phrases: unknown,
  note: unknown,
): AiTheme | null {
  return readAiTheme({ fp: brief.fp, phrases, note });
}
