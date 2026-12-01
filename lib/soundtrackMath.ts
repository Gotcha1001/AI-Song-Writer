// lib/soundtrackMath.ts
// Tiny pure helpers shared by the soundtrack composer and synth: a seeded random
// generator (so the same settings + seed always make the same file), pitch maths
// and easing curves. No audio and no browser APIs in here.

export const clamp = (v: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, v));

export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export const mod = (n: number, m: number) => ((n % m) + m) % m;

/** 0 → 0, 1 → 1, with a soft start and a soft end. */
export const smoothstep = (x: number) => {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
};

/** MIDI note number → frequency in Hz (A4 = 69 = 440 Hz). */
export const midiToHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

/** Decibels → linear gain. */
export const dbToGain = (db: number) => Math.pow(10, db / 20);

export interface Rng {
  /** Uniform in [0, 1). */
  next(): number;
  /** Uniform in [a, b). */
  range(a: number, b: number): number;
  /** Whole number in [a, b] (both included). */
  int(a: number, b: number): number;
  /** True with probability p. */
  chance(p: number): boolean;
  /** One random element. */
  pick<T>(items: readonly T[]): T;
  /** One element, chosen with the given weights. */
  weighted<T>(items: readonly T[], weights: readonly number[]): T;
  /** Roughly normal, mean 0, spread 1. */
  gauss(): number;
}

/** FNV-1a: any string (or number) → a 32-bit seed. */
export function hashSeed(input: string | number): number {
  const s = String(input);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32: small, fast and good enough for music. */
export function makeRng(seed: string | number): Rng {
  let a = hashSeed(seed) || 0x9e3779b9;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const rng: Rng = {
    next,
    range: (lo, hi) => lo + (hi - lo) * next(),
    int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)),
    chance: (p) => next() < p,
    pick: (items) => items[Math.floor(next() * items.length)],
    weighted: (items, weights) => {
      const total = weights.reduce((s, w) => s + w, 0);
      let r = next() * total;
      for (let i = 0; i < items.length; i++) {
        r -= weights[i];
        if (r <= 0) return items[i];
      }
      return items[items.length - 1];
    },
    gauss: () => {
      let s = 0;
      for (let i = 0; i < 6; i++) s += next();
      return (s - 3) / Math.sqrt(0.5);
    },
  };
  return rng;
}

/** A new seed for the "re-roll" button. */
export const randomSeed = () => Math.floor(Math.random() * 1_000_000_000);
