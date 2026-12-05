// lib/soundtrackChords.ts
// Turns a Score into a bar-by-bar chart: which chord is sounding in every bar, so a
// live player can follow the composition. Pure, no audio, no browser APIs.
//
// The bars are counted from the very start of the file (bar 1 = 0:00) and are exactly
// the bars the drum beat is built on, so the chart and the beat can never disagree.
import { mod } from "@/lib/soundtrackMath";
import { suffixOfQuality } from "@/lib/soundtrackProgressions";
import type { Score, ScoreChord } from "@/lib/soundtrackScore";
import { KEY_NAMES } from "@/lib/soundtrackTypes";

/**
 * "Am", "E♭", "Fsus2", "B♭/A" ... Pass the score's `noteNames` so the root is spelled the
 * way the mode spells it (A Lydian: D♯, never E♭). Under a pedal the bass note is shown
 * after a slash, because the chord is not sitting on its own root.
 */
export function chordSymbol(
  c: Pick<ScoreChord, "rootPc" | "quality"> &
    Partial<Pick<ScoreChord, "suffix" | "bass">>,
  names?: readonly string[],
): string {
  const n = names ?? KEY_NAMES;
  const root = n[mod(c.rootPc, 12)];
  const suffix = c.suffix ?? suffixOfQuality(c.quality);
  const bassPc = c.bass === undefined ? c.rootPc : mod(c.bass, 12);
  return `${root}${suffix}${bassPc === mod(c.rootPc, 12) ? "" : `/${n[bassPc]}`}`;
}

/** The notes of the chord, lowest interval first: A, C, E for Am. */
export function chordNotes(
  c: Pick<ScoreChord, "rootPc" | "pcs">,
  names?: readonly string[],
): string[] {
  const n = names ?? KEY_NAMES;
  return [...c.pcs]
    .sort((a, b) => mod(a - c.rootPc, 12) - mod(b - c.rootPc, 12))
    .map((pc) => n[mod(pc, 12)]);
}

export interface BarCell {
  /** 0-based. Show it as `index + 1`. */
  index: number;
  /** Start of the bar, in seconds. */
  start: number;
  chord: ScoreChord;
  symbol: string;
  notes: string[];
  /** True on the bar where the chord changes (the first bar of each chord). */
  firstOfChord: boolean;
  /** 0-based position of this bar inside its chord. */
  barInChord: number;
  barsPerChord: number;
  section: string;
  /** True on the first bar of a section: the chart draws a heading there. */
  firstOfSection: boolean;
}

/** How many bars each chord lasts (1 to 4: the composer picks it from the tempo). */
export function barsPerChordOf(score: Pick<Score, "chords" | "bar">): number {
  return Math.max(1, Math.round(score.chords[0].dur / score.bar));
}

/** Number of bars that start before the end of the piece. */
export function barCount(score: Pick<Score, "duration" | "bar">): number {
  return Math.max(1, Math.ceil(score.duration / score.bar - 1e-6));
}

/** One cell for every bar of the piece. */
export function buildBarGrid(score: Score): BarCell[] {
  const bpc = barsPerChordOf(score);
  const n = barCount(score);
  const cells: BarCell[] = [];
  let lastSection = "";
  for (let i = 0; i < n; i++) {
    const start = i * score.bar;
    const chord =
      score.chords[Math.min(Math.floor(i / bpc), score.chords.length - 1)];
    const sec =
      score.sections.find(
        (s) => start >= s.start - 1e-6 && start < s.end - 1e-6,
      ) ?? score.sections[score.sections.length - 1];
    const section = sec?.name ?? "";
    cells.push({
      index: i,
      start,
      chord,
      symbol: chordSymbol(chord, score.noteNames),
      notes: chordNotes(chord, score.noteNames),
      firstOfChord: i % bpc === 0,
      barInChord: i % bpc,
      barsPerChord: bpc,
      section,
      firstOfSection: section !== lastSection,
    });
    lastSection = section;
  }
  return cells;
}

/** The bar that contains time `t` (seconds), clamped to the piece. */
export function barAt(score: Score, t: number): number {
  return Math.min(
    barCount(score) - 1,
    Math.max(0, Math.floor(t / score.bar + 1e-6)),
  );
}
