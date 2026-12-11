// lib/soundtrackBuildups.ts
// The STRUCTURE of the horror build-ups, with no audio in it. The engine only plays what is
// planned here, and the UI draws the same plan, so what you see is what you hear.
//
// "Structured, logical chaos": the chaos is never random. Every build-up obeys one rule,
// measured in beats and counted BACKWARDS from the hit it leads to:
//
//   - the build-up is split by repeated halving: 16 beats, then 8, then 4, then 2, then 1;
//   - the pulse inside each stage is TWICE as fast as in the one before (a hit every beat,
//     then every half beat, then every quarter ...), so it accelerates by exact steps;
//   - one new layer enters at the start of every stage, always in the same order, so the
//     texture gets thicker by a rule you can follow;
//   - the last beat or two is the VACUUM: the whole mix is sucked out into near silence,
//     and everything comes back at once on the hit.
//
// There are three modes (horrorMode), all counted backwards from the hit:
//   halving    the rule above, exactly as it always was;
//   abyss      VAST: a long build-up of two or three WAVES. Each wave is a whole halving
//              cycle that starts denser and with more layers than the one before. The waves
//              run straight into each other (no dip, no silence between them), so the only
//              gap in the whole build-up is the long vacuum of 2 to 4 beats at the end;
//   maelstrom  OVERWHELMING: the stages are Fibonacci lengths (13, 8, 5, 3, 2, 1, 1 beats)
//              and a new PRIME rhythm (2, 3, 5, 7, 11, 13 against the beat) enters at each
//              one. Every lane is counted back from the hit, so they all land on it together.
//
// There is exactly ONE build-up in a piece (the biggest peak) and exactly ONE gap in it: the
// vacuum right before the hit. Nothing inside the build-up falls silent or dips. Everything
// else is soundscape, so the build-up means something. Its vacuum is long (3 to 6 beats) so the silence before
// the hit has room to be felt, and the hit sits on the first beat of a bar (the score snaps
// arrivals to the bar when horror is on), so the drums and every layer come back in time.
import { clamp, type Rng } from "@/lib/soundtrackMath";
import type { HorrorMode } from "@/lib/soundtrackTypes";

export interface BuildupStage {
  index: number;
  /** Start and end, in seconds. */
  t0: number;
  t1: number;
  beats: number;
  /** Pulses per beat inside this stage: 1, 2, 4, 8, 16 (capped so hits never blur into a buzz). */
  subdiv: number;
  /** Which wave this stage belongs to (always 0 except in the abyss mode). */
  wave: number;
  /** How many layers are playing: 0 is the heartbeat alone, higher adds more, in a fixed order. */
  layer: number;
}

export interface Buildup {
  /** "arrival" leads to a real peak. "false" is a build-up that sucks the mix out and then
   *  gives you only a sting: the dread of something that does not come. */
  kind: "arrival" | "false";
  mode: HorrorMode;
  /** Always empty now: there is no gap between waves, only the one vacuum before the hit.
   *  Kept so older code that reads it keeps working. */
  gasps: number[];
  /** First second of the build-up. */
  start: number;
  /** The beat it lands on. */
  hit: number;
  /** Intensity of the peak it leads to. */
  strength: number;
  /** Whole length in beats, vacuum included. */
  beats: number;
  /** Beats of vacuum at the end (2 to 6). */
  vacuumBeats: number;
  stages: BuildupStage[];
  /** How deeply the vacuum sucks the rest of the mix out, 0..1. */
  depth: number;
}

export interface BuildupInput {
  duration: number;
  beat: number;
  bar: number;
  arrivals: Array<{ t: number; strength: number }>;
  rises: Array<{ start: number; end: number; to: number }>;
}

/** Largest power-of-two number of pulses per beat that still leaves 45 ms between pulses. */
export function maxSubdiv(beat: number): number {
  let n = 1;
  while (n * 2 <= 16 && beat / (n * 2) >= 0.045) n *= 2;
  return n;
}

/** Split `beats` into stages by repeated halving, keeping `vacuum` beats for the end. */
export function halvingStages(beats: number, vacuum: number): number[] {
  const out: number[] = [];
  let rem = beats - vacuum;
  while (rem > 0) {
    const len = Math.max(1, Math.ceil(rem / 2));
    out.push(len);
    rem -= len;
  }
  return out;
}

/** Fibonacci stage lengths, longest first, that fit in `body` beats (the rest goes to the first). */
export function fibonacciStages(body: number): number[] {
  const fib = [1, 1, 2, 3, 5, 8, 13, 21];
  let k = 1;
  while (
    k < fib.length &&
    fib.slice(0, k + 1).reduce((a, b) => a + b, 0) <= body
  )
    k++;
  const out = fib.slice(0, k).reverse();
  out[0] += body - out.reduce((a, b) => a + b, 0);
  return out;
}

/** Split a body of beats into 2 or 3 waves, each longer than the next (60/40, or 50/30/20). */
function waveLengths(body: number): number[] {
  const w = body >= 40 ? 3 : body >= 20 ? 2 : 1;
  if (w === 1) return [body];
  const shares = w === 3 ? [0.5, 0.3] : [0.6];
  const out = shares.map((s) => Math.max(4, Math.round(body * s)));
  out.push(body - out.reduce((a, b) => a + b, 0));
  return out;
}

function make(
  kind: Buildup["kind"],
  hit: number,
  beats: number,
  strength: number,
  horror: number,
  beat: number,
  mode: HorrorMode = "halving",
): Buildup {
  // a long, empty vacuum: the space before the hit is what makes the hit
  const vacuumBeats =
    mode === "abyss" && beats >= 20
      ? horror >= 0.8
        ? 6
        : horror >= 0.5
          ? 5
          : 4
      : beats >= 16
        ? horror >= 0.5
          ? 4
          : 3
        : beats >= 10
          ? 3
          : 2;
  const start = hit - beats * beat;
  const sub = maxSubdiv(beat);
  const body = beats - vacuumBeats;
  const stages: BuildupStage[] = [];
  const gasps: number[] = [];
  let t = start;
  const add = (len: number, i: number, wave: number, layer: number) => {
    const st: BuildupStage = {
      index: stages.length,
      t0: t,
      t1: t + len * beat,
      beats: len,
      subdiv: Math.min(2 ** (i + wave), sub),
      wave,
      layer: Math.min(6, layer),
    };
    t = st.t1;
    stages.push(st);
  };
  if (mode === "abyss") {
    const waves = waveLengths(body);
    waves.forEach((wl, w) => {
      // the waves run straight on: no gasp, no silence, no dip between them. The one and only
      // gap of the build-up is the vacuum at its end.
      halvingStages(wl, 0).forEach((len, i) => add(len, i, w, i + 2 * w));
    });
  } else if (mode === "maelstrom") {
    fibonacciStages(body).forEach((len, i) => add(len, i, 0, i));
  } else {
    halvingStages(body, 0).forEach((len, i) => add(len, i, 0, i));
  }
  return {
    kind,
    mode,
    gasps,
    start,
    hit,
    strength,
    beats,
    vacuumBeats,
    stages,
    depth: 0.35 + 0.62 * horror,
  };
}

export function planBuildups(
  v: BuildupInput,
  horror: number,
  rng: Rng,
  mode: HorrorMode = "halving",
): Buildup[] {
  const h = clamp(horror, 0, 1);
  if (h < 0.02) return [];
  const { beat, bar, duration } = v;
  // the seeded generator is kept in the signature: the plan is a rule, not a roll of dice
  void rng;
  const out: Buildup[] = [];

  const arrivals = [...v.arrivals]
    .filter((a) => a.strength >= 0.45 && a.t < duration - 2 * beat)
    .sort((a, b) => a.t - b.t);

  for (const a of arrivals) {
    const rise = v.rises.find((r) => Math.abs(r.end - a.t) < beat * 0.51);
    const riseDur = rise ? rise.end - rise.start : 0;
    // "vast": at high horror the build-up reaches further back than the rise itself
    const reach = mode === "abyss" ? 0.3 : mode === "maelstrom" ? 0.18 : 0.14;
    const want = Math.max(riseDur, h * reach * duration);
    let n = clamp(
      Math.round(want / beat / 4) * 4,
      mode === "abyss" ? 24 : 8,
      mode === "abyss" ? 64 : 40,
    );
    // leave one bar of air after the start
    const room = Math.floor((a.t - bar) / beat / 4) * 4;
    n = Math.min(n, room);
    if (n < 8) continue;
    out.push(make("arrival", a.t, n, a.strength, h, beat, mode));
  }

  // ONE build-up per piece: the biggest peak (and, on a tie, the one with most room to
  // build). The other peaks still land, but without a build-up before them.
  out.sort((a, b) => b.strength - a.strength || b.beats - a.beats);
  return out.slice(0, 1);
}
