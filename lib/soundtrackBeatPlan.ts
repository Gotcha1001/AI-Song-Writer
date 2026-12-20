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
// Everything stays on the sixteenth-note grid, so a live player can still lock to it. The
// crescendo into a peak follows a rule of doubling that is counted back from the hit:
// quarter notes, then eighths, then sixteenths, getting louder and tuned higher all the way.
// In a horror build-up the same rule is squeezed into a SHORT roll (about five seconds)
// counted back from where the vacuum starts, so the drums arrive late, speed up fast and stop
// dead into the silence. It is a proper industrial snare of the chosen kit, not a ping of metal.
//
// THE AI BEAT DIRECTOR (optional, settings.aiBeat): when an AI drum arrangement fits the arc
// it replaces the style's grooves, fills, section moves and build-ups by the ones the AI
// wrote (all of it validated by readAiBeat). Without it, or when it is stale, nothing here
// changes. THE FEEL (settings.beatFeel) adds swing and tiny drift to the lighter drums; at 0
// the plan is exactly the machine grid.
//
// The backbeat is a SNARE at every tier. The old high clank on beat 3 (and on 2 and 4) is
// gone: whatever a style put there, it is now played by the kit's snare.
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
  AiBeat,
  AiPattern,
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
  /** The groove of the style (tier 1). Everything else is built on this, never replaces it. */
  base: Pattern;
  /**
   * Hits that make the groove "turn" every SECOND bar at the steady level (a snare that
   * answers once per two bars, say). From the driving tier on they play EVERY bar: that
   * is the main way the beat gets heavier without changing its pulse.
   */
  turn: Pattern;
  /** Added at tier 2. Only on the eighth-note grid (even steps) so the pulse stays clear. */
  drive: Pattern;
  /** Added at tier 3. Also only on the eighth-note grid, and never a gallop of sixteenths. */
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
        turn: P({ snare: { 8: 0.7 } }),
        drive: P({ kick: { 10: 0.6 }, tom: { 14: 0.5 } }),
        peak: P({
          snare: { 8: 1 },
          kick: { 4: 0.6 },
          clank: { 0: 0.8 },
          tom: { 12: 0.7 },
          hiss: S(0.4, 4, 12),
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
        turn: P({ snare: { 12: 0.65 } }),
        drive: P({ tom: { 14: 0.5 } }),
        peak: P({
          snare: { 12: 1 },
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
        turn: P({ clank: { 14: 0.6 } }),
        drive: P({ clank: { 6: 0.5, 14: 0.6 }, tom: { 14: 0.4 } }),
        peak: P({
          clank: { 0: 0.85, 8: 0.85 },
          snare: { 4: 1, 12: 1 },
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
        turn: P({ snare: { 8: 0.7 } }),
        drive: P({ tom: { 6: 0.6, 10: 0.5 } }),
        peak: P({
          snare: { 8: 1 },
          clank: { 0: 0.9 },
          kick: { 14: 0.7 },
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
        turn: P({ tom: { 8: 0.6 } }),
        drive: P({ kick: S(0.5, 6, 14), tom: { 8: 0.6 } }),
        peak: P({
          kick: { 4: 0.7, 12: 0.7 },
          snare: { 4: 1, 12: 1 },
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
        turn: P({ tom: { 14: 0.6 } }),
        drive: P({ kick: S(0.5, 2, 8), hiss: S(0.3, 6, 14) }),
        peak: P({
          snare: { 4: 1, 12: 1 },
          clank: { 0: 0.85, 8: 0.7 },
          tom: { 14: 0.7 },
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
        turn: P({ tom: { 14: 0.6 } }),
        drive: P({ kick: { 4: 0.6, 12: 0.6 } }),
        peak: P({
          kick: S(0.5, 6, 14),
          snare: { 4: 1, 12: 1 },
          tom: { 14: 0.8 },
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
        // the snare answers once per two bars; when it gets heavy it answers every bar
        turn: P({ snare: { 12: 0.6 } }),
        drive: P({ kick: { 6: 0.55, 14: 0.5 } }),
        peak: P({
          kick: { 8: 0.7 },
          clank: { 0: 0.7, 8: 0.8 },
          hiss: S(0.35, 2, 6, 10, 14),
        }),
        fill: "tom",
      };
    }
  }
}

/**
 * The patterns of a style, one per tier, as two bars each: bar 1 and bar 2. At the quiet
 * and steady tiers the second bar "turns" (an extra hit that answers once per two bars);
 * from the driving tier on both bars are the same, because the turn then plays every bar.
 */
export function tierBars(
  style: BeatStyle,
  seed: number,
  grooves?: AiBeat["grooves"],
): Record<BeatTier, [Pattern, Pattern]> {
  return withGrooves(
    tiersOf(styleDef(style, makeRng(`${seed}:beat`))),
    grooves,
  );
}

const copyPattern = (p: AiPattern): Pattern => ({
  kick: [...p.kick],
  snare: [...p.snare],
  tom: [...p.tom],
  clank: [...p.clank],
  tick: [...p.tick],
  hiss: [...p.hiss],
});

/** The AI's grooves in place of the style's, tier by tier (a tier it left out keeps the style's). */
function withGrooves(
  base: Record<BeatTier, [Pattern, Pattern]>,
  grooves: AiBeat["grooves"] | undefined,
): Record<BeatTier, [Pattern, Pattern]> {
  if (!grooves) return base;
  const out = { ...base };
  ([0, 1, 2, 3] as BeatTier[]).forEach((t) => {
    const g = grooves[t];
    if (g)
      out[t] = [
        clankToSnare(copyPattern(g[0])),
        clankToSnare(copyPattern(g[1])),
      ];
  });
  return out;
}

/**
 * A short code for the STRUCTURE of the arc (its section names and how many peaks are big
 * enough for a build-up). An AI beat is written for one structure: a different arc, or horror
 * switching the peaks to one, makes it stale and the style's own beat plays instead.
 */
export function beatFingerprint(
  score: Pick<Score, "sections" | "arrivals">,
): string {
  const names = score.sections.map((x) => x.name).join("|");
  let h = 5381;
  for (let i = 0; i < names.length; i++)
    h = (Math.imul(h, 33) ^ names.charCodeAt(i)) >>> 0;
  const peaks = score.arrivals.filter((a) => a.strength >= 0.45).length;
  return `${score.sections.length}.${peaks}.${h.toString(36)}`;
}

/**
 * The high clank on the backbeat (steps 4, 8 and 12: beats 2, 3 and 4) becomes a proper
 * industrial snare, at EVERY tier: the same hit on the same step, but the kit's snare
 * instead of the same high ping, bar after bar. A clank anywhere else (the downbeat, a
 * pickup) stays a clank, so the metal is still there as colour and not as the backbeat.
 */
function clankToSnare(p: Pattern): Pattern {
  const out: Pattern = {
    kick: [...p.kick],
    snare: [...p.snare],
    tom: [...p.tom],
    clank: [...p.clank],
    tick: [...p.tick],
    hiss: [...p.hiss],
  };
  for (const i of [4, 8, 12]) {
    if (out.clank[i] > 0) {
      out.snare[i] = Math.max(out.snare[i], out.clank[i]);
      out.clank[i] = 0;
    }
  }
  return out;
}

function tiersOf(d: StyleDef): Record<BeatTier, [Pattern, Pattern]> {
  const quiet = clankToSnare(thin(d.base));
  const base = clankToSnare(d.base);
  const turned = clankToSnare(merge(d.base, d.turn));
  const driving = clankToSnare(merge(turned, d.drive));
  const climax = clankToSnare(merge(driving, d.peak));
  return {
    0: [quiet, quiet],
    1: [base, turned],
    2: [driving, driving],
    3: [climax, climax],
  };
}

/* ------------------------------------------------------------------------- */
/*                                    the plan                               */
/* ------------------------------------------------------------------------- */

export type BeatVoice = BeatLane | "crash" | "boom" | "breath";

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
  /**
   * Snares only: 0..1, how far through a crescendo this hit is. The kit tunes the snare
   * up and brightens it as it climbs. Left out for an ordinary groove snare.
   */
  tune?: number;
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
  /** True when an AI drum arrangement was used for this plan. */
  ai: boolean;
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
> & {
  /** The horror build-up, when there is one: the beat holds its breath in its vacuum. */
  buildups?: Score["buildups"];
  /** Horror is on: only the one planned build-up gets a drum roll. */
  horrorOn?: boolean;
};
export type BeatSettingsView = Pick<
  SoundtrackSettings,
  "seed" | "beatStyle" | "beatDynamics" | "beatClimax" | "aiBeat" | "beatFeel"
>;

/** Tier thresholds on the (dynamics-scaled) relative intensity. */
const TIER_EDGES = [0.3, 0.58, 0.82];
/** How heavy each tier is before the "climax weight" setting is applied. */
const TIER_HEAVY: Record<BeatTier, number> = { 0: 0, 1: 0, 2: 0.4, 3: 1 };
/** Gentle gain per tier. */
const TIER_GAIN: Record<BeatTier, number> = { 0: 0.8, 1: 1, 2: 1, 3: 1.1 };

/** One snare of a crescendo: where it falls and how many pulses per beat its stage has. */
interface RollStep {
  pos: number;
  sub: number;
}

/**
 * The snares of a crescendo with no horror build-up: a rule of doubling counted back from
 * the hit `g`. The last two beats are sixteenths, the two before them eighths, and
 * everything earlier quarter notes. Every step is on the grid and on the beat, so the
 * pulse speeds up by exact steps and never slips.
 */
function rollSteps(from: number, to: number, g: number): RollStep[] {
  const out: RollStep[] = [];
  const eighths = Math.max(from, g - 16);
  const sixteenths = Math.max(from, g - 8);
  for (let pos = from; pos < eighths - 1e-6; pos += 4)
    out.push({ pos, sub: 1 });
  for (let pos = eighths; pos < sixteenths - 1e-6; pos += 2)
    out.push({ pos, sub: 2 });
  for (let pos = sixteenths; pos < to - 1e-6; pos += 1)
    out.push({ pos, sub: 4 });
  return out.filter((s) => s.pos >= 0);
}

/** How many beats the drum roll of a horror build-up lasts: about five seconds, 4 to 8 beats. */
function horrorRollBeats(beat: number): number {
  return clamp(Math.round(5 / beat), 4, 8);
}

/**
 * The drums of a horror build-up: a SHORT roll counted back from `v`, the step where the
 * vacuum starts. The old roll ran for many beats at one steady speed with a kick on every
 * beat, which was monotonous. This one is brief and always speeds up: quarter notes, then
 * eighths, then sixteenths for the last one or two beats, so there is a clear acceleration
 * and then, at `v`, nothing. `thumpUntil` is where the kick stops (it only taps every second
 * beat while the roll is slow): the snare roll carries the rest alone.
 */
function horrorRoll(
  v: number,
  beats: number,
): { steps: RollStep[]; from: number; thumpUntil: number } {
  const q = Math.ceil(beats * 0.5);
  const e = Math.floor(beats * 0.3);
  const from = Math.max(0, v - beats * 4);
  const eighths = from + q * 4;
  const sixteenths = eighths + e * 4;
  const steps: RollStep[] = [];
  for (let pos = from; pos < eighths - 1e-6; pos += 4)
    steps.push({ pos, sub: 1 });
  for (let pos = eighths; pos < sixteenths - 1e-6; pos += 2)
    steps.push({ pos, sub: 2 });
  for (let pos = sixteenths; pos < v - 1e-6; pos += 1)
    steps.push({ pos, sub: 4 });
  return { steps, from, thumpUntil: eighths };
}

/**
 * How hard a roll snare is hit. The downbeat of each pulse is the strongest, the
 * eighths and sixteenths between are softer in alternation (like two hands), so a roll
 * has an accent pattern rather than a flat machine-gun of equal hits.
 */
function rollAccent(pos: number): number {
  const p = Math.round(pos * 2) / 2;
  if (p % 4 === 0) return 1;
  if (p % 2 === 0) return 0.8;
  return p % 1 === 0 ? 0.62 : 0.52;
}

/** Which steps of the last beat(s) of a bar a fill uses: eighths and one sixteenth pickup. */
const FILL_STEPS: Record<number, number[]> = {
  2: [14],
  4: [12, 14, 15],
  8: [8, 10, 12, 14, 15],
};

export function planBeat(
  score: BeatScoreView,
  s: BeatSettingsView,
  opts?: { forceTier?: BeatTier; preview?: boolean },
): BeatPlan {
  const rng = makeRng(`${s.seed}:beat`);
  const style = styleDef(s.beatStyle, rng);
  // an AI arrangement only fits the arc it was written for (previews audition it anyway)
  const ai: AiBeat | null =
    s.aiBeat && (opts?.preview || s.aiBeat.fp === beatFingerprint(score))
      ? s.aiBeat
      : null;
  const patterns = withGrooves(tiersOf(style), ai?.grooves);
  const feel = clamp(s.beatFeel ?? 0, 0, 1);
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
  // The AI can make a whole section lighter or heavier (not with horror, which has its own
  // single build-up, and not in a preview).
  if (
    ai &&
    !opts?.preview &&
    !score.horrorOn &&
    opts?.forceTier === undefined &&
    ai.sections.length > 0
  ) {
    score.sections.forEach((sec, i) => {
      const a = ai.sections[i];
      if (!a || a.lift === 0) return;
      const b0 = Math.max(0, Math.round(sec.start / score.bar));
      const b1 = Math.min(nBars, Math.round(sec.end / score.bar));
      for (let b = b0; b < b1; b++)
        tiers[b] = clamp(tiers[b] + a.lift, 0, 3) as BeatTier;
    });
  }
  // Horror: one build-up and one gap. Up to the peak the beat only ever climbs, so no bar
  // falls back to a thin, sparse beat in the middle of the build-up (that dip read as a second
  // gap). The only silence left before the peak is the vacuum itself. After the peak the beat
  // is free to fall away again.
  if (score.horrorOn && opts?.forceTier === undefined) {
    let peakBar = 0;
    if (score.arrivals.length > 0) {
      const top = score.arrivals.reduce((m, a) =>
        a.strength > m.strength ? a : m,
      );
      peakBar = Math.min(nBars - 1, Math.floor(top.t / score.bar + 1e-6));
    } else {
      inten.forEach((I, b) => {
        if (I > inten[peakBar] + 1e-9) peakBar = b;
      });
    }
    for (let b = 1; b <= peakBar; b++)
      if (tiers[b] < tiers[b - 1]) tiers[b] = tiers[b - 1];

    // A SHORT drum build-up. A beat that climbs Steady, Driving, Climax over the whole of a
    // long build-up is monotonous: it chugs along at one weight. So inside the build-up the
    // beat stays low (Steady) for most of it, lifts to Driving only for the last bars before
    // the roll, and then the short roll (the bars after `rollBar`) takes over and stops dead
    // in the vacuum. All the weight is saved for the hit. It still only ever climbs.
    const bu0 = score.buildups?.find((x) => x.kind === "arrival");
    if (bu0 && score.arrivals.length > 0) {
      const g0 = Math.round(bu0.hit / stepSec / 4) * 4;
      const rollFrom = Math.max(
        0,
        g0 - bu0.vacuumBeats * 4 - horrorRollBeats(score.beat) * 4,
      );
      const rollBar = Math.floor(rollFrom / 16);
      // The arc has already climbed and then held a high level for a long time before the
      // build-up (one long plateau of Driving bars): that plateau is the chugging, so it is
      // brought down to Steady with the build-up. Walk back to where the plateau began.
      let lead = Math.max(0, Math.floor(bu0.start / score.bar));
      while (lead > 0 && tiers[lead - 1] >= 2) lead--;
      // what came before the plateau is untouched, so the beat still never falls
      const base = Math.min(1, lead > 0 ? tiers[lead - 1] : 0);
      for (let b = lead; b < peakBar; b++) {
        if (b >= rollBar) tiers[b] = 2;
        else {
          const cap = Math.max(base, b >= rollBar - 2 ? 2 : 1);
          tiers[b] = Math.min(tiers[b], cap) as BeatTier;
        }
      }
      for (let b = 1; b <= peakBar; b++)
        if (tiers[b] < tiers[b - 1]) tiers[b] = tiers[b - 1];
    }
  }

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
    TIER_GAIN[tiers[b]] * (1 + 0.3 * heavyOf(b)) * moodOf(b);

  const withDynamics = dyn >= 0.15 && opts?.forceTier === undefined;
  const withFills = dyn >= 0.15;

  /* ---- arrivals: roll, a held breath, then a huge hit on the peak ---- */
  const peaks = score.arrivals.filter((x) => x.strength >= 0.45);
  if (withDynamics) {
    for (const a of score.arrivals) {
      if (a.strength < 0.45) continue;
      // The big hit is snapped to a quarter-note beat, never a stray sixteenth, so it
      // lands in time with everything else (at most half a beat from the music's peak).
      const g = Math.round(a.t / stepSec / 4) * 4;
      if (g < 12 || g * stepSec >= score.duration || g >= totalSteps) continue;
      // In a horror build-up the beat falls silent for the whole vacuum (one or two beats),
      // not just for an eighth, and the big hit then lands out of that silence.
      const bu = score.buildups?.find(
        (x) =>
          x.kind === "arrival" && Math.abs(x.hit - a.t) < score.beat * 0.51,
      );
      // With horror on there is ONE build-up per piece. The other peaks just land: a hit and a
      // boom, no roll and no gap, so the drums do not keep building and falling away.
      if (score.horrorOn && !bu) {
        const w0 = 0.55 + 0.25 * a.strength;
        const bi0 = Math.min(nBars - 1, Math.floor(g / 16));
        bars[bi0].impact = true;
        push({
          pos: g,
          voice: "kick",
          vel: w0,
          heavy: climax * 0.7,
          pan: 0,
        });
        push({
          pos: g,
          voice: "boom",
          vel: w0 * (0.4 + 0.4 * climax),
          heavy: 1,
          pan: 0,
        });
        continue;
      }
      // the AI's recipe for this peak (a horror build-up has its own, so it wins)
      const rc = bu || !ai ? undefined : ai.buildups[peaks.indexOf(a)];
      const gap = bu
        ? bu.vacuumBeats * 4
        : rc
          ? rc.breath === 0
            ? 1
            : rc.breath
          : 2;
      let R = Math.max(a.strength >= 0.7 ? 24 : 12, gap + 4);
      if (rc) R = Math.max(rc.beats * 4, gap + 4);
      // In a horror build-up the drums come in late, for a SHORT roll of about five seconds
      // that speeds up by exact steps and then stops dead where the vacuum starts. A long roll
      // at one steady speed was monotonous; a short one that stops has more impact.
      const horrorBuild = bu
        ? horrorRoll(g - gap, horrorRollBeats(score.beat))
        : null;
      if (horrorBuild) R = g - horrorBuild.from;
      R = Math.min(R, g);
      for (let i = g - R; i <= g; i++) mute[i] = 1;
      const bi = Math.min(nBars - 1, Math.floor(g / 16));
      bars[bi].impact = true;
      const barBefore = Math.floor((g - 1) / 16);
      if (barBefore >= 0 && barBefore !== bi) bars[barBefore].impact = true;
      const mood = moodOf(bi);
      const build = (
        horrorBuild
          ? horrorBuild.steps
          : rollSteps(g - R, g - gap, rc ? g - gap : g)
      ).filter((x) =>
        horrorBuild ? x.pos < g - gap - 1e-6 : x.pos < g - gap + 1e-6,
      );
      const firstPos = build.length ? build[0].pos : g - R;
      const lastPos = build.length ? build[build.length - 1].pos : g;
      build.forEach((st, k) => {
        // f: 0 at the start of the crescendo, 1 at its last hit. It sets how loud the
        // snare is, how far it is tuned up, and how heavy (distorted) it gets.
        const f = (st.pos - firstPos) / Math.max(1, lastPos - firstPos);
        // a horror roll starts much softer and swells harder, and its very last hit is the
        // loudest: the slam right before the silence
        const lastHit = horrorBuild !== null && k === build.length - 1;
        if (rc) {
          // a second lane that rises with the build (steam or ticks), from the eighths on
          if (rc.riser !== "none" && st.sub >= 2)
            push({
              pos: st.pos,
              voice: rc.riser,
              vel: lerp(0.25, 0.7, f) * mood,
              heavy: 0,
              pan: 0.3 * (k % 2 ? 1 : -1),
            });
          if (rc.kind !== "roll") {
            const v =
              lerp(0.35, 1, Math.pow(f, 0.85)) * mood * rollAccent(st.pos);
            const pn = 0.2 * (k % 2 ? 1 : -1);
            if (rc.kind === "toms")
              push({
                pos: st.pos,
                voice: "tom",
                vel: v,
                heavy: climax * f,
                pan: pn,
                hz: midiToHz(tomBase + Math.round(lerp(0, 19, f))),
              });
            else
              push({
                pos: st.pos,
                voice:
                  rc.kind === "kicks"
                    ? "kick"
                    : rc.kind === "ticks"
                      ? "tick"
                      : "hiss",
                vel: rc.kind === "kicks" ? v * 0.9 : v,
                heavy: rc.kind === "kicks" ? climax * f : 0,
                pan: rc.kind === "kicks" ? 0 : pn,
              });
            // ticks, steam and kicks hand over to a snare for the last beat
            if (rc.kind !== "toms" && st.pos >= g - gap - 4)
              push({
                pos: st.pos,
                voice: "snare",
                vel: lerp(0.5, 1, f) * mood * rollAccent(st.pos),
                heavy: climax * f,
                pan: 0.12 * (k % 2 ? 1 : -1),
                tune: f,
              });
            return;
          }
        }
        push({
          pos: st.pos,
          voice: "snare",
          vel: horrorBuild
            ? lerp(0.28, 1.1, Math.pow(f, 1.25)) *
              mood *
              (lastHit ? 1 : rollAccent(st.pos))
            : lerp(0.4, 1, Math.pow(f, 0.85)) * mood * rollAccent(st.pos),
          heavy: climax * f,
          pan: 0.12 * (k % 2 ? 1 : -1),
          tune: f,
        });
        if (lastHit)
          push({
            pos: st.pos,
            voice: "kick",
            vel: 1 * mood,
            heavy: climax,
            pan: 0,
          });
      });
      // the thump keeps counting the beats through the build, so a player never loses it
      // (but not in the silent gasp between two waves of an abyss build-up)
      const gasped = (pos: number) =>
        (bu?.gasps ?? []).some((t) => {
          const s = Math.round(t / stepSec);
          return pos >= s - 1e-6 && pos < s + 4 - 1e-6;
        });
      // (in a horror roll the kick taps every second beat and stops when the eighths start,
      // so the snare roll is the only thing that keeps rising)
      const thumpEnd = horrorBuild
        ? horrorBuild.thumpUntil - 1e-6
        : g - Math.max(4, gap);
      for (let pos = g - R; pos <= thumpEnd; pos += horrorBuild ? 8 : 4)
        if (!gasped(pos) && rc?.kind !== "kicks")
          push({ pos, voice: "kick", vel: 0.85 * mood, heavy: 0, pan: 0 });
      // the landing
      const w = 0.7 + 0.3 * a.strength;
      // after a horror hit the groove stays out for a moment (until beat 3, or until the
      // next bar after an abyss), so the hit rings in the space it made and the groove
      // comes back exactly on a beat
      if (bu)
        for (
          let i = g + 1;
          i < g + (bu.mode === "abyss" ? 16 : 8) && i < mute.length;
          i++
        )
          mute[i] = 1;
      const landing = rc?.landing ?? "full";
      // the groove can stay out for a moment so the hit rings in the space it made
      if (rc && rc.after > 0)
        for (let i = g + 1; i <= g + rc.after && i < mute.length; i++)
          mute[i] = 1;
      push({
        pos: g,
        voice: "kick",
        vel: (landing === "crash" ? 0.95 : 1.3) * w,
        heavy: climax,
        pan: 0,
      });
      if (landing !== "kick")
        push({
          pos: g,
          voice: "snare",
          vel: 0.9 * w,
          heavy: climax,
          pan: 0,
          tune: 1,
        });
      if (landing !== "crash")
        push({
          pos: g,
          voice: "boom",
          vel: w * (0.5 + 0.5 * climax),
          heavy: 1,
          pan: 0,
        });
      if (landing !== "kick")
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

  /* ---- a false alarm: the beat is sucked out with the mix, and only a sting follows ---- */
  if (withDynamics) {
    for (const b of score.buildups ?? []) {
      if (b.kind !== "false") continue;
      const g = Math.round(b.hit / stepSec);
      const gap = b.vacuumBeats * 4;
      if (g - gap < 0 || g >= totalSteps || g * stepSec >= score.duration)
        continue;
      for (let i = g - gap; i <= g; i++) mute[i] = 1;
      push({ pos: g, voice: "kick", vel: 0.8, heavy: climax * 0.6, pan: 0 });
      push({ pos: g, voice: "boom", vel: 0.35, heavy: 1, pan: 0 });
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
        len = 4;
        kind = "roll";
      }
      if (len === 0 || mute[b * 16 + 16 - len]) continue;
      bars[b].fill = kind;
      bars[b].fillLen = len;
    }
  }
  // sections the AI wants to open with a crash, at any weight
  const aiCrashBars = new Set<number>();
  if (ai && !opts?.preview)
    score.sections.forEach((sec, i) => {
      if (ai.sections[i]?.crash)
        aiCrashBars.add(Math.round(sec.start / score.bar));
    });
  if (withDynamics) {
    for (let b = 1; b < nBars; b++) {
      const t = tiers[b];
      if (aiCrashBars.has(b)) {
        bars[b].crash = true;
        continue;
      }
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
    // nothing rings in a vacuum: a crash on a bar line inside it would break the silence
    if (mute[bar.index * 16]) continue;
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
    const pat = patterns[bar.tier][b % 2];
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

    // From the driving tier on, every fourth bar the backbeat snare gets a soft pickup (a
    // ghost note on the sixteenth just before it), so the loop does not repeat bar for bar.
    if (bar.tier >= 2 && b % 4 === 3)
      for (const s of [4, 8, 12]) {
        if (
          pat.snare[s] > 0 &&
          pat.snare[s - 1] === 0 &&
          !mute[t0 + s - 1] &&
          !(bar.fill && s - 1 >= 16 - bar.fillLen)
        )
          push({
            pos: t0 + s - 1,
            voice: "snare",
            vel: 0.26 * gain,
            heavy: 0,
            pan: -0.08,
          });
      }

    // At the climax, every second bar the beat-3 snare gets a soft ghost note right after it
    // (still on the eighth-note grid), so the same bar does not repeat note for note.
    if (
      bar.tier === 3 &&
      b % 2 === 1 &&
      pat.snare[8] > 0 &&
      pat.snare[10] === 0 &&
      !mute[t0 + 10] &&
      !(bar.fill && 10 >= 16 - bar.fillLen)
    )
      push({
        pos: t0 + 10,
        voice: "snare",
        vel: 0.3 * gain,
        heavy: 0,
        pan: 0.08,
      });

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

    // the fill: the AI's own pattern when it wrote one (the "roll" into a heavier tier stays
    // a roll), else a few hits on the eighth-note grid, never a roll that speeds up
    const aiFill =
      ai && bar.fill && bar.fill !== "roll"
        ? bar.fillLen >= 8
          ? (ai.fills.long ?? ai.fills.short)
          : ai.fills.short
        : null;
    if (bar.fill && aiFill) {
      const first = 16 - bar.fillLen;
      for (let i = first; i < 16; i++)
        for (const l of LANE_IDS) {
          const v = aiFill[l][i];
          if (v <= 0 || mute[t0 + i]) continue;
          push({
            pos: t0 + i,
            voice: l,
            vel: v * gain,
            heavy,
            pan: l === "kick" || l === "snare" ? 0 : 0.25 * (i % 2 ? 1 : -1),
            hz:
              l === "clank"
                ? clankHz
                : l === "tom"
                  ? tomHzAt((i - first) / bar.fillLen)
                  : undefined,
          });
        }
    } else if (bar.fill) {
      const fs = FILL_STEPS[bar.fillLen] ?? [14];
      fs.forEach((st, k) => {
        const f = k / Math.max(1, fs.length - 1);
        const pos = t0 + st;
        const last = k === fs.length - 1;
        const pan = 0.25 * (k % 2 ? 1 : -1);
        if (bar.fill === "roll") {
          push({
            pos,
            voice: "snare",
            vel: lerp(0.55, 1, f) * gain,
            heavy,
            pan,
          });
        } else if (bar.fill === "tom") {
          push({
            pos,
            voice: "tom",
            vel: lerp(0.65, 1, f) * gain,
            heavy,
            pan,
            hz: tomHzAt(f),
          });
          if (last) push({ pos, voice: "snare", vel: gain, heavy, pan: 0 });
        } else {
          push({
            pos,
            voice: "kick",
            vel: lerp(0.6, 1, f) * gain,
            heavy,
            pan: 0,
          });
          if (last)
            push({ pos, voice: "snare", vel: 0.9 * gain, heavy, pan: 0 });
        }
      });
    }

    // on every chord change the machine BREATHES: an inhale that swells into the downbeat and a
    // long exhale that falls away, so you feel where the harmony moves (but not inside a
    // vacuum, unless it is the hit itself that changes the chord). `hz` is the pitch of the
    // breath as a multiplier (0.9 to 1.1), a little different for every chord.
    const inVacuum =
      mute[t0] === 1 &&
      !hits.some((h) => h.voice === "boom" && Math.round(h.pos) === t0);
    if (chordStart && !inVacuum) {
      const chord =
        score.chords[Math.min(Math.floor(b / bpc), score.chords.length - 1)];
      push({
        pos: t0,
        voice: "breath",
        vel: 0.7 * moodOf(b),
        heavy: 0,
        pan: 0,
        hz: 0.9 + 0.2 * ((chord.index * 0.381966) % 1),
        ring: Math.min(3.4, score.bar * bpc * 0.55 + 0.9),
      });
    }
  }

  // THE FEEL: swing on the off-sixteenths and a little drift on the lighter drums. The kick,
  // the crashes, the booms and every build-up hit stay on the grid, so the beat still locks.
  if (feel > 0.01) {
    const frng = makeRng(`${s.seed}:beat:feel`);
    for (const h of hits) {
      if (h.tune !== undefined) continue;
      if (
        h.voice === "kick" ||
        h.voice === "boom" ||
        h.voice === "crash" ||
        h.voice === "breath"
      )
        continue;
      const swing = Number.isInteger(h.pos) && h.pos % 2 === 1 ? 0.3 * feel : 0;
      h.pos = Math.max(0, h.pos + swing + (frng.next() - 0.5) * 0.12 * feel);
      h.vel *= 1 + (frng.next() - 0.5) * 0.35 * feel;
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
    ai: ai !== null,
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
    suffix: "m",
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
    { forceTier: tier, preview: true },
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
  return { plan: planBeat(sc, s, { preview: true }), duration: sc.duration };
}
