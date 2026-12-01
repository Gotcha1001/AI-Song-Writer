// lib/soundtrackScore.ts
// The "composer": turns the settings into a plan (a Score) with no audio in it.
//
//   - an INTENSITY ARC: how big the piece is at every moment (0 = a whisper,
//     1 = the climax). Every layer reads it to decide how loud, bright and busy
//     to be, so the whole piece swells and fades together.
//   - a CHORD PROGRESSION in the chosen key and mode, each chord lasting a few bars
//   - a THEME: one short phrase per chord, remembered, so it comes back when the
//     progression repeats (that is what makes it feel like a tune, not noise)
//   - ARRIVALS: the moments a rise lands on a peak. Braams, booms and risers use them.
//
// Pure and deterministic: same settings + seed = same Score.
import {
  clamp,
  makeRng,
  mod,
  smoothstep,
  type Rng,
} from "@/lib/soundtrackMath";
import {
  TAIL_SECONDS,
  type ArcId,
  type ModeId,
  type SoundtrackSettings,
} from "@/lib/soundtrackTypes";

export const SCALES: Record<ModeId, number[]> = {
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  major: [0, 2, 4, 5, 7, 9, 11],
  harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
};

export type ChordQuality =
  | "m"
  | "M"
  | "sus2"
  | "sus4"
  | "m7"
  | "madd9"
  | "Madd9"
  | "5"
  | "maj7"
  | "dim";

const QUALITY: Record<ChordQuality, number[]> = {
  m: [0, 3, 7],
  M: [0, 4, 7],
  sus2: [0, 2, 7],
  sus4: [0, 5, 7],
  m7: [0, 3, 7, 10],
  madd9: [0, 3, 7, 2],
  Madd9: [0, 4, 7, 2],
  "5": [0, 7],
  maj7: [0, 4, 7, 11],
  dim: [0, 3, 6],
};

type Step = [semitones: number, quality: ChordQuality];

const PROGRESSIONS: Record<ModeId, Step[][]> = {
  minor: [
    [
      [0, "m"],
      [8, "M"],
      [3, "M"],
      [10, "M"],
    ],
    [
      [0, "m"],
      [5, "m"],
      [8, "M"],
      [10, "M"],
    ],
    [
      [0, "m"],
      [8, "M"],
      [5, "m"],
      [7, "m"],
    ],
    [
      [0, "m"],
      [10, "M"],
      [8, "M"],
      [10, "M"],
    ],
    [
      [0, "madd9"],
      [3, "Madd9"],
      [8, "M"],
      [10, "sus2"],
    ],
  ],
  dorian: [
    [
      [0, "m"],
      [5, "M"],
      [0, "m"],
      [10, "M"],
    ],
    [
      [0, "m7"],
      [5, "M"],
      [3, "M"],
      [10, "M"],
    ],
    [
      [0, "m"],
      [10, "M"],
      [5, "M"],
      [0, "m"],
    ],
  ],
  phrygian: [
    [
      [0, "m"],
      [1, "M"],
      [0, "m"],
      [10, "M"],
    ],
    [
      [0, "m"],
      [1, "M"],
      [3, "M"],
      [1, "M"],
    ],
    [
      [0, "m"],
      [8, "M"],
      [1, "M"],
      [0, "m"],
    ],
  ],
  lydian: [
    [
      [0, "M"],
      [2, "M"],
      [0, "M"],
      [11, "m"],
    ],
    [
      [0, "M"],
      [2, "M"],
      [7, "M"],
      [9, "m"],
    ],
    [
      [0, "Madd9"],
      [7, "M"],
      [4, "m"],
      [2, "M"],
    ],
  ],
  major: [
    [
      [0, "M"],
      [7, "M"],
      [9, "m"],
      [5, "M"],
    ],
    [
      [0, "M"],
      [5, "M"],
      [9, "m"],
      [7, "M"],
    ],
    [
      [0, "M"],
      [9, "m"],
      [5, "M"],
      [7, "M"],
    ],
  ],
  harmonicMinor: [
    [
      [0, "m"],
      [8, "M"],
      [7, "M"],
      [0, "m"],
    ],
    [
      [0, "m"],
      [5, "m"],
      [7, "M"],
      [0, "m"],
    ],
    [
      [0, "m"],
      [8, "M"],
      [5, "m"],
      [7, "M"],
    ],
  ],
};

interface ArcDef {
  frames: Array<[number, number]>;
  sections: Array<[number, string]>;
}

const ARCS: Record<ArcId, ArcDef> = {
  slowburn: {
    frames: [
      [0, 0.1],
      [0.17, 0.2],
      [0.4, 0.4],
      [0.62, 0.62],
      [0.72, 1],
      [0.84, 0.95],
      [0.9, 0.5],
      [1, 0.1],
    ],
    sections: [
      [0, "Awakening"],
      [0.17, "Gathering"],
      [0.4, "Ascent"],
      [0.72, "Climax"],
      [0.88, "Afterglow"],
    ],
  },
  elegy: {
    frames: [
      [0, 0.12],
      [0.25, 0.28],
      [0.5, 0.5],
      [0.62, 0.62],
      [0.78, 0.32],
      [1, 0.08],
    ],
    sections: [
      [0, "Solitude"],
      [0.25, "Memory"],
      [0.5, "Swell"],
      [0.78, "Release"],
    ],
  },
  unease: {
    frames: [
      [0, 0.1],
      [0.2, 0.2],
      [0.42, 0.28],
      [0.58, 0.35],
      [0.66, 0.9],
      [0.74, 0.45],
      [0.9, 0.2],
      [1, 0.1],
    ],
    sections: [
      [0, "Dormant"],
      [0.2, "Something stirs"],
      [0.58, "Contact"],
      [0.66, "Alarm"],
      [0.74, "Aftermath"],
      [0.9, "Silence"],
    ],
  },
  crescendo: {
    frames: [
      [0, 0.08],
      [0.3, 0.25],
      [0.6, 0.55],
      [0.82, 1],
      [0.9, 0.85],
      [1, 0.08],
    ],
    sections: [
      [0, "Stillness"],
      [0.3, "Gathering"],
      [0.6, "Rising"],
      [0.82, "Peak"],
      [0.92, "Dissolve"],
    ],
  },
};

export interface ScoreChord {
  index: number;
  start: number;
  dur: number;
  rootPc: number;
  quality: ChordQuality;
  /** Pitch classes of the chord, root first. */
  pcs: number[];
  /** The bass note (MIDI), always between A1 and G♯2. */
  bass: number;
  /** Which step of the progression this is (0-3): the theme repeats per step. */
  step: number;
  /** How many times the progression has already gone round. */
  round: number;
}

export interface ScoreSection {
  name: string;
  start: number;
  end: number;
}

export interface ScoreNote {
  t: number;
  dur: number;
  midi: number;
  /** 0..1 */
  vel: number;
}

export interface Arrival {
  t: number;
  /** Intensity of the peak that this arrival lands on. */
  strength: number;
}

export interface Rise {
  start: number;
  end: number;
  to: number;
}

export interface Score {
  duration: number;
  /** Rendered length: the piece plus the reverb tail. */
  totalLength: number;
  bpm: number;
  beat: number;
  bar: number;
  tonicPc: number;
  scale: number[];
  chords: ScoreChord[];
  sections: ScoreSection[];
  melody: ScoreNote[];
  arrivals: Arrival[];
  rises: Rise[];
  /** Intensity 0..1 at time t (seconds). */
  intensity(t: number): number;
}

function makeIntensity(
  frames: Array<[number, number]>,
  duration: number,
): (t: number) => number {
  return (t) => {
    const x = clamp(t / duration, 0, 1);
    for (let i = 0; i < frames.length - 1; i++) {
      const [x0, y0] = frames[i];
      const [x1, y1] = frames[i + 1];
      if (x <= x1) {
        const u = x1 === x0 ? 1 : (x - x0) / (x1 - x0);
        return y0 + (y1 - y0) * smoothstep(u);
      }
    }
    return frames[frames.length - 1][1];
  };
}

/** Rhythm cells for a window of 8 beats: [onset, length] in beats. */
const CELLS: Array<Array<[number, number]>> = [
  [
    [0, 3],
    [3, 1],
    [4, 4],
  ],
  [
    [0, 2],
    [2, 2],
    [4, 2],
    [6, 2],
  ],
  [
    [0, 1.5],
    [1.5, 1.5],
    [3, 1],
    [4, 4],
  ],
  [
    [0, 4],
    [4, 2],
    [6, 2],
  ],
  [
    [0, 1],
    [1, 1],
    [2, 2],
    [4, 4],
  ],
  [
    [1, 3],
    [4, 4],
  ],
];

const MELODY_LO = 60;
const MELODY_HI = 86;

export function buildScore(s: SoundtrackSettings): Score {
  const rng = makeRng(`${s.seed}:score`);
  const D = s.durationSec;
  const scale = SCALES[s.mode];
  const beat = 60 / s.tempo;
  const bar = beat * 4;
  const arc = ARCS[s.arc];
  const intensity = makeIntensity(arc.frames, D);

  /* ---- chords ---- */
  const barsPerChord = clamp(Math.round(9 / bar), 1, 4);
  const chordDur = barsPerChord * bar;
  const prog = rng.pick(PROGRESSIONS[s.mode]);
  // choose the colour of each step once, so the progression repeats the same way
  const colour = prog.map(([, q]) => {
    if (q === "m" && rng.chance(0.4)) return "madd9" as ChordQuality;
    if (q === "M" && rng.chance(0.3))
      return rng.pick(["Madd9", "sus2"] as const);
    return q;
  });
  const chords: ScoreChord[] = [];
  const count = Math.max(1, Math.ceil(D / chordDur));
  for (let i = 0; i < count; i++) {
    const step = i % prog.length;
    const rootPc = mod(s.keyRoot + prog[step][0], 12);
    const quality = colour[step];
    chords.push({
      index: i,
      start: i * chordDur,
      dur: chordDur,
      rootPc,
      quality,
      pcs: QUALITY[quality].map((n) => mod(rootPc + n, 12)),
      bass: 33 + mod(rootPc - 33, 12),
      step,
      round: Math.floor(i / prog.length),
    });
  }

  /* ---- sections, rises and arrivals ---- */
  const sections: ScoreSection[] = arc.sections.map(([x, name], i) => ({
    name,
    start: x * D,
    end: (arc.sections[i + 1]?.[0] ?? 1) * D,
  }));
  const rises: Rise[] = [];
  const arrivals: Arrival[] = [];
  for (let i = 0; i < arc.frames.length - 1; i++) {
    const [x0, y0] = arc.frames[i];
    const [x1, y1] = arc.frames[i + 1];
    if (y1 - y0 >= 0.2) {
      rises.push({ start: x0 * D, end: x1 * D, to: y1 });
      arrivals.push({ t: x1 * D, strength: y1 });
    }
  }

  /* ---- the theme ---- */
  const melody = composeMelody(
    chords,
    scale,
    s.keyRoot,
    beat,
    barsPerChord,
    intensity,
    rng,
  );

  return {
    duration: D,
    totalLength: D + TAIL_SECONDS,
    bpm: s.tempo,
    beat,
    bar,
    tonicPc: s.keyRoot,
    scale,
    chords,
    sections,
    melody,
    arrivals,
    rises,
    intensity,
  };
}

/** Scale degree (any integer) → MIDI note. Degree 0 = the tonic in the octave of C3. */
export function degreeToMidi(
  d: number,
  tonicPc: number,
  scale: number[],
): number {
  return 48 + tonicPc + 12 * Math.floor(d / 7) + scale[mod(d, 7)];
}

function composeMelody(
  chords: ScoreChord[],
  scale: number[],
  tonicPc: number,
  beat: number,
  barsPerChord: number,
  intensity: (t: number) => number,
  rng: Rng,
): ScoreNote[] {
  const windowBeats = barsPerChord * 4;
  const midi = (d: number) => degreeToMidi(d, tonicPc, scale);
  const degrees: number[] = [];
  for (let d = -7; d < 30; d++) {
    const m = midi(d);
    if (m >= MELODY_LO && m <= MELODY_HI) degrees.push(d);
  }
  const centre = degrees[Math.floor(degrees.length * 0.45)];

  interface Phrase {
    notes: Array<{ at: number; len: number; deg: number }>;
  }
  const phrases = new Map<number, Phrase>();
  let prev = centre;

  const chordToneDegrees = (c: ScoreChord) =>
    degrees.filter((d) => c.pcs.includes(mod(midi(d), 12)));

  const makePhrase = (c: ScoreChord): Phrase => {
    const cell = rng.pick(CELLS);
    const k = windowBeats / 8;
    const tones = chordToneDegrees(c);
    const nearest = (target: number) =>
      [...tones].sort((a, b) => Math.abs(a - target) - Math.abs(b - target));
    const first = nearest(prev)[rng.chance(0.3) ? 1 : 0] ?? centre;
    const notes: Phrase["notes"] = [];
    let cur = first;
    cell.forEach(([at, len], i) => {
      if (i === 0) cur = first;
      else {
        const step = rng.weighted(
          [-3, -2, -1, 0, 1, 2, 3],
          [0.05, 0.16, 0.28, 0.04, 0.26, 0.16, 0.05],
        );
        const next = cur + step;
        cur = degrees.includes(next) ? next : cur - step;
        if (!degrees.includes(cur)) cur = first;
      }
      // the last note settles on a chord tone
      const last = i === cell.length - 1;
      const deg = last ? (nearest(cur)[0] ?? cur) : cur;
      if (last) cur = deg;
      notes.push({ at: at * k, len: len * k, deg });
    });
    prev = cur;
    return { notes };
  };

  const out: ScoreNote[] = [];
  for (const c of chords) {
    let phrase = phrases.get(c.step);
    if (!phrase) {
      phrase = makePhrase(c);
      phrases.set(c.step, phrase);
    }
    const I0 = intensity(c.start);
    phrase.notes.forEach((n, i) => {
      let deg = n.deg;
      // on later rounds the theme sometimes changes its last note: a small variation
      if (c.round > 0 && i === phrase.notes.length - 1 && rng.chance(0.3)) {
        const alt = deg + rng.pick([-1, 1]);
        if (degrees.includes(alt)) deg = alt;
      }
      // when the piece is almost silent, play only the first note of the phrase
      if (I0 < 0.16 && i > 0 && c.round < 1) return;
      const t = c.start + n.at * beat;
      const I = intensity(t);
      out.push({
        t,
        dur: n.len * beat,
        midi: midi(deg),
        vel: clamp(0.34 + 0.6 * I + rng.range(-0.05, 0.05), 0.2, 1),
      });
    });
  }
  return out;
}
