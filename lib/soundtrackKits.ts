// lib/soundtrackKits.ts
// The DRUM KITS: the sound of the kick and of the snare. What is played, and when, is
// decided in soundtrackBeatPlan.ts; the style (piston, march, ...) decides the pattern and
// the kit decides what the kick and the snare sound like. Every kit has a real industrial
// snare, so the backbeat (and every roll and build-up into a peak) is a snare and not the
// high, pinging metal "clonk" that used to sit on beat 3.
//
//   press     the original: a dull press thump and a dry, rattling gated snare
//   gated     a huge 80s-style gated snare: a fat crack, held, then cut off dead
//   machine   a hard electronic kit: tight synth kick, a snare with a clap on top
//   scrap     bit-crushed, distorted and trashy, with debris rattling after each hit
//   anvil     cinematic and heavy: a sledgehammer on a steel drum, a deep sub kick
//
// Two things keep a snare from sounding like the same sample over and over:
//   - `tune` (0..1): how far through a build-up the hit is. The snare is tuned UP and gets
//     brighter as a crescendo climbs, the way a drummer tightens a roll;
//   - `vary`: a tiny, fixed (not random) detune per hit, so neighbours differ slightly
//     but the same file always renders the same.
// Pure audio: nothing here decides what plays.
import type { Rng } from "@/lib/soundtrackMath";
import {
  crushCurve,
  filterNode,
  gainNode,
  noiseSource,
  oscNode,
  panNode,
  percussiveEnv,
  shaperNode,
  tanhCurve,
  type Ctx,
} from "@/lib/soundtrackSynth";
import type { BeatKit } from "@/lib/soundtrackTypes";

export interface SnareOpts {
  t: number;
  vel: number;
  pan: number;
  /** 0..1: heaviness at a peak (more drive and weight). */
  h: number;
  /** 0..1: how far through a build-up this hit is (tuned up and brighter as it climbs). */
  tune: number;
  /** About 0.96..1.04: a small fixed detune for this hit. */
  vary: number;
}

export interface KitVoices {
  kick(
    ctx: Ctx,
    out: AudioNode,
    t: number,
    vel: number,
    rng: Rng,
    h: number,
  ): void;
  snare(ctx: Ctx, out: AudioNode, o: SnareOpts, rng: Rng): void;
  /** Reverb and echo sends of the snare bus, 0..1. */
  snareSend: { rev: number; dly: number };
  /** Loudness trim of the snare against the original kit. */
  snareTrim: number;
}

const curveCache = new Map<number, Float32Array<ArrayBuffer>>();
/** A tanh soft-clip. The curves are cached: a climax plays thousands of hits. */
function softClip(ctx: Ctx, drive: number): WaveShaperNode {
  const k = Math.round(drive * 10) / 10;
  let c = curveCache.get(k);
  if (!c) {
    c = tanhCurve(k);
    curveCache.set(k, c);
  }
  return shaperNode(ctx, c);
}

const crushCache = new Map<number, Float32Array<ArrayBuffer>>();
function crush(ctx: Ctx, bits: number): WaveShaperNode {
  let c = crushCache.get(bits);
  if (!c) {
    c = crushCurve(bits);
    crushCache.set(bits, c);
  }
  return shaperNode(ctx, c, "none");
}

/** A short burst of filtered noise through its own envelope, into `dest`. */
function noiseHit(
  ctx: Ctx,
  dest: AudioNode,
  rng: Rng,
  o: {
    t: number;
    dur: number;
    vel: number;
    type: BiquadFilterType;
    hz: number;
    q: number;
    attack?: number;
    kind?: "white" | "brown";
  },
): void {
  const nz = noiseSource(ctx, o.kind ?? "white", o.t, o.dur + 0.03, rng);
  const f = filterNode(ctx, o.type, o.hz, o.q);
  const g = gainNode(ctx, 0);
  percussiveEnv(g.gain, o.t, o.vel, o.dur, o.attack ?? 0.001);
  nz.connect(f).connect(g).connect(dest);
}

/** A falling sine through its own envelope, into `dest`. */
function dropTone(
  ctx: Ctx,
  dest: AudioNode,
  o: {
    t: number;
    from: number;
    to: number;
    over: number;
    dur: number;
    vel: number;
    type?: OscillatorType;
  },
): void {
  const os = oscNode(ctx, o.type ?? "sine", o.from);
  os.frequency.setValueAtTime(o.from, o.t);
  os.frequency.exponentialRampToValueAtTime(o.to, o.t + o.over);
  const g = gainNode(ctx, 0);
  percussiveEnv(g.gain, o.t, o.vel, o.dur, 0.002);
  os.connect(g).connect(dest);
  os.start(o.t);
  os.stop(o.t + o.dur + 0.05);
}

/* ------------------------------------------------------------------------- */
/*                                  1. press                                 */
/* ------------------------------------------------------------------------- */

/**
 * A dull mechanical thump, like a far-off press: a short low sine drop and a soft body
 * of noise. With `h` (heaviness) it gets harder: more drive, a sub tail and a dull
 * beater click so it still cuts through a wall of sound.
 */
function pressKick(
  ctx: Ctx,
  out: AudioNode,
  t: number,
  vel: number,
  rng: Rng,
  h = 0,
): void {
  const amp = gainNode(ctx, 0);
  percussiveEnv(amp.gain, t, vel, 0.42 + 0.2 * h, 0.003);
  amp.connect(softClip(ctx, 1.8 + 2.4 * h)).connect(out);
  const s = oscNode(ctx, "sine", 122);
  s.frequency.setValueAtTime(122, t);
  s.frequency.exponentialRampToValueAtTime(41, t + 0.13);
  s.connect(amp);
  s.start(t);
  s.stop(t + 0.46 + 0.2 * h);
  const nz = noiseSource(ctx, "brown", t, 0.14, rng);
  const lp = filterNode(ctx, "lowpass", 280, 0.8);
  const ng = gainNode(ctx, 0);
  percussiveEnv(ng.gain, t, vel * 0.9, 0.11, 0.002);
  nz.connect(lp).connect(ng).connect(out);
  if (h > 0.05) {
    const sub = oscNode(ctx, "sine", 64);
    sub.frequency.setValueAtTime(64, t);
    sub.frequency.exponentialRampToValueAtTime(32, t + 0.3);
    const sg = gainNode(ctx, 0);
    percussiveEnv(sg.gain, t, vel * 0.55 * h, 0.5, 0.004);
    sub.connect(sg).connect(out);
    sub.start(t);
    sub.stop(t + 0.55);
    const click = noiseSource(ctx, "white", t, 0.04, rng);
    const cbp = filterNode(ctx, "bandpass", 2600, 0.9);
    const cg = gainNode(ctx, 0);
    percussiveEnv(cg.gain, t, vel * 0.45 * h, 0.025, 0.0008);
    click.connect(cbp).connect(cg).connect(out);
  }
}

/** A gated, rattling industrial snare: a short tone, band-passed noise and a metal buzz. */
function pressSnare(ctx: Ctx, out: AudioNode, o: SnareOpts, rng: Rng): void {
  const k = o.vary * (1 + 0.28 * o.tune);
  const ring = 0.17 + 0.06 * o.h;
  const amp = gainNode(ctx, 0);
  percussiveEnv(amp.gain, o.t, o.vel, ring, 0.001);
  amp
    .connect(softClip(ctx, 1.4 + 2 * o.h))
    .connect(panNode(ctx, o.pan))
    .connect(out);
  const body = oscNode(ctx, "triangle", 210 * k);
  body.frequency.setValueAtTime(210 * k, o.t);
  body.frequency.exponentialRampToValueAtTime(145 * k, o.t + 0.07);
  const bg = gainNode(ctx, 0);
  percussiveEnv(bg.gain, o.t, 0.55, 0.1, 0.001);
  body.connect(bg).connect(amp);
  body.start(o.t);
  body.stop(o.t + 0.12);
  const nz = noiseSource(ctx, "white", o.t, ring + 0.03, rng);
  nz.connect(filterNode(ctx, "highpass", 900 * k, 0.7))
    .connect(filterNode(ctx, "bandpass", 2100 * k, 0.5))
    .connect(amp);
  const buzz = filterNode(ctx, "bandpass", 1400 * k, 1.2);
  buzz.connect(amp);
  for (const hz of [337, 521]) {
    const os = oscNode(ctx, "square", hz * k);
    os.connect(gainNode(ctx, 0.07)).connect(buzz);
    os.start(o.t);
    os.stop(o.t + ring + 0.03);
  }
}

/* ------------------------------------------------------------------------- */
/*                                  2. gated                                 */
/* ------------------------------------------------------------------------- */

/** A punchy, short kick with a hard beater: it leaves room for the big snare. */
function gatedKick(
  ctx: Ctx,
  out: AudioNode,
  t: number,
  vel: number,
  rng: Rng,
  h = 0,
): void {
  // a plain bus: every part below has its own envelope
  const amp = gainNode(ctx, 1);
  amp.connect(softClip(ctx, 2.2 + 2 * h)).connect(out);
  dropTone(ctx, amp, {
    t,
    from: 150,
    to: 46,
    over: 0.08,
    dur: 0.34 + 0.15 * h,
    vel,
  });
  dropTone(ctx, amp, {
    t,
    from: 62,
    to: 38,
    over: 0.25,
    dur: 0.4,
    vel: vel * (0.35 + 0.4 * h),
  });
  noiseHit(ctx, amp, rng, {
    t,
    dur: 0.02,
    vel: vel * 0.7,
    type: "bandpass",
    hz: 3200,
    q: 0.9,
    attack: 0.0006,
  });
}

/**
 * The gated slab: a fat tone and a wide wash of noise that is held at full strength and
 * then cut off dead, the way a huge room was gated in the 80s.
 */
function gatedSnare(ctx: Ctx, out: AudioNode, o: SnareOpts, rng: Rng): void {
  const k = o.vary * (1 + 0.22 * o.tune);
  const len = 0.24 + 0.05 * o.h;
  const amp = gainNode(ctx, 0);
  amp.gain.setValueAtTime(0, o.t);
  amp.gain.linearRampToValueAtTime(o.vel, o.t + 0.001);
  amp.gain.linearRampToValueAtTime(o.vel * 0.55, o.t + len);
  amp.gain.linearRampToValueAtTime(0, o.t + len + 0.009);
  amp
    .connect(softClip(ctx, 1.4 + 1.6 * o.h))
    .connect(panNode(ctx, o.pan))
    .connect(out);
  const stopT = o.t + len + 0.05;
  const body = oscNode(ctx, "triangle", 215 * k);
  body.frequency.setValueAtTime(215 * k, o.t);
  body.frequency.exponentialRampToValueAtTime(158 * k, o.t + 0.09);
  body.connect(gainNode(ctx, 0.45)).connect(amp);
  const low = oscNode(ctx, "sine", 120 * k);
  low.connect(gainNode(ctx, 0.22)).connect(amp);
  for (const n of [body, low]) {
    n.start(o.t);
    n.stop(stopT);
  }
  const wash = noiseSource(ctx, "white", o.t, len + 0.05, rng);
  wash
    .connect(filterNode(ctx, "highpass", 1100 * k, 0.6))
    .connect(filterNode(ctx, "peaking", 3400 * k, 0.5))
    .connect(gainNode(ctx, 0.5))
    .connect(amp);
  const slab = noiseSource(ctx, "brown", o.t, len + 0.05, rng);
  slab
    .connect(filterNode(ctx, "lowpass", 700, 0.7))
    .connect(gainNode(ctx, 0.5))
    .connect(amp);
}

/* ------------------------------------------------------------------------- */
/*                                 3. machine                                */
/* ------------------------------------------------------------------------- */

/** A tight, hard synth kick: a fast sine drop, a click and a clipped top. */
function machineKick(
  ctx: Ctx,
  out: AudioNode,
  t: number,
  vel: number,
  rng: Rng,
  h = 0,
): void {
  // a plain bus: every part below has its own envelope
  const amp = gainNode(ctx, 1);
  amp.connect(softClip(ctx, 2.8 + 2.5 * h)).connect(out);
  dropTone(ctx, amp, {
    t,
    from: 175,
    to: 48,
    over: 0.07,
    dur: 0.3 + 0.16 * h,
    vel,
  });
  noiseHit(ctx, amp, rng, {
    t,
    dur: 0.012,
    vel: vel * 0.8,
    type: "highpass",
    hz: 2400,
    q: 0.7,
    attack: 0.0005,
  });
  if (h > 0.05)
    dropTone(ctx, out, {
      t,
      from: 70,
      to: 33,
      over: 0.28,
      dur: 0.5,
      vel: vel * 0.5 * h,
    });
}

/** A drum-machine snare: two detuned tones, a crisp noise, and a clap of three quick bursts. */
function machineSnare(ctx: Ctx, out: AudioNode, o: SnareOpts, rng: Rng): void {
  const k = o.vary * (1 + 0.3 * o.tune);
  // a plain bus: every part below has its own envelope
  const amp = gainNode(ctx, 1);
  amp
    .connect(softClip(ctx, 1.8 + 2.4 * o.h))
    .connect(panNode(ctx, o.pan))
    .connect(out);
  dropTone(ctx, amp, {
    t: o.t,
    from: 190 * k,
    to: 168 * k,
    over: 0.06,
    dur: 0.1,
    vel: o.vel * 0.55,
    type: "triangle",
  });
  dropTone(ctx, amp, {
    t: o.t,
    from: 335 * k,
    to: 300 * k,
    over: 0.06,
    dur: 0.08,
    vel: o.vel * 0.3,
    type: "triangle",
  });
  noiseHit(ctx, amp, rng, {
    t: o.t,
    dur: 0.17 + 0.03 * o.h,
    vel: o.vel * 0.85,
    type: "bandpass",
    hz: 4300 * k,
    q: 0.55,
  });
  // the clap: three quick bursts, then a short tail
  [0, 0.011, 0.023].forEach((dt, i) =>
    noiseHit(ctx, amp, rng, {
      t: o.t + dt,
      dur: 0.012,
      vel: o.vel * (0.5 + 0.1 * i),
      type: "bandpass",
      hz: 1500 * k,
      q: 1.2,
    }),
  );
  noiseHit(ctx, amp, rng, {
    t: o.t + 0.034,
    dur: 0.15,
    vel: o.vel * 0.45,
    type: "bandpass",
    hz: 1500 * k,
    q: 1,
  });
}

/* ------------------------------------------------------------------------- */
/*                                  4. scrap                                 */
/* ------------------------------------------------------------------------- */

/** A distorted, crushed kick: a saw that falls fast, driven hard and bit-crushed. */
function scrapKick(
  ctx: Ctx,
  out: AudioNode,
  t: number,
  vel: number,
  rng: Rng,
  h = 0,
): void {
  // a plain bus: every part below has its own envelope
  const amp = gainNode(ctx, 1);
  amp
    .connect(softClip(ctx, 5 + 3 * h))
    .connect(crush(ctx, 6))
    .connect(out);
  dropTone(ctx, amp, {
    t,
    from: 130,
    to: 38,
    over: 0.12,
    dur: 0.36 + 0.14 * h,
    vel: vel * 0.8,
    type: "sawtooth",
  });
  dropTone(ctx, out, {
    t,
    from: 80,
    to: 34,
    over: 0.2,
    dur: 0.4,
    vel: vel * (0.4 + 0.3 * h),
  });
  noiseHit(ctx, amp, rng, {
    t,
    dur: 0.03,
    vel: vel * 0.6,
    type: "bandpass",
    hz: 1800,
    q: 0.8,
  });
}

/**
 * The scrapyard snare: noise and a square-wave tone, driven and bit-crushed, with a rattle
 * of inharmonic metal and a few bits of debris that fall after the hit.
 */
function scrapSnare(ctx: Ctx, out: AudioNode, o: SnareOpts, rng: Rng): void {
  const k = o.vary * (1 + 0.3 * o.tune);
  const ring = 0.2 + 0.05 * o.h;
  const amp = gainNode(ctx, 0);
  percussiveEnv(amp.gain, o.t, o.vel, ring, 0.001);
  amp
    .connect(softClip(ctx, 4 + 3 * o.h))
    .connect(crush(ctx, 5))
    .connect(gainNode(ctx, 0.75))
    .connect(filterNode(ctx, "lowpass", 7800, 0.6))
    .connect(panNode(ctx, o.pan))
    .connect(out);
  const body = oscNode(ctx, "square", 195 * k);
  body.frequency.setValueAtTime(195 * k, o.t);
  body.frequency.exponentialRampToValueAtTime(128 * k, o.t + 0.06);
  body.connect(gainNode(ctx, 0.35)).connect(amp);
  body.start(o.t);
  body.stop(o.t + 0.1);
  const nz = noiseSource(ctx, "white", o.t, ring + 0.03, rng);
  nz.connect(filterNode(ctx, "highpass", 700 * k, 0.7)).connect(amp);
  const rattle = filterNode(ctx, "bandpass", 1900 * k, 1.5);
  rattle.connect(amp);
  for (const hz of [412, 647, 1033, 1590]) {
    const os = oscNode(ctx, "square", hz * k);
    os.connect(gainNode(ctx, 0.05)).connect(rattle);
    os.start(o.t);
    os.stop(o.t + ring + 0.03);
  }
  // debris: four little clinks, each quieter and at a different pitch
  const drops = [0.045, 0.072, 0.105, 0.145];
  drops.forEach((dt, i) =>
    noiseHit(ctx, out, rng, {
      t: o.t + dt,
      dur: 0.02,
      vel: o.vel * 0.22 * (1 - i * 0.2),
      type: "bandpass",
      hz: rng.range(2800, 6500),
      q: 2.2,
    }),
  );
}

/* ------------------------------------------------------------------------- */
/*                                  5. anvil                                 */
/* ------------------------------------------------------------------------- */

/** A deep, long boom: a slow sine drop, a dark thud and a low sub tail. */
function anvilKick(
  ctx: Ctx,
  out: AudioNode,
  t: number,
  vel: number,
  rng: Rng,
  h = 0,
): void {
  // a plain bus: every part below has its own envelope
  const amp = gainNode(ctx, 1);
  amp.connect(softClip(ctx, 1.6 + 2 * h)).connect(out);
  dropTone(ctx, amp, {
    t,
    from: 98,
    to: 33,
    over: 0.2,
    dur: 0.62 + 0.25 * h,
    vel,
  });
  noiseHit(ctx, amp, rng, {
    t,
    dur: 0.12,
    vel: vel * 0.7,
    type: "lowpass",
    hz: 220,
    q: 0.8,
    attack: 0.002,
    kind: "brown",
  });
  noiseHit(ctx, amp, rng, {
    t,
    dur: 0.02,
    vel: vel * 0.3,
    type: "bandpass",
    hz: 1500,
    q: 0.9,
    attack: 0.0008,
  });
}

/**
 * A sledgehammer on a steel drum: a low, ringing tone that falls, a pipe overtone, a
 * mid-heavy wash of noise, a thump of sub and a bright strike on top. Big and slow to fade.
 */
function anvilSnare(ctx: Ctx, out: AudioNode, o: SnareOpts, rng: Rng): void {
  const k = o.vary * (1 + 0.26 * o.tune);
  const ring = 0.34 + 0.12 * o.h;
  const amp = gainNode(ctx, 0);
  percussiveEnv(amp.gain, o.t, o.vel, ring, 0.0012);
  amp
    .connect(softClip(ctx, 1.6 + 2.2 * o.h))
    .connect(panNode(ctx, o.pan))
    .connect(out);
  dropTone(ctx, amp, {
    t: o.t,
    from: 240 * k,
    to: 112 * k,
    over: 0.12,
    dur: ring,
    vel: 0.85,
  });
  dropTone(ctx, amp, {
    t: o.t,
    from: 240 * k * 2.32,
    to: 112 * k * 2.32,
    over: 0.12,
    dur: ring * 0.7,
    vel: 0.28,
    type: "triangle",
  });
  dropTone(ctx, amp, {
    t: o.t,
    from: 240 * k * 3.9,
    to: 112 * k * 3.9,
    over: 0.1,
    dur: 0.12,
    vel: 0.12,
    type: "triangle",
  });
  noiseHit(ctx, amp, rng, {
    t: o.t,
    dur: ring * 0.85,
    vel: 0.75,
    type: "bandpass",
    hz: 1250 * k,
    q: 0.7,
  });
  dropTone(ctx, amp, {
    t: o.t,
    from: 82,
    to: 48,
    over: 0.2,
    dur: 0.3,
    vel: 0.5,
  });
  noiseHit(ctx, amp, rng, {
    t: o.t,
    dur: 0.016,
    vel: 0.5,
    type: "highpass",
    hz: 4200,
    q: 0.7,
    attack: 0.0006,
  });
}

/* ------------------------------------------------------------------------- */
/*                                   the kits                                */
/* ------------------------------------------------------------------------- */

const KITS: Record<BeatKit, KitVoices> = {
  press: {
    kick: pressKick,
    snare: pressSnare,
    snareSend: { rev: 0.6, dly: 0.3 },
    snareTrim: 1,
  },
  gated: {
    kick: gatedKick,
    snare: gatedSnare,
    snareSend: { rev: 0.2, dly: 0.1 },
    snareTrim: 0.4,
  },
  machine: {
    kick: machineKick,
    snare: machineSnare,
    snareSend: { rev: 0.3, dly: 0.35 },
    snareTrim: 0.95,
  },
  scrap: {
    kick: scrapKick,
    snare: scrapSnare,
    snareSend: { rev: 0.35, dly: 0.25 },
    snareTrim: 0.6,
  },
  anvil: {
    kick: anvilKick,
    snare: anvilSnare,
    snareSend: { rev: 0.85, dly: 0.35 },
    snareTrim: 0.6,
  },
};

export function kitVoices(kit: BeatKit): KitVoices {
  return KITS[kit] ?? KITS.press;
}

/**
 * A fixed, tiny detune for the hit at a given position (about 0.965..1.035): no two
 * neighbouring snares are tuned alike, but the same file always renders the same.
 */
export function snareVariation(pos: number): number {
  return 1 + 0.035 * Math.sin(pos * 12.9898 + 1.7);
}
