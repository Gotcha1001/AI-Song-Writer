// lib/soundtrackAiBeat.ts
// "Beat by AI": the browser half. The person has chosen the style, the arc, the tempo and the
// weight of the beat. This file describes exactly that to the AI, together with the SHAPE of
// the piece it has to drive (the sections of the arc with their bars and how intense they
// are, the peaks the drums must build into, and the rhythm of the melody so the drums can
// leave room for it), and checks what comes back. The AI writes DRUMS only: grooves for the
// four tiers, two fills, what to do in each section and how to build into each peak. It never
// touches a setting and makes no sound; the engine plays the arrangement with the kit the
// person chose, so the same settings + seed always give the same file.
//
// The server half is convex/soundtrackAi.ts (writeBeat). No audio in here.
import { beatFingerprint } from "@/lib/soundtrackBeatPlan";
import { contextOf } from "@/lib/soundtrackAiTheme";
import { buildScore, type Score } from "@/lib/soundtrackScore";
import {
  ARC_OPTIONS,
  BEAT_KITS,
  BEAT_STYLES,
  readAiBeat,
  type AiBeat,
  type SoundtrackSettings,
} from "@/lib/soundtrackTypes";

export interface BeatBriefSection {
  name: string;
  /** 1-based bars, inclusive. */
  fromBar: number;
  toBar: number;
  /** "low" | "medium" | "high" (and rising/falling) in words. */
  feel: string;
}

export interface BeatBriefPeak {
  /** 1-based bar the big hit lands on. */
  bar: number;
  seconds: number;
  strength: number;
}

export interface BeatBrief {
  tempo: number;
  barSeconds: number;
  totalBars: number;
  arc: string;
  styleLabel: string;
  styleBlurb: string;
  kitLabel: string;
  dynamics: string;
  climax: string;
  sections: BeatBriefSection[];
  peaks: BeatBriefPeak[];
  /** Sixteen digits: how often the melody starts a note on each sixteenth of the bar. */
  melodyMap: string;
  /** The rest of the song: layers, space, darkness ... */
  context: string;
  horror: boolean;
  /** The arc structure these drums are written for. */
  fp: string;
}

const word = (n: number) => (n < 0.34 ? "low" : n < 0.67 ? "medium" : "high");

/** Where the melody starts its notes inside a bar, as sixteen digits 0 (never) to 9 (always). */
function melodyMapOf(score: Score): string {
  const counts = new Array<number>(16).fill(0);
  let max = 0;
  for (const n of score.melody) {
    const step = Math.round((n.t % score.bar) / (score.beat / 4)) % 16;
    counts[step]++;
    max = Math.max(max, counts[step]);
  }
  if (max === 0) return "0000000000000000";
  return counts.map((c) => String(Math.round((9 * c) / max))).join("");
}

/** Describes the piece to be drummed, from the person's own settings. */
export function beatBriefFor(s: SoundtrackSettings): BeatBrief {
  const score = buildScore(s);
  const nBars = Math.max(1, Math.round(score.duration / score.bar));
  const arc = ARC_OPTIONS.find((a) => a.id === s.arc);
  const style = BEAT_STYLES.find((b) => b.id === s.beatStyle);
  const kit = BEAT_KITS.find((k) => k.id === s.beatKit);

  const sections: BeatBriefSection[] = score.sections.map((sec) => {
    const a = score.intensity(sec.start + (sec.end - sec.start) * 0.15);
    const b = score.intensity(sec.start + (sec.end - sec.start) * 0.85);
    const mid = (a + b) / 2;
    const trend = b - a > 0.15 ? ", rising" : a - b > 0.15 ? ", falling" : "";
    return {
      name: sec.name,
      fromBar: Math.min(nBars, Math.round(sec.start / score.bar) + 1),
      toBar: Math.max(1, Math.min(nBars, Math.round(sec.end / score.bar))),
      feel: `${word(mid)}${trend}`,
    };
  });
  const peaks: BeatBriefPeak[] = score.arrivals
    .filter((a) => a.strength >= 0.45)
    .map((a) => ({
      bar: Math.min(nBars, Math.round(a.t / score.bar) + 1),
      seconds: Math.round(a.t),
      strength: Math.round(a.strength * 100) / 100,
    }));

  return {
    tempo: s.tempo,
    barSeconds: Math.round(score.bar * 10) / 10,
    totalBars: nBars,
    arc: arc ? `${arc.label}. ${arc.blurb}` : s.arc,
    styleLabel: style?.label ?? s.beatStyle,
    styleBlurb: style?.blurb ?? "",
    kitLabel: kit?.label ?? s.beatKit,
    dynamics: word(s.beatDynamics),
    climax: word(s.beatClimax),
    sections,
    peaks,
    melodyMap: melodyMapOf(score),
    context: contextOf(s),
    horror: score.horrorOn,
    fp: beatFingerprint(score),
  };
}

/** A short fingerprint of everything the drums were asked to fit. */
export function beatKey(brief: BeatBrief, mood: string): string {
  const text = JSON.stringify([brief, mood.replace(/\s+/g, " ").trim()]);
  let h = 5381;
  for (let i = 0; i < text.length; i++) {
    h = (Math.imul(h, 33) ^ text.charCodeAt(i)) >>> 0;
  }
  return h.toString(36);
}

/** Checks the AI's answer against the brief; null if it is not a usable arrangement. */
export function acceptAiBeat(brief: BeatBrief, raw: unknown): AiBeat | null {
  if (typeof raw !== "object" || raw === null) return null;
  const parsed = readAiBeat({
    ...(raw as Record<string, unknown>),
    fp: brief.fp,
  });
  if (!parsed) return null;
  // the answer must not list more sections or build-ups than the piece has
  return {
    ...parsed,
    sections: parsed.sections.slice(0, brief.sections.length),
    buildups: parsed.buildups.slice(0, brief.peaks.length),
  };
}
