// lib/soundtrackBeat.ts
// The OPTIONAL industrial drum beat: a play-along aid. It is not one of the 13 layers.
// With it off nothing here runs and the soundtrack is exactly what it always was.
//
// Mechanical on purpose:
//   - every hit sits exactly on the sixteenth-note grid of the bars (no swing, no
//     human timing), so a live player can lock to it;
//   - it plays from the very first bar, straight to the output, so it is not
//     swallowed by the slow fade-in of the music (the reverb and echo it throws
//     still go through the main mix, which is what makes it eerie);
//   - it is quiet and dull: a press thump, a clank of metal, a ticking machine,
//     all low-passed and washed in reverb and a dotted echo, so it sits behind the music;
//   - every chord change is marked, so you can feel where the harmony moves: the
//     thump is stronger and a low metal bell rings on the first bar of each chord,
//     and the last bar before a change has a small pickup.
//
// Own random generator (seed + "beat"): switching the beat on or off never changes
// what any other layer plays.
import {
  clamp,
  dbToGain,
  lerp,
  makeRng,
  midiToHz,
  mod,
  type Rng,
} from "@/lib/soundtrackMath";
import { barCount, barsPerChordOf } from "@/lib/soundtrackChords";
import type { Score } from "@/lib/soundtrackScore";
import {
  clank,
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
import type { BeatStyle, SoundtrackSettings } from "@/lib/soundtrackTypes";

/**
 * Level calibration in dB for the beat at slider = 100 %, set from measured renders so
 * that the default (50 %) sits clearly behind the music rather than on top of it.
 */
export const BEAT_CAL_DB = -14;

/** What the beat needs from the main mix: where to send its reverb and echo. */
export interface BeatSends {
  revIn: AudioNode;
  dlyIn: AudioNode;
  /** Scales the reverb send with the "space" setting, as for every layer. */
  sendScale: number;
}

/* ------------------------------------------------------------------------- */
/*                                   voices                                  */
/* ------------------------------------------------------------------------- */

/** A dull mechanical thump, like a far-off press: a short low sine drop and a soft body of noise. */
function pressKick(
  ctx: Ctx,
  out: AudioNode,
  t: number,
  vel: number,
  rng: Rng,
): void {
  const amp = gainNode(ctx, 0);
  percussiveEnv(amp.gain, t, vel, 0.42, 0.003);
  amp.connect(shaperNode(ctx, tanhCurve(1.8))).connect(out);
  const s = oscNode(ctx, "sine", 122);
  s.frequency.setValueAtTime(122, t);
  s.frequency.exponentialRampToValueAtTime(41, t + 0.13);
  s.connect(amp);
  s.start(t);
  s.stop(t + 0.46);
  // the body: low-passed brown noise, a thud rather than a click
  const nz = noiseSource(ctx, "brown", t, 0.14, rng);
  const lp = filterNode(ctx, "lowpass", 280, 0.8);
  const ng = gainNode(ctx, 0);
  percussiveEnv(ng.gain, t, vel * 0.9, 0.11, 0.002);
  nz.connect(lp).connect(ng).connect(out);
}

/** A short clank of metal: a few inharmonic partials plus a dry snap of noise. */
function metalClank(
  ctx: Ctx,
  out: AudioNode,
  o: { t: number; vel: number; hz: number; ring: number; pan: number },
  rng: Rng,
): void {
  const amp = gainNode(ctx, 0);
  percussiveEnv(amp.gain, o.t, o.vel, o.ring, 0.002);
  const bp = filterNode(ctx, "bandpass", o.hz * 2.6, 0.6);
  const lp = filterNode(ctx, "lowpass", 6200, 0.5);
  amp.connect(bp).connect(lp).connect(panNode(ctx, o.pan)).connect(out);
  [1, 2.76, 5.4].forEach((ratio, i) => {
    const os = oscNode(ctx, i === 0 ? "square" : "triangle", o.hz * ratio);
    os.connect(gainNode(ctx, 0.5 / (1 + i * 0.9))).connect(amp);
    os.start(o.t);
    os.stop(o.t + o.ring + 0.05);
  });
  const nz = noiseSource(ctx, "white", o.t, 0.1, rng);
  const nbp = filterNode(ctx, "bandpass", 2300, 1.1);
  const ng = gainNode(ctx, 0);
  percussiveEnv(ng.gain, o.t, o.vel * 0.85, 0.07, 0.001);
  nz.connect(nbp).connect(ng).connect(out);
}

/** A tiny machine tick: a few milliseconds of high noise. */
function machineTick(
  ctx: Ctx,
  out: AudioNode,
  o: { t: number; vel: number; pan: number },
  rng: Rng,
): void {
  const nz = noiseSource(ctx, "white", o.t, 0.05, rng);
  const hp = filterNode(ctx, "highpass", 5200, 0.7);
  const g = gainNode(ctx, 0);
  percussiveEnv(g.gain, o.t, o.vel, 0.032, 0.0008);
  nz.connect(hp).connect(g).connect(panNode(ctx, o.pan)).connect(out);
}

/* ------------------------------------------------------------------------- */
/*                                  patterns                                 */
/* ------------------------------------------------------------------------- */

/** Sixteen steps per bar (four per beat). Each value is a velocity, 0 = silent. */
interface Pattern {
  kick: number[];
  clank: number[];
  tick: number[];
}

const z16 = () => new Array<number>(16).fill(0);
const at = (steps: Record<number, number>) => {
  const v = z16();
  for (const [i, x] of Object.entries(steps)) v[Number(i)] = x;
  return v;
};

function patternFor(style: BeatStyle, rng: Rng): Pattern {
  if (style === "halftime") {
    return {
      kick: at({ 0: 1, 6: 0.5 }),
      clank: at({ 8: 0.95 }),
      tick: at({ 0: 0.4, 4: 0.3, 7: 0.2, 8: 0.4, 12: 0.3, 14: 0.2 }),
    };
  }
  if (style === "assembly") {
    const tick = Array.from(
      { length: 16 },
      (_, i) => [0.35, 0.14, 0.24, 0.14][i % 4],
    );
    return {
      kick: at({ 0: 1, 4: 0.78, 8: 0.9, 12: 0.78 }),
      clank: at({ 12: 0.8 }),
      tick,
    };
  }
  // piston: ghost ticks are chosen once, so the loop repeats exactly like a machine
  const tick = at({
    0: 0.5,
    2: 0.28,
    4: 0.45,
    6: 0.28,
    8: 0.5,
    10: 0.28,
    12: 0.45,
    14: 0.28,
  });
  for (let i = 1; i < 16; i += 2) if (rng.chance(0.3)) tick[i] = 0.13;
  return {
    kick: at({ 0: 1, 10: 0.7 }),
    clank: at({ 4: 0.85, 12: 0.9 }),
    tick,
  };
}

/* ------------------------------------------------------------------------- */
/*                                   builder                                 */
/* ------------------------------------------------------------------------- */

/** Slider (0..1) to gain, the same gentle taper as the layers. */
const taper = (v: number) => Math.pow(clamp(v, 0, 1), 1.6);

export function buildBeat(
  ctx: Ctx,
  s: SoundtrackSettings,
  score: Score,
  sends: BeatSends,
): void {
  const rng = makeRng(`${s.seed}:beat`);
  const pattern = patternFor(s.beatStyle, rng);
  const level = taper(s.beatLevel) * dbToGain(BEAT_CAL_DB);

  // The dry path: the beat's own tone and soft clip, then straight to the output.
  const tone = filterNode(
    ctx,
    "lowpass",
    lerp(18000, 3800, Math.pow(s.darkness, 1.2)),
    0.5,
  );
  const clip = shaperNode(ctx, tanhCurve(1.1 + 0.9 * s.grit));
  tone.connect(clip).connect(ctx.destination);

  /** One bus per voice: its own dry level and how much goes to reverb and echo. */
  const bus = (rev: number, dly: number, dirt = 0): GainNode => {
    const inp = gainNode(ctx, level);
    let dryIn: AudioNode = inp;
    if (dirt > 0) {
      const d = shaperNode(ctx, tanhCurve(1 + dirt));
      inp.connect(d);
      dryIn = d;
    }
    dryIn.connect(tone);
    if (rev > 0)
      dryIn.connect(gainNode(ctx, rev * sends.sendScale)).connect(sends.revIn);
    if (dly > 0) dryIn.connect(gainNode(ctx, dly)).connect(sends.dlyIn);
    return inp;
  };
  const crushed = s.grit > 0.55;
  const kickBus = bus(0.1, 0);
  const clankBus = bus(0.95, 0.5, 0.5 * s.grit);
  const tickBus = bus(0.35, 0.65, 0);
  const ringBus = bus(1, 0.3);
  // a very gritty beat also gets its ticks bit-crushed
  let tickOut: AudioNode = tickBus;
  if (crushed) {
    const c = shaperNode(ctx, crushCurve(6 - Math.round(s.grit * 2)), "none");
    c.connect(tickBus);
    tickOut = c;
  }

  const bpc = barsPerChordOf(score);
  const bars = barCount(score);
  const step = score.beat / 4;
  // the metal is tuned to the key, so its ring never fights the harmony
  const clankHz = midiToHz(60 + mod(score.tonicPc - 60, 12));

  for (let b = 0; b < bars; b++) {
    const t0 = b * score.bar;
    const chord =
      score.chords[Math.min(Math.floor(b / bpc), score.chords.length - 1)];
    const chordStart = b % bpc === 0;
    const lastOfChord = bpc > 1 && b % bpc === bpc - 1;
    // follows the arc a little, but never disappears: a player needs it in the quiet parts too
    const mood = 0.6 + 0.4 * score.intensity(t0 + score.bar / 2);

    for (let i = 0; i < 16; i++) {
      const t = t0 + i * step;
      if (t >= score.duration) break;
      const alt = i % 2 ? 1 : -1;

      const k = pattern.kick[i];
      if (k > 0) {
        const accent = i === 0 && chordStart ? 1.25 : 1;
        pressKick(ctx, kickBus, t, k * mood * accent, rng);
      }
      const c = pattern.clank[i];
      if (c > 0) {
        metalClank(
          ctx,
          clankBus,
          { t, vel: c * mood * 0.55, hz: clankHz, ring: 0.32, pan: 0.12 * alt },
          rng,
        );
      }
      const k2 = pattern.tick[i];
      if (k2 > 0) {
        machineTick(
          ctx,
          tickOut,
          { t, vel: k2 * mood * 0.5, pan: 0.38 * alt },
          rng,
        );
      }
    }

    // the last bar before a chord change gets a small pickup into the downbeat
    if (lastOfChord) {
      const t = t0 + 14 * step;
      if (t < score.duration) pressKick(ctx, kickBus, t, 0.4 * mood, rng);
      if (t + step < score.duration)
        machineTick(
          ctx,
          tickOut,
          { t: t + step, vel: 0.4 * mood, pan: 0 },
          rng,
        );
    }

    // on every chord change, a low metal bell rings the new root: you hear where the harmony moves
    if (chordStart) {
      clank(ctx, ringBus, {
        t: t0,
        hz: midiToHz(48 + mod(chord.rootPc - 48, 12)),
        level: 0.3 * mood,
        pan: 0,
        ring: Math.min(2.6, score.bar * bpc * 0.7 + 0.6),
      });
    }
  }
}
