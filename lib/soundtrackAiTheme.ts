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
  DURATION_MAX,
  MOTIF_VOICES,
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

/** Describes the chosen key, mode and progression for the AI. */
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
