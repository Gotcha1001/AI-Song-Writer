// lib/soundtrackBeatPlan.ts
// The DECISIONS of the industrial drum beat, with no audio in it: which hits play on
// which sixteenth of which bar. The audio side (soundtrackBeat.ts) only turns the
// hits into sound, and the UI uses the same plan to draw the beat map and the pattern
// grids, so what you see is exactly what is rendered.
//
// The beat is DYNAMIC. Every bar gets a tier from the intensity of the arc:
//
//   0 Sparse   the main thumps and a few ticks (the quiet parts)
//   1 Steady   the plain groove of the style
//   2 Driving  extra kicks, a backbeat, busier ticks, a fill at the end of each phrase
//   3 Climax   double-time kicks, heavy distorted hits, big fills, a crash every phrase
//
// On top of the tiers:
//   - FILLS     the last beat (or two) of a phrase, and the bar before the beat steps up;
//   - CRASHES   a metal crash on the first bar of a section, a step up, or a climax phrase;
//   - ARRIVALS  where the music rises to a peak, a snare roll builds, the beat holds its
//               breath for an eighth note, then a huge hit lands on the peak.
//
// Everything stays on the sixteenth-note grid (rolls are the one exception: they speed
// up between grid points), so a live player can still lock to it.
import {
  clamp,
  lerp,
  makeRng,
  midiToHz,
  mod,
  type Rng,
} from "@/lib/soundtrackMath";
import { barCount, barsPerChordOf } from "@/lib/soundtrackChords";
import type { Score } from "@/lib/soundtrackScore";
import type {
  BeatStyle,
  BeatTier,
  SoundtrackSettings,
} from "@/lib/soundtrackTypes";

/* ------------------------------------------------------------------------- */
/*                                   patterns                                */
/* ------------------------------------------------------------------------- */

/** The drum lanes of a pattern. */
export type BeatLane = "kick" | "snare" | "tom" | "clank" | "tick" | "hiss";
export const BEAT_LANES: ReadonlyArray<{ id: BeatLane; label: string }> = [
  { id: "kick", label: "Thump" },
  { id: "snare", label: "Snare" },
  { id: "tom", label: "Pipe" },
  { id: "clank", label: "Clank" },
  { id: "tick", label: "Tick" },
  { id: "hiss", label: "Hiss" },
];
const LANE_IDS = BEAT_LANES.map((l) => l.id);

/** Sixteen steps per bar (four per beat). Each value is a velocity, 0 = silent. */
export type Pattern = Record<BeatLane, number[]>;
export type FillKind = "tom" | "roll" | "burst";

const z16 = () => new Array<number>(16).fill(0);
const emptyPattern = (): Pattern => ({
  kick: z16(),
  snare: z16(),
  tom: z16(),
  clank: z16(),
  tick: z16(),
  hiss: z16(),
});

type Sparse = Partial<Record<BeatLane, Record<number, number>>>;
function P(spec: Sparse): Pattern {
  const p = emptyPattern();
  for (const lane of LANE_IDS) {
    const steps = spec[lane];
    if (!steps) continue;
    for (const [i, v] of Object.entries(steps)) p[lane][Number(i)] = v;
  }
  return p;
}
/** The same velocity on several steps: S(0.5, 2, 6, 10) */
const S = (vel: number, ...steps: number[]): Record<number, number> =>
  Object.fromEntries(steps.map((i) => [i, vel]));
/** The same velocity on every step in a list built by a function. */
const every = (vel: number, from: number, by: number) =>
  S(
    vel,
    ...Array.from({ length: 16 }, (_, i) => i).filter(
      (i) => i >= from && (i - from) % by === 0,
    ),
  );

/** The loudest of two patterns, step by step. */
function merge(a: Pattern, b: Pattern): Pattern {
  const out = emptyPattern();
  for (const lane of LANE_IDS)
    for (let i = 0; i < 16; i++)
      out[lane][i] = Math.max(a[lane][i], b[lane][i]);
  return out;
}

/** The quiet version of a groove: only its strongest hits. */
function thin(p: Pattern): Pattern {
  const out = emptyPattern();
  p.kick.forEach((v, i) => {
    if (v >= 0.75 || i === 0) out.kick[i] = Math.max(v, 0.9) * 0.9;
  });
  const maxClank = Math.max(...p.clank);
  p.clank.forEach((v, i) => {
    if (v > 0 && v === maxClank) out.clank[i] = v * 0.7;
  });
  p.tick.forEach((v, i) => {
    if (i % 4 === 0) out.tick[i] = v * 0.8;
  });
  return out;
}

interface StyleDef {
  /** The groove of the style (tier 1). */
  base: Pattern;
  /** Added on top at tier 2. */
  drive: Pattern;
  /** Added on top of that at tier 3. */
  peak: Pattern;
  /** What the style plays in its fills. */
  fill: FillKind;
}

function styleDef(style: BeatStyle, rng: Rng): StyleDef {
  switch (style) {
    case "halftime":
      return {
        base: P({
          kick: { 0: 1, 6: 0.5 },
          clank: { 8: 0.95 },
          tick: { 0: 0.4, 4: 0.3, 7: 0.2, 8: 0.4, 12: 0.3, 14: 0.2 },
        }),
        drive: P({
          kick: { 10: 0.6 },
          snare: { 8: 0.7 },
          tom: { 14: 0.5 },
          tick: S(0.2, 2, 10),
        }),
        peak: P({
          kick: { 3: 0.55, 6: 0.8, 11: 0.6 },
          snare: { 8: 1, 15: 0.5 },
          tom: { 12: 0.7, 14: 0.8 },
          hiss: S(0.4, 4, 12),
          tick: every(0.3, 0, 2),
        }),
        fill: "tom",
      };
    case "assembly": {
      const tick = Object.fromEntries(
        Array.from({ length: 16 }, (_, i) => [
          i,
          [0.35, 0.14, 0.24, 0.14][i % 4],
        ]),
      );
      return {
        base: P({
          kick: { 0: 1, 4: 0.78, 8: 0.9, 12: 0.78 },
          clank: { 12: 0.8 },
          tick,
        }),
        drive: P({
          kick: S(0.4, 2, 10),
          snare: { 4: 0.55, 12: 0.65 },
          tom: { 15: 0.5 },
        }),
        peak: P({
          kick: S(0.6, 2, 6, 10, 14),
          snare: { 4: 0.9, 12: 1 },
          clank: { 0: 0.8, 8: 0.8 },
          hiss: S(0.4, 2, 6, 10, 14),
        }),
        fill: "burst",
      };
    }
    case "ebm":
      return {
        base: P({
          kick: S(0.95, 0, 4, 8, 12),
          snare: { 4: 0.75, 12: 0.8 },
          hiss: S(0.35, 2, 6, 10, 14),
          tick: every(0.22, 0, 2),
        }),
        drive: P({
          kick: S(0.5, 7, 15),
          clank: { 6: 0.5, 14: 0.6 },
          tom: { 15: 0.5 },
          tick: S(0.15, 1, 3, 5, 7, 9, 11, 13, 15),
        }),
        peak: P({
          kick: S(0.6, 2, 6, 10, 14),
          snare: { 7: 0.4, 15: 0.5 },
          clank: { 0: 0.85, 8: 0.85 },
          tick: every(0.3, 0, 1),
          hiss: S(0.45, 0, 4, 8, 12),
        }),
        fill: "burst",
      };
    case "foundry":
      return {
        base: P({
          kick: { 0: 1, 7: 0.6, 10: 0.75 },
          tom: { 4: 0.8, 12: 0.9, 14: 0.55 },
          clank: { 8: 0.9 },
          tick: S(0.2, 2, 6, 10, 14),
        }),
        drive: P({
          kick: { 3: 0.5 },
          tom: { 6: 0.6, 11: 0.6, 15: 0.5 },
          snare: { 8: 0.7 },
        }),
        peak: P({
          kick: { 2: 0.6, 5: 0.5, 14: 0.7 },
          tom: { 2: 0.5, 3: 0.5, 7: 0.6, 9: 0.6, 13: 0.7, 15: 0.8 },
          snare: { 8: 1, 12: 0.8 },
          clank: { 0: 0.9, 4: 0.7, 12: 0.8 },
        }),
        fill: "tom",
      };
    case "march":
      return {
        base: P({
          kick: { 0: 1, 8: 0.8 },
          snare: { 4: 0.7, 6: 0.35, 7: 0.3, 12: 0.75, 14: 0.35, 15: 0.3 },
          clank: { 0: 0.6 },
          tick: S(0.3, 0, 4, 8, 12),
        }),
        drive: P({
          kick: S(0.5, 6, 14),
          snare: S(0.3, 2, 3, 10, 11),
          tom: { 8: 0.6 },
        }),
        peak: P({
          kick: { 2: 0.6, 4: 0.8, 10: 0.6, 12: 0.8 },
          snare: { 4: 1, 12: 1, ...S(0.35, 1, 5, 9, 13) },
          clank: { 8: 0.85 },
          hiss: S(0.4, 2, 10),
        }),
        fill: "roll",
      };
    case "broken": {
      // the glitch ticks are chosen once, so the loop repeats exactly like a machine
      const pool = [1, 2, 5, 6, 9, 11, 14, 15];
      const glitch = pool.filter(() => rng.chance(0.55));
      return {
        base: P({
          kick: { 0: 1, 3: 0.6, 7: 0.5, 10: 0.8, 13: 0.45 },
          snare: { 4: 0.75, 12: 0.8 },
          clank: { 14: 0.6 },
          tick: { ...S(0.25, 2, 6, 11, 14), ...S(0.14, ...glitch) },
        }),
        drive: P({
          kick: S(0.5, 2, 8, 15),
          snare: { 7: 0.35, 15: 0.4 },
          hiss: S(0.3, 5, 13),
        }),
        peak: P({
          kick: S(0.6, 5, 11),
          snare: { 4: 1, 12: 1, 10: 0.5 },
          tom: { 14: 0.7, 15: 0.7 },
          clank: { 0: 0.85, 8: 0.7 },
        }),
        fill: "burst",
      };
    }
    case "stampede":
      return {
        base: P({
          kick: { 0: 1, 2: 0.5, 8: 0.9, 10: 0.5 },
          snare: { 4: 0.8, 12: 0.85 },
          clank: { 0: 0.7 },
          tick: every(0.3, 0, 2),
        }),
        drive: P({
          kick: { 4: 0.6, 6: 0.5, 12: 0.6, 14: 0.5 },
          snare: S(0.3, 7, 15),
        }),
        peak: P({
          kick: S(0.45, 1, 3, 5, 7, 9, 11, 13, 15),
          snare: { 4: 1, 12: 1 },
          tom: { 14: 0.7, 15: 0.8 },
          hiss: S(0.4, 2, 6, 10, 14),
        }),
        fill: "roll",
      };
    default: {
      // piston: ghost ticks are chosen once, so the loop repeats exactly like a machine
      const tick = P({
        tick: {
          0: 0.5,
          2: 0.28,
          4: 0.45,
          6: 0.28,
          8: 0.5,
          10: 0.28,
          12: 0.45,
          14: 0.28,
        },
      });
      for (let i = 1; i < 16; i += 2) if (rng.chance(0.3)) tick.tick[i] = 0.13;
      return {
        base: merge(
          P({ kick: { 0: 1, 10: 0.7 }, clank: { 4: 0.85, 12: 0.9 } }),
          tick,
        ),
        drive: P({
          kick: { 6: 0.55, 14: 0.5 },
          snare: { 4: 0.55, 12: 0.6 },
          tick: S(0.2, 1, 3, 5, 7, 9, 11, 13, 15),
        }),
        peak: P({
          kick: { 3: 0.5, 7: 0.55, 8: 0.6 },
          snare: { 4: 0.9, 12: 0.95, 15: 0.4 },
          hiss: S(0.4, 2, 6, 10, 14),
        }),
        fill: "tom",
      };
    }
  }
}

/** The four patterns of a style, one per tier: what the pattern grid draws. */
export function tierPatterns(
  style: BeatStyle,
  seed: number,
): Record<BeatTier, Pattern> {
  return tiersOf(styleDef(style, makeRng(`${seed}:beat`)));
}

function tiersOf(d: StyleDef): Record<BeatTier, Pattern> {
  const driving = merge(d.base, d.drive);
  return { 0: thin(d.base), 1: d.base, 2: driving, 3: merge(driving, d.peak) };
}

/* ------------------------------------------------------------------------- */
/*                                    the plan                               */
/* ------------------------------------------------------------------------- */

export type BeatVoice = BeatLane | "crash" | "boom" | "bell";

export interface BeatHit {
  /** Position in sixteenth-note steps from the start (may be fractional in rolls). */
  pos: number;
  voice: BeatVoice;
  /** Velocity, already scaled by the mood of the arc, the tier and the heaviness. */
  vel: number;
  /** 0..1: how heavy this hit is (more distortion and sub). Non-zero only at peaks. */
  heavy: number;
  pan: number;
  hz?: number;
  ring?: number;
}

export interface BeatBar {
  index: number;
  /** Start of the bar, in seconds. */
  start: number;
  tier: BeatTier;
  /** A fill plays in the last `fillLen` sixteenths of this bar. */
  fill: FillKind | null;
  fillLen: number;
  /** A metal crash on the first beat of this bar. */
  crash: boolean;
  /** The beat builds into, and lands a big hit on, a peak of the music in this bar. */
  impact: boolean;
  section: string;
}

export interface BeatPlan {
  bars: BeatBar[];
  hits: BeatHit[];
  /** Seconds per sixteenth. */
  stepSec: number;
  barsPerPhrase: number;
  /** Bars per tier. */
  counts: Record<BeatTier, number>;
  fills: number;
  crashes: number;
  impacts: number;
}

export type BeatScoreView = Pick<
  Score,
  | "duration"
  | "beat"
  | "bar"
  | "tonicPc"
  | "chords"
  | "sections"
  | "arrivals"
  | "intensity"
>;
export type BeatSettingsView = Pick<
  SoundtrackSettings,
  "seed" | "beatStyle" | "beatDynamics" | "beatClimax"
>;

/** Tier thresholds on the (dynamics-scaled) relative intensity. */
const TIER_EDGES = [0.3, 0.58, 0.82];
/** How heavy each tier is before the "climax weight" setting is applied. */
const TIER_HEAVY: Record<BeatTier, number> = { 0: 0, 1: 0, 2: 0.4, 3: 1 };
/** Gentle gain per tier. */
const TIER_GAIN: Record<BeatTier, number> = { 0: 0.8, 1: 1, 2: 0.92, 3: 0.72 };

/** The accelerating positions of a snare roll between two steps. */
function rollPositions(from: number, to: number): number[] {
  const out: number[] = [];
  const span = Math.max(1, to - from);
  let pos = from;
  while (pos < to - 1e-6) {
    out.push(pos);
    pos += lerp(2, 0.5, (pos - from) / span);
  }
  return out;
}

export function planBeat(
  score: BeatScoreView,
  s: BeatSettingsView,
  opts?: { forceTier?: BeatTier },
): BeatPlan {
  const rng = makeRng(`${s.seed}:beat`);
  const style = styleDef(s.beatStyle, rng);
  const patterns = tiersOf(style);
  const dyn = clamp(s.beatDynamics, 0, 1);
  const climax = clamp(s.beatClimax, 0, 1);
  const bpc = barsPerChordOf(score);
  const nBars = barCount(score);
  const stepSec = score.beat / 4;
  const phrase = bpc === 3 ? 6 : bpc >= 4 ? 8 : 4;
  const totalSteps = nBars * 16;
  const clankHz = midiToHz(60 + mod(score.tonicPc - 60, 12));
  const tomBase = 36 + mod(score.tonicPc - 36, 12);
  /** A pipe tom pitched to the key; it falls through the bar (or through a fill). */
  const tomHzAt = (f: number) =>
    midiToHz(tomBase + (f < 0.34 ? 12 : f < 0.67 ? 7 : 0));

  /* ---- a tier for every bar ---- */
  const inten = Array.from({ length: nBars }, (_, b) =>
    score.intensity(b * score.bar + score.bar / 2),
  );
  const maxI = Math.max(0.5, ...inten);
  const tiers: BeatTier[] = inten.map((I) => {
    if (opts?.forceTier !== undefined) return opts.forceTier;
    const eff = 0.55 + (I / maxI - 0.55) * dyn;
    return (
      eff < TIER_EDGES[0]
        ? 0
        : eff < TIER_EDGES[1]
          ? 1
          : eff < TIER_EDGES[2]
            ? 2
            : 3
    ) as BeatTier;
  });
  // a single odd bar between two equal ones is not a change of mood: smooth it out
  for (let b = 1; b < nBars - 1; b++)
    if (tiers[b - 1] === tiers[b + 1] && tiers[b] !== tiers[b - 1])
      tiers[b] = tiers[b - 1];

  const sectionAt = (t: number) =>
    [...score.sections].reverse().find((x) => t >= x.start - 1e-6)?.name ?? "";
  const sectionStartBars = new Set(
    score.sections.slice(1).map((x) => Math.round(x.start / score.bar)),
  );

  const bars: BeatBar[] = tiers.map((tier, b) => ({
    index: b,
    start: b * score.bar,
    tier,
    fill: null,
    fillLen: 0,
    crash: false,
    impact: false,
    section: sectionAt(b * score.bar + 1e-6),
  }));

  const hits: BeatHit[] = [];
  const mute = new Uint8Array(totalSteps + 16);
  const push = (h: BeatHit) => {
    if (h.pos * stepSec < score.duration) hits.push(h);
  };
  const moodOf = (b: number) => 0.6 + 0.4 * inten[b];
  const heavyOf = (b: number) => TIER_HEAVY[tiers[b]] * climax;
  const gainOf = (b: number) =>
    TIER_GAIN[tiers[b]] * (1 + 0.12 * heavyOf(b)) * moodOf(b);

  const withDynamics = dyn >= 0.15 && opts?.forceTier === undefined;
  const withFills = dyn >= 0.15;

  /* ---- arrivals: roll, a held breath, then a huge hit on the peak ---- */
  if (withDynamics) {
    for (const a of score.arrivals) {
      if (a.strength < 0.45) continue;
      const g = Math.round(a.t / stepSec);
      if (g < 12 || g * stepSec >= score.duration || g >= totalSteps) continue;
      const R = a.strength >= 0.7 ? 16 : 8;
      for (let i = g - R; i <= g; i++) mute[i] = 1;
      const bi = Math.min(nBars - 1, Math.floor(g / 16));
      bars[bi].impact = true;
      const barBefore = Math.floor((g - 1) / 16);
      if (barBefore >= 0 && barBefore !== bi) bars[barBefore].impact = true;
      const mood = moodOf(bi);
      const roll = rollPositions(g - R, g - 2);
      roll.forEach((pos, k) => {
        const f = k / Math.max(1, roll.length - 1);
        push({
          pos,
          voice: "snare",
          vel: lerp(0.4, 1, Math.pow(f, 1.2)) * mood,
          heavy: climax * f,
          pan: 0.12 * (k % 2 ? 1 : -1),
        });
      });
      // the thump keeps counting the beats through the roll, so a player never loses it
      for (let pos = g - R; pos < g - 4; pos += 4)
        push({ pos, voice: "kick", vel: 0.8 * mood, heavy: 0, pan: 0 });
      push({
        pos: g - R,
        voice: "tom",
        vel: 0.9 * mood,
        heavy: 0,
        pan: -0.2,
        hz: tomHzAt(0),
      });
      // the landing
      const w = 0.7 + 0.3 * a.strength;
      push({ pos: g, voice: "kick", vel: 1.3 * w, heavy: climax, pan: 0 });
      push({ pos: g, voice: "snare", vel: 0.9 * w, heavy: climax, pan: 0 });
      push({
        pos: g,
        voice: "boom",
        vel: w * (0.5 + 0.5 * climax),
        heavy: 1,
        pan: 0,
      });
      push({
        pos: g,
        voice: "crash",
        vel: 0.8 * w,
        heavy: 1,
        pan: 0,
        ring: 2.8,
      });
    }
  }

  /* ---- fills and crashes ---- */
  if (withFills) {
    for (let b = 0; b < nBars - 1; b++) {
      const t = tiers[b];
      const phraseEnd = b % phrase === phrase - 1;
      let len = 0;
      let kind: FillKind = style.fill;
      if (phraseEnd) {
        if (t >= 3) len = 8;
        else if (t === 2) len = 4;
        else if (t === 1 && dyn >= 0.6 && (b + 1) % (phrase * 2) === 0) len = 4;
      }
      // the bar before the beat steps up into a heavier tier gets a roll
      if (len === 0 && tiers[b + 1] > t && tiers[b + 1] >= 2) {
        len = 8;
        kind = "roll";
      }
      if (len === 0 || mute[b * 16 + 16 - len]) continue;
      bars[b].fill = kind;
      bars[b].fillLen = len;
    }
  }
  if (withDynamics) {
    for (let b = 1; b < nBars; b++) {
      const t = tiers[b];
      if (t < 2) continue;
      const stepUp = t > tiers[b - 1];
      const climaxPhrase = t === 3 && b % phrase === 0;
      const newSection = sectionStartBars.has(b);
      if (stepUp || climaxPhrase || newSection) bars[b].crash = true;
    }
  }
  // a crash on the same beat as an arrival's own would only double it
  const impactBeat = new Set(
    hits.filter((h) => h.voice === "crash").map((h) => Math.round(h.pos)),
  );
  for (const bar of bars) {
    if (!bar.crash) continue;
    if (impactBeat.has(bar.index * 16)) continue;
    push({
      pos: bar.index * 16,
      voice: "crash",
      vel: 0.5 + (0.3 * (bar.tier - 1)) / 2,
      heavy: heavyOf(bar.index),
      pan: 0,
      ring: bar.tier === 3 ? 2.2 : 1.4,
    });
  }

  /* ---- the bars themselves ---- */
  for (const bar of bars) {
    const b = bar.index;
    const t0 = b * 16;
    const pat = patterns[bar.tier];
    const heavy = heavyOf(b);
    const gain = gainOf(b);
    const chordStart = b % bpc === 0;
    const lastOfChord = bpc > 1 && b % bpc === bpc - 1;

    for (let i = 0; i < 16; i++) {
      const g = t0 + i;
      if (g * stepSec >= score.duration) break;
      if (mute[g]) continue;
      if (bar.fill && i >= 16 - bar.fillLen) continue;
      const alt = i % 2 ? 1 : -1;
      const pans: Record<BeatLane, number> = {
        kick: 0,
        snare: 0.06 * alt,
        tom: 0.28 * alt,
        clank: 0.12 * alt,
        tick: 0.38 * alt,
        hiss: 0.45 * alt,
      };
      for (const l of LANE_IDS) {
        const v = pat[l][i];
        if (v <= 0) continue;
        // on every chord change the thump is stronger, so you feel where the harmony moves
        const accent = l === "kick" && i === 0 && chordStart ? 1.25 : 1;
        push({
          pos: g,
          voice: l,
          vel: v * gain * accent,
          heavy,
          pan: pans[l],
          hz:
            l === "clank" ? clankHz : l === "tom" ? tomHzAt(i / 16) : undefined,
        });
      }
    }

    // the last bar before a chord change gets a small pickup into the downbeat
    if (lastOfChord && bar.tier <= 1 && !bar.fill && !mute[t0 + 14]) {
      push({
        pos: t0 + 14,
        voice: "kick",
        vel: 0.4 * moodOf(b),
        heavy: 0,
        pan: 0,
      });
      push({
        pos: t0 + 15,
        voice: "tick",
        vel: 0.4 * moodOf(b),
        heavy: 0,
        pan: 0,
      });
    }

    // the fill
    if (bar.fill) {
      const len = bar.fillLen;
      const g0 = t0 + 16 - len;
      if (bar.fill === "roll") {
        const ps = rollPositions(g0, g0 + len);
        ps.forEach((pos, k) => {
          const f = k / Math.max(1, ps.length - 1);
          push({
            pos,
            voice: "snare",
            vel: lerp(0.45, 1, f) * gain,
            heavy,
            pan: 0.1 * (k % 2 ? 1 : -1),
          });
        });
      } else {
        for (let k = 0; k < len; k++) {
          const f = k / Math.max(1, len - 1);
          const pos = g0 + k;
          if (bar.fill === "tom") {
            push({
              pos,
              voice: "tom",
              vel: lerp(0.6, 1, f) * gain,
              heavy,
              pan: 0.28 * (k % 2 ? 1 : -1),
              hz: tomHzAt(k / len),
            });
            if (k === len - 1)
              push({ pos, voice: "snare", vel: gain, heavy, pan: 0 });
          } else {
            push({
              pos,
              voice: "kick",
              vel: lerp(0.55, 1, f) * gain,
              heavy,
              pan: 0,
            });
            push({
              pos,
              voice: "tick",
              vel: 0.5 * gain,
              heavy: 0,
              pan: 0.3 * (k % 2 ? 1 : -1),
            });
            if (len >= 8 && k >= len / 2 && k % 2 === 1)
              push({ pos, voice: "snare", vel: 0.8 * gain, heavy, pan: 0 });
          }
        }
      }
    }

    // on every chord change, a low metal bell rings the new root: you hear where the harmony moves
    if (chordStart) {
      const chord =
        score.chords[Math.min(Math.floor(b / bpc), score.chords.length - 1)];
      push({
        pos: t0,
        voice: "bell",
        vel: 0.3 * moodOf(b),
        heavy: 0,
        pan: 0,
        hz: midiToHz(48 + mod(chord.rootPc - 48, 12)),
        ring: Math.min(2.6, score.bar * bpc * 0.7 + 0.6),
      });
    }
  }

  hits.sort((a, b) => a.pos - b.pos);
  const counts: Record<BeatTier, number> = { 0: 0, 1: 0, 2: 0, 3: 0 };
  for (const bar of bars) counts[bar.tier]++;
  return {
    bars,
    hits,
    stepSec,
    barsPerPhrase: phrase,
    counts,
    fills: bars.filter((x) => x.fill).length,
    crashes: bars.filter((x) => x.crash).length,
    impacts:
      score.arrivals.filter((a) => a.strength >= 0.45).length *
      (withDynamics ? 1 : 0),
  };
}

/* ------------------------------------------------------------------------- */
/*                                  previews                                 */
/* ------------------------------------------------------------------------- */

/** A tiny stand-in for a Score, so a style can be auditioned without composing a piece. */
function previewScore(
  tempo: number,
  tonicPc: number,
  bars: number,
  intensityOf: (bar: number) => number,
  arrivalBar?: number,
): BeatScoreView {
  const beat = 60 / tempo;
  const bar = beat * 4;
  const chord = (i: number) => ({
    index: i,
    start: i * bar * 2,
    dur: bar * 2,
    rootPc: mod(tonicPc + (i % 2 ? 7 : 0), 12),
    quality: "m" as const,
    pcs: [] as number[],
    bass: 33,
    step: i % 2,
    round: 0,
  });
  return {
    duration: bars * bar,
    beat,
    bar,
    tonicPc,
    chords: Array.from({ length: Math.ceil(bars / 2) + 1 }, (_, i) => chord(i)),
    sections: [{ name: "Preview", start: 0, end: bars * bar }],
    arrivals:
      arrivalBar === undefined ? [] : [{ t: arrivalBar * bar, strength: 1 }],
    intensity: (t) => intensityOf(Math.min(bars - 1, Math.floor(t / bar))),
  };
}

export const PREVIEW_BAR_TIERS = 5;
export const PREVIEW_BUILD_BARS = 9;

/** Five bars of one tier: four of groove with the phrase-end fill, then the crash bar. */
export function previewTier(
  tier: BeatTier,
  s: BeatSettingsView & { tempo: number; tonicPc: number },
): { plan: BeatPlan; duration: number } {
  const sc = previewScore(
    s.tempo,
    s.tonicPc,
    PREVIEW_BAR_TIERS,
    () => 0.8,
    undefined,
  );
  const plan = planBeat(
    sc,
    { ...s, beatDynamics: Math.max(s.beatDynamics, 0.7) },
    { forceTier: tier },
  );
  if (tier >= 2) {
    // show the crash that a step up into this tier would bring
    const last = plan.bars[PREVIEW_BAR_TIERS - 1];
    if (!last.crash) {
      last.crash = true;
      plan.hits.push({
        pos: (PREVIEW_BAR_TIERS - 1) * 16,
        voice: "crash",
        vel: 0.8,
        heavy: tier === 3 ? s.beatClimax : 0,
        pan: 0,
        ring: tier === 3 ? 2.2 : 1.4,
      });
      plan.hits.sort((a, b) => a.pos - b.pos);
    }
  }
  return { plan, duration: sc.duration };
}

/**
 * Nine bars that climb through all four tiers: sparse, steady, driving, then a roll,
 * a breath and the big hit into the climax. It follows the Dynamics and Climax settings,
 * so with Dynamics at 0 you hear what "no dynamics" means.
 */
export function previewBuild(
  s: BeatSettingsView & { tempo: number; tonicPc: number },
): { plan: BeatPlan; duration: number } {
  const I = [0.1, 0.1, 0.45, 0.45, 0.8, 0.8, 1, 1, 1];
  const sc = previewScore(
    s.tempo,
    s.tonicPc,
    PREVIEW_BUILD_BARS,
    (b) => I[b],
    6,
  );
  return { plan: planBeat(sc, s), duration: sc.duration };
}
