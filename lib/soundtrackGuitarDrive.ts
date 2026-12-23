// lib/soundtrackGuitarDrive.ts
// The DRIVING GUITAR layer, planned: WHICH chords and noises play WHEN. Pure and deterministic
// (same settings + seed = the same plan), no audio in here: the engine plays it with the
// distorted guitar voices of soundtrackSynth (guitarChug, guitarScreech).
//
// It is the opposite of the "Haunting guitar melody", which is sparse on purpose. This one is a
// rhythm guitar that is THERE, and that follows the arc:
//  - it plays from the first bar: a ringing power chord on every downbeat;
//  - as the intensity climbs it gets louder, more distorted and brighter, the chords open up
//    (octave and fifth) and the rhythm fills in;
//  - in the two bars before a peak it is already at full strength; a beat before the peak it
//    holds its breath; ON the peak it explodes in a huge power chord that is stopped dead;
//  - Chaos adds dissonant tremolo-picked bursts, stabs and dive-bomb screeches that get denser
//    the closer it gets to the climax;
//  - it keeps out of the vacuum of a horror build-up, and out of a Riff build-up episode (that
//    layer owns those moments).
// Every note is a note of the chord or one of a few deliberate dissonances (Chaos only).
import { clamp, lerp, makeRng, mod } from "@/lib/soundtrackMath";
import type { Score } from "@/lib/soundtrackScore";
import type { GuitarStyle } from "@/lib/soundtrackTypes";

export interface DriveHit {
  kind: "chord" | "screech";
  t: number;
  dur: number;
  midi: number;
  level: number;
  drive: number;
  /** 0 = open and ringing, 1 = palm-muted */
  mute: number;
  /** Cabinet cutoff in Hz, before the engine's darkness. */
  cutoff: number;
  octave: boolean;
  fifth: boolean;
  /** Held, then stopped dead (the explosions and stabs). */
  choke: boolean;
  pan: number;
  /** Screech only: how far it climbs (negative: falls) into its pitch, in semitones. */
  glide: number;
  /** Screech only: swell to the end and be cut dead. */
  cut: boolean;
}

type Kind = "open" | "mute";
/** slot (eighth notes, may be .5), length in slots, kind, level factor */
type Ev = readonly [number, number, Kind, number];

const q = (...evs: Ev[]): readonly Ev[] => evs;
const eighths = (open: number[], level = 0.85): Ev[] =>
  Array.from(
    { length: 8 },
    (_, i): Ev => [
      i,
      1,
      open.includes(i) ? "open" : "mute",
      open.includes(i) ? 1 : level * 0.8,
    ],
  );

/** [quiet, medium, loud] pattern of one bar, per style. */
const PATTERNS: Record<
  GuitarStyle,
  readonly [readonly Ev[], readonly Ev[], readonly Ev[]]
> = {
  grunge: [
    q([0, 8, "open", 0.85]),
    q([0, 4, "open", 1], [4, 4, "open", 0.9]),
    q([0, 4, "open", 1], [4, 3, "open", 0.95], [7, 1, "mute", 0.6]),
  ],
  driving: [
    q(
      [0, 2, "mute", 0.8],
      [2, 2, "mute", 0.6],
      [4, 2, "mute", 0.7],
      [6, 2, "mute", 0.6],
    ),
    eighths([0, 4]),
    [
      ...eighths([0, 3, 4, 6]).slice(0, 7),
      [7, 0.5, "mute", 0.8],
      [7.5, 0.5, "mute", 0.85],
    ],
  ],
  chaos: [
    q(
      [0, 2, "mute", 0.8],
      [2, 2, "mute", 0.6],
      [4, 2, "mute", 0.7],
      [6, 2, "mute", 0.6],
    ),
    eighths([0, 4, 6]),
    [
      ...eighths([0, 3, 4, 6]).slice(0, 7),
      [7, 0.5, "mute", 0.8],
      [7.5, 0.5, "mute", 0.85],
    ],
  ],
};

/**
 * The crescendo both guitars follow, 0..1: almost silent at the start, rising all the way
 * to the next big peak (where the gap / hit is), then starting again from almost nothing.
 */
export function guitarSwell(score: Score): (t: number) => number {
  const kept: { t: number; strength: number }[] = [];
  for (const a of score.arrivals.filter((x) => x.strength >= 0.45)) {
    const prev = kept[kept.length - 1];
    // peaks closer than 8 bars share one build-up, which runs to the BIGGER of them
    if (!prev || a.t - prev.t >= 8 * score.bar) kept.push(a);
    else if (a.strength >= prev.strength) kept[kept.length - 1] = a;
  }
  const ends = kept.map((a) => a.t);
  const last = ends[ends.length - 1] ?? 0;
  if (!ends.length || score.duration - last >= 8 * score.bar)
    ends.push(score.duration);
  return (t) => {
    let from = 0;
    for (const end of ends) {
      // the bar of the peak itself is still at full strength
      if (t < end + score.bar) {
        // held back for most of the build, then the surge in the last 4 bars
        const len = Math.max(score.bar, end - from);
        const surge = Math.min(4 * score.bar, len / 2);
        const x = clamp((t - from) / (len - surge || 1), 0, 1);
        const y = clamp((t - (end - surge)) / surge, 0, 1);
        return 0.05 + 0.25 * Math.pow(x, 1.5) + 0.7 * Math.pow(y, 1.5);
      }
      from = end + score.bar;
    }
    return 1;
  };
}

export function planGuitarDrive(
  score: Score,
  o: { seed: number; style: GuitarStyle },
): DriveHit[] {
  const rng = makeRng(`${o.seed}:guitarDrive`);
  const slot = score.beat / 2;
  const nBars = Math.max(1, Math.floor(score.duration / score.bar + 1e-6));
  const chordAt = (t: number) =>
    score.chords[
      clamp(
        Math.floor(t / score.chords[0].dur + 1e-9),
        0,
        score.chords.length - 1,
      )
    ];
  const rootOf = (t: number) => 40 + mod(chordAt(t).rootPc - 40, 12);
  const peaks = score.arrivals.filter((a) => a.strength >= 0.45);
  let hits: DriveHit[] = [];

  const base = (
    t: number,
    p: number,
  ): Omit<
    DriveHit,
    | "kind"
    | "dur"
    | "midi"
    | "mute"
    | "octave"
    | "fifth"
    | "choke"
    | "pan"
    | "glide"
    | "cut"
  > => ({
    t,
    level: lerp(0.62, 1.05, p),
    drive: 0.65 + 0.35 * p,
    cutoff: lerp(2800, 5200, p),
  });

  for (let b = 0; b < nBars; b++) {
    const t0 = b * score.bar;
    const I = score.intensity(t0 + score.bar * 0.5);
    let p = clamp((I - 0.1) / 0.8, 0, 1);
    // the two bars before a peak are already at full strength: the build is the guitar
    if (peaks.some((a) => t0 >= a.t - 2 * score.bar - 1e-6 && t0 < a.t - 1e-6))
      p = Math.max(p, 0.9);
    const root = rootOf(t0 + 1e-6);
    const tier = p < 0.35 ? 0 : p < 0.7 ? 1 : 2;

    const pattern = PATTERNS[o.style][tier];
    for (const [s, len, k, f] of pattern) {
      // every bar opens on a ringing power chord, however quiet the piece is
      const kind: Kind = s === 0 ? "open" : k;
      const t = t0 + s * slot;
      const open = kind === "open";
      const b0 = base(t, p);
      hits.push({
        ...b0,
        kind: "chord",
        // an open chord rings on until the next open chord (or the end of the bar)
        dur: open
          ? slot *
            ((PATTERNS[o.style][tier].find(
              ([s2, , k2]) => s2 > s && k2 === "open",
            )?.[0] ?? 8) -
              s)
          : slot * len * 0.9,
        midi: root,
        level: b0.level * f,
        mute: open ? lerp(0.35, 0.05, p) : 0.9,
        octave: p > 0.45 && open,
        fifth: open || p > 0.5,
        choke: false,
        pan: rng.range(-0.18, 0.18),
        glide: 0,
        cut: false,
      });
      // a loud open chord is doubled a fifth wider, panned the other way: a wall
      if (open && p > 0.7)
        hits.push({
          ...b0,
          kind: "chord",
          dur: slot * (len + 2),
          midi: root + 12,
          level: b0.level * f * 0.55,
          mute: 0.1,
          octave: false,
          fifth: true,
          choke: false,
          pan: rng.range(0.25, 0.45) * (rng.chance(0.5) ? 1 : -1),
          glide: 0,
          cut: false,
        });
    }

    if (o.style === "chaos" && p > 0.5) {
      const chaos = (p - 0.5) / 0.5;
      const hot = (
        dt: number,
        midi: number,
        extra: Partial<DriveHit>,
      ): DriveHit => ({
        ...base(t0 + dt, p),
        kind: "chord",
        dur: slot * 0.5,
        midi,
        mute: 0.85,
        octave: false,
        fifth: false,
        choke: false,
        pan: rng.range(-0.5, 0.5),
        glide: 0,
        cut: false,
        ...extra,
      });
      // a tremolo-picked burst on a dissonant note, sixteenths, as fast as a hand can go
      if (rng.chance(0.5 * chaos)) {
        const start = rng.pick([2, 3, 5]);
        const n = rng.pick([4, 6, 8]);
        const note = root + rng.pick([1, 6, 10, 11]);
        for (let i = 0; i < n; i++)
          hits.push(
            hot((start + i * 0.5) * slot, i % 3 === 2 ? root : note, {
              level: base(0, p).level * (0.75 + 0.25 * (i / n)),
            }),
          );
      }
      // a dissonant stab off the beat
      if (rng.chance(0.3 * chaos))
        hits.push(
          hot(rng.pick([1, 5]) * slot, root + rng.pick([1, 6]), {
            dur: slot * 1.5,
            mute: 0.1,
            fifth: true,
            octave: true,
            choke: true,
            level: base(0, p).level * 0.9,
          }),
        );
      // a dive-bomb or a rising squeal every other bar
      if (b % 2 === 1 && rng.chance(0.55 + 0.3 * chaos)) {
        const c = chordAt(t0 + 1e-6);
        hits.push({
          ...base(t0 + rng.pick([0, 2, 4]) * slot, p),
          kind: "screech",
          dur: rng.range(1, 2.2),
          midi: 72 + mod(rng.pick(c.pcs) - 72, 12),
          level: 0.32 + 0.3 * chaos,
          drive: 0.9,
          mute: 0,
          cutoff: 5200,
          octave: false,
          fifth: false,
          choke: false,
          pan: 0,
          glide: rng.pick([-12, -7, 5, 12]),
          cut: false,
        });
      }
    }
  }

  /* the big moments: silence in a horror vacuum, a held breath before every peak, and an
     explosion on it that is stopped dead */
  const windows: Array<[number, number]> = [];
  const booms: DriveHit[] = [];
  for (const a of peaks) {
    windows.push([a.t - score.beat, a.t + Math.min(3, score.bar * 1.5) - 1e-6]);
    const root = rootOf(a.t + 1e-6);
    const big = (midi: number, level: number, pan: number): DriveHit => ({
      kind: "chord",
      t: a.t,
      dur: 3.2,
      midi,
      level: level * (0.9 + 0.35 * a.strength),
      drive: 1,
      mute: 0,
      cutoff: 5200,
      octave: true,
      fifth: true,
      choke: true,
      pan,
      glide: 0,
      cut: false,
    });
    booms.push(big(root, 1.2, -0.1), big(root + 12, 0.75, 0.1));
    // a feedback squeal climbs over the last two bars and is cut dead on the hit
    if (o.style !== "driving" && a.t - 2 * score.bar > 0)
      booms.push({
        ...base(a.t - 2 * score.bar, 1),
        kind: "screech",
        dur: 2 * score.bar - score.beat,
        midi: 72 + mod(root + 7 - 72, 12),
        level: 0.4,
        drive: 0.85,
        mute: 0,
        cutoff: 5200,
        octave: false,
        fifth: false,
        choke: false,
        pan: 0,
        glide: 12,
        cut: true,
      });
    // chaos: a dive-bomb falls out of the explosion
    if (o.style === "chaos")
      booms.push({
        ...base(a.t + 0.25, 1),
        kind: "screech",
        dur: 2.2,
        midi: 72 + mod(root - 72, 12),
        level: 0.5,
        drive: 1,
        mute: 0,
        cutoff: 5200,
        octave: false,
        fifth: false,
        choke: false,
        pan: 0,
        glide: -12,
        cut: false,
      });
  }
  for (const bu of score.buildups)
    windows.push([bu.hit - bu.vacuumBeats * score.beat, bu.hit]);
  hits = hits.filter((h) => !windows.some(([w0, w1]) => h.t >= w0 && h.t < w1));
  hits.push(...booms);
  const swell = guitarSwell(score);
  return hits
    .sort((a, b) => a.t - b.t)
    .map((h) => ({
      ...h,
      level: h.level * swell(h.t),
    }));
}
