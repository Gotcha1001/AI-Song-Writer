// lib/soundtrackTheme.ts
// The THEME composer: the tune that the piano (and the other theme voices) play.
//
// The old theme was a random walk: one of six rhythms per chord, steps up and down
// by chance, and a chord tone on the last note every time. It was pleasant and
// generic. This composer writes the way a film composer writes a haunting tune:
//
//   - ONE small idea (a rhythm and a shape) is invented, then the progression
//     is told as a little story with it:
//        step 0  STATEMENT  the idea itself
//        step 1  ANSWER     the same idea, moved or turned upside down
//        step 2  CLIMB      the idea reaches up (the highest note of the piece)
//        last    CADENCE    a sparse, falling sigh that often does NOT resolve
//   - phrases have a CONTOUR (arch, falling lament, rise, wave) that steers the walk
//   - strong beats land on chord tones, or on a SUSPENSION that hangs one step
//     above a chord tone and sinks onto it: that is where the ache comes from
//   - long notes are chord tones, short notes may pass through any note of the mode;
//     the colour note of the mode (b2 of Phrygian, #4 of Lydian ...) is allowed
//     on long notes now and then
//   - a leap is always followed by a step back the other way
//   - there is SILENCE: cells that leave half the window empty
//   - on later rounds the theme is varied (ornament, echo, thinned, lifted)
//   - the last chord of the piece is a single tonic that rings into the tail
//
// It also writes an ANSWER line (`counter`): two soft falling notes in the gap after
// each phrase. The guitar plays it, so the guitar answers the piano instead of
// doubling it.
//
// Pure and deterministic: the same inputs and the same rng give the same theme.
import { clamp, mod, type Rng } from "@/lib/soundtrackMath";
import type { ScoreChord, ScoreNote } from "@/lib/soundtrackScore";
import type { AiNote, ModeId } from "@/lib/soundtrackTypes";

/** Rhythm cell for a window of 8 beats: [onset, length] in beats. */
type Cell = Array<[number, number]>;
type Role = "statement" | "answer" | "climb" | "cadence";
const VARIATIONS = ["none", "ornament", "echo", "thin", "lift"] as const;
type Variation = (typeof VARIATIONS)[number];

/** A phrase idea: a rhythm and the steps (in scale degrees) between its notes. */
interface Idea {
  cell: Cell;
  steps: number[];
}

/** One note of a phrase, in beats from the start of the chord window. */
interface PNote {
  at: number;
  len: number;
  /** Scale degree (0 = the tonic in the octave of C3, counted along the mode). */
  deg: number;
  /** A suspension: a non-chord note that hangs and then sinks onto a chord tone. */
  susp: boolean;
}

/** Busy-ish cells for statements, answers and climbs. */
const BUSY: Cell[] = [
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
  // a quick pick-up into one very long note
  [
    [0, 1.5],
    [1.5, 0.5],
    [2, 6],
  ],
  // a breath first, then the line
  [
    [1.5, 1],
    [2.5, 1.5],
    [4, 4],
  ],
];

/** A statement needs enough notes to be a tune: at least three. */
const STATEMENT_CELLS = BUSY.filter((c) => c.length >= 3);

/** Sparse cells for cadences: they leave a lot of the window empty. */
const SPARSE: Cell[] = [
  [
    [0, 5],
    [5, 3],
  ],
  [
    [0, 3],
    [3, 1],
  ],
  [
    [0, 2],
    [2, 2],
  ],
  [
    [2, 2],
    [4, 4],
  ],
];

/** Shapes of a phrase: how far above or below its start it wants to be at x = 0..1. */
const CONTOURS: ReadonlyArray<{ w: number; f: (u: number) => number }> = [
  { w: 0.3, f: (u) => Math.sin(Math.PI * u) * 2.5 }, // arch
  { w: 0.35, f: (u) => 1.5 - 3 * u }, // falling lament
  { w: 0.15, f: (u) => 3 * u - 1.5 }, // rise
  { w: 0.2, f: (u) => Math.sin(2 * Math.PI * u) * 2 }, // wave
];

/** The note (index 0-6 of the mode) that gives each mode its colour. */
const COLOUR: Record<ModeId, number> = {
  minor: 5, // the b6
  dorian: 5, // the raised 6
  phrygian: 1, // the b2
  lydian: 3, // the #4
  major: 3, // the 4th, hanging over the tonic
  harmonicMinor: 6, // the leading note against the b6
};

/** How likely a phrase is to open on a suspension, by role. */
const SUSP_CHANCE: Record<Role, number> = {
  statement: 0.3,
  answer: 0.35,
  climb: 0.2,
  cadence: 0.4,
};

export interface ThemeInput {
  chords: ScoreChord[];
  mode: ModeId;
  /** Scale degree (any integer) → MIDI note. */
  midiOf: (deg: number) => number;
  /** The range of the theme, as MIDI notes. */
  lo: number;
  hi: number;
  beat: number;
  barsPerChord: number;
  /** Length of the piece in seconds (without the reverb tail). */
  duration: number;
  intensity: (t: number) => number;
  rng: Rng;
  /**
   * A melody written by the AI: one phrase per step of the progression. When it is given,
   * these notes ARE the theme (the rules below only repair, vary and answer it); when it is
   * not, the theme is composed by the rules.
   */
  aiPhrases?: AiNote[][];
}

export interface Theme {
  /** The tune. */
  melody: ScoreNote[];
  /** The soft answers in the gaps after the phrases (for the guitar). */
  counter: ScoreNote[];
}

export function composeTheme(a: ThemeInput): Theme {
  const { chords, rng, beat, intensity, midiOf: midi } = a;
  const windowBeats = a.barsPerChord * 4;
  const k = windowBeats / 8;

  /* ---- the notes the theme may use ---- */
  const degrees: number[] = [];
  for (let d = -7; d < 30; d++) {
    const m = midi(d);
    if (m >= a.lo && m <= a.hi) degrees.push(d);
  }
  const degLo = degrees[0];
  const degHi = degrees[degrees.length - 1];
  const centre = degrees[Math.floor(degrees.length * 0.45)];
  const colour = COLOUR[a.mode];
  const inRange = (d: number) => d >= degLo && d <= degHi;
  const clampDeg = (d: number) => clamp(d, degLo, degHi);
  const pcOf = (d: number) => mod(midi(d), 12);
  const toneDegs = (c: ScoreChord) =>
    degrees.filter((d) => c.pcs.includes(pcOf(d)));
  /** The `skip`-th closest entry of `list` to `target` (ties go to the lower one). */
  const nearest = (list: number[], target: number, skip = 0) =>
    [...list].sort(
      (x, y) => Math.abs(x - target) - Math.abs(y - target) || x - y,
    )[skip] ??
    list[0] ??
    target;

  /* ---- who plays which part of the story ---- */
  const nSteps = chords.reduce((m, c) => Math.max(m, c.step), 0) + 1;
  const roleOf = (step: number): Role => {
    if (nSteps === 1 || step === 0) return "statement";
    if (step === nSteps - 1) return "cadence";
    return step % 2 === 1 ? "answer" : "climb";
  };

  /* ---- ideas ---- */
  const fit = (steps: number[], n: number) =>
    Array.from({ length: Math.max(0, n - 1) }, (_, i) =>
      steps.length ? steps[i % steps.length] : 1,
    );

  const makeStatement = (): Idea => {
    const cell = rng.pick(STATEMENT_CELLS);
    const n = cell.length;
    const contour = rng.weighted(
      CONTOURS,
      CONTOURS.map((c) => c.w),
    );
    const steps: number[] = [];
    let pos = 0;
    let prev = 0;
    for (let i = 1; i < n; i++) {
      const want = contour.f(i / (n - 1));
      let step: number;
      if (Math.abs(prev) >= 3) {
        // after a leap, step back the other way
        step = -Math.sign(prev) * rng.pick([1, 1, 2]);
      } else {
        const items = [-3, -2, -1, 1, 2, 3];
        const base = [0.05, 0.14, 0.3, 0.28, 0.17, 0.06];
        const w = items.map(
          (s, j) => base[j] * Math.exp(-Math.abs(pos + s - want) / 2),
        );
        step = rng.weighted(items, w);
      }
      steps.push(step);
      pos += step;
      prev = step;
    }
    return { cell, steps };
  };

  const derive = (base: Idea, role: Role): Idea => {
    if (role === "answer") {
      // the same idea, moved by the new chord, and turned upside down now and then
      const flip = rng.chance(0.4);
      const cell = rng.chance(0.7) ? base.cell : rng.pick(BUSY);
      const steps = fit(base.steps, cell.length).map((s) => (flip ? -s : s));
      return { cell, steps };
    }
    if (role === "climb") {
      // the same rhythm, but it reaches up first
      const steps = fit(base.steps, base.cell.length).map((s, i) =>
        i === 0 ? 3 : s,
      );
      return { cell: base.cell, steps };
    }
    // cadence: few notes, sinking
    const cell = rng.pick(SPARSE);
    const steps = Array.from({ length: cell.length - 1 }, () =>
      rng.weighted([-1, -2, 1], [0.65, 0.25, 0.1]),
    );
    return { cell, steps };
  };

  /* ---- turning an idea into notes over one chord ---- */
  const realize = (
    c: ScoreChord,
    idea: Idea,
    role: Role,
    hint: number,
  ): PNote[] => {
    const tones = toneDegs(c);
    const n = idea.cell.length;
    const first = nearest(tones, hint, rng.chance(0.25) ? 1 : 0);

    // a suspension: open one step above a chord tone, then sink onto it
    let startDeg = first;
    let susp = false;
    if (n > 1 && rng.chance(SUSP_CHANCE[role])) {
      const s = first + 1;
      if (inRange(s) && !tones.includes(s)) {
        startDeg = s;
        susp = true;
      }
    }

    const out: PNote[] = [
      {
        at: idea.cell[0][0] * k,
        len: idea.cell[0][1] * k,
        deg: startDeg,
        susp,
      },
    ];
    let cur = first;
    for (let i = 1; i < n; i++) {
      const [onset, length] = idea.cell[i];
      let deg: number;
      if (i === 1 && susp) {
        deg = first; // the resolution
      } else {
        const step = idea.steps[i - 1] ?? 1;
        let d = cur + step;
        if (!inRange(d)) d = cur - step; // bounce off the ends of the range
        deg = clampDeg(d);
        const long = length * k >= 2;
        const last = i === n - 1;
        if (last) {
          if (role === "cadence" && rng.chance(0.55)) {
            // an open ending: the 2nd or the 5th of the key, left hanging
            const open = degrees.filter((x) => [1, 4].includes(mod(x, 7)));
            deg = nearest(open, cur);
            if (deg === cur) deg = nearest(open, cur, 1);
          } else {
            // the last note settles on a chord tone
            deg = nearest(tones, deg);
          }
        } else if (long && !tones.includes(deg)) {
          // long notes are chord tones, except for the colour of the mode now and then
          const keep =
            mod(deg, 7) === colour && rng.chance(role === "climb" ? 0.5 : 0.25);
          if (!keep) deg = nearest(tones, deg);
        }
      }
      // a repeated note is rare (a pick-up at most), and never three in a row
      const before = out[out.length - 1].deg;
      if (deg === before && !(i === 1 && susp)) {
        const twice = out.length >= 2 && out[out.length - 2].deg === deg;
        if (twice || rng.chance(0.8)) {
          const other = nearest(tones, deg, 1);
          deg = other !== deg ? other : clampDeg(deg + (deg >= degHi ? -1 : 1));
        }
      }
      out.push({ at: onset * k, len: length * k, deg, susp: false });
      cur = deg;
    }
    return out;
  };

  /* ---- a melody from the AI, placed on the chords ---- */
  const tonics = degrees.filter((d) => mod(d, 7) === 0);
  const tonicBase = nearest(tonics, centre);
  const fold = (d: number) => {
    let x = d;
    while (x > degHi) x -= 7;
    while (x < degLo) x += 7;
    return x;
  };
  const fromAi = (c: ScoreChord, phrase: AiNote[]): PNote[] => {
    const tones = toneDegs(c);
    return phrase.map((n, i) => {
      let deg = fold(tonicBase + n.d);
      // a long note that fights the chord is moved onto it. Kept as written: the colour
      // note of the mode, and a last note left hanging on the 2nd or the 5th of the key.
      const long = n.len * k >= 2;
      const open = i === phrase.length - 1 && [1, 4].includes(mod(deg, 7));
      if (long && !tones.includes(deg) && mod(deg, 7) !== colour && !open) {
        deg = nearest(tones, deg);
      }
      return { at: n.at * k, len: n.len * k, deg, susp: false };
    });
  };

  /* ---- the whole piece ---- */
  const melody: ScoreNote[] = [];
  const counter: ScoreNote[] = [];
  const phrases = new Map<number, PNote[]>();
  let statement: Idea | null = null;
  let prev = centre;

  // the last chord that still starts early enough to be heard: it gets the closing note
  let finalIdx = 0;
  for (const c of chords)
    if (c.start <= a.duration - 4 * beat) finalIdx = c.index;

  for (const c of chords) {
    if (c.index > finalIdx) break;
    const t0 = c.start;
    const wEnd = c.start + c.dur;
    const I0 = intensity(t0);

    /* the closing note: one tonic that rings into the tail */
    if (c.index === finalIdx && finalIdx > 0) {
      melody.push({
        t: t0,
        dur: Math.min(c.dur, 14 * beat),
        midi: midi(nearest(tonics, centre)),
        vel: clamp(0.3 + 0.4 * I0, 0.2, 0.8),
      });
      break;
    }

    const role = roleOf(c.step);
    let notes = phrases.get(c.step);
    const written = a.aiPhrases?.[c.step];
    if (!notes && written && written.length > 0) {
      notes = fromAi(c, written);
      phrases.set(c.step, notes);
      prev = notes[notes.length - 1].deg;
    }
    if (!notes && written) {
      // the AI left this chord silent: so does the theme
      phrases.set(c.step, []);
      continue;
    }
    if (notes && notes.length === 0) continue;
    if (!notes) {
      if (!statement) statement = makeStatement();
      const idea = role === "statement" ? statement : derive(statement, role);
      const hint =
        role === "statement"
          ? clampDeg(centre + Math.round(I0 * 2))
          : prev + (role === "climb" ? 1 : 0);
      notes = realize(c, idea, role, hint);
      phrases.set(c.step, notes);
      prev = notes[notes.length - 1].deg;
    }

    /* the variation of this round */
    let list: PNote[] = notes.map((n) => ({ ...n }));
    let variation: Variation = "none";
    if (c.round > 0) {
      variation = rng.weighted(VARIATIONS, [
        0.2,
        0.28,
        0.22,
        I0 < 0.5 ? 0.3 : 0.05,
        I0 > 0.5 ? 0.25 : 0.03,
      ]);
      if (variation === "thin" && list.length > 2) {
        list = [list[0], list[list.length - 1]];
      } else if (variation === "lift") {
        const tones = toneDegs(c);
        list = list.map((n, i) => {
          let deg = clampDeg(n.deg + 2);
          if (i === 0 || n.len >= 2) deg = nearest(tones, deg);
          return { ...n, deg, susp: false };
        });
      }
      // the last note sometimes changes by a step
      if (rng.chance(0.3)) {
        const last = list[list.length - 1];
        const alt = last.deg + rng.pick([-1, 1]);
        if (inRange(alt)) last.deg = alt;
      }
    }

    // when the piece is almost silent, the theme enters with one long note
    if (I0 < 0.16 && c.round < 1 && list.length > 1) {
      list = [{ ...list[0], len: Math.max(list[0].len, windowBeats * 0.45) }];
    }

    list.forEach((n, i) => {
      const t = t0 + n.at * beat;
      const I = intensity(t);
      let vel = 0.34 + 0.6 * I + rng.range(-0.05, 0.05);
      if (i === 0) vel += 0.04;
      if (n.susp) vel += 0.04;
      if (i === list.length - 1 && list.length > 1) vel *= 0.88;
      const lastNote = i === list.length - 1;
      // the last note of a phrase rings on towards the end of the window
      const dur = lastNote
        ? Math.min(Math.max(n.len * beat, (wEnd - t) * 0.8), n.len * beat * 1.8)
        : n.len * beat;
      melody.push({
        t,
        dur,
        midi: midi(n.deg),
        vel: clamp(vel, 0.2, 1),
      });
      // ornament: a lower neighbour just before a long note
      if (variation === "ornament" && n.len >= 1.5 && i < 2 && t - 0.14 >= 0) {
        melody.push({
          t: t - 0.14,
          dur: 0.3,
          midi: midi(clampDeg(n.deg - 1)),
          vel: clamp(vel * 0.55, 0.15, 0.7),
        });
      }
    });

    const lastP = list[list.length - 1];
    const tEnd = t0 + (lastP.at + lastP.len) * beat;

    // echo: the last note comes back, an octave higher and very quiet
    if (variation === "echo" && tEnd + 3.2 * beat < wEnd) {
      const up = lastP.deg + 7;
      melody.push({
        t: tEnd + beat,
        dur: 2 * beat,
        midi: midi(inRange(up) ? up : lastP.deg),
        vel: clamp(0.3 + 0.25 * intensity(tEnd), 0.2, 0.6),
      });
    }

    /* the answer: two soft falling notes, in the gap after the phrase, or (when the phrase
       fills the window) over the long last note while it is still ringing */
    const room = wEnd - tEnd;
    const holds = lastP.len >= 3;
    if (
      list.length >= 2 &&
      I0 >= 0.12 &&
      (room >= 2.5 * beat || holds) &&
      variation !== "echo" &&
      rng.chance(0.85)
    ) {
      const tones = toneDegs(c);
      const d1 = nearest(tones, lastP.deg - 2);
      const below = tones.filter((x) => x < d1);
      const above = tones.filter((x) => x > d1);
      // a falling pair; at the bottom of the range it rises instead of repeating itself
      const d2 = below.length
        ? nearest(below, d1 - 1)
        : above.length
          ? nearest(above, d1 + 1)
          : clampDeg(d1 + 1);
      const t1 =
        room >= 2.5 * beat
          ? tEnd + 0.5 * beat
          : t0 + (lastP.at + lastP.len * 0.45) * beat;
      const t2 = t1 + 1.25 * beat;
      const I = intensity(t1);
      counter.push(
        {
          t: t1,
          dur: 1.5 * beat,
          midi: midi(d1),
          vel: clamp(0.3 + 0.45 * I, 0.2, 0.9),
        },
        {
          t: t2,
          dur: clamp(wEnd - t2, beat, 5 * beat),
          midi: midi(d2),
          vel: clamp(0.26 + 0.4 * I, 0.2, 0.85),
        },
      );
    }
  }

  return { melody, counter };
}
