// lib/soundtrackGuitars.ts
// The PLAN for the three optional guitar layers, with no audio in it. The engine only plays
// what is planned here, so the three layers always agree about where the big moments are.
//
//   guitarRiff     a short, repeating riff that starts almost silent, gets louder and harder every
//                  bar, EXPLODES on a peak of the piece and is then gone: the guitar goes
//                  completely silent (the "hush") until well after the peak. Only a few of these
//                  per piece, never more than one in a horror piece (it rides the one build-up:
//                  the vacuum sucks it out and it explodes on the hit).
//   guitarScreech  distorted, feedback-like screeches that swirl from side to side. Rare.
//   guitarMelody   a slow, haunting lead that plays only in some places.
//
// Everything is built from the notes of the chosen key and mode, so none of it can sound
// out of key. Pure and deterministic: same settings + seed = same plan.
import { clamp, mod, type Rng } from "@/lib/soundtrackMath";
import type { Score } from "@/lib/soundtrackScore";

/** One "riff, explosion, nothing" moment. */
export interface GuitarEpisode {
  /** First second of the riff (soft). */
  start: number;
  /** The explosion: the peak of the piece that the riff leads to. */
  hit: number;
  /** Whole bars of riff before the explosion. */
  bars: number;
  /** The guitar layers are silent from the explosion until here. */
  hushEnd: number;
  /** Intensity of the peak. */
  strength: number;
}

/** Peaks closer together than this (seconds) never both get a riff: it must stay rare. */
const MIN_GAP = 50;

export function planGuitarEpisodes(score: Score): GuitarEpisode[] {
  const { duration, bar } = score;
  // Not overdone: one riff in a short piece or a horror piece, a few in a long one.
  const most = score.horrorOn ? 1 : duration < 110 ? 1 : duration < 240 ? 2 : 3;

  // The riff goes on real peaks of the piece. Without any arrival, on the loudest bar.
  let cands = score.arrivals
    .filter((a) => a.strength >= 0.5)
    .map((a) => ({ t: a.t, strength: a.strength }));
  if (cands.length === 0) {
    let bestT = -1;
    let best = 0.5;
    for (let t = bar; t < duration - bar; t += bar) {
      const I = score.intensity(t);
      if (I > best + 1e-9) {
        best = I;
        bestT = t;
      }
    }
    if (bestT > 0) cands = [{ t: bestT, strength: best }];
  }
  // the biggest peaks first; on a tie the later one, which has the most room to build
  cands.sort((a, b) => b.strength - a.strength || b.t - a.t);

  const want = clamp(Math.round(22 / bar), 4, 12);
  const out: GuitarEpisode[] = [];
  for (const c of cands) {
    if (out.length >= most) break;
    if (c.t > duration - 1) continue;
    if (out.some((o) => Math.abs(o.hit - c.t) < MIN_GAP)) continue;
    const bars = Math.min(want, Math.floor((c.t - 2) / bar));
    if (bars < 3) continue;
    const start = c.t - bars * bar;
    const hushEnd = Math.min(duration, c.t + Math.max(10, 4 * bar));
    if (out.some((o) => start < o.hushEnd && hushEnd > o.start)) continue;
    out.push({ start, hit: c.t, bars, hushEnd, strength: c.strength });
  }
  return out.sort((a, b) => a.start - b.start);
}

/** True when `t` falls inside a riff, its explosion or the silence after it. */
export function inGuitarEpisode(
  eps: readonly GuitarEpisode[],
  t: number,
  pad = 1,
): boolean {
  return eps.some((e) => t >= e.start - pad && t < e.hushEnd);
}

export interface RiffSlot {
  on: boolean;
  /** The strong slots (beats 1 and 3): they ring a little longer and take the power chord. */
  accent: boolean;
  /** MIDI note, always a note of the chosen scale, in the low guitar range (E2 to D♯3 and up). */
  midi: number;
}

/**
 * The riff: one bar of eight slots (eighth notes), repeated unchanged all the way up, which
 * is what makes it hypnotic. Mostly chugs on the tonic with a few steps to other notes of
 * the scale, so a Phrygian riff has its dark flat second and a Lydian one its raised fourth.
 */
export function makeRiff(score: Score, rng: Rng): RiffSlot[] {
  const tonic = 40 + mod(score.tonicPc - 40, 12);
  const slots: RiffSlot[] = [];
  for (let i = 0; i < 8; i++) {
    const accent = i === 0 || i === 4;
    const on = accent || rng.chance(i % 2 === 0 ? 0.78 : 0.55);
    let deg = 0;
    if (on && !accent && rng.chance(0.32))
      deg = rng.weighted([1, 2, 3, 4, 6], [0.18, 0.2, 0.2, 0.22, 0.2]);
    slots.push({ on, accent, midi: tonic + score.scale[deg] });
  }
  // a riff that only chugs on one note is a drone: make sure one note moves
  if (slots.every((s) => !s.on || s.midi === tonic)) {
    slots[6] = {
      on: true,
      accent: false,
      midi: tonic + score.scale[rng.pick([1, 2, 4])],
    };
  }
  return slots;
}

/** Moves a pitch class into a MIDI range (lo..lo+11). */
export function pcInto(pc: number, lo: number): number {
  return lo + mod(pc - lo, 12);
}
