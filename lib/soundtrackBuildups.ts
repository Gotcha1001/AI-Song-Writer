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
// The hit itself sits on a beat, and arrivals are snapped to the beat grid in the score
// when horror is on, so every layer (and the drum beat) lands together.
import { clamp, type Rng } from "@/lib/soundtrackMath";

export interface BuildupStage {
  index: number;
  /** Start and end, in seconds. */
  t0: number;
  t1: number;
  beats: number;
  /** Pulses per beat inside this stage: 1, 2, 4, 8, 16 (capped so hits never blur into a buzz). */
  subdiv: number;
}

export interface Buildup {
  /** "arrival" leads to a real peak. "false" is a build-up that sucks the mix out and then
   *  gives you only a sting: the dread of something that does not come. */
  kind: "arrival" | "false";
  /** First second of the build-up. */
  start: number;
  /** The beat it lands on. */
  hit: number;
  /** Intensity of the peak it leads to. */
  strength: number;
  /** Whole length in beats, vacuum included. */
  beats: number;
  /** Beats of vacuum at the end (1 or 2). */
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

function make(
  kind: Buildup["kind"],
  hit: number,
  beats: number,
  strength: number,
  horror: number,
  beat: number,
): Buildup {
  const vacuumBeats = horror >= 0.5 && beats >= 16 ? 2 : 1;
  const start = hit - beats * beat;
  const sub = maxSubdiv(beat);
  let t = start;
  const stages = halvingStages(beats, vacuumBeats).map(
    (len, i): BuildupStage => {
      const st = {
        index: i,
        t0: t,
        t1: t + len * beat,
        beats: len,
        subdiv: Math.min(2 ** i, sub),
      };
      t = st.t1;
      return st;
    },
  );
  return {
    kind,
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
): Buildup[] {
  const h = clamp(horror, 0, 1);
  if (h < 0.02) return [];
  const { beat, bar, duration } = v;
  const out: Buildup[] = [];
  let prevHit = -Infinity;

  const arrivals = [...v.arrivals]
    .filter((a) => a.strength >= 0.45 && a.t < duration - 2 * beat)
    .sort((a, b) => a.t - b.t);

  for (const a of arrivals) {
    const rise = v.rises.find((r) => Math.abs(r.end - a.t) < beat * 0.51);
    const riseDur = rise ? rise.end - rise.start : 0;
    // "vast": at high horror the build-up reaches further back than the rise itself
    const want = Math.max(riseDur, h * 0.14 * duration);
    let n = clamp(Math.round(want / beat / 4) * 4, 8, 64);
    // leave two bars of air after the previous hit, and one bar after the start
    const room =
      Math.floor((a.t - Math.max(prevHit + 2 * bar, bar)) / beat / 4) * 4;
    n = Math.min(n, room);
    if (n < 8) continue;
    out.push(make("arrival", a.t, n, a.strength, h, beat));
    prevHit = a.t;
  }

  // Chaos with a rule: in a long stretch with no build-up, at high horror, one that is
  // sucked out and then does NOT deliver. Only a sting. It leaves you braced for nothing.
  if (h >= 0.6) {
    const edges = [
      { hit: 0, kind: "start" },
      ...out.map((b) => ({ hit: b.hit, kind: "hit" })),
      { hit: duration, kind: "end" },
    ];
    for (let i = 0; i < edges.length - 1; i++) {
      const from = edges[i].hit;
      // the next real build-up (if any) starts earlier than its hit
      const next = out.find((b) => b.hit === edges[i + 1].hit);
      const to = next ? next.start : duration - 2 * bar;
      if (to - from < 40) continue;
      const at = from + (to - from) * rng.range(0.4, 0.6);
      const hit = Math.round(at / beat) * beat;
      const beats = 12;
      if (hit - beats * beat < from + 2 * bar) continue;
      out.push(make("false", hit, beats, 0.5, h, beat));
    }
    out.sort((a, b) => a.hit - b.hit);
  }
  return out;
}
