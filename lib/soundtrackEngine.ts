// lib/soundtrackEngine.ts
// Builds the whole soundtrack as one Web Audio graph and renders it OFFLINE into an
// AudioBuffer. The preview plays that buffer and the download encodes that same
// buffer, so what you hear is exactly what you get.
//
// Signal flow:
//
//   each layer ─► its own bus ─┬─► mix (dry) ─────────────────────────┐
//                              ├─► reverb send ─► hall (convolver) ───┤
//                              ├─► delay send  ─► ping-pong echo ─────┤
//                              └─► shimmer send ─► bright glitter tail ┤
//                                                                      ▼
//   tape wow & flutter ─► tone (dark / bright) ─► 28 Hz high-pass ─► glue compressor
//   ─► soft clip ─► master fade in / out ─► out
//
// Every layer has its OWN random generator (seed + layer name), so switching one
// layer on or off never changes what the others play.
//
// Everything that is heard is in the rendered buffer, and so in the downloaded WAV: there is
// no live-only layer.
import {
  clamp,
  lerp,
  makeRng,
  midiToHz,
  mod,
  type Rng,
} from "@/lib/soundtrackMath";
import { buildBeat } from "@/lib/soundtrackBeat";
import { planBeat } from "@/lib/soundtrackBeatPlan";
import { planBass } from "@/lib/soundtrackBassPlan";
import { planGuitarDrive } from "@/lib/soundtrackGuitarDrive";
import { buildHorror } from "@/lib/soundtrackHorror";
import {
  inGuitarEpisode,
  makeRiff,
  pcInto,
  planGuitarEpisodes,
} from "@/lib/soundtrackGuitars";
import {
  loadSpeechClips,
  parseVoiceWords,
  type SpeechClip,
} from "@/lib/soundtrackSpeech";
import {
  buildScore,
  degreeToMidi,
  type Score,
  type ScoreChord,
} from "@/lib/soundtrackScore";
import {
  TAIL_SECONDS,
  type BassTone,
  type LayerId,
  type MotifVoice,
  type SoundtrackSettings,
} from "@/lib/soundtrackTypes";
import {
  bell,
  makeMurmurPhrase,
  murmur,
  speechVoice,
  type MurmurMood,
  type SpeechMood,
  roomImpulse,
  cello,
  braam,
  boom,
  breathPipe,
  choirVoice,
  clank,
  cosineWave,
  crackleBuffer,
  crushCurve,
  etherCloud,
  feltPiano,
  flute,
  filterNode,
  flyBy,
  fmBell,
  gainNode,
  ghostVoice,
  guitarChug,
  guitarLead,
  guitarScreech,
  grain,
  hallImpulse,
  noiseBuffer,
  noiseRiser,
  noiseSource,
  noiseSweep,
  orbit,
  oscNode,
  padVoice,
  panNode,
  ping,
  piston,
  pluck,
  scrape,
  shaperNode,
  shepard,
  shimmerImpulse,
  steam,
  stopAt,
  kalimba,
  musicBox,
  subDrop,
  subSuck,
  sweepParam,
  taiko,
  tanhCurve,
  throbShaper,
  VOWEL_NAMES,
  warmLead,
  whisper,
  type Ctx,
  type ScrapeKind,
} from "@/lib/soundtrackSynth";

export interface RenderResult {
  buffer: AudioBuffer;
  score: Score;
  /** Wall-clock seconds the render took. */
  renderSeconds: number;
  /** The gain that was applied to bring the peak to -1 dBFS. */
  normalizeGain: number;
}

export type RenderProgress = (fraction: number, stage: string) => void;

/** Slider (0..1) to gain: a gentle taper, so the middle of the slider is about -9 dB. */
const taper = (v: number) => Math.pow(clamp(v, 0, 1), 1.6);

/**
 * How loud a sustained layer is for a given intensity: about -10 dB when the piece is
 * a whisper and full level at the climax. This is what gives the piece its arc.
 */
const dyn = (I: number) => 0.3 + 0.7 * Math.pow(clamp(I, 0, 1), 1.2);

/**
 * Level calibration, in dB, measured from solo renders: with every slider at 100 %
 * each layer would otherwise peak near 0 dBFS, and they would crush one another.
 * These bring them to a sensible balance (sustained beds low, hits and the theme up).
 */
const CAL_DB: Record<LayerId, number> = {
  pads: -9,
  drone: -27,
  subs: -20,
  bassline: -22,
  pulse: -15,
  motif: -22,
  bells: -18,
  choir: -19,
  ether: -25,
  shimmer: -17,
  tides: -15,
  braams: -16,
  impacts: -18,
  risers: -14,
  scrapes: -17,
  machinery: -26,
  movers: -22,
  whispers: -25,
  voices: -15,
  guitarScreech: -23,
  guitarMelody: -18,
  guitarRiff: -24,
  guitarDrive: -21,
  air: -16,
};
const cal = (id: LayerId) => Math.pow(10, CAL_DB[id] / 20);

/* ------------------------------------------------------------------------- */
/*                                the master graph                           */
/* ------------------------------------------------------------------------- */

interface Master {
  mixIn: GainNode;
  revIn: GainNode;
  dlyIn: GainNode;
  /** Input of the bright "shimmer" tail; null when no layer that uses it is on. */
  shimIn: GainNode | null;
  sendScale: number;
  /**
   * A gain on everything, after the whole chain. It sits at 1 and does nothing, until the
   * horror build-ups pull it down into the vacuum and let it go on the hit.
   */
  suck: GainNode;
}

function buildMaster(ctx: Ctx, s: SoundtrackSettings, score: Score): Master {
  const total = score.totalLength;
  const mixIn = gainNode(ctx, 1);

  /* ---- reverb: a big dark hall ---- */
  const revIn = gainNode(ctx, 1);
  const pre = ctx.createDelay(0.2);
  pre.delayTime.value = 0.028;
  const verb = ctx.createConvolver();
  verb.buffer = hallImpulse(ctx, s.space);
  const revHp = filterNode(ctx, "highpass", 170, 0.6);
  const revLp = filterNode(ctx, "lowpass", lerp(7800, 3600, s.darkness), 0.5);
  const revRet = gainNode(ctx, 0.9);
  revIn
    .connect(pre)
    .connect(revHp)
    .connect(revLp)
    .connect(verb)
    .connect(revRet)
    .connect(mixIn);

  /* ---- echo: a dark ping-pong, a dotted eighth on the left and a quarter on the right ---- */
  const dlyIn = gainNode(ctx, 1);
  const dL = ctx.createDelay(4);
  const dR = ctx.createDelay(4);
  dL.delayTime.value = clamp(score.beat * 0.75, 0.15, 1.6);
  dR.delayTime.value = clamp(score.beat, 0.2, 2);
  const fbL = filterNode(ctx, "lowpass", 2600, 0.5);
  const fbR = filterNode(ctx, "lowpass", 2200, 0.5);
  const fbHp = filterNode(ctx, "highpass", 220, 0.5);
  dlyIn.connect(fbHp).connect(dL);
  dL.connect(fbL).connect(gainNode(ctx, 0.5)).connect(dR);
  dR.connect(fbR).connect(gainNode(ctx, 0.5)).connect(dL);
  const echoOut = gainNode(ctx, 0.6);
  dL.connect(panNode(ctx, -0.8)).connect(echoOut);
  dR.connect(panNode(ctx, 0.8)).connect(echoOut);
  echoOut.connect(mixIn);
  echoOut.connect(gainNode(ctx, 0.25)).connect(revIn);

  /* ---- shimmer: a bright, glittering tail that only the airy layers feed ---- */
  const wantShim = (
    ["bells", "choir", "ether", "shimmer", "tides"] as LayerId[]
  ).some((id) => s.layers[id] >= 0.01);
  let shimIn: GainNode | null = null;
  if (wantShim) {
    shimIn = gainNode(ctx, 1);
    const shimHp = filterNode(ctx, "highpass", 1400, 0.6);
    const shimLp = filterNode(
      ctx,
      "lowpass",
      lerp(11000, 5200, s.darkness),
      0.5,
    );
    const shimVerb = ctx.createConvolver();
    shimVerb.buffer = shimmerImpulse(ctx);
    shimIn
      .connect(shimHp)
      .connect(shimLp)
      .connect(shimVerb)
      .connect(gainNode(ctx, 0.7))
      .connect(mixIn);
  }

  /* ---- tape: wow and flutter move the pitch of everything a few cents ---- */
  let afterTape: AudioNode = mixIn;
  if (s.grit > 0.02) {
    const wow = ctx.createDelay(0.1);
    wow.delayTime.value = 0.012;
    const l1 = oscNode(ctx, "sine", 0.37);
    const l2 = oscNode(ctx, "sine", 6.2);
    l1.connect(gainNode(ctx, 0.0024 * s.grit)).connect(wow.delayTime);
    l2.connect(gainNode(ctx, 0.00011 * s.grit)).connect(wow.delayTime);
    l1.start(0);
    l2.start(0);
    stopAt([l1, l2], total + 0.5);
    mixIn.connect(wow);
    afterTape = wow;
  }

  /* ---- tone, glue, soft clip ---- */
  const tone = filterNode(
    ctx,
    "lowpass",
    lerp(18000, 3800, Math.pow(s.darkness, 1.2)),
    0.5,
  );
  const hp = filterNode(ctx, "highpass", 28, 0.7);
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -20;
  comp.knee.value = 20;
  comp.ratio.value = 2.6;
  comp.attack.value = 0.03;
  comp.release.value = 0.45;
  const clip = shaperNode(ctx, tanhCurve(1.15 + 1.1 * s.grit));
  const master = gainNode(ctx, 0);
  const suck = gainNode(ctx, 1);
  afterTape
    .connect(tone)
    .connect(hp)
    .connect(comp)
    .connect(clip)
    .connect(suck)
    .connect(master)
    .connect(ctx.destination);

  // fade in at the start, and out through the reverb tail at the end
  const fadeIn = Math.min(4, score.duration * 0.06);
  const fadeOutStart = score.duration + 1;
  sweepParam(master.gain, 0, fadeIn, (x) => Math.sin((x * Math.PI) / 2), 64);
  master.gain.setValueAtTime(1, fadeIn + 0.001);
  sweepParam(
    master.gain,
    fadeOutStart,
    total - fadeOutStart - 0.15,
    (x) => Math.cos((x * Math.PI) / 2),
    96,
  );

  return { mixIn, revIn, dlyIn, shimIn, sendScale: 0.25 + 1.5 * s.space, suck };
}

/* ------------------------------------------------------------------------- */
/*                                  the layers                               */
/* ------------------------------------------------------------------------- */

interface Env {
  ctx: Ctx;
  s: SoundtrackSettings;
  score: Score;
  m: Master;
  /** Seeded random generator that belongs to one layer. */
  rng(name: string): Rng;
  /** A new input bus for a layer: its level, and how much goes to reverb / echo. */
  bus(
    id: LayerId,
    o: { rev: number; dly: number; dry?: number; shim?: number },
  ): GainNode;
  chordAt(t: number): ScoreChord;
  /** 1.2 (bright) .. 0.55 (dark): scales the filter cutoffs of the tonal layers. */
  bright: number;
  /** The whispered words (made before the graph is built); empty when there are none. */
  words: Array<{ forward: AudioBuffer; backward: AudioBuffer }>;
}

type LayerBuilder = (e: Env) => void;

const total = (e: Env) => e.score.totalLength;

/** Poisson-like event times between `from` and `to`, gap = mean(t) seconds. */
function eventTimes(
  rng: Rng,
  from: number,
  to: number,
  gap: (t: number) => number,
  jitter = 0.5,
): number[] {
  const out: number[] = [];
  let t = from;
  while (t < to) {
    out.push(t);
    const g = gap(t);
    t += Math.max(0.4, g * (1 - jitter + 2 * jitter * rng.next()));
  }
  return out;
}

/* ---- pads: the string-like swells, with a chorus ---- */
const buildPads: LayerBuilder = (e) => {
  const { ctx, score } = e;
  const rng = e.rng("pads");
  const bus = e.bus("pads", { rev: 0.55, dly: 0.05 });

  // ensemble chorus: two slowly moving delays, one hard left and one hard right
  const input = gainNode(ctx, 1);
  input.connect(gainNode(ctx, 0.75)).connect(bus);
  [
    { time: 0.019, rate: 0.23, pan: -0.85 },
    { time: 0.027, rate: 0.17, pan: 0.85 },
  ].forEach((c) => {
    const d = ctx.createDelay(0.1);
    d.delayTime.value = c.time;
    const l = oscNode(ctx, "sine", c.rate);
    l.connect(gainNode(ctx, 0.0045)).connect(d.delayTime);
    l.start(0);
    stopAt([l], total(e));
    input
      .connect(d)
      .connect(panNode(ctx, c.pan))
      .connect(gainNode(ctx, 0.5))
      .connect(bus);
  });

  const centers = [48, 55, 60, 64, 71, 79];
  const order = [0, 2, 0, 1, 2, 0];
  const pans = [-0.5, 0.45, -0.15, 0.2, -0.65, 0.6];
  const nearest = (pc: number, center: number) => {
    const below = center - mod(center - pc, 12);
    return center - below <= below + 12 - center ? below : below + 12;
  };
  const last = score.chords.length - 1;
  for (const c of score.chords) {
    const mid = c.start + c.dur / 2;
    const I = score.intensity(mid);
    const isLast = c.index === last;
    const attack = c.dur * 0.55;
    const hold = isLast
      ? Math.max(c.dur, score.duration - c.start)
      : c.dur * 0.95;
    const release = isLast ? 4 : c.dur * 0.6 + 1;
    const voices = I > 0.55 ? 6 : 5;
    for (let v = 0; v < voices; v++) {
      const pc = c.pcs[order[v] % c.pcs.length];
      const topVoice = v === 5;
      padVoice(
        ctx,
        input,
        {
          t: c.start,
          hold,
          attack,
          release,
          midi: nearest(pc, centers[v]),
          level: 0.085 * dyn(I) * (topVoice ? 0.6 : 1),
          cutoff: lerp(650, 3800, Math.pow(I, 1.1)) * e.bright,
          pan: pans[v] * (0.6 + 0.4 * e.s.motion),
          spread: 8 + 10 * I,
          vibrato: 5 + 5 * I,
        },
        rng,
      );
    }
  }
};

/* ---- drone: a tonic pedal and a bass that follows the chords ---- */
const buildDrone: LayerBuilder = (e) => {
  const { ctx, score, s } = e;
  const T = total(e);
  const bus = e.bus("drone", { rev: 0.15, dly: 0 });
  const amp = gainNode(ctx, 0);
  sweepParam(amp.gain, 0, T, (x) => dyn(score.intensity(x * T)), 512);
  const dirt = shaperNode(ctx, tanhCurve(1.4 + 2.2 * s.grit));
  const lp = filterNode(ctx, "lowpass", 170 * e.bright + 60, 0.8);
  dirt.connect(lp).connect(amp).connect(bus);

  const tonic = 33 + mod(score.tonicPc - 33, 12);
  const nodes: AudioScheduledSourceNode[] = [];
  const add = (
    type: OscillatorType,
    midi: number,
    det: number,
    lv: number,
    to: AudioNode,
  ) => {
    const o = oscNode(ctx, type, midiToHz(midi), det);
    o.connect(gainNode(ctx, lv)).connect(to);
    o.start(0);
    nodes.push(o);
    return o;
  };
  add("sine", tonic, 0, 0.5, amp);
  add("sine", tonic - 12, 0, 0.32, amp);
  add("sawtooth", tonic, 0, 0.16, dirt);
  add("sawtooth", tonic, 5, 0.14, dirt);

  // the bass walks with the chords
  const bassA = add("sine", score.chords[0].bass, 0, 0.4, amp);
  const bassB = add("triangle", score.chords[0].bass, 3, 0.18, dirt);
  for (const c of score.chords) {
    for (const o of [bassA, bassB]) {
      if (c.index === 0) continue;
      o.frequency.setTargetAtTime(midiToHz(c.bass), c.start, 0.6);
    }
  }
  stopAt(nodes, T);
};

/* ---- pulse: the ostinato ---- */
const PULSE_TRIM: Record<SoundtrackSettings["pulseStyle"], number> = {
  arp: 1,
  octaves: 1,
  heartbeat: 1,
  sequencer: 1,
  triplets: 0.76,
  ostinato: 1.1,
  tolling: 0.6,
  gallop: 1,
};

const buildPulse: LayerBuilder = (e) => {
  const { ctx, score, s } = e;
  const rng = e.rng("pulse");
  const style = s.pulseStyle;
  const crushed = style === "sequencer" && s.grit > 0.45;
  const layerBus = e.bus("pulse", {
    rev: style === "tolling" ? 0.6 : 0.25,
    dly: style === "heartbeat" ? 0.05 : style === "tolling" ? 0.6 : 0.45,
  });
  // the newer styles differ in loudness; the older ones are the reference
  let bus: AudioNode = layerBus;
  if (PULSE_TRIM[style] !== 1) {
    const trim = gainNode(ctx, PULSE_TRIM[style]);
    trim.connect(layerBus);
    bus = trim;
  }
  let out: AudioNode = bus;
  if (crushed) {
    const c = shaperNode(ctx, crushCurve(6 - Math.round(s.grit * 2)), "none");
    c.connect(bus);
    out = c;
  }
  const gate = (t: number, from: number, span: number) =>
    Math.pow(clamp((score.intensity(t) - from) / span, 0, 1), 0.9);

  if (style === "heartbeat") {
    for (let t = score.beat * 0.5; t < score.duration; t += score.beat) {
      const I = score.intensity(t);
      const vel = clamp(0.3 + 0.6 * I, 0, 0.95) * 0.45;
      taiko(ctx, out, t, vel * 0.9, rng, 0.42);
      taiko(ctx, out, t + score.beat * 0.28, vel * 0.6, rng, 0.38);
    }
    return;
  }

  const stepLen =
    style === "sequencer" || style === "gallop"
      ? score.beat / 4
      : style === "triplets"
        ? score.beat / 3
        : style === "tolling"
          ? score.beat * 2
          : score.beat / 2;
  const arpPat = rng.pick([
    [0, 1, 2, 1, 0, 1, 2, 3],
    [0, 2, 1, 2, 0, 2, 1, 3],
    [0, 1, 2, 3, 2, 1, 2, 1],
  ]);
  const octPat = [0, 0, 12, 0, 0, 12, 7, 12];
  const seqPat = Array.from({ length: 16 }, () =>
    rng.chance(0.34) ? null : rng.pick([0, 0, 0, 7, 12, 3, 5]),
  );

  let step = 0;
  for (let t = 0; t < score.duration; t += stepLen, step++) {
    const c = e.chordAt(t);
    const I = score.intensity(t);
    const vel = gate(
      t,
      style === "sequencer" || style === "gallop" || style === "tolling"
        ? 0.05
        : 0.14,
      style === "tolling" ? 0.4 : 0.55,
    );
    if (vel < 0.05) continue;

    if (style === "arp") {
      const tones: number[] = [];
      for (let m = 46; m <= 86; m++) if (c.pcs.includes(m % 12)) tones.push(m);
      let base = tones.findIndex((m) => m >= 55);
      if (base < 0) base = 0;
      const idx = clamp(base + arpPat[step % 8], 0, tones.length - 1);
      pluck(ctx, out, {
        t,
        midi: tones[idx],
        vel: vel * (step % 8 === 0 ? 1 : 0.8),
        dur: score.beat * 0.8,
        cutoff: 2500 * e.bright * (0.5 + I),
        pan: ((step * 0.37) % 1) * 0.5 - 0.25,
      });
    } else if (style === "octaves") {
      pluck(ctx, out, {
        t,
        midi: c.bass + 12 + octPat[step % 8],
        vel: vel * (step % 8 === 0 ? 1 : 0.75),
        dur: score.beat * 0.55,
        cutoff: 1500 * e.bright * (0.45 + I),
        wave: "sawtooth",
      });
    } else if (style === "triplets") {
      // soft rolling threes up and back through the chord
      const tones: number[] = [];
      for (let m = 46; m <= 86; m++) if (c.pcs.includes(m % 12)) tones.push(m);
      let base = tones.findIndex((m) => m >= 55);
      if (base < 0) base = 0;
      const idx = clamp(
        base + [0, 1, 2, 3, 2, 1][step % 6],
        0,
        tones.length - 1,
      );
      pluck(ctx, out, {
        t,
        midi: tones[idx],
        vel: vel * (step % 3 === 0 ? 1 : 0.7),
        dur: score.beat * 0.7,
        cutoff: 2200 * e.bright * (0.5 + I),
        wave: "triangle",
        pan: [-0.25, 0, 0.25][step % 3],
      });
    } else if (style === "ostinato") {
      // a three-note figure over a four-beat bar: it keeps slipping out of phase
      const tones: number[] = [];
      for (let m = 46; m <= 86; m++) if (c.pcs.includes(m % 12)) tones.push(m);
      let base = tones.findIndex((m) => m >= 57);
      if (base < 0) base = 0;
      const idx = clamp(base + [0, 1, 2][step % 3], 0, tones.length - 1);
      pluck(ctx, out, {
        t,
        midi: tones[idx],
        vel: vel * (step % 3 === 0 ? 1 : 0.72),
        dur: score.beat * 0.45,
        cutoff: 3000 * e.bright * (0.5 + I),
        wave: "triangle",
        pan: step % 2 ? 0.2 : -0.2,
      });
    } else if (style === "tolling") {
      // one deep note every two beats, alternating root and fifth, ringing long
      pluck(ctx, out, {
        t,
        midi: c.bass + (step % 2 ? 19 : 12),
        vel: vel * 0.9,
        dur: score.beat * 3.2,
        cutoff: 1300 * e.bright * (0.5 + I),
        wave: "sine",
        pan: step % 2 ? 0.15 : -0.15,
      });
    } else if (style === "gallop") {
      // short-short-long charge: hits on the 1, the "and" and the "a" of every beat
      const pos = step % 4;
      if (pos === 1) continue;
      const fifth = Math.floor(step / 4) % 2 === 1 && pos === 3;
      pluck(ctx, out, {
        t,
        midi: c.bass + 12 + (fifth ? 7 : 0),
        vel: vel * (pos === 0 ? 1 : pos === 2 ? 0.7 : 0.85),
        dur: stepLen * 0.8,
        cutoff: 1700 * e.bright * (0.45 + I),
        wave: "sawtooth",
      });
    } else {
      const off = seqPat[step % 16];
      if (off === null) continue;
      const third = c.pcs[1] !== undefined ? mod(c.pcs[1] - c.pcs[0], 12) : 7;
      const interval = off === 3 ? third : off;
      pluck(ctx, out, {
        t,
        midi: c.bass + 12 + interval,
        vel: vel * (step % 4 === 0 ? 1 : 0.7),
        dur: stepLen * 0.9,
        cutoff: 1900 * e.bright * (0.4 + I),
        wave: "square",
        pan: step % 2 ? 0.3 : -0.3,
      });
    }
  }
};

/* ---- motif: the theme ---- */

/** Loudness trim per theme voice (measured so every voice sits level with the piano). */
const MOTIF_GAIN: Record<MotifVoice, number> = {
  piano: 1,
  bell: 2.9,
  synth: 1.6,
  cello: 1.35,
  musicbox: 1.5,
  kalimba: 1.7,
  flute: 0.82,
  voice: 2.6,
};

/** Moves a note by whole octaves until it lies between lo and hi. */
const foldInto = (midi: number, lo: number, hi: number) => {
  let m = midi;
  while (m < lo) m += 12;
  while (m > hi) m -= 12;
  return m;
};
const buildMotif: LayerBuilder = (e) => {
  const { ctx, score, s } = e;
  const rng = e.rng("motif");
  const voice = s.motifVoice;
  // the voices differ a lot in loudness: the felt piano is the reference
  const bus = gainNode(ctx, MOTIF_GAIN[voice]);
  bus.connect(e.bus("motif", { rev: 0.5, dly: 0.35 }));

  if (voice === "piano") {
    // a soft root and fifth underneath, at the start of every chord
    for (const c of score.chords) {
      const I = score.intensity(c.start);
      if (I > 0.75) continue;
      feltPiano(
        ctx,
        bus,
        {
          t: c.start,
          midi: c.bass + 12,
          vel: 0.34 + 0.2 * I,
          grit: s.grit,
          pan: -0.2,
        },
        rng,
      );
      feltPiano(
        ctx,
        bus,
        {
          t: c.start + 0.04,
          midi: c.bass + 19,
          vel: 0.26 + 0.15 * I,
          grit: s.grit,
          pan: 0.2,
        },
        rng,
      );
    }
  }

  for (const n of score.melody) {
    const I = score.intensity(n.t);
    const pan = rng.range(-0.3, 0.3);
    if (voice === "piano") {
      feltPiano(
        ctx,
        bus,
        { t: n.t, midi: n.midi, vel: n.vel * 0.9, grit: s.grit, pan },
        rng,
      );
      if (I > 0.62 && rng.chance(0.65)) {
        feltPiano(
          ctx,
          bus,
          {
            t: n.t + 0.01,
            midi: n.midi - 12,
            vel: n.vel * 0.55,
            grit: s.grit,
            pan: -pan,
          },
          rng,
        );
      }
    } else if (voice === "bell") {
      fmBell(ctx, bus, {
        t: n.t,
        midi: n.midi,
        vel: n.vel * 0.9,
        dur: clamp(2.6 + n.dur * 0.9, 3, 7),
        ratio: rng.chance(0.5) ? 3.5 : 1.4,
        pan,
      });
    } else if (voice === "cello") {
      cello(
        ctx,
        bus,
        {
          t: n.t,
          midi: foldInto(n.midi - 12, 40, 69),
          vel: n.vel,
          dur: Math.max(1, n.dur * 0.98),
          pan: pan * 0.4,
        },
        rng,
      );
    } else if (voice === "musicbox") {
      musicBox(
        ctx,
        bus,
        { t: n.t, midi: foldInto(n.midi, 72, 96), vel: n.vel, pan },
        rng,
      );
    } else if (voice === "kalimba") {
      kalimba(
        ctx,
        bus,
        { t: n.t, midi: foldInto(n.midi, 60, 88), vel: n.vel, pan },
        rng,
      );
      if (I > 0.6 && rng.chance(0.4))
        kalimba(
          ctx,
          bus,
          {
            t: n.t + 0.02,
            midi: foldInto(n.midi, 60, 88) - 12,
            vel: n.vel * 0.5,
            pan: -pan,
          },
          rng,
        );
    } else if (voice === "flute") {
      flute(
        ctx,
        bus,
        {
          t: n.t,
          midi: foldInto(n.midi, 67, 93),
          vel: n.vel,
          dur: Math.max(0.9, n.dur * 0.95),
          pan: pan * 0.5,
        },
        rng,
      );
    } else if (voice === "voice") {
      ghostVoice(
        ctx,
        bus,
        {
          t: n.t,
          midi: foldInto(n.midi - 12, 55, 76),
          vel: n.vel,
          dur: Math.max(1.2, n.dur * 0.98),
          pan: pan * 0.5,
        },
        rng,
      );
    } else {
      warmLead(ctx, bus, {
        t: n.t,
        midi: n.midi - 12,
        vel: n.vel,
        dur: Math.max(0.8, n.dur * 0.95),
        pan: pan * 0.5,
      });
    }
  }
};

/* ---- bells: sparse glass ---- */
const buildBells: LayerBuilder = (e) => {
  const { ctx, score } = e;
  const rng = e.rng("bells");
  const bus = e.bus("bells", { rev: 0.9, dly: 0.7, shim: 0.35 });
  const times = eventTimes(
    rng,
    rng.range(2, 8),
    score.duration - 2,
    (t) => 5 + 8 * score.intensity(t),
    0.6,
  );
  for (const t of times) {
    const c = e.chordAt(t);
    const useChord = rng.chance(0.6);
    let midi: number;
    if (useChord) {
      const pc = rng.pick(c.pcs);
      midi = 84 + mod(pc - 84, 12) + (rng.chance(0.3) ? 12 : 0);
    } else {
      midi = degreeToMidi(rng.int(14, 20), score.tonicPc, score.scale);
      while (midi < 82) midi += 12;
    }
    fmBell(ctx, bus, {
      t,
      midi: Math.min(midi, 104),
      vel: rng.range(0.35, 0.75),
      dur: rng.range(4, 7.5),
      ratio: rng.pick([3.5, 2.76, 3.5, 1.4]),
      pan: rng.range(-0.85, 0.85),
    });
  }
};

/* ---- shared by the new layers ---- */

/** The MIDI note with pitch class `pc` that lies closest to `center`. */
const nearestMidi = (pc: number, center: number) => {
  const below = center - mod(center - pc, 12);
  return center - below <= below + 12 - center ? below : below + 12;
};

/* ---- subs: sub synths that throb in time with the music ---- */
const buildSubs: LayerBuilder = (e) => {
  const { ctx, score, s } = e;
  const T = total(e);
  const rng = e.rng("subs");
  const bus = e.bus("subs", { rev: 0.05, dly: 0 });

  // overall level follows the arc, but the sub never disappears completely
  const lvl = gainNode(ctx, 0);
  sweepParam(
    lvl.gain,
    0,
    T,
    (x) => 0.25 + 0.75 * Math.pow(score.intensity(x * T), 1.1),
    512,
  );
  lvl.connect(bus);

  // the pump: a cosine through a throb shaper. It peaks exactly on the beat, and the
  // rate only ever changes on a bar line, so it stays locked to the grid.
  const wave = cosineWave(ctx);
  const lfo = ctx.createOscillator();
  lfo.setPeriodicWave(wave);
  const rateAt = (I: number) => (I < 0.3 ? 0.5 : I < 0.62 ? 1 : 2) / score.beat;
  lfo.frequency.value = rateAt(score.intensity(0));
  for (const c of score.chords)
    if (c.index > 0)
      lfo.frequency.setValueAtTime(rateAt(score.intensity(c.start)), c.start);
  const throb = throbShaper(ctx, 2);
  lfo.connect(throb);

  const pump = gainNode(ctx, 0.12);
  gainNode(ctx, 0.88).connect(pump.gain);
  throb.connect(pump.gain);
  pump.connect(lvl);

  // the sub itself: two sines a few cents apart (they slowly beat against each other),
  // a triangle an octave up for body, and a saw whose filter opens with every pulse
  const subMidi = (bass: number) => {
    let m = bass;
    while (m > 40) m -= 12;
    while (m < 28) m += 12;
    return m;
  };
  const nodes: AudioScheduledSourceNode[] = [lfo];
  const pitched: OscillatorNode[] = [];
  const add = (
    type: OscillatorType,
    offset: number,
    det: number,
    lv: number,
    to: AudioNode,
  ) => {
    const o = oscNode(
      ctx,
      type,
      midiToHz(subMidi(score.chords[0].bass) + offset),
      det,
    );
    o.connect(gainNode(ctx, lv)).connect(to);
    o.start(0);
    nodes.push(o);
    pitched.push(o);
    return o;
  };
  add("sine", 0, -9, 0.5, pump);
  add("sine", 0, 9, 0.5, pump);
  add("triangle", 12, 0, 0.18, pump);
  const sawLp = filterNode(ctx, "lowpass", 90, 1.4);
  const sawDirt = shaperNode(ctx, tanhCurve(1.6 + 1.6 * s.grit));
  const sawO = add("sawtooth", 12, 4, 0.22, sawLp);
  void sawO;
  sawLp.connect(sawDirt).connect(pump);
  throb.connect(gainNode(ctx, 260 * e.bright)).connect(sawLp.frequency);

  // the pitch glides to the bass of every chord
  const offsets = [0, 0, 12, 12];
  for (const c of score.chords) {
    if (c.index === 0) continue;
    pitched.forEach((o, i) =>
      o.frequency.setTargetAtTime(
        midiToHz(subMidi(c.bass) + offsets[i]),
        c.start,
        0.35,
      ),
    );
  }

  // a second, wider throb in dotted rhythm (it drifts against the beat) once the piece builds
  const poly = gainNode(ctx, 0);
  sweepParam(
    poly.gain,
    0,
    T,
    (x) => {
      const I = score.intensity(x * T);
      return 0.55 * Math.pow(clamp((I - 0.35) / 0.3, 0, 1), 1.2);
    },
    256,
  );
  const polyLfo = ctx.createOscillator();
  polyLfo.setPeriodicWave(wave);
  polyLfo.frequency.value = 0.75 / score.beat;
  const polyThrob = throbShaper(ctx, 2.6);
  const polyPump = gainNode(ctx, 0.08);
  gainNode(ctx, 0.92).connect(polyPump.gain);
  polyLfo.connect(polyThrob).connect(polyPump.gain);
  const polyLp = filterNode(ctx, "lowpass", 330 * e.bright + 60, 0.9);
  polyLp.connect(polyPump).connect(poly).connect(lvl);
  const polyOscs: OscillatorNode[] = [];
  for (const [det, pan] of [
    [-12, -0.35],
    [12, 0.35],
  ] as Array<[number, number]>) {
    const o = oscNode(
      ctx,
      "sawtooth",
      midiToHz(subMidi(score.chords[0].bass) + 12),
      det,
    );
    o.connect(panNode(ctx, pan)).connect(gainNode(ctx, 0.28)).connect(polyLp);
    o.start(0);
    nodes.push(o);
    polyOscs.push(o);
  }
  polyLfo.start(0);
  nodes.push(polyLfo);
  for (const c of score.chords) {
    if (c.index === 0) continue;
    for (const o of polyOscs)
      o.frequency.setTargetAtTime(
        midiToHz(subMidi(c.bass) + 12),
        c.start,
        0.35,
      );
  }
  stopAt(nodes, T);

  // the big moments: a sub inhales, then drops away
  for (const a of score.arrivals) {
    if (a.strength < 0.55 || a.t > score.duration - 0.5) continue;
    const dur = Math.min(2.6, a.t - 0.2);
    if (dur > 0.8)
      subSuck(ctx, bus, { t: a.t - dur, dur, level: 0.5 * a.strength });
    subDrop(
      ctx,
      bus,
      a.t,
      clamp(a.strength, 0.5, 1) * (0.85 + 0.15 * rng.next()),
    );
  }
};

/* ---- choir: ghostly voices, swells not tunes ---- */
const buildChoir: LayerBuilder = (e) => {
  const { ctx, score } = e;
  const rng = e.rng("choir");
  const bus = e.bus("choir", { rev: 0.9, dly: 0.25, shim: 0.6 });
  const vowels = VOWEL_NAMES;
  for (const c of score.chords) {
    const I = score.intensity(c.start + c.dur / 2);
    if (c.index > 0 && !rng.chance(0.35 + 0.65 * I)) continue;
    const dur = c.dur * 1.15;
    const t = Math.max(0, c.start - c.dur * 0.05);
    const from = rng.pick(vowels);
    let to = rng.pick(vowels);
    if (to === from) to = vowels[(vowels.indexOf(from) + 2) % vowels.length];
    const fifth = c.pcs.length > 2 ? c.pcs[2] : c.pcs[0];
    const voices: Array<[number, number, number]> = [
      [nearestMidi(c.pcs[0], 52), -0.5, 1],
      [nearestMidi(fifth, 59), 0.5, 0.8],
      [nearestMidi(c.pcs[0], 64), -0.15, 0.7],
      [nearestMidi(c.pcs[1] ?? c.pcs[0], 71), 0.3, 0.45],
    ];
    voices.forEach(([midi, pan, w], i) => {
      if (i === 3 && I < 0.45) return;
      choirVoice(
        ctx,
        bus,
        {
          t: t + rng.range(0, 0.6),
          dur,
          midi,
          level: 0.2 * w * (0.5 + 0.6 * I),
          from,
          to,
          pan: pan * (0.6 + 0.4 * e.s.motion),
        },
        rng,
      );
    });
  }
};

/* ---- ether: drifting glass clouds, no melody ---- */
const buildEther: LayerBuilder = (e) => {
  const { ctx, score, s } = e;
  const rng = e.rng("ether");
  const bus = e.bus("ether", { rev: 0.8, dly: 0.3, shim: 0.7 });
  let t = rng.range(0, 3);
  while (t < score.duration - 4) {
    const I = score.intensity(t);
    const c = e.chordAt(t);
    const dur = rng.range(14, 26);
    const pc = rng.pick([
      c.pcs[0],
      c.pcs[0],
      c.pcs[1] ?? c.pcs[0],
      c.pcs[2] ?? c.pcs[0],
    ]);
    etherCloud(
      ctx,
      bus,
      {
        t,
        dur,
        base: midiToHz(nearestMidi(pc, 66)),
        level: 0.5 * (0.55 + 0.5 * I),
        partials: I > 0.5 ? 8 : 6,
        motion: s.motion,
      },
      rng,
    );
    t += dur * 0.45 + rng.range(2, 7);
  }
};

/* ---- shimmer: clouds of tiny sparkles ---- */
const buildShimmer: LayerBuilder = (e) => {
  const { ctx, score, s } = e;
  const rng = e.rng("shimmer");
  const bus = e.bus("shimmer", { rev: 0.8, dly: 0.6, shim: 0.9 });
  let t = rng.range(2, 6);
  while (t < score.duration - 3) {
    const I = score.intensity(t);
    const c = e.chordAt(t);
    const dur = rng.range(5, 12);
    const density = 5 + 14 * I;
    const centre = rng.range(-0.7, 0.7);
    const width = 0.25 + 0.6 * s.motion;
    let g = t;
    while (g < t + dur) {
      g += (1 / density) * rng.range(0.4, 1.6);
      const env = bell((g - t) / dur);
      if (!rng.chance(0.25 + 0.75 * env)) continue;
      let hz: number;
      if (rng.chance(0.6)) {
        const pc = rng.pick(c.pcs);
        hz =
          midiToHz(84 + mod(pc - 84, 12) + 12 * rng.pick([0, 0, 1])) *
          (1 + rng.range(-0.003, 0.003));
      } else hz = rng.range(2200, 9000);
      grain(ctx, bus, {
        t: g,
        hz,
        dur: rng.range(0.35, 1.6),
        level: 0.1 * (0.4 + 0.6 * env) * (0.6 + 0.6 * I),
        pan: clamp(centre + rng.range(-width, width), -1, 1),
        wave: rng.chance(0.25) ? "triangle" : "sine",
      });
    }
    t += dur * 0.6 + rng.range(4, 14) * (1.3 - I);
  }
};

/* ---- tides: wind breathing through pipes tuned to the chords ---- */
const buildTides: LayerBuilder = (e) => {
  const { ctx, score } = e;
  const T = total(e);
  const rng = e.rng("tides");
  const bus = e.bus("tides", { rev: 0.7, dly: 0.1, shim: 0.25 });
  const lvl = gainNode(ctx, 0);
  sweepParam(lvl.gain, 0, T, (x) => dyn(score.intensity(x * T)), 512);
  lvl.connect(bus);
  // harmonics of the bass: root, fifth, ninth, fifth: open and un-tuneful
  const harmonics = [4, 6, 9, 12];
  const rates = [0.043, 0.061, 0.083, 0.052];
  const pans = [-0.6, 0.55, -0.2, 0.25];
  harmonics.forEach((k, i) => {
    breathPipe(
      ctx,
      lvl,
      {
        t: 0,
        dur: T,
        schedule: score.chords.map((c) => ({
          t: c.start,
          hz: midiToHz(c.bass) * k,
        })),
        q: 38,
        level: 0.5 * (i === 3 ? 0.7 : 1),
        rate: rates[i],
        pan: pans[i],
      },
      rng,
    );
  });
};

/* ---- braams: giant brass hits ---- */
const buildBraams: LayerBuilder = (e) => {
  const { ctx, score } = e;
  const rng = e.rng("braams");
  const bus = e.bus("braams", { rev: 0.7, dly: 0.08 });
  let lastT = -99;
  const hit = (t: number, strength: number) => {
    if (t - lastT < 5 || t > score.duration - 0.5) return;
    lastT = t;
    braam(
      ctx,
      bus,
      { t, midi: e.chordAt(t).bass + 12, dur: rng.range(3.6, 5.6), strength },
      rng,
    );
  };
  const arrivals = [...score.arrivals].filter((a) => a.strength >= 0.5);
  for (const a of arrivals) hit(a.t, a.strength);
  // inside the climax, more of them, on chord changes
  for (const c of score.chords) {
    const I = score.intensity(c.start);
    if (I >= 0.85 && rng.chance(0.55)) hit(c.start, I * 0.85);
  }
};

/* ---- impacts: booms, taiko and drum rolls ---- */
const buildImpacts: LayerBuilder = (e) => {
  const { ctx, score } = e;
  const rng = e.rng("impacts");
  const bus = e.bus("impacts", { rev: 0.5, dly: 0.12 });

  for (const a of score.arrivals) {
    if (a.strength >= 0.5 && a.t < score.duration)
      boom(ctx, bus, a.t, clamp(a.strength, 0.5, 1), rng);
    // a drum roll that speeds up and swells into the arrival
    if (a.strength >= 0.7) {
      const span = Math.min(4.2, a.t);
      let t = a.t - span;
      while (t < a.t - 0.05) {
        const u = (t - (a.t - span)) / span;
        taiko(ctx, bus, t, 0.14 + 0.62 * u * u, rng, 0.85 + 0.2 * u);
        t += lerp(e.score.beat / 2, e.score.beat / 6, u);
      }
    }
  }
  // taiko on the bar lines once the music is big enough
  for (let b = 0; b < score.duration; b += score.bar) {
    const I = score.intensity(b);
    if (I < 0.5) continue;
    taiko(ctx, bus, b, 0.4 + 0.45 * I, rng, 1);
    if (I >= 0.72) {
      taiko(ctx, bus, b + score.beat * 1.5, 0.35 + 0.3 * I, rng, 0.9);
      taiko(ctx, bus, b + score.beat * 2.5, 0.32 + 0.3 * I, rng, 1.1);
      if (rng.chance(0.5))
        taiko(ctx, bus, b + score.beat * 3.5, 0.3 * I, rng, 0.8);
    }
  }
};

/* ---- risers: tension that never resolves, until the arrival ---- */
const buildRisers: LayerBuilder = (e) => {
  const { ctx, score } = e;
  const rng = e.rng("risers");
  const bus = e.bus("risers", { rev: 0.55, dly: 0.05 });
  const f0 = 55 * Math.pow(2, mod(score.tonicPc - 9, 12) / 12);
  for (const r of score.rises) {
    const dur = Math.min(r.end - r.start, 30);
    if (dur < 4) continue;
    const t = r.end - dur;
    shepard(ctx, bus, { t, dur, f0, level: 0.085 * r.to, pan: 0 }, rng);
    noiseRiser(
      ctx,
      bus,
      {
        t: r.end - Math.min(dur, 12),
        dur: Math.min(dur, 12),
        level: 0.14 * r.to,
        pan: rng.range(-0.3, 0.3),
      },
      rng,
    );
  }
};

/* ---- scrapes: metal being dragged and bowed ---- */
const buildScrapes: LayerBuilder = (e) => {
  const { ctx, score, s } = e;
  const rng = e.rng("scrapes");
  const bus = e.bus("scrapes", { rev: 0.55, dly: 0.12 });
  let t = rng.range(3, 9);
  while (t < score.duration - 4) {
    const I = score.intensity(t);
    const kind: ScrapeKind = rng.weighted<ScrapeKind>(
      ["drag", "grind", "screech"],
      [0.4, 0.3, 0.3],
    );
    const dur = rng.range(2.5, 8) * (kind === "screech" ? 0.65 : 1);
    const f0 =
      kind === "drag"
        ? rng.range(70, 190)
        : kind === "screech"
          ? rng.range(500, 1100)
          : rng.range(160, 520);
    const reach = 0.45 + 0.55 * s.motion;
    scrape(
      ctx,
      bus,
      {
        t,
        dur,
        kind,
        f0,
        pan0: rng.range(-1, 1) * reach,
        pan1: rng.range(-1, 1) * reach,
        level: 0.55 * (0.5 + 0.8 * I),
      },
      rng,
    );
    t += dur * 0.4 + rng.range(5, 16) * (1.35 - I);
  }
};

/* ---- machinery: hum, pistons, steam, clanks and pings ---- */
const buildMachinery: LayerBuilder = (e) => {
  const { ctx, score } = e;
  const T = total(e);
  const rng = e.rng("machinery");
  const bus = e.bus("machinery", { rev: 0.4, dly: 0.12 });
  const pingBus = e.bus("machinery", { rev: 0.6, dly: 0.8 });

  // mains hum: 50 Hz with a few harmonics, wobbling very slowly
  const hum = gainNode(ctx, 0.05);
  const humLfo = oscNode(ctx, "sine", 0.07);
  humLfo.connect(gainNode(ctx, 0.02)).connect(hum.gain);
  const humLp = filterNode(ctx, "lowpass", 420, 0.7);
  humLp.connect(hum).connect(bus);
  const nodes: AudioScheduledSourceNode[] = [humLfo];
  for (const [type, hz, lv] of [
    ["sawtooth", 50, 0.5],
    ["sine", 100, 0.4],
    ["sine", 150, 0.22],
    ["sine", 250, 0.08],
  ] as Array<[OscillatorType, number, number]>) {
    const o = oscNode(ctx, type, hz);
    o.connect(gainNode(ctx, lv)).connect(humLp);
    o.start(0);
    nodes.push(o);
  }
  humLfo.start(0);
  stopAt(nodes, T);

  for (const t of eventTimes(
    rng,
    rng.range(2, 6),
    score.duration - 1,
    () => 6.5,
    0.6,
  )) {
    piston(
      ctx,
      bus,
      { t, level: rng.range(0.35, 0.7), pan: rng.range(-0.8, 0.8) },
      rng,
    );
  }
  for (const t of eventTimes(
    rng,
    rng.range(6, 14),
    score.duration - 2,
    () => 20,
    0.5,
  )) {
    steam(
      ctx,
      bus,
      {
        t,
        dur: rng.range(0.8, 2.4),
        level: rng.range(0.05, 0.11),
        pan: rng.range(-0.9, 0.9),
      },
      rng,
    );
  }
  for (const t of eventTimes(
    rng,
    rng.range(4, 10),
    score.duration - 2,
    () => 9,
    0.55,
  )) {
    const c = e.chordAt(t);
    clank(ctx, bus, {
      t,
      hz: midiToHz(c.bass + 24 + rng.pick([0, 7, 12])),
      level: rng.range(0.14, 0.3),
      pan: rng.range(-0.8, 0.8),
      ring: rng.range(1.4, 3.2),
    });
  }
  for (const t of eventTimes(
    rng,
    rng.range(8, 16),
    score.duration - 2,
    () => 15,
    0.5,
  )) {
    const midi = degreeToMidi(rng.int(14, 21), score.tonicPc, score.scale);
    ping(ctx, pingBus, {
      t,
      hz: midiToHz(midi < 84 ? midi + 12 : midi),
      level: rng.range(0.07, 0.14),
      pan: rng.range(-0.7, 0.7),
    });
  }
};

/* ---- movers: sounds that travel ---- */
const buildMovers: LayerBuilder = (e) => {
  const { ctx, score, s } = e;
  const rng = e.rng("movers");
  const near = e.bus("movers", { rev: 0.45, dly: 0.1 });
  const far = e.bus("movers", { rev: 1, dly: 0.2, dry: 0 });
  const reach = 0.5 + 0.5 * s.motion;
  let t = rng.range(5, 12);
  while (t < score.duration - 5) {
    const I = score.intensity(t);
    const c = e.chordAt(t);
    const kind = rng.weighted(["flyby", "orbit", "sweep"], [0.45, 0.3, 0.25]);
    const dir = rng.chance(0.5) ? 1 : -1;
    let dur: number;
    if (kind === "flyby") {
      dur = rng.range(6, 13);
      flyBy(
        ctx,
        near,
        far,
        {
          t,
          dur,
          hz: midiToHz(c.bass + rng.pick([0, 12, 7])),
          pan0: -dir * reach,
          pan1: dir * reach,
          level: 0.7 * (0.45 + 0.7 * I),
        },
        rng,
      );
    } else if (kind === "orbit") {
      dur = rng.range(10, 22);
      let midi = 36 + mod(rng.pick(c.pcs) - 36, 12);
      if (midi < 40) midi += 12;
      orbit(
        ctx,
        near,
        {
          t,
          dur,
          midi,
          level: 0.14 * (0.5 + 0.7 * I),
          rate: rng.range(0.07, 0.24),
          width: 0.35 + 0.6 * s.motion,
        },
        rng,
      );
    } else {
      dur = rng.range(3.5, 8);
      const up = rng.chance(0.55);
      noiseSweep(
        ctx,
        near,
        {
          t,
          dur,
          from: up ? 200 : 4200,
          to: up ? 4200 : 200,
          level: 0.2 * (0.5 + 0.7 * I),
          pan0: -dir * reach,
          pan1: dir * reach,
        },
        rng,
      );
    }
    t += dur * 0.5 + rng.range(8, 20) / (0.4 + s.motion * 1.2);
  }
};

/* ---- whispers: breathy alien voices ---- */
const buildWhispers: LayerBuilder = (e) => {
  const { ctx, score } = e;
  const rng = e.rng("whispers");
  const bus = e.bus("whispers", { rev: 0.9, dly: 0.25 });
  let t = rng.range(7, 16);
  while (t < score.duration - 6) {
    const dur = rng.range(5, 10);
    const c = e.chordAt(t);
    let midi = 46 + mod(rng.pick(c.pcs) - 46, 12);
    if (midi > 58) midi -= 12;
    const from = rng.pick(VOWEL_NAMES);
    let to = rng.pick(VOWEL_NAMES);
    if (to === from)
      to = VOWEL_NAMES[(VOWEL_NAMES.indexOf(from) + 2) % VOWEL_NAMES.length];
    whisper(
      ctx,
      bus,
      {
        t,
        dur,
        midi,
        level: 0.45 * (0.6 + 0.6 * score.intensity(t)),
        from,
        to,
        pan0: rng.range(-0.9, 0.9),
        pan1: rng.range(-0.9, 0.9),
      },
      rng,
    );
    t += dur * 0.6 + rng.range(10, 26);
  }
};

/**
 * How often a vague spoken word (not a clear one) is played as the slowed, detuned DRONE
 * voice instead: 0 = never, 1 = always. 0.2 is about one in five.
 */
const DRONE_CHANCE = 0.2;

/* ---- voices: half-heard talking, sometimes clear with an echo, sometimes broken up ---- */
const buildVoices: LayerBuilder = (e) => {
  const { ctx, score } = e;
  const rng = e.rng("voices");
  // its own random stream, so adding the drone voice does not change anything else in a piece
  const droneRng = e.rng("voices-drone");
  // VAGUE voices: always wet, a long echo and a big reverb, and only a little of the voice dry
  const vague = e.bus("voices", { rev: 1, dly: 0.9, dry: 0.5 });
  // CLEAR voices: mostly dry, so the word can be understood, with the echo turned up so it
  // bounces from ear to ear behind it, and only a moderate reverb
  const clear = e.bus("voices", { rev: 0.4, dly: 1, dry: 1 });
  // the unclear moods: mostly plain whispers and murmurs (breath, echo and delay), a fair share
  // of slightly distorted whispers, and the large low voice now and then
  const vagueMoods: MurmurMood[] = ["whisper", "murmur", "crushed", "low"];
  const vagueWeights = [3.2, 2.6, 1.6, 1.3];
  const flip = (p: number) => (rng.chance(0.5) ? p : -p);
  let t = rng.range(3, 7);
  while (t < score.duration - 5) {
    // leave every build-up alone: its vacuum is for the clear voices of buildVacuumVoices
    const bu = score.buildups.find(
      (b) => t > b.start - 2 * score.beat && t < b.hit + 3,
    );
    if (bu) {
      t = bu.hit + 3 + rng.range(2, 6);
      continue;
    }
    const I = score.intensity(t);
    // sometimes a voice comes through CLEARLY, with an echo; the rest stay vague and distorted
    const isClear = rng.chance(e.s.voiceClarity);
    const bus = isClear ? clear : vague;
    // sometimes the voice says something: a real word, whispered
    if (e.words.length > 0 && rng.chance(e.s.voiceWordMix)) {
      const word = rng.pick(e.words);
      const picked = rng.weighted(vagueMoods, vagueWeights);
      // sometimes the word is slowed right down and detuned: a spoken drone
      const drone = !isClear && droneRng.chance(DRONE_CHANCE);
      const mood: SpeechMood = isClear ? "clear" : drone ? "drone" : picked;
      const wantRepeats = isClear
        ? rng.weighted([1, 2], [3, 1])
        : rng.weighted([2, 3, 4, 5], [3, 4, 3, 1]);
      // a drone is long, so it is not repeated as many times
      const repeats = drone ? Math.min(wantRepeats, 2) : wantRepeats;
      const level = (isClear ? 1.15 : 1.0) * (0.55 + 0.6 * I);
      const rate = isClear ? rng.range(0.93, 1) : rng.range(0.8, 1);
      const pan = flip(isClear ? rng.range(0.15, 0.6) : rng.range(0.2, 0.9));
      const gap = isClear ? rng.range(1.3, 2.8) : rng.range(0.8, 2.6);
      const reverse = !isClear && rng.chance(0.2);
      let at = t;
      for (let r = 0; r < repeats; r++) {
        // every repeat: quieter, darker, a little slower, as if it were going away
        const dur = speechVoice(
          ctx,
          bus,
          {
            t: at,
            buffer: reverse && r % 2 === 0 ? word.backward : word.forward,
            mood,
            rate: rate * (1 - (isClear ? 0.02 : 0.03) * r),
            level: level * Math.pow(isClear ? 0.6 : 0.72, r),
            pan0: pan,
            pan1: isClear
              ? -pan * rng.range(0.1, 0.5)
              : -pan * rng.range(0.2, 1),
            dark: isClear ? 0.1 * r : 0.2 + r / 5,
          },
          rng,
        );
        // vague only: the same word again, a breath later in the other ear
        if (!isClear && r === 0 && rng.chance(0.45) && !drone)
          speechVoice(
            ctx,
            bus,
            {
              t: at + rng.range(0.1, 0.35),
              buffer: word.forward,
              mood: "whisper",
              rate: rate * 0.97,
              level: level * 0.55,
              pan0: -pan,
              pan1: pan,
              dark: 0.25,
            },
            rng,
          );
        at += dur + gap * (1 + 0.3 * r);
      }
      t = at + rng.range(3, 9) * lerp(1.3, 0.7, I);
      continue;
    }
    const phrase = makeMurmurPhrase(rng);
    // clear nonsense is a plain breathy whisper: no voiced buzz, no crushing, no low growl
    const mood: MurmurMood = isClear
      ? "whisper"
      : rng.weighted(vagueMoods, vagueWeights);
    const repeats = isClear
      ? rng.weighted([1, 2], [3, 1])
      : rng.weighted([1, 2, 3, 4], [2, 4, 3, 2]);
    const hz = mood === "low" ? rng.range(70, 100) : rng.range(105, 170);
    const level = (isClear ? 1.05 : 0.95) * (0.55 + 0.6 * I);
    const gap = rng.range(0.6, 2.2) + phrase.dur * 0.2;
    const pan = flip(rng.range(0.2, 0.9));
    const reverse = !isClear && rng.chance(0.25);
    let at = t;
    for (let r = 0; r < repeats; r++) {
      // each repeat is softer, darker and a little more broken than the one before
      murmur(
        ctx,
        bus,
        {
          t: at,
          phrase,
          mood,
          hz: hz * (1 - 0.012 * r),
          level: level * Math.pow(isClear ? 0.6 : 0.7, r),
          pan0: pan,
          pan1: -pan * rng.range(0.2, 1),
          dark: isClear ? 0.05 * r : 0.15 + r / 4,
          reverse,
        },
        rng,
      );
      // vague only: a second voice on top of the first, same words, another breath, other ear
      if (!isClear && r === 0 && rng.chance(0.4))
        murmur(
          ctx,
          bus,
          {
            t: at + rng.range(0.08, 0.3),
            phrase,
            mood: "whisper",
            hz,
            level: level * 0.6,
            pan0: -pan,
            pan1: pan,
            dark: 0.2,
            reverse: false,
          },
          rng,
        );
      at += phrase.dur + gap * (1 + 0.25 * r);
    }
    t = at + rng.range(4, 12) * lerp(1.3, 0.7, I);
  }
};

/* ---- voices in the vacuum: clear, close and haunting, only in the silence of the build-up ---- */
/**
 * The vacuum at the end of the big build-up sucks the whole mix down into near silence. In that
 * silence a few voices come through CLEARLY: close, dry, with a slight reverb and a tiny
 * delay of their own, and nowhere else in the piece. They go straight to the output, the same
 * way the horror sound does, so the suck that empties the rest of the mix does not touch them.
 * They only play when the horror build-up is on and the Murmuring voices layer is on, and they
 * are part of the rendered buffer, so they are in the downloaded WAV.
 */
function buildVacuumVoices(e: Env): void {
  const { ctx, score, s } = e;
  if (score.buildups.length === 0) return;
  const rng = e.rng("vacuum-voices");
  const beat = score.beat;

  /* its own small chain: close and dry, a slight room, a tiny ping-pong delay */
  // (the top end used to be left open to 10 kHz: the whisper in the silence sounded like white
  // noise, so it is rolled off earlier. The level is close to what it was: with the hiss gone
  // it no longer needs to be turned down)
  const input = gainNode(ctx, 0.4 * taper(s.layers.voices));
  const tone = filterNode(ctx, "lowpass", lerp(6800, 4800, s.darkness), 0.5);
  input.connect(tone).connect(ctx.destination);

  const revIn = gainNode(ctx, 1);
  const room = ctx.createConvolver();
  room.buffer = roomImpulse(ctx, 1.5);
  revIn
    .connect(filterNode(ctx, "highpass", 260, 0.6))
    .connect(room)
    .connect(filterNode(ctx, "lowpass", 4200, 0.5))
    .connect(gainNode(ctx, 0.55))
    .connect(ctx.destination);
  // the slight reverb: only a little of the voice goes into the room
  tone.connect(gainNode(ctx, 0.3)).connect(revIn);

  const tiny = clamp(beat * 0.25, 0.09, 0.22);
  const dIn = gainNode(ctx, 0.34);
  const dL = ctx.createDelay(1);
  const dR = ctx.createDelay(1);
  dL.delayTime.value = tiny;
  dR.delayTime.value = tiny * 1.4;
  const fbHp = filterNode(ctx, "highpass", 240, 0.5);
  const fbL = filterNode(ctx, "lowpass", 3000, 0.5);
  const fbR = filterNode(ctx, "lowpass", 2800, 0.5);
  tone.connect(dIn).connect(fbHp).connect(dL);
  dL.connect(fbL).connect(gainNode(ctx, 0.4)).connect(dR);
  dR.connect(fbR).connect(gainNode(ctx, 0.4)).connect(dL);
  const echoOut = gainNode(ctx, 0.9);
  dL.connect(panNode(ctx, -0.55)).connect(echoOut);
  dR.connect(panNode(ctx, 0.55)).connect(echoOut);
  echoOut.connect(ctx.destination);
  echoOut.connect(gainNode(ctx, 0.3)).connect(revIn);

  /* the voices, planned inside the vacuum of every build-up */
  for (const b of score.buildups) {
    const vac0 = b.hit - b.vacuumBeats * beat;
    // the hit takes over: nothing is still being said when it lands
    const end = b.hit - 0.12;
    const real = b.kind === "arrival" ? 1 : 0.8;
    let t = vac0 + 0.3 * beat;
    const room0 = end - t;
    const count = room0 > 4.2 ? 3 : room0 > 2.4 ? 2 : 1;
    const used = new Set<number>();
    let side = rng.chance(0.5) ? 1 : -1;
    for (let k = 0; k < count; k++) {
      const rate = rng.range(0.92, 0.98);
      const left = end - t;
      // a voice that comes later is quieter, farther away and in the other ear
      const level = real * Math.pow(0.62, k);
      const dark = 0.12 * k;
      const pan0 = side * rng.range(0.2, 0.4);
      const pan1 = -pan0 * rng.range(0.1, 0.5);
      let dur = 0;
      let playRate = rate;
      if (e.words.length > 0) {
        // real words that still fit before the hit; if none does, the shortest one, a touch
        // faster, from the very start of the vacuum
        let pool = e.words
          .map((w, i) => ({ w, i }))
          .filter(
            ({ w, i }) => !used.has(i) && w.forward.duration / rate <= left,
          );
        if (pool.length === 0)
          pool = e.words
            .map((w, i) => ({ w, i }))
            .filter(({ w }) => w.forward.duration / rate <= left);
        if (pool.length === 0) {
          if (k > 0) break;
          const shortest = e.words
            .map((w, i) => ({ w, i }))
            .sort((a, b2) => a.w.forward.duration - b2.w.forward.duration)[0];
          pool = [shortest];
          t = vac0 + 0.05;
          playRate = 1.08;
        }
        const pick = rng.pick(pool);
        used.add(pick.i);
        dur = speechVoice(
          ctx,
          input,
          {
            t,
            buffer: pick.w.forward,
            mood: "clear",
            rate: playRate,
            level,
            pan0,
            pan1,
            dark,
          },
          rng,
        );
      } else {
        // no words (switched off, or they could not be made): a clean, breathy whisper
        let phrase = makeMurmurPhrase(rng);
        for (let tries = 0; tries < 8 && phrase.dur > left; tries++)
          phrase = makeMurmurPhrase(rng);
        if (phrase.dur > left) break;
        murmur(
          ctx,
          input,
          {
            t,
            phrase,
            mood: "whisper",
            hz: 120,
            level: level * 1.05,
            pan0,
            pan1,
            dark,
            reverse: false,
          },
          rng,
        );
        dur = phrase.dur;
      }
      side = -side;
      // a breath of silence for the tiny delay to ring into before the next voice
      t += dur + rng.range(0.3, 0.7) * beat;
      if (t >= end - 0.3) break;
    }
  }
}

/* ---- air: wind, rumble, hiss, crackle ---- */
const buildAir: LayerBuilder = (e) => {
  const { ctx, score, s } = e;
  const T = total(e);
  const rng = e.rng("air");
  const bus = e.bus("air", { rev: 0.25, dly: 0 });

  const walk = (n: number, lo: number, hi: number) => {
    const v = new Float32Array(n);
    let x = rng.next();
    for (let i = 0; i < n; i++) {
      x = clamp(x + (rng.next() - 0.5) * 0.35, 0, 1);
      v[i] = lerp(lo, hi, x);
    }
    return v;
  };
  const points = clamp(Math.floor(T / 0.8), 16, 512);

  // wind: two decorrelated noise sources, one in each ear
  for (const side of [-1, 1]) {
    const nz = noiseSource(ctx, "pink", 0, T, rng);
    const bp = filterNode(ctx, "bandpass", 900, 0.9);
    const freq = walk(points, 260, 2300);
    bp.frequency.setValueCurveAtTime(freq, 0, T);
    const g = gainNode(ctx, 0);
    const swell = walk(points, 0.25, 1);
    const curve = new Float32Array(points);
    for (let i = 0; i < points; i++)
      curve[i] = 0.1 * swell[i] * dyn(score.intensity((i / (points - 1)) * T));
    g.gain.setValueCurveAtTime(curve, 0, T);
    nz.connect(bp)
      .connect(g)
      .connect(panNode(ctx, side * 0.7))
      .connect(bus);
  }

  // rumble: brown noise, low-passed, like a big machine in the next room
  {
    const nz = noiseSource(ctx, "brown", 0, T, rng);
    const lp = filterNode(ctx, "lowpass", 110, 0.9);
    const g = gainNode(ctx, 0);
    sweepParam(g.gain, 0, T, (x) => 0.32 * dyn(score.intensity(x * T)), 512);
    nz.connect(lp).connect(g).connect(bus);
  }
  // tape hiss
  if (s.grit > 0.05) {
    const nz = noiseSource(ctx, "white", 0, T, rng);
    const hp = filterNode(ctx, "highpass", 6500, 0.7);
    nz.connect(hp)
      .connect(gainNode(ctx, 0.007 + 0.014 * s.grit))
      .connect(bus);
  }
  // crackle
  if (s.grit > 0.15) {
    const cs = ctx.createBufferSource();
    cs.buffer = crackleBuffer(ctx);
    cs.loop = true;
    cs.start(0, rng.range(0, 6));
    cs.stop(T);
    const hp = filterNode(ctx, "highpass", 1400, 0.7);
    cs.connect(hp)
      .connect(gainNode(ctx, 0.14 * s.grit))
      .connect(bus);
  }
  // keep a reference so the noise buffer cache is warm for the first use
  noiseBuffer(ctx, "white");
};

/* ---- guitarRiff: a repeating riff that starts soft, grows, explodes, then nothing ---- */
const buildGuitarRiff: LayerBuilder = (e) => {
  const { ctx, score, s } = e;
  const rng = e.rng("guitarRiff");
  const bus = e.bus("guitarRiff", { rev: 0.28, dly: 0.1 });
  const riff = makeRiff(score, rng);
  const slotDur = score.beat / 2;
  const tonic = 40 + mod(score.tonicPc - 40, 12);
  for (const ep of planGuitarEpisodes(score)) {
    // the same one-bar riff over and over; only its loudness, drive and weight change
    for (let b = 0; b < ep.bars; b++) {
      for (let i = 0; i < 8; i++) {
        const slot = riff[i];
        if (!slot.on) continue;
        const p = (b + i / 8) / ep.bars;
        guitarChug(ctx, bus, {
          t: ep.start + b * score.bar + i * slotDur,
          midi: slot.midi,
          dur: slotDur * (slot.accent ? 1.15 : 0.95),
          level: (0.05 + 0.95 * Math.pow(p, 1.7)) * rng.range(0.92, 1.08),
          drive: 0.3 + 0.7 * p,
          mute: lerp(0.9, 0.2, p) * (slot.accent ? 0.7 : 1),
          cutoff: lerp(900, 4200, p) * e.bright,
          octave: p > 0.5,
          fifth: p > 0.8 && slot.accent,
          pan: rng.range(-0.15, 0.15),
        });
      }
    }
    // a feedback squeal climbs an octave over the second half and is cut dead on the hit
    const swellT = ep.start + ep.bars * score.bar * 0.5;
    guitarScreech(
      ctx,
      bus,
      {
        t: swellT,
        dur: ep.hit - swellT,
        midi: pcInto(score.tonicPc + 7, 72),
        level: 0.5,
        glide: 12,
        swirl: 0.35 + 0.55 * s.motion,
        rate: 0.35,
        drive: 0.8,
        cut: true,
      },
      rng,
    );
    // the explosion: a huge power chord, held for a moment and then stopped dead
    guitarChug(ctx, bus, {
      t: ep.hit,
      midi: tonic,
      dur: 1.7,
      level: 1.25,
      drive: 1,
      mute: 0,
      cutoff: 5200 * e.bright,
      octave: true,
      fifth: true,
      choke: true,
      pan: -0.1,
    });
    guitarChug(ctx, bus, {
      t: ep.hit,
      midi: tonic + 12,
      dur: 1.7,
      level: 0.8,
      drive: 1,
      mute: 0,
      cutoff: 6000 * e.bright,
      fifth: true,
      choke: true,
      pan: 0.1,
    });
    // ...and then nothing: no other guitar part plays until ep.hushEnd
  }
};

/* ---- guitarScreech: distorted feedback screeches that swirl around you ---- */
const buildGuitarScreech: LayerBuilder = (e) => {
  const { ctx, score, s } = e;
  const rng = e.rng("guitarScreech");
  const bus = e.bus("guitarScreech", { rev: 0.5, dly: 0.3 });
  // with the riff on, its build-up and the silence after its explosion stay clear
  const eps = s.layers.guitarRiff >= 0.01 ? planGuitarEpisodes(score) : [];
  let t = rng.range(8, 20);
  while (t < score.duration - 6) {
    const I = score.intensity(t);
    const dur = rng.range(3.5, 7);
    if (
      I < 0.3 ||
      inGuitarEpisode(eps, t, 1) ||
      inGuitarEpisode(eps, t + dur, 0)
    ) {
      t += rng.range(4, 9);
      continue;
    }
    guitarScreech(
      ctx,
      bus,
      {
        t,
        dur,
        midi: pcInto(rng.pick(e.chordAt(t).pcs), 79),
        level: 0.5 * (0.5 + 0.7 * I),
        glide: rng.pick([-3, 2, 5, 7]),
        swirl: (0.45 + 0.5 * s.motion) * (0.6 + 0.4 * I),
        rate: rng.range(0.14, 0.45) * (0.7 + 0.6 * s.motion),
        drive: 0.5 + 0.5 * I,
      },
      rng,
    );
    // rare: a long, empty stretch between two screeches
    t += dur + rng.range(26, 55) * (1.3 - 0.6 * I);
  }
};

/* ---- guitarMelody: a slow, haunting lead that plays only in some places ---- */
const buildGuitarMelody: LayerBuilder = (e) => {
  const { ctx, score, s } = e;
  const rng = e.rng("guitarMelody");
  const bus = e.bus("guitarMelody", { rev: 0.75, dly: 0.45 });
  const eps = s.layers.guitarRiff >= 0.01 ? planGuitarEpisodes(score) : [];
  // With the theme playing, the guitar ANSWERS it (the soft falling notes in the gaps after
  // each phrase). With no theme in the mix, it plays the theme itself, as it always did.
  const source = s.layers.motif >= 0.01 ? score.counter : score.melody;
  // the notes, grouped by the chord they belong to
  const windows = new Map<number, typeof score.melody>();
  for (const n of source) {
    const k = e.chordAt(n.t).index;
    const list = windows.get(k);
    if (list) list.push(n);
    else windows.set(k, [n]);
  }
  let playedLast: boolean = false;
  for (const k of [...windows.keys()].sort((a, b) => a - b)) {
    const notes = windows.get(k)!;
    const I = score.intensity(notes[0].t);
    // only in some places: not in the whisper, not at the roar, and rarely twice running
    const play: boolean =
      I >= 0.12 && I <= 0.85 && rng.chance(playedLast ? 0.2 : 0.42);
    playedLast = play;
    if (!play) continue;
    for (const n of notes) {
      if (inGuitarEpisode(eps, n.t, 1)) continue;
      guitarLead(ctx, bus, {
        t: n.t,
        dur: clamp(n.dur * 1.25, 1.3, 6),
        midi: n.midi > 84 ? n.midi - 12 : n.midi,
        vel: clamp(n.vel * 0.9, 0.25, 1),
        drive: 0.25 + 0.5 * score.intensity(n.t),
        pan: rng.range(-0.3, 0.3),
      });
    }
  }
};

/* ---- guitarDrive: a distorted rhythm guitar that is really there (planned by lib/soundtrackGuitarDrive.ts) ---- */
const buildGuitarDrive: LayerBuilder = (e) => {
  const { ctx, score, s } = e;
  const rng = e.rng("guitarDrive");
  // tight and present: far less wash than the haunting melody, so the chords stay crisp
  const bus = e.bus("guitarDrive", { rev: 0.18, dly: 0.06 });
  // with the Riff build-up on, its build-up, explosion and the silence after it stay clear
  const eps = s.layers.guitarRiff >= 0.01 ? planGuitarEpisodes(score) : [];
  for (const h of planGuitarDrive(score, {
    seed: s.seed,
    style: s.guitarStyle,
  })) {
    if (inGuitarEpisode(eps, h.t, 1)) continue;
    if (h.kind === "screech") {
      guitarScreech(
        ctx,
        bus,
        {
          t: h.t,
          dur: h.dur,
          midi: h.midi,
          level: h.level,
          glide: h.glide,
          swirl: 0.4 + 0.5 * s.motion,
          rate: 0.3,
          drive: h.drive,
          cut: h.cut,
        },
        rng,
      );
      continue;
    }
    guitarChug(ctx, bus, {
      t: h.t,
      midi: h.midi,
      dur: h.dur,
      level: h.level,
      drive: h.drive,
      mute: h.mute,
      cutoff: h.cutoff * e.bright,
      octave: h.octave,
      fifth: h.fifth,
      choke: h.choke,
      pan: h.pan,
    });
  }
};

/* ---- bassline: a played, monophonic bass (planned by lib/soundtrackBassPlan.ts) ---- */

interface BassVoice {
  /** oscillators: wave, octave multiplier, detune in cents, level */
  osc: ReadonlyArray<readonly [OscillatorType, number, number, number]>;
  /** filter: resting cutoff, how far every note opens it, how fast it closes, resonance */
  f0: number;
  fAmt: number;
  fDecay: number;
  q: number;
  /** envelope: attack, sustain (0 = a pluck that dies away), decay time constant */
  atk: number;
  sus: number;
  dec: number;
  /** how hard it is pushed into the waveshaper */
  drive: number;
  /** level trim in dB, measured from solo renders so every tone sits at the same loudness */
  trim: number;
}
const BASS_VOICES: Record<BassTone, BassVoice> = {
  sub: {
    osc: [
      ["sine", 1, 0, 0.95],
      ["triangle", 1, 0, 0.18],
    ],
    f0: 420,
    fAmt: 0,
    fDecay: 0.1,
    q: 0.5,
    atk: 0.012,
    sus: 0.95,
    dec: 0.2,
    drive: 1.1,
    trim: -3,
  },
  analog: {
    osc: [
      ["sawtooth", 1, -7, 0.42],
      ["sawtooth", 1, 7, 0.38],
      ["sine", 0.5, 0, 0.55],
    ],
    f0: 150,
    fAmt: 950,
    fDecay: 0.16,
    q: 3.2,
    atk: 0.006,
    sus: 0.72,
    dec: 0.25,
    drive: 1.6,
    trim: 0,
  },
  grit: {
    osc: [
      ["sawtooth", 1, 0, 0.5],
      ["square", 1, 6, 0.28],
      ["sine", 0.5, 0, 0.5],
    ],
    f0: 210,
    fAmt: 1500,
    fDecay: 0.12,
    q: 2.2,
    atk: 0.005,
    sus: 0.8,
    dec: 0.2,
    drive: 4.5,
    trim: -2.5,
  },
  pluck: {
    osc: [
      ["triangle", 1, 0, 0.7],
      ["sawtooth", 1, 0, 0.28],
      ["sine", 0.5, 0, 0.4],
    ],
    f0: 130,
    fAmt: 1900,
    fDecay: 0.07,
    q: 1.4,
    atk: 0.003,
    sus: 0,
    dec: 0.13,
    drive: 1.4,
    trim: 5,
  },
  reese: {
    osc: [
      ["sawtooth", 1, -15, 0.46],
      ["sawtooth", 1, 15, 0.46],
      ["sine", 0.5, 0, 0.5],
    ],
    f0: 240,
    fAmt: 520,
    fDecay: 0.5,
    q: 1.3,
    atk: 0.01,
    sus: 0.9,
    dec: 0.4,
    drive: 2.4,
    trim: -2,
  },
};

const buildBassline: LayerBuilder = (e) => {
  const { ctx, score, s } = e;
  const T = total(e);
  const voice = BASS_VOICES[s.bassTone];
  const bus = e.bus("bassline", { rev: 0.02, dly: 0 });

  // the drum kicks (the AI beat's too): "kick lock" plays on them, every other style ducks
  // a little under them so the low end stays clean
  const plan = s.beat ? planBeat(score, s) : null;
  const kicks = plan
    ? plan.hits
        .filter((h) => h.voice === "kick" && h.vel >= 0.4)
        .map((h) => h.pos * plan.stepSec)
    : [];
  const notes = planBass(score, { seed: s.seed, style: s.bassStyle, kicks });
  if (notes.length === 0) return;

  // the signal path: oscillators, the filter that every note snaps open, the drive, the
  // amplitude envelope, the kick duck, a level that follows the arc, the bus
  const lvl = gainNode(ctx, 0);
  sweepParam(
    lvl.gain,
    0,
    T,
    (x) => 0.55 + 0.45 * Math.pow(score.intensity(x * T), 0.9),
    512,
  );
  lvl.connect(bus);
  const trim = gainNode(ctx, Math.pow(10, voice.trim / 20));
  trim.connect(lvl);
  const duck = gainNode(ctx, 1);
  duck.connect(trim);
  const amp = gainNode(ctx, 0);
  amp.connect(duck);
  const drive = shaperNode(
    ctx,
    tanhCurve(
      voice.drive + (s.bassTone === "grit" ? 2.5 * s.grit : 0.8 * s.grit),
    ),
  );
  drive.connect(amp);
  const filt = filterNode(ctx, "lowpass", voice.f0, voice.q);
  filt.connect(drive);
  const bright = e.bright;

  const first = midiToHz(notes[0].midi);
  const oscs = voice.osc.map(([type, mult, det, lv]) => {
    const o = oscNode(ctx, type, first * mult, det);
    o.connect(gainNode(ctx, lv)).connect(filt);
    o.start(0);
    return { o, mult };
  });

  for (const n of notes) {
    const hz = midiToHz(n.midi);
    for (const { o, mult } of oscs) {
      if (n.slide) o.frequency.setTargetAtTime(hz * mult, n.t, 0.03);
      else o.frequency.setValueAtTime(hz * mult, n.t);
    }
    const end = n.t + n.dur;
    const peak = n.vel * 0.9;
    // the amplitude: approach the peak (no clicks, whatever the note before left behind)
    amp.gain.setTargetAtTime(peak, n.t, voice.atk / 2.5);
    if (n.t + 0.015 < end)
      amp.gain.setTargetAtTime(
        peak * voice.sus,
        n.t + voice.atk * 2,
        voice.dec,
      );
    amp.gain.setTargetAtTime(0, end, 0.035);
    // the filter: snaps open on the note and closes again
    filt.frequency.setTargetAtTime(
      voice.f0 + voice.fAmt * bright * (0.4 + 0.6 * n.vel),
      n.t,
      0.004,
    );
    if (n.t + 0.015 < end)
      filt.frequency.setTargetAtTime(voice.f0, n.t + 0.012, voice.fDecay);
  }

  if (plan && s.bassStyle !== "kicklock") {
    for (const k of kicks) {
      duck.gain.setTargetAtTime(0.55, k, 0.004);
      duck.gain.setTargetAtTime(1, k + 0.025, 0.07);
    }
  }
};

const BUILDERS: Record<LayerId, LayerBuilder> = {
  pads: buildPads,
  drone: buildDrone,
  subs: buildSubs,
  bassline: buildBassline,
  pulse: buildPulse,
  motif: buildMotif,
  bells: buildBells,
  choir: buildChoir,
  ether: buildEther,
  shimmer: buildShimmer,
  tides: buildTides,
  braams: buildBraams,
  impacts: buildImpacts,
  risers: buildRisers,
  scrapes: buildScrapes,
  machinery: buildMachinery,
  movers: buildMovers,
  whispers: buildWhispers,
  voices: buildVoices,
  guitarScreech: buildGuitarScreech,
  guitarMelody: buildGuitarMelody,
  guitarRiff: buildGuitarRiff,
  guitarDrive: buildGuitarDrive,
  air: buildAir,
};

/** Build the whole graph on `ctx`. `solo` renders one layer on its own (for testing / stems). */
export function buildGraph(
  ctx: Ctx,
  s: SoundtrackSettings,
  score: Score,
  solo?: LayerId,
  clips: SpeechClip[] = [],
): void {
  const m = buildMaster(ctx, s, score);
  // the whispered words become audio buffers on this context, and each one also gets a
  // reversed twin for the phrases that swell in backwards
  const words = clips.map((c) => {
    const forward = ctx.createBuffer(1, c.samples.length, c.sampleRate);
    forward.copyToChannel(c.samples as Float32Array<ArrayBuffer>, 0);
    const backward = ctx.createBuffer(1, c.samples.length, c.sampleRate);
    backward.copyToChannel(
      Float32Array.from(c.samples).reverse() as Float32Array<ArrayBuffer>,
      0,
    );
    return { forward, backward };
  });
  const env: Env = {
    ctx,
    s,
    score,
    m,
    rng: (name) => makeRng(`${s.seed}:${name}`),
    bus: (id, o) => {
      const inp = gainNode(ctx, taper(s.layers[id]) * cal(id));
      const dry = o.dry ?? 1;
      if (dry > 0) inp.connect(gainNode(ctx, dry)).connect(m.mixIn);
      if (o.rev > 0)
        inp.connect(gainNode(ctx, o.rev * m.sendScale)).connect(m.revIn);
      if (o.dly > 0) inp.connect(gainNode(ctx, o.dly)).connect(m.dlyIn);
      if (o.shim && m.shimIn)
        inp
          .connect(gainNode(ctx, o.shim * (0.4 + 0.6 * m.sendScale)))
          .connect(m.shimIn);
      return inp;
    },
    chordAt: (t) =>
      score.chords[
        clamp(Math.floor(t / score.chords[0].dur), 0, score.chords.length - 1)
      ],
    bright: lerp(1.2, 0.55, s.darkness),
    words,
  };
  for (const id of Object.keys(BUILDERS) as LayerId[]) {
    if (solo ? id !== solo : s.layers[id] < 0.01) continue;
    BUILDERS[id](env);
  }
  // the optional play-along drum beat: with it off, nothing is added to the graph
  if (s.beat && !solo) buildBeat(ctx, s, score, m);
  // the optional horror build-ups: with horror at 0 there are none, and nothing is added
  if (s.horror > 0.01 && !solo) buildHorror(ctx, s, score, m);
  // the clear, haunting voices in the vacuum of the build-up (they need the voices layer)
  if (
    s.horror > 0.01 &&
    s.layers.voices >= 0.01 &&
    (!solo || solo === "voices")
  )
    buildVacuumVoices(env);
}

/* ------------------------------------------------------------------------- */
/*                                  rendering                                */
/* ------------------------------------------------------------------------- */

const nextFrame = () => new Promise<void>((r) => setTimeout(r, 30));

/** Scale the buffer so its peak sits at -1 dBFS, and clean up any NaN. Returns the gain. */
export function normalizeBuffer(
  buffer: AudioBuffer,
  targetPeak = 0.891,
): number {
  let peak = 0;
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const d = buffer.getChannelData(ch);
    for (let i = 0; i < d.length; i++) {
      const v = d[i];
      if (!Number.isFinite(v)) d[i] = 0;
      else if (Math.abs(v) > peak) peak = Math.abs(v);
    }
  }
  if (peak < 1e-6) return 1;
  const g = clamp(targetPeak / peak, 0.05, 60);
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const d = buffer.getChannelData(ch);
    for (let i = 0; i < d.length; i++) d[i] *= g;
  }
  return g;
}

export async function renderSoundtrack(
  settings: SoundtrackSettings,
  onProgress?: RenderProgress,
  solo?: LayerId,
): Promise<RenderResult> {
  const started = Date.now();
  onProgress?.(0.02, "Composing");
  const score = buildScore(settings);
  const sr = settings.sampleRate;
  const length = Math.ceil((score.duration + TAIL_SECONDS) * sr);
  const ctx = new OfflineAudioContext(2, length, sr);

  // the words of the voices layer are whispered by eSpeak first (only when they are wanted)
  let clips: SpeechClip[] = [];
  if (
    settings.layers.voices >= 0.01 &&
    settings.voiceWordMix >= 0.01 &&
    (!solo || solo === "voices")
  ) {
    try {
      onProgress?.(0.03, "Finding the words");
      clips = await loadSpeechClips(
        parseVoiceWords(settings.voiceWords),
        (done, n) =>
          onProgress?.(0.03 + 0.03 * (done / n), "Finding the words"),
      );
    } catch (err) {
      // no words: the layer falls back to its murmurs, and the render goes on
      console.warn("Could not make the whispered words:", err);
    }
  }

  await nextFrame(); // let the UI paint before the heavy synchronous part
  onProgress?.(0.06, "Building the sound");
  buildGraph(ctx, settings, score, solo, clips);

  await nextFrame();
  onProgress?.(0.12, "Rendering");
  try {
    const steps = 24;
    const quantum = 128;
    for (let i = 1; i < steps; i++) {
      const frame = Math.floor((length * i) / steps / quantum) * quantum;
      if (frame <= 0 || frame >= length) continue;
      ctx
        .suspend(frame / sr)
        .then(() => {
          onProgress?.(0.12 + 0.8 * (i / steps), "Rendering");
          return ctx.resume();
        })
        .catch(() => undefined);
    }
  } catch {
    /* progress reporting is optional: some browsers cannot suspend an offline context */
  }
  const buffer = await ctx.startRendering();
  onProgress?.(0.94, "Mastering");
  await nextFrame();
  const normalizeGain = normalizeBuffer(buffer);
  onProgress?.(1, "Done");
  return {
    buffer,
    score,
    renderSeconds: (Date.now() - started) / 1000,
    normalizeGain,
  };
}
