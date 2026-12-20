// lib/soundtrackBeat.ts
// The OPTIONAL industrial drum beat: a play-along aid. It is not one of the 13 layers.
// With it off nothing here runs and the soundtrack is exactly what it always was.
//
// This file is the SOUND of the beat. What plays and when (the patterns, the tiers
// that follow the arc, the fills, crashes and arrival hits) is decided in
// soundtrackBeatPlan.ts, which has no audio in it.
//
// The kick and the snare come from the chosen drum KIT (soundtrackKits.ts): five of them,
// each with its own proper industrial snare. The backbeat is always a snare, never the
// high metal ping that used to sit on beat 3. Everything else (tom, tick, hiss, crash,
// bell) is shared by every kit.
//
// Mechanical on purpose:
//   - every hit sits exactly on the sixteenth-note grid of the bars (no swing, no
//     human timing), so a live player can lock to it;
//   - it plays from the very first bar, straight to the output, so it is not
//     swallowed by the slow fade-in of the music (the reverb and echo it throws
//     still go through the main mix, which is what makes it eerie);
//   - it is dull and sits behind the music: a press thump, a clank of metal, a ticking
//     machine, all low-passed and washed in reverb and a dotted echo;
//   - every chord change is marked: the thump is stronger and the machine BREATHES (an
//     inhale that swells into the first bar of each chord and a long exhale that falls
//     away), and the last bar before a change has a pickup.
//
// And it is dynamic: sparse in the quiet parts, heavier as the music builds, and at the
// climax it gets double-time kicks, a distorted snare, sub weight and crashes.
//
// Own random generators (seed + "beat"): switching the beat on or off never changes
// what any other layer plays.
import { clamp, dbToGain, lerp, makeRng, type Rng } from "@/lib/soundtrackMath";
import {
  planBeat,
  previewBuild,
  previewTier,
  type BeatHit,
} from "@/lib/soundtrackBeatPlan";
import { kitVoices, snareVariation } from "@/lib/soundtrackKits";
import type { Score } from "@/lib/soundtrackScore";
import {
  crushCurve,
  filterNode,
  gainNode,
  hallImpulse,
  noiseSource,
  oscNode,
  panNode,
  percussiveEnv,
  shaperNode,
  tanhCurve,
  type Ctx,
} from "@/lib/soundtrackSynth";
import type {
  BeatKit,
  BeatStyle,
  BeatTier,
  SoundtrackSettings,
} from "@/lib/soundtrackTypes";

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

/** A pitched metal-pipe tom: a falling sine, an inharmonic overtone and a dull click. */
function pipeTom(
  ctx: Ctx,
  out: AudioNode,
  o: { t: number; vel: number; hz: number; pan: number; h: number },
  rng: Rng,
): void {
  const ring = 0.36 + 0.14 * o.h;
  const amp = gainNode(ctx, 0);
  percussiveEnv(amp.gain, o.t, o.vel, ring, 0.002);
  amp
    .connect(softClip(ctx, 1.3 + 1.6 * o.h))
    .connect(panNode(ctx, o.pan))
    .connect(out);
  const s = oscNode(ctx, "sine", o.hz * 1.9);
  s.frequency.setValueAtTime(o.hz * 1.9, o.t);
  s.frequency.exponentialRampToValueAtTime(o.hz, o.t + 0.09);
  s.connect(amp);
  const p = oscNode(ctx, "triangle", o.hz * 2.32);
  p.connect(gainNode(ctx, 0.28)).connect(amp);
  for (const n of [s, p]) {
    n.start(o.t);
    n.stop(o.t + ring + 0.05);
  }
  const nz = noiseSource(ctx, "brown", o.t, 0.04, rng);
  const g = gainNode(ctx, 0);
  percussiveEnv(g.gain, o.t, o.vel * 0.4, 0.02, 0.001);
  nz.connect(filterNode(ctx, "bandpass", 900, 0.8))
    .connect(g)
    .connect(amp);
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

/** A valve of steam let off: a longer, airier tick for the off-beats. */
function steamHiss(
  ctx: Ctx,
  out: AudioNode,
  o: { t: number; vel: number; pan: number },
  rng: Rng,
): void {
  const dur = 0.13;
  const nz = noiseSource(ctx, "white", o.t, dur + 0.03, rng);
  const g = gainNode(ctx, 0);
  percussiveEnv(g.gain, o.t, o.vel, dur, 0.004);
  nz.connect(filterNode(ctx, "highpass", 6200, 0.6))
    .connect(filterNode(ctx, "bandpass", 8500, 0.5))
    .connect(g)
    .connect(panNode(ctx, o.pan))
    .connect(out);
}

/** A big sheet of metal struck once: noise and five inharmonic partials, a long wash. */
function crashMetal(
  ctx: Ctx,
  out: AudioNode,
  o: { t: number; vel: number; ring: number; pan: number },
  rng: Rng,
): void {
  const amp = gainNode(ctx, 0);
  percussiveEnv(amp.gain, o.t, o.vel, o.ring, 0.003);
  amp
    .connect(filterNode(ctx, "highpass", 1800, 0.6))
    .connect(filterNode(ctx, "lowpass", 9000, 0.5))
    .connect(panNode(ctx, o.pan))
    .connect(out);
  const nz = noiseSource(ctx, "white", o.t, o.ring + 0.05, rng);
  nz.connect(gainNode(ctx, 0.8)).connect(amp);
  for (const r of [1, 1.47, 1.93, 2.52, 3.1]) {
    const os = oscNode(ctx, "square", 380 * r);
    os.connect(gainNode(ctx, 0.12)).connect(amp);
    os.start(o.t);
    os.stop(o.t + o.ring + 0.05);
  }
}

/**
 * A breath: an inhale that swells up into the moment `t`, a short pause, then a long exhale
 * that falls away. It is white noise through three moving, narrow bands (the formants of a
 * mouth: they open on the inhale and close on the exhale) plus a thin layer of air on top,
 * so it sounds like a big, slow breath and not like a wind. `pitch` (about 0.9 to 1.1) moves
 * the bands a little, so no two breaths are the same. The inhale only plays if there is room
 * for it before `from` (the very start of the file has none).
 */
const BREATH_TRIM = 1.2;
export function breathGasp(
  ctx: Ctx,
  out: AudioNode,
  o: {
    t: number;
    vel: number;
    ring: number;
    pitch: number;
    pan: number;
    /** One beat in seconds: the inhale lasts up to two of them. */
    beatSec: number;
    /** The earliest the sound may start. */
    from: number;
  },
  rng: Rng,
): void {
  const FLOOR = 0.0003;
  const peak = o.vel * BREATH_TRIM;
  const inh = Math.min(o.beatSec * 1.8, o.t - o.from);
  const hasIn = inh > 0.25;
  const start = hasIn ? o.t - inh : o.t;
  const exh = Math.max(0.6, o.ring);
  const amp = gainNode(ctx, 0);
  amp
    .connect(filterNode(ctx, "lowpass", 7000, 0.5))
    .connect(panNode(ctx, o.pan))
    .connect(out);
  const src = noiseSource(ctx, "white", start, o.t - start + exh + 0.1, rng);
  const pre = filterNode(ctx, "highpass", 260, 0.6);
  src.connect(pre);
  const band = (hz: number, q: number, level: number) => {
    const f = filterNode(ctx, "bandpass", hz, q);
    pre.connect(f).connect(gainNode(ctx, level)).connect(amp);
    // the mouth opens on the inhale and closes on the exhale
    if (hasIn) {
      f.frequency.setValueAtTime(hz * 0.75, start);
      f.frequency.linearRampToValueAtTime(hz * 1.2, o.t - 0.05);
    }
    f.frequency.setValueAtTime(hz * 1.15, o.t);
    f.frequency.exponentialRampToValueAtTime(hz * 0.62, o.t + exh);
  };
  band(700 * o.pitch, 1.3, 1);
  band(1650 * o.pitch, 1.8, 0.6);
  band(2900 * o.pitch, 2.2, 0.3);
  pre
    .connect(filterNode(ctx, "highpass", 5200, 0.6))
    .connect(gainNode(ctx, 0.1))
    .connect(amp);

  if (hasIn) {
    // the inhale: slow at first, fastest at the end
    const n = 64;
    const curve = new Float32Array(n);
    for (let i = 0; i < n; i++)
      curve[i] = 0.75 * peak * Math.pow(i / (n - 1), 2.2);
    amp.gain.setValueAtTime(0, start);
    amp.gain.setValueCurveAtTime(curve, start, inh - 0.05);
    // the turn-around: almost silent for a moment
    amp.gain.linearRampToValueAtTime(0.06 * peak, o.t + 0.02);
  } else {
    amp.gain.setValueAtTime(0, o.t);
  }
  amp.gain.linearRampToValueAtTime(peak, o.t + 0.14);
  amp.gain.exponentialRampToValueAtTime(FLOOR, o.t + exh);
}

/** A sub drop under the biggest hits: you feel it more than you hear it. */
function subBoom(ctx: Ctx, out: AudioNode, t: number, vel: number): void {
  const os = oscNode(ctx, "sine", 52);
  os.frequency.setValueAtTime(52, t);
  os.frequency.exponentialRampToValueAtTime(27, t + 0.45);
  const g = gainNode(ctx, 0);
  percussiveEnv(g.gain, t, vel, 1.2, 0.006);
  os.connect(g).connect(out);
  os.start(t);
  os.stop(t + 1.25);
}

/* ------------------------------------------------------------------------- */
/*                                   builder                                 */
/* ------------------------------------------------------------------------- */

/** Slider (0..1) to gain, the same gentle taper as the layers. */
const taper = (v: number) => Math.pow(clamp(v, 0, 1), 1.6);

interface RenderOpts {
  /** Where each hit's sixteenth-note step 0 sits, in seconds. */
  offset: number;
  stepSec: number;
  level: number;
  /** The drum kit: the sound of the kick and the snare. */
  kit: BeatKit;
  darkness: number;
  grit: number;
  seed: number;
  /** 0..1: the breathing noise bed. */
  breath: number;
  /** 0..1: the crushed, distorted copy of the drums. */
  dirt: number;
  /** What the bed needs to breathe with the bars: the tier of each bar and how long a bar is. */
  bed?: { tiers: number[]; barSec: number; duration: number };
}

/** How loud the breathing bed is in each tier (sparse, steady, driving, climax). */
const BED_LEVEL = [0.3, 0.5, 0.75, 1];

/**
 * The machine's breath: a dark bed of noise (a low brown rumble and a band of white air)
 * that swells through every bar like an inhale and lets go on the downbeat. Every kick
 * (and the biggest hits most of all) sucks it out for a moment, so it pumps with the beat.
 * It gets louder and brighter with the tier, so at the climax it is a roaring bellows.
 * Everything is on the bar grid, so the breathing is in time with the drums.
 */
function buildBreath(
  ctx: Ctx,
  hits: BeatHit[],
  o: RenderOpts,
  bed: { tiers: number[]; barSec: number; duration: number },
  rng: Rng,
  bus: (
    rev: number,
    dly: number,
    dirt?: number,
    dirtShare?: number,
  ) => GainNode,
): void {
  const amt = taper(o.breath);
  const t0 = o.offset;
  const len = bed.duration + 0.5;
  // kept out of the dirt chain on purpose: noise run through a compressor and a clipper
  // comes out as loud as the drums, and this bed must stay a quiet undertone
  const out = bus(0.6, 0.12, 0, 0);

  const rum = noiseSource(ctx, "brown", t0, len, rng);
  const air = noiseSource(ctx, "white", t0, len, rng);
  const rumLp = filterNode(ctx, "lowpass", 180, 0.7);
  const airBp = filterNode(ctx, "bandpass", 800, 0.8);
  const swell = gainNode(ctx, 0);
  const duck = gainNode(ctx, 1);
  rum.connect(rumLp).connect(gainNode(ctx, 0.8)).connect(swell);
  air.connect(airBp).connect(gainNode(ctx, 0.14)).connect(swell);
  swell
    .connect(duck)
    .connect(gainNode(ctx, 0.4 * amt))
    .connect(out);

  // the inhale: up over most of the bar, then let go on the downbeat
  const lo = (b: number) =>
    BED_LEVEL[bed.tiers[Math.min(b, bed.tiers.length - 1)] ?? 1] * 0.3;
  const hi = (b: number) =>
    BED_LEVEL[bed.tiers[Math.min(b, bed.tiers.length - 1)] ?? 1];
  const airHz = (b: number, up: boolean) =>
    (up ? 1500 : 600) * (0.6 + 0.4 * hi(b));
  const rumHz = (b: number, up: boolean) => (up ? 150 + 300 * hi(b) : 150);
  swell.gain.setValueAtTime(0, t0);
  swell.gain.linearRampToValueAtTime(lo(0), t0 + 0.5);
  airBp.frequency.setValueAtTime(airHz(0, false), t0);
  rumLp.frequency.setValueAtTime(rumHz(0, false), t0);
  const nBars = bed.tiers.length;
  for (let b = 0; b < nBars; b++) {
    const a = t0 + b * bed.barSec;
    const peak = a + 0.78 * bed.barSec;
    const end = a + bed.barSec;
    if (a > t0 + bed.duration) break;
    const last = b === nBars - 1;
    swell.gain.linearRampToValueAtTime(hi(b), Math.max(peak, t0 + 0.6));
    swell.gain.linearRampToValueAtTime(last ? 0 : lo(b + 1), end);
    airBp.frequency.linearRampToValueAtTime(
      airHz(b, true),
      Math.max(peak, t0 + 0.6),
    );
    airBp.frequency.linearRampToValueAtTime(airHz(b + 1, false), end);
    rumLp.frequency.linearRampToValueAtTime(
      rumHz(b, true),
      Math.max(peak, t0 + 0.6),
    );
    rumLp.frequency.linearRampToValueAtTime(rumHz(b + 1, false), end);
  }

  // the pump: every kick sucks the bed down and lets it back, the big hits much harder
  const dips: Array<{ t: number; dip: number; rel: number }> = [];
  for (const h of hits) {
    if (h.voice !== "kick" && h.voice !== "boom") continue;
    const t = t0 + h.pos * o.stepSec;
    const big = h.voice === "boom";
    const dip = big ? 0.92 : 0.55 + 0.25 * Math.min(1, h.heavy);
    const prev = dips[dips.length - 1];
    if (prev && t - prev.t < 0.012) {
      prev.dip = Math.max(prev.dip, dip);
      prev.rel = Math.max(prev.rel, big ? 0.7 : 0.2);
    } else dips.push({ t, dip, rel: big ? 0.7 : 0.2 });
  }
  dips.forEach((d, i) => {
    const next = dips[i + 1];
    const end = Math.min(d.t + d.rel, next ? next.t - 0.004 : d.t + d.rel);
    if (end - d.t < 0.02) return;
    duck.gain.setValueAtTime(1 - d.dip, d.t);
    duck.gain.linearRampToValueAtTime(1, end);
  });
}

/** Turn a list of planned hits into sound. Shared by the render and the live preview. */
function renderHits(
  ctx: Ctx,
  hits: BeatHit[],
  o: RenderOpts,
  sends: BeatSends,
): void {
  const rng = makeRng(`${o.seed}:beat:audio`);
  const level = taper(o.level) * dbToGain(BEAT_CAL_DB);

  // The dry path: the beat's own tone and soft clip, then straight to the output.
  const tone = filterNode(
    ctx,
    "lowpass",
    lerp(18000, 3800, Math.pow(o.darkness, 1.2)),
    0.5,
  );
  const clip = shaperNode(ctx, tanhCurve(1.1 + 0.9 * o.grit));
  tone.connect(clip).connect(ctx.destination);

  // THE DIRT (optional, off by default): a squashed, hard-clipped, bit-crushed copy of the drums, mixed in underneath.
  // Its input is scaled back up to a fixed level first, so the Beat level slider changes how
  // loud it is, never how dirty. Low end is cut before the distortion, so the sub stays clean.
  const dirtAmt = clamp(o.dirt, 0, 1);
  let dirtIn: GainNode | null = null;
  if (dirtAmt > 0.01 && level > 1e-4) {
    dirtIn = gainNode(ctx, 1 / level);
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -26;
    comp.knee.value = 4;
    comp.ratio.value = 12;
    comp.attack.value = 0.002;
    comp.release.value = 0.09;
    const dirtOut = gainNode(ctx, level * (0.35 + 0.65 * dirtAmt) * dirtAmt);
    dirtIn
      .connect(filterNode(ctx, "highpass", 150, 0.7))
      .connect(comp)
      .connect(shaperNode(ctx, tanhCurve(2.5 + 7 * dirtAmt)))
      .connect(shaperNode(ctx, crushCurve(7 - Math.round(3 * dirtAmt)), "none"))
      .connect(filterNode(ctx, "lowpass", lerp(7000, 3000, dirtAmt), 0.6))
      .connect(dirtOut);
    dirtOut.connect(ctx.destination);
    dirtOut.connect(gainNode(ctx, 0.5 * sends.sendScale)).connect(sends.revIn);
  }

  /** One bus per voice: its own dry level, reverb and echo, and how much feeds the dirt. */
  const bus = (rev: number, dly: number, dirt = 0, dirtShare = 0): GainNode => {
    const inp = gainNode(ctx, level);
    if (dirtIn && dirtShare > 0)
      inp.connect(gainNode(ctx, dirtShare)).connect(dirtIn);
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
  const used = new Set(hits.map((h) => h.voice));
  const kit = kitVoices(o.kit);
  const kickBus = bus(0.1, 0, 0, 0.55);
  const snareBus = used.has("snare")
    ? bus(kit.snareSend.rev, kit.snareSend.dly, 0.3 * o.grit, 1)
    : kickBus;
  const tomBus = used.has("tom") ? bus(0.55, 0.35, 0.2 * o.grit, 0.7) : kickBus;
  const clankBus = bus(0.95, 0.5, 0.5 * o.grit, 0.7);
  const tickBus = bus(0.35, 0.65, 0, 0.25);
  const hissBus = bus(0.5, 0.4, 0, 0.35);
  const crashBus = bus(1, 0.45, 0, 0.4);
  const boomBus = bus(0.1, 0);
  const breathBus = bus(0.9, 0.3, 0, 0.1);
  // a very gritty beat also gets its ticks bit-crushed
  let tickOut: AudioNode = tickBus;
  if (o.grit > 0.55) {
    const c = shaperNode(ctx, crushCurve(6 - Math.round(o.grit * 2)), "none");
    c.connect(tickBus);
    tickOut = c;
  }

  if (o.bed && o.breath > 0.01) buildBreath(ctx, hits, o, o.bed, rng, bus);

  for (const h of hits) {
    const t = o.offset + h.pos * o.stepSec;
    switch (h.voice) {
      case "kick":
        kit.kick(ctx, kickBus, t, h.vel, rng, h.heavy);
        break;
      case "snare":
        // a groove snare is tuned a little above the bottom of the range, so that a
        // crescendo (tune 0 to 1) can climb from below it to above it
        kit.snare(
          ctx,
          snareBus,
          {
            t,
            vel: h.vel * 0.8 * kit.snareTrim,
            pan: h.pan,
            h: h.heavy,
            tune: h.tune ?? 0.3,
            vary: snareVariation(h.pos),
          },
          rng,
        );
        break;
      case "tom":
        pipeTom(
          ctx,
          tomBus,
          { t, vel: h.vel * 0.3, hz: h.hz ?? 90, pan: h.pan, h: h.heavy },
          rng,
        );
        break;
      case "clank":
        metalClank(
          ctx,
          clankBus,
          { t, vel: h.vel * 0.55, hz: h.hz ?? 262, ring: 0.32, pan: h.pan },
          rng,
        );
        break;
      case "tick":
        machineTick(ctx, tickOut, { t, vel: h.vel * 0.5, pan: h.pan }, rng);
        break;
      case "hiss":
        steamHiss(ctx, hissBus, { t, vel: h.vel * 0.45, pan: h.pan }, rng);
        break;
      case "crash":
        crashMetal(
          ctx,
          crashBus,
          { t, vel: h.vel * 0.4, ring: h.ring ?? 2, pan: h.pan },
          rng,
        );
        break;
      case "boom":
        subBoom(ctx, boomBus, t, h.vel);
        break;
      case "breath":
        breathGasp(
          ctx,
          breathBus,
          {
            t,
            vel: h.vel,
            ring: h.ring ?? 2.4,
            pitch: h.hz ?? 1,
            pan: 0,
            beatSec: o.stepSec * 4,
            from: o.offset,
          },
          rng,
        );
        break;
    }
  }
}

export function buildBeat(
  ctx: Ctx,
  s: SoundtrackSettings,
  score: Score,
  sends: BeatSends,
): void {
  const plan = planBeat(score, s);
  renderHits(
    ctx,
    plan.hits,
    {
      offset: 0,
      stepSec: plan.stepSec,
      level: s.beatLevel,
      kit: s.beatKit,
      darkness: s.darkness,
      grit: s.grit,
      seed: s.seed,
      breath: s.beatBreath,
      dirt: s.beatDirt,
      bed: {
        tiers: plan.bars.map((b) => b.tier),
        barSec: score.bar,
        duration: score.duration,
      },
    },
    sends,
  );
}

/* ------------------------------------------------------------------------- */
/*                                  live preview                             */
/* ------------------------------------------------------------------------- */

export interface BeatPreviewHandle {
  /** Length of the preview, in seconds. */
  duration: number;
  stop(): void;
}

/**
 * Audition a style right now, in real time, with no render: either five bars of one
 * tier, or a nine-bar build through all four tiers into the climax. It uses the same
 * plan and the same voices as the soundtrack, with a small hall and echo of its own.
 */
export function previewBeat(
  s: SoundtrackSettings,
  what: BeatTier | "build",
  onEnd: () => void,
): BeatPreviewHandle {
  const AC: typeof AudioContext =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext: typeof AudioContext })
      .webkitAudioContext;
  const ctx = new AC();
  const ps = { ...s, tempo: s.tempo, tonicPc: s.keyRoot };
  const { plan, duration } =
    what === "build" ? previewBuild(ps) : previewTier(what, ps);

  // a small hall and a dotted-eighth echo, so the beat keeps its eerie character
  const verb = ctx.createConvolver();
  verb.buffer = hallImpulse(ctx, 0.35);
  const revIn = gainNode(ctx, 1);
  revIn.connect(verb).connect(gainNode(ctx, 0.5)).connect(ctx.destination);
  const dlyIn = gainNode(ctx, 1);
  const dly = ctx.createDelay(2);
  dly.delayTime.value = Math.min(1.9, (60 / s.tempo) * 0.75);
  const fb = gainNode(ctx, 0.35);
  dlyIn.connect(dly);
  dly.connect(fb).connect(dly);
  dly
    .connect(filterNode(ctx, "lowpass", 2600, 0.5))
    .connect(gainNode(ctx, 0.5))
    .connect(ctx.destination);

  void ctx.resume();
  renderHits(
    ctx,
    plan.hits,
    {
      offset: ctx.currentTime + 0.12,
      stepSec: plan.stepSec,
      level: Math.max(s.beatLevel, 0.4),
      kit: s.beatKit,
      darkness: s.darkness,
      grit: s.grit,
      seed: s.seed,
      breath: s.beatBreath,
      dirt: s.beatDirt,
      bed: {
        tiers: plan.bars.map((b) => b.tier),
        barSec: plan.stepSec * 16,
        duration,
      },
    },
    { revIn, dlyIn, sendScale: 0.25 + 1.5 * s.space },
  );
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    window.clearTimeout(timer);
    void ctx.close().catch(() => undefined);
    onEnd();
  };
  const timer = window.setTimeout(finish, (duration + 3.2) * 1000);
  return { duration, stop: finish };
}

export type { BeatStyle };
