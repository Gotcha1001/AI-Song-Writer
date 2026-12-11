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
import { planBuildups, type Buildup } from "@/lib/soundtrackBuildups";
import {
  AUTO_PROGRESSION,
  MODE_SCALES,
  deriveChord,
  progressionById,
  progressionsForMode,
  spellNotes,
  type ChordQuality,
  type ProgStep,
} from "@/lib/soundtrackProgressions";
import {
  TAIL_SECONDS,
  type ArcId,
  type SoundtrackSettings,
} from "@/lib/soundtrackTypes";

/** The seven notes of every mode (the single source of truth is soundtrackProgressions). */
export const SCALES = MODE_SCALES;
export type { ChordQuality };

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
  // Wave after wave: every build-up is bigger than the one before, and each falls back
  // into the dark before the next begins. Made for the horror build-ups.
  spiral: {
    frames: [
      [0, 0.1],
      [0.12, 0.14],
      [0.24, 0.45],
      [0.29, 0.22],
      [0.42, 0.62],
      [0.47, 0.28],
      [0.62, 0.82],
      [0.66, 0.34],
      [0.82, 1],
      [0.9, 0.5],
      [1, 0.06],
    ],
    sections: [
      [0, "Dread"],
      [0.12, "First wave"],
      [0.29, "Second wave"],
      [0.47, "Third wave"],
      [0.66, "The last wave"],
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
  /** How the chord is written after its root: "m", "sus2", "maj7" ... */
  suffix: string;
  /** Pitch classes of the chord, root first. */
  pcs: number[];
  /** The bass note (MIDI), always between A1 and G♯2. Under a pedal it stays on the tonic. */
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
  /** The twelve pitch classes, spelled the way the mode spells them (A Lydian: D♯, G♯). */
  noteNames: string[];
  chords: ScoreChord[];
  sections: ScoreSection[];
  melody: ScoreNote[];
  arrivals: Arrival[];
  rises: Rise[];
  /** The structured horror build-up (at most one, and none unless the horror setting is on). */
  buildups: Buildup[];
  /** True when the horror setting is on (even if no peak was big enough for a build-up). */
  horrorOn: boolean;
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
  const horrorOn = s.horror > 0.02;

  /* ---- chords ---- */
  const barsPerChord = clamp(Math.round(9 / bar), 1, 4);
  const chordDur = barsPerChord * bar;
  // A progression chosen by the person (if it belongs to this mode), else one picked by
  // the seed. The pick is always drawn, so choosing one never shifts the other random choices.
  const autoPick = rng.pick(progressionsForMode(s.mode));
  const chosen =
    s.progression !== AUTO_PROGRESSION
      ? progressionById(s.progression)
      : undefined;
  const prog = chosen && chosen.mode === s.mode ? chosen : autoPick;
  // Colour each plain step once, so the progression repeats the same way every round. The
  // colour is built from the mode's own notes, so it can never leave the mode (an add9 or
  // sus2 that the mode cannot give honestly stays a plain triad).
  const stepsUsed: ProgStep[] = prog.steps.map((st) => {
    const roll = rng.next();
    const pick = rng.next();
    if (st.ext || prog.pedal) return st;
    const plain = deriveChord(s.keyRoot, scale, st.d);
    if (plain.quality === "m" && roll < 0.3)
      return { d: st.d, ext: "add9" as const };
    if (plain.quality === "M" && roll < 0.25)
      return {
        d: st.d,
        ext: pick < 0.5 ? ("add9" as const) : ("sus2" as const),
      };
    return st;
  });
  const chords: ScoreChord[] = [];
  const count = Math.max(1, Math.ceil(D / chordDur));
  const pedalBass = 33 + mod(s.keyRoot - 33, 12);
  for (let i = 0; i < count; i++) {
    const step = i % stepsUsed.length;
    const st = stepsUsed[step];
    const c = deriveChord(s.keyRoot, scale, st.d, st.ext);
    chords.push({
      index: i,
      start: i * chordDur,
      dur: chordDur,
      rootPc: c.rootPc,
      quality: c.quality,
      suffix: c.suffix,
      pcs: c.pcs,
      bass: prog.pedal ? pedalBass : 33 + mod(c.rootPc - 33, 12),
      step,
      round: Math.floor(i / stepsUsed.length),
    });
  }

  /* ---- sections, rises and arrivals ---- */
  const sections: ScoreSection[] = arc.sections.map(([x, name], i) => ({
    name,
    start: x * D,
    end: (arc.sections[i + 1]?.[0] ?? 1) * D,
  }));
  let rises: Rise[] = [];
  let arrivals: Arrival[] = [];
  /** The frame each arrival lands on, so the arc can be levelled up to it. */
  let arrivalFrames: number[] = [];
  for (let i = 0; i < arc.frames.length - 1; i++) {
    const [x0, y0] = arc.frames[i];
    const [x1, y1] = arc.frames[i + 1];
    if (y1 - y0 >= 0.2) {
      // With horror on, every arrival lands exactly on the first beat of a bar, so the
      // build-up, the braam, the boom and the drum beat all hit together, and the groove
      // comes back in on the one instead of in the middle of a bar.
      const at = s.horror > 0.02 ? Math.round((x1 * D) / bar) * bar : x1 * D;
      rises.push({ start: x0 * D, end: at, to: y1 });
      arrivals.push({ t: at, strength: y1 });
      arrivalFrames.push(i + 1);
    }
  }

  /* ---- horror: ONE build-up, ONE gap ---- */
  // A horror piece has a single build-up (to the biggest peak) and a single gap in it (the
  // vacuum right before the hit). So only that peak is kept as an arrival, and the intensity
  // never falls back before it: an arc like "spiral" climbs and drops several times, and
  // every drop was a second, shorter gap in the build-up. After the peak the arc is free to
  // fall as it likes (that is the aftermath, not a gap).
  let frames = arc.frames;
  if (horrorOn) {
    let keep = -1;
    arrivals.forEach((a, i) => {
      // the strongest peak; on a tie the later one, which has the most room to build
      if (keep < 0 || a.strength >= arrivals[keep].strength - 1e-9) keep = i;
    });
    let peakFrame = 0;
    arc.frames.forEach(([, y], i) => {
      if (y > arc.frames[peakFrame][1] + 1e-9) peakFrame = i;
    });
    if (keep >= 0) {
      peakFrame = arrivalFrames[keep];
      arrivals = [arrivals[keep]];
      rises = [rises[keep]];
      arrivalFrames = [arrivalFrames[keep]];
    }
    frames = arc.frames.map(([x, y], i) => {
      if (i > peakFrame) return [x, y] as [number, number];
      let top = y;
      for (let k = 0; k < i; k++) top = Math.max(top, arc.frames[k][1]);
      return [x, top] as [number, number];
    });
  }
  const intensity = makeIntensity(frames, D);

  const buildups = planBuildups(
    { duration: D, beat, bar, arrivals, rises },
    s.horror,
    makeRng(`${s.seed}:buildups`),
    s.horrorMode,
  );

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
    noteNames: spellNotes(s.keyRoot, scale),
    chords,
    sections,
    melody,
    arrivals,
    rises,
    buildups,
    horrorOn,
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
