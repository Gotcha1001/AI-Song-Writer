// lib/soundtrackBassPlan.ts
// The Bassline layer, planned: WHICH notes play WHEN. Pure and deterministic (same settings +
// seed = the same notes), no audio in here: the engine (buildBassline) plays the notes with the
// chosen tone.
//
// How it is planned:
//  - The bass follows the chords of the score (the root, the fifth, the third, the octave and a
//    scale note that leads into the next chord).
//  - It follows the arc: a quiet part gets held notes, the middle the style's own pattern, the
//    peaks its busiest version. Before the music has woken up (intensity near 0) it is silent.
//  - It follows the big moments: a held breath just before every peak and a long, heavy note
//    ON the peak (and silence inside a horror build-up's vacuum), so it never fights the drop.
//  - "Kick lock" plays exactly on the drum kicks of the beat plan (the AI beat's kicks too).
//  - It is monophonic: a note never overlaps the next one.
import { clamp, makeRng, mod } from "@/lib/soundtrackMath";
import type { Score } from "@/lib/soundtrackScore";
import type { BassStyle } from "@/lib/soundtrackTypes";

export interface BassNote {
  /** Start, in seconds. */
  t: number;
  dur: number;
  midi: number;
  /** 0..1 */
  vel: number;
  /** Glide into this note from the one before (leading tones). */
  slide: boolean;
}

/** A degree of the chord. "A" leads into the next chord (it is a fifth when there is none). */
type Deg = "R" | "O" | "F" | "T" | "A";
/** step (0..15), length in steps, degree, velocity */
type Ev = readonly [number, number, Deg, number];
type Tiers = readonly [readonly Ev[], readonly Ev[], readonly Ev[]];

const eighths = (deg: (i: number) => Deg, accent = 0.9, soft = 0.62): Ev[] =>
  Array.from(
    { length: 8 },
    (_, i): Ev => [i * 2, 2, deg(i), i % 2 === 0 ? accent : soft],
  );

const PATTERNS: Record<Exclude<BassStyle, "kicklock">, Tiers> = {
  root: [
    [[0, 16, "R", 0.8]],
    [
      [0, 8, "R", 0.85],
      [8, 8, "R", 0.7],
    ],
    [
      [0, 8, "R", 0.95],
      [8, 6, "R", 0.75],
      [14, 2, "A", 0.6],
    ],
  ],
  pulse: [
    [
      [0, 6, "R", 0.8],
      [8, 6, "R", 0.65],
    ],
    eighths(() => "R"),
    eighths((i) => (i === 3 || i === 7 ? "O" : i === 5 ? "F" : "R"), 1),
  ],
  octave: [
    [
      [0, 6, "R", 0.8],
      [8, 6, "O", 0.6],
    ],
    eighths((i) => (i % 2 ? "O" : "R")),
    Array.from(
      { length: 16 },
      (_, i): Ev => [
        i,
        1,
        i % 4 === 2 ? "O" : i === 15 ? "A" : "R",
        i % 4 === 0 ? 1 : i % 2 === 0 ? 0.75 : 0.55,
      ],
    ),
  ],
  walk: [
    [
      [0, 8, "R", 0.8],
      [8, 8, "F", 0.65],
    ],
    [
      [0, 4, "R", 0.9],
      [4, 4, "F", 0.7],
      [8, 4, "R", 0.8],
      [12, 4, "A", 0.7],
    ],
    [
      [0, 4, "R", 1],
      [4, 4, "T", 0.75],
      [8, 4, "F", 0.85],
      [12, 4, "A", 0.8],
    ],
  ],
  gallop: [
    [
      [0, 8, "R", 0.8],
      [8, 8, "R", 0.65],
    ],
    Array.from({ length: 4 }, (_, b): Ev[] => [
      [b * 4, 2, "R", 0.9],
      [b * 4 + 2, 1, "R", 0.6],
      [b * 4 + 3, 1, "R", 0.7],
    ]).flat(),
    Array.from({ length: 4 }, (_, b): Ev[] => [
      [b * 4, 2, "R", 1],
      [b * 4 + 2, 1, "R", 0.65],
      [b * 4 + 3, 1, b === 3 ? "A" : "O", 0.75],
    ]).flat(),
  ],
  syncopated: [
    [
      [0, 6, "R", 0.8],
      [10, 6, "R", 0.65],
    ],
    [
      [0, 3, "R", 0.9],
      [3, 3, "R", 0.7],
      [6, 2, "F", 0.65],
      [10, 3, "R", 0.8],
      [13, 3, "R", 0.65],
    ],
    [
      [0, 3, "R", 1],
      [3, 3, "R", 0.75],
      [6, 2, "F", 0.7],
      [8, 2, "O", 0.7],
      [10, 3, "R", 0.85],
      [13, 3, "A", 0.75],
    ],
  ],
};

/** Plays pcs's interval nearest to `want` semitones above the root (a chord may not have a perfect fifth). */
const interval = (
  root: number,
  pcs: number[],
  want: number,
  alts: number[],
) => {
  const ivs = pcs.map((p) => mod(p - root, 12));
  if (ivs.includes(want)) return want;
  for (const a of alts) if (ivs.includes(a)) return a;
  return want;
};

export interface BassPlanOptions {
  seed: number;
  style: BassStyle;
  /** Times (seconds) of the drum kicks, when the beat is on. Used by "kicklock". */
  kicks?: number[];
}

export function planBass(score: Score, o: BassPlanOptions): BassNote[] {
  const rng = makeRng(`${o.seed}:bassline`);
  const stepSec = score.beat / 4;
  const nBars = Math.max(1, Math.floor(score.duration / score.bar + 1e-6));
  const chordAt = (t: number) =>
    score.chords[
      clamp(
        Math.floor(t / score.chords[0].dur + 1e-9),
        0,
        score.chords.length - 1,
      )
    ];
  const inScale = (m: number) =>
    score.scale.includes(mod(m - score.tonicPc, 12));
  const low = (m: number) => {
    let x = m;
    while (x > 52) x -= 12;
    while (x < 28) x += 12;
    return x;
  };
  const tier = (I: number) => (I < 0.3 ? 0 : I < 0.62 ? 1 : 2);

  const midiOf = (deg: Deg, t: number, lastOfChord: boolean): number => {
    const c = chordAt(t);
    const r = c.bass;
    if (deg === "R") return low(r);
    if (deg === "O") return low(r + 12);
    if (deg === "F") return low(r + interval(c.rootPc, c.pcs, 7, [6, 8]));
    if (deg === "T") return low(r + interval(c.rootPc, c.pcs, 3, [4, 2, 5]));
    // "A": a scale note one or two semitones from the next chord's root, else the fifth
    const nxt = chordAt(t + score.bar);
    if (lastOfChord && nxt && nxt.index !== c.index) {
      const cands = [
        nxt.bass - 1,
        nxt.bass + 1,
        nxt.bass - 2,
        nxt.bass + 2,
      ].filter(inScale);
      if (cands.length)
        return low(
          cands[0] === nxt.bass - 1 || rng.chance(0.6)
            ? cands[0]
            : cands[cands.length - 1],
        );
    }
    return low(r + interval(c.rootPc, c.pcs, 7, [6, 8]));
  };

  let notes: BassNote[] = [];
  const style: BassStyle =
    o.style === "kicklock" && !(o.kicks && o.kicks.length) ? "pulse" : o.style;

  if (style === "kicklock") {
    const ks = [...(o.kicks ?? [])].sort((a, b) => a - b);
    let prev = -1;
    ks.forEach((tk, i) => {
      if (tk - prev < 0.06 || tk >= score.duration) return;
      prev = tk;
      const I = score.intensity(tk);
      if (I < 0.06) return;
      const c = chordAt(tk);
      const barEnd = (Math.floor(tk / score.bar + 1e-9) + 1) * score.bar;
      const lastOfChord = barEnd >= c.start + c.dur - 1e-6;
      const onBeat =
        Math.abs(tk / score.beat - Math.round(tk / score.beat)) < 0.02;
      const nextT = ks[i + 1] ?? tk + score.beat;
      const dur = Math.min(Math.max(nextT - tk, 0.08), score.beat * 1.5) * 0.9;
      const lead =
        lastOfChord && barEnd - tk <= score.beat * 1.01 && rng.chance(0.45);
      const deg: Deg = lead
        ? "A"
        : !onBeat && rng.chance(0.3)
          ? rng.chance(0.5)
            ? "F"
            : "O"
          : "R";
      notes.push({
        t: tk,
        dur,
        midi: midiOf(deg, tk, lastOfChord),
        vel: (onBeat ? 0.9 : 0.7) * (0.55 + 0.45 * I),
        slide: deg === "A",
      });
    });
  } else {
    const pat = PATTERNS[style];
    for (let b = 0; b < nBars; b++) {
      const t0 = b * score.bar;
      const I = score.intensity(t0 + score.bar * 0.5);
      if (I < 0.06) continue;
      const c = chordAt(t0 + 1e-6);
      const lastOfChord = t0 + score.bar >= c.start + c.dur - 1e-6;
      for (const [step, len, deg0, v] of pat[tier(I)]) {
        const t = t0 + step * stepSec;
        const deg: Deg = deg0 === "A" && !lastOfChord ? "F" : deg0;
        notes.push({
          t,
          dur: Math.max(stepSec * len * (len >= 12 ? 0.97 : 0.88), 0.05),
          midi: midiOf(deg, t, lastOfChord),
          vel: clamp(v * (0.55 + 0.45 * I), 0.05, 1),
          slide: deg0 === "A" && lastOfChord,
        });
      }
    }
  }

  /* the big moments: a held breath before every peak and a long heavy note on it, and
     silence in the vacuum of a horror build-up */
  const windows: Array<[number, number]> = [];
  const drops: BassNote[] = [];
  for (const a of score.arrivals) {
    if (a.strength < 0.45) continue;
    windows.push([a.t - score.beat, a.t + score.bar - 1e-6]);
    const c = chordAt(a.t + 1e-6);
    drops.push({
      t: a.t,
      dur: score.bar * 0.97,
      midi: low(c.bass),
      vel: clamp(0.8 + 0.2 * a.strength, 0, 1),
      slide: false,
    });
  }
  for (const bu of score.buildups)
    windows.push([bu.hit - bu.vacuumBeats * score.beat, bu.hit]);
  notes = notes.flatMap((n) => {
    for (const [w0, w1] of windows) {
      if (n.t >= w0 && n.t < w1) return [];
      if (n.t < w0 && n.t + n.dur > w0)
        return [{ ...n, dur: Math.max(w0 - n.t - 0.01, 0.04) }];
    }
    return [n];
  });
  notes.push(...drops);

  /* monophonic: sort, and never let a note run into the next one */
  notes.sort((a, b) => a.t - b.t);
  const out: BassNote[] = [];
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    const next = notes[i + 1];
    const dur = next ? Math.min(n.dur, next.t - n.t - 0.004) : n.dur;
    if (dur < 0.03) continue;
    out.push({ ...n, dur });
  }
  return out;
}
