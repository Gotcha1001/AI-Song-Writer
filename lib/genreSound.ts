// lib/genreSound.ts
// What a genre SOUNDS like: which drum kit, which bass / pad / guitar samples,
// which ambient bed and which room. Pure data; the audio code reads it.
//
//   industrial  distorted TR-909 + LinnDrum drums, harsh synth bass, cold synth
//               strings, distortion guitar, the NIN-style "machine" bed
//   metal       DDD-1 slammed drums, pick bass, distortion guitar, dark bed
//   trance      clean TR-909, synth bass, sweep pad, bright wide bed
//   dubstep     808 sub kicks + distorted snare, sub bass, halo pad, dark bed
//
// Every other genre keeps the standard band and the original mystical bed.
import type { AtmosphereCharacter } from "@/lib/atmosphere";
import { getGenreStyle, type GenreStyle } from "@/lib/genreArrangement";
import type { DrumStyle, SampleKind, SampleNeeds } from "@/lib/sampleBank";

export interface SoundProfile {
  style: GenreStyle | null;
  /** Which drum kit plays. */
  drums: DrumStyle;
  /** Which sample plays the bass line. */
  bass: SampleKind;
  /** Which sample plays the string / pad layer. */
  strings: SampleKind;
  /** Which sample plays the rhythm guitar. */
  guitar: SampleKind;
  /** The ambient bed under the song. */
  atmosphere: AtmosphereCharacter;
  /** Drum and guitar parts are part of the genre: switched on by default. */
  bandDefaults: { drums: boolean; guitar: boolean };
}

const STANDARD: SoundProfile = {
  style: null,
  drums: "default",
  bass: "bass",
  strings: "strings",
  guitar: "guitar",
  atmosphere: "mystic",
  bandDefaults: { drums: false, guitar: false },
};

const PROFILES: Record<GenreStyle, SoundProfile> = {
  industrial: {
    style: "industrial",
    drums: "industrial",
    bass: "bassSynth",
    strings: "synthStrings",
    guitar: "gtrDist",
    atmosphere: "industrial",
    bandDefaults: { drums: true, guitar: true },
  },
  metal: {
    style: "metal",
    drums: "metal",
    bass: "bassPick",
    strings: "strings",
    guitar: "gtrDist",
    atmosphere: "dark",
    bandDefaults: { drums: true, guitar: true },
  },
  trance: {
    style: "trance",
    drums: "trance",
    bass: "bassSub",
    strings: "padSweep",
    guitar: "gtrMuted",
    atmosphere: "trance",
    bandDefaults: { drums: true, guitar: false },
  },
  dubstep: {
    style: "dubstep",
    drums: "dubstep",
    bass: "bassSub",
    strings: "padHalo",
    guitar: "gtrMuted",
    atmosphere: "dark",
    bandDefaults: { drums: true, guitar: false },
  },
};

export function soundProfileFor(genre?: string): SoundProfile {
  const style = getGenreStyle(genre);
  return style ? PROFILES[style] : STANDARD;
}

/** What has to be loaded before this genre can play without gaps. */
export function sampleNeedsFor(genre?: string): SampleNeeds {
  const p = soundProfileFor(genre);
  const kinds = [p.bass, p.strings, p.guitar].filter(
    (k) => k !== "bass" && k !== "strings" && k !== "guitar",
  );
  return { drums: p.drums, kinds: [...new Set(kinds)] };
}
