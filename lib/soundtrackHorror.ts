// lib/soundtrackHorror.ts
// The SOUND of the horror build-ups. What happens and when is decided in
// soundtrackBuildups.ts (a count of beats that halves while the pulse doubles); this file
// only turns each planned stage into sound.
//
// Per build-up, counted back from the hit, every stage adds one thing, always in this order:
//
//   stage 0   a slow heartbeat (lub-dub) and the long INHALE: noise sucked downwards, with
//             a sub tone climbing under it
//   stage 1   a dissonant cluster of neighbouring notes of the mode, swelling; a click on
//             every half beat
//   stage 2   the cluster is chopped to the pulse (4 per beat); a 3-against-4 ladder of
//             pings climbs the scale
//   stage 3   a 5-against-4 ladder joins; metal screams sweep up; a drum roll starts
//   stage 4+  a 7-against-4 ladder; the pulse is now 8, then 16 times per beat
//   vacuum    the WHOLE rest of the mix is sucked down into near silence; only the inhale
//             and a faint ringing remain
//   the hit   everything returns at once: a sub drop and a bloom of noise
//
// Every pulse sits on a subdivision of the beat, so it is chaos with a rule, not noise.
//
// There is only ONE build-up in a piece, followed by a long vacuum. The rest of the horror is
// a sparse soundscape (see `scape` at the bottom): groans, breaths, a far heartbeat, creaks and
// dissonant swells that come and go through the whole piece and keep clear of the build-up.
//
// Two more modes build on the same layers (see soundtrackBuildups.ts for the structure):
//   abyss      one long inhale PER WAVE, a gasp between waves (the mix dips and comes back a
//              little lower each time), a descending Shepard glissando (the pull of a gravity
//              well that never lets go), a sub that is gated faster at every stage, a slow
//              thump through each beat of a long vacuum and a longer bloom on the hit;
//   maelstrom  a new prime rhythm (2, 3, 5, 7, 11, 13 against the beat) at every Fibonacci
//              stage; all the lanes are counted from the stage start, so they all realign on
//              the beat and on the hit.
// The sound goes straight to the output with its own tone and clip, so the vacuum that it
// causes in the rest of the mix does not touch it. Its reverb and echo go through the main
// mix, so they are sucked out too, which is part of what makes the silence feel empty.
import {
  clamp,
  dbToGain,
  lerp,
  makeRng,
  midiToHz,
  type Rng,
} from "@/lib/soundtrackMath";
import { degreeToMidi, type Score } from "@/lib/soundtrackScore";
import type { Buildup, BuildupStage } from "@/lib/soundtrackBuildups";
import type { SoundtrackSettings } from "@/lib/soundtrackTypes";
import {
  bell,
  filterNode,
  gainNode,
  noiseSource,
  noiseSweep,
  oscNode,
  panNode,
  percussiveEnv,
  shaperNode,
  shepard,
  stopAt,
  subDrop,
  subSuck,
  sweepParam,
  taiko,
  tanhCurve,
  ping,
  type Ctx,
} from "@/lib/soundtrackSynth";

/** Calibration of the whole horror layer against the music, in dB. */
export const HORROR_CAL_DB = -12;

export interface HorrorSends {
  revIn: GainNode;
  dlyIn: GainNode;
  sendScale: number;
  /** A gain on the whole master: the vacuum pulls it down and lets it go on the hit. */
  suck: GainNode;
}

const sstep = (x: number) => {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
};

/* ------------------------------------------------------------------------- */
/*                                    voices                                 */
/* ------------------------------------------------------------------------- */

/** A low heartbeat thump. */
function heart(ctx: Ctx, out: AudioNode, t: number, vel: number): void {
  const amp = gainNode(ctx, 0);
  percussiveEnv(amp.gain, t, vel, 0.3, 0.004);
  const o = oscNode(ctx, "sine", 84);
  o.frequency.setValueAtTime(84, t);
  o.frequency.exponentialRampToValueAtTime(40, t + 0.13);
  o.connect(amp).connect(out);
  o.start(t);
  o.stop(t + 0.34);
}

/** A dry relay click: a few milliseconds of band-passed noise. */
function relay(
  ctx: Ctx,
  out: AudioNode,
  o: { t: number; hz: number; vel: number; pan: number },
  rng: Rng,
): void {
  const nz = noiseSource(ctx, "white", o.t, 0.04, rng);
  const bp = filterNode(ctx, "bandpass", o.hz, 3.5);
  const g = gainNode(ctx, 0);
  percussiveEnv(g.gain, o.t, o.vel, 0.018, 0.0006);
  nz.connect(bp).connect(g).connect(panNode(ctx, o.pan)).connect(out);
}

/**
 * The long inhale: noise sucked DOWNWARDS (a band that falls from the highs to the
 * lows) that gets louder all the way, in stereo, closing in from both sides.
 */
function inhale(
  ctx: Ctx,
  out: AudioNode,
  o: { t: number; dur: number; level: number },
  rng: Rng,
): void {
  for (const side of [-1, 1]) {
    const nz = noiseSource(ctx, "white", o.t, o.dur + 0.1, rng);
    const bp = filterNode(ctx, "bandpass", 7500, 2.2);
    bp.frequency.setValueAtTime(7500, o.t);
    bp.frequency.exponentialRampToValueAtTime(260, o.t + o.dur);
    const g = gainNode(ctx, 0);
    sweepParam(
      g.gain,
      o.t,
      o.dur,
      (x) => o.level * Math.pow(x, 2.4) * sstep((1 - x) / 0.012),
      160,
    );
    const pan = panNode(ctx, side * 0.9);
    pan.pan.setValueAtTime(side * 0.9, o.t);
    pan.pan.linearRampToValueAtTime(side * 0.1, o.t + o.dur);
    nz.connect(bp).connect(g).connect(pan).connect(out);
  }
}

/**
 * A cluster of neighbouring notes of the mode (seconds and thirds side by side), slowly
 * opening its filter. Either a held swell, or chopped to the pulse of the stage.
 */
function cluster(
  ctx: Ctx,
  out: AudioNode,
  o: {
    t0: number;
    t1: number;
    midis: number[];
    level: number;
    beat: number;
    subdiv: number;
    gate: boolean;
  },
  rng: Rng,
): void {
  const dur = o.t1 - o.t0;
  if (dur < 0.05) return;
  const lp = filterNode(ctx, "lowpass", 450, 0.9);
  lp.frequency.setValueAtTime(450, o.t0);
  lp.frequency.exponentialRampToValueAtTime(2600, o.t1);
  const sum = gainNode(ctx, 0);
  lp.connect(sum).connect(out);
  const nodes: AudioScheduledSourceNode[] = [];
  for (const m of o.midis) {
    const os = oscNode(ctx, "sawtooth", midiToHz(m), rng.range(-14, 14));
    os.connect(gainNode(ctx, 0.5 / o.midis.length)).connect(lp);
    os.start(o.t0);
    nodes.push(os);
  }
  stopAt(nodes, o.t1 + 0.05);
  sum.gain.setValueAtTime(0, o.t0);
  if (!o.gate) {
    sum.gain.linearRampToValueAtTime(
      o.level * 0.6,
      o.t0 + Math.min(0.6, dur * 0.3),
    );
    sum.gain.linearRampToValueAtTime(o.level, o.t1 - 0.02);
  } else {
    const per = o.beat / o.subdiv;
    const n = Math.max(1, Math.floor(dur / per));
    for (let k = 0; k < n; k++) {
      const v = o.level * (0.3 + 0.7 * (k / n));
      const tk = o.t0 + k * per;
      sum.gain.setValueAtTime(v, tk);
      sum.gain.setValueAtTime(v * 0.1, tk + per * 0.55);
    }
  }
  sum.gain.linearRampToValueAtTime(0, o.t1);
}

/** The bloom of noise that opens up on the hit and falls away into the dark. */
function bloom(
  ctx: Ctx,
  out: AudioNode,
  o: { t: number; vel: number; dur: number },
  rng: Rng,
): void {
  const nz = noiseSource(ctx, "white", o.t, o.dur + 0.1, rng);
  const lp = filterNode(ctx, "lowpass", 6000, 0.7);
  lp.frequency.setValueAtTime(6000, o.t);
  lp.frequency.exponentialRampToValueAtTime(250, o.t + o.dur);
  const g = gainNode(ctx, 0);
  percussiveEnv(g.gain, o.t, o.vel, o.dur * 0.9, 0.01);
  nz.connect(lp).connect(g).connect(out);
}

/**
 * A descending Shepard glissando: seven triangle waves an octave apart all gliding DOWN
 * one octave under a bell-shaped window. It never gets anywhere, and it never lets go:
 * the pull of a gravity well.
 */
function descent(
  ctx: Ctx,
  out: AudioNode,
  o: { t: number; dur: number; f0: number; level: number },
): void {
  if (o.dur < 0.5) return;
  const nodes: AudioScheduledSourceNode[] = [];
  const N = 7;
  const master = gainNode(ctx, 0);
  sweepParam(
    master.gain,
    o.t,
    o.dur,
    (x) => o.level * Math.pow(x, 1.6) * sstep((1 - x) / 0.02),
    96,
  );
  master.connect(out);
  const lp = filterNode(ctx, "lowpass", 1800, 0.6);
  lp.connect(master);
  for (let k = 0; k < N; k++) {
    const os = oscNode(ctx, "triangle", o.f0 * 2 ** (k + 1));
    // octave k+1 glides down to octave k over the whole build-up, so the set repeats forever
    sweepParam(os.frequency, o.t, o.dur, (x) => o.f0 * 2 ** (k + 1 - x), 64);
    const win = gainNode(ctx, 0);
    // bell window over the pitch position: loud in the middle octaves, silent at the ends
    sweepParam(
      win.gain,
      o.t,
      o.dur,
      (x) => Math.pow(Math.sin((Math.PI * (k + 1 - x)) / (N + 1)), 2) * 0.6,
      64,
    );
    os.connect(win).connect(lp);
    os.start(o.t);
    nodes.push(os);
  }
  stopAt(nodes, o.t + o.dur + 0.05);
}

/** A sub tone gated at the pulse of the stage: it chops faster at every step. */
function gatedSub(
  ctx: Ctx,
  out: AudioNode,
  o: {
    t0: number;
    t1: number;
    hz: number;
    level: number;
    beat: number;
    subdiv: number;
  },
): void {
  const per = o.beat / o.subdiv;
  const n = Math.floor((o.t1 - o.t0) / per);
  if (n < 1) return;
  const g = gainNode(ctx, 0);
  const os = oscNode(ctx, "sine", o.hz);
  os.connect(g).connect(out);
  g.gain.setValueAtTime(0, o.t0);
  for (let k = 0; k < n; k++) {
    const tk = o.t0 + k * per;
    const v = o.level * (0.45 + 0.55 * (k / n));
    g.gain.setValueAtTime(0.0001, tk);
    g.gain.linearRampToValueAtTime(v, tk + Math.min(0.008, per * 0.2));
    g.gain.linearRampToValueAtTime(0.0001, tk + per * 0.85);
  }
  os.start(o.t0);
  os.stop(o.t1 + 0.02);
}

/* ------------------------------------------------------------------------- */
/*                                one build-up                               */
/* ------------------------------------------------------------------------- */

interface Ctxs {
  ctx: Ctx;
  s: SoundtrackSettings;
  score: Score;
  out: AudioNode;
  m: HorrorSends;
  rng: Rng;
}

/** The ladder of ratios that enters at each stage: 3, then 5, then 7 against the beat. */
const RATIOS = [3, 5, 7];
/** The maelstrom: primes, one per stage, from the very first layer. */
const PRIMES = [2, 3, 5, 7, 11, 13];
const LANE_PAN = [-0.6, 0.6, 0, -0.3, 0.3, 0.8];
const LANE_DEGREE = [2, 4, 6, 1, 3, 5];

function playStage(
  c: Ctxs,
  b: Buildup,
  st: BuildupStage,
  ramp: number,
  real: number,
): void {
  const { ctx, s, score, out, rng } = c;
  const beat = score.beat;
  const h = s.horror;
  // the layer, not the position: in the abyss every wave starts with more layers than the last
  const i = st.layer;
  const note = (deg: number) => degreeToMidi(deg, score.tonicPc, score.scale);

  /* the pulse: a heartbeat to begin with, then clicks that rise in pitch by stage */
  const pulses = st.beats * st.subdiv;
  for (let k = 0; k < pulses; k++) {
    const t = st.t0 + (k * beat) / st.subdiv;
    const pan = k % 2 ? 0.3 : -0.3;
    const onBeat = k % st.subdiv === 0;
    if (i === 0) {
      heart(ctx, out, t, 0.9 * ramp * real);
      heart(ctx, out, t + 0.3 * beat, 0.5 * ramp * real);
    } else {
      if (onBeat) heart(ctx, out, t, 0.7 * ramp * real);
      relay(
        ctx,
        out,
        {
          t,
          hz: 900 * Math.pow(1.26, i),
          vel: (onBeat ? 0.5 : 0.35) * ramp * real,
          pan,
        },
        rng,
      );
    }
  }

  /* the cluster: neighbouring notes of the mode, held first, chopped to the pulse later */
  if (h >= 0.25 && i >= 1) {
    const degs = [0, 1, 2, -1, 3].slice(0, 3 + Math.min(2, i - 1));
    cluster(
      ctx,
      out,
      {
        t0: st.t0,
        t1: st.t1,
        midis: degs.map((d) => note(d) + 12),
        level: 0.3 * ramp * real,
        beat,
        subdiv: st.subdiv,
        gate: i >= 2,
      },
      rng,
    );
  }

  /* ladders of pings, 3 against 4, then 5, then 7: each climbs the scale beat by beat */
  const maelstrom = b.mode === "maelstrom";
  if (h >= 0.45 && i >= (maelstrom ? 1 : 2)) {
    const ratios = maelstrom ? PRIMES : RATIOS;
    const lanes = Math.min(ratios.length, maelstrom ? i : i - 1);
    for (let lane = 0; lane < lanes; lane++) {
      const r = ratios[lane];
      // never so fast that the pings blur into a buzz
      if (beat / r < 0.045) continue;
      const n = Math.floor(st.beats * r);
      for (let k = 0; k < n; k++) {
        const t = st.t0 + (k * beat) / r;
        const deg = LANE_DEGREE[lane] + (Math.floor(k / r) % 10);
        ping(ctx, out, {
          t,
          hz: midiToHz(note(deg) + 24),
          level: 0.035 * ramp * real * (0.6 + 0.4 * (k / n)),
          pan: LANE_PAN[lane],
        });
      }
    }
  }

  /* a drum roll and metal screams as it gets close */
  // (only in the last short stages, never faster than eighths, and softer than it was)
  if (h >= 0.35 && i >= 3 && st.beats <= 4) {
    const per = beat / Math.min(st.subdiv, 2);
    const n = Math.floor((st.beats * beat) / per);
    for (let k = 0; k < n; k++)
      taiko(
        ctx,
        out,
        st.t0 + k * per,
        (0.2 + 0.4 * (k / n)) * ramp * real,
        rng,
        0.9,
      );
  }
  if (h >= 0.6 && i >= 3) {
    const dur = Math.min(3, Math.max(0.6, st.beats * beat));
    noiseSweep(
      ctx,
      out,
      {
        t: st.t0,
        dur,
        from: 600 + 150 * i,
        to: 2600 + 300 * i,
        level: 0.22 * ramp * real,
        pan0: rng.range(-0.8, 0.8),
        pan1: rng.range(-0.8, 0.8),
      },
      rng,
    );
  }
}

function playBuildup(c: Ctxs, b: Buildup): void {
  const { ctx, s, score, out, m, rng } = c;
  const beat = score.beat;
  const T = b.hit - b.start;
  const vac0 = b.hit - b.vacuumBeats * beat;
  const real = b.kind === "arrival" ? 1 : 0.75;

  /* THE SUCK: the rest of the mix is pulled down, slowly and then fast, and let go on the hit */
  const abyss = b.mode === "abyss";
  const mid = Math.max(0.05, 1 - (abyss ? 0.45 : 0.3) * b.depth);
  // squared, so a high horror pulls the floor down far faster than the slider rises
  const low = Math.max(0.01, (1 - b.depth) * (1 - b.depth));
  const tA = b.start + (abyss ? 0.25 : 0.5) * T;
  m.suck.gain.setValueAtTime(1, tA);
  // the gasps of the abyss: the mix is pulled lower before each, dips hard, and comes back
  // almost to where it was, so every wave leaves it a little more hollow than the last
  const gasps = b.gasps.filter((g) => g > tA + beat);
  gasps.forEach((tg, k) => {
    const floor = 1 - (1 - mid) * ((k + 1) / (gasps.length + 1));
    m.suck.gain.exponentialRampToValueAtTime(Math.max(0.05, floor), tg);
    m.suck.gain.exponentialRampToValueAtTime(
      Math.max(0.03, floor * 0.4),
      tg + 0.5 * beat,
    );
    m.suck.gain.exponentialRampToValueAtTime(Math.max(0.05, floor), tg + beat);
  });
  m.suck.gain.exponentialRampToValueAtTime(mid, vac0);
  m.suck.gain.exponentialRampToValueAtTime(low, b.hit - 0.04);
  m.suck.gain.setValueAtTime(low, b.hit - 0.002);
  m.suck.gain.linearRampToValueAtTime(1, b.hit + 0.012);

  /*
   * The long inhale and the climbing sub under it. They get louder all the way up and are
   * at their very loudest just as the vacuum begins, and then they are gone: the silence
   * has to be empty, or it is not a vacuum.
   */
  if (abyss) {
    // one inhale and one climbing sub PER WAVE, each louder than the last, each cut off at
    // the gasp (or at the vacuum for the last one) so the next has room to start again
    const waveCount = b.stages[b.stages.length - 1].wave + 1;
    for (let w = 0; w < waveCount; w++) {
      const first = b.stages.find((x) => x.wave === w);
      if (!first) continue;
      const ws = first.t0;
      const we = gasps.find((g) => g > ws) ?? vac0;
      const dur = we - ws;
      const lvl = (0.4 + 0.3 * (w / Math.max(1, waveCount - 1))) * real;
      inhale(
        ctx,
        out,
        { t: ws + 0.05 * dur, dur: dur * 0.95, level: lvl },
        rng,
      );
      subSuck(ctx, out, { t: ws, dur, level: lvl * 0.9 });
    }
    // the gravity well: it starts early and pulls all the way to the vacuum
    descent(ctx, out, {
      t: b.start + 0.12 * T,
      dur: vac0 - (b.start + 0.12 * T),
      f0: 55 * Math.pow(2, ((score.tonicPc - 9 + 12) % 12) / 12),
      level: 0.1 * real,
    });
  } else {
    inhale(
      ctx,
      out,
      {
        t: b.start + 0.12 * T,
        dur: vac0 - (b.start + 0.12 * T),
        level: 0.55 * real,
      },
      rng,
    );
    subSuck(ctx, out, {
      t: b.start + 0.1 * T,
      dur: vac0 - (b.start + 0.1 * T),
      level: 0.5 * real,
    });
  }
  // a Shepard glissando that never seems to arrive, for the long ones
  if (!abyss && s.horror >= 0.4 && T >= 10)
    shepard(
      ctx,
      out,
      {
        t: b.start + 0.2 * T,
        dur: Math.min(30, vac0 - (b.start + 0.2 * T)),
        f0: 55 * Math.pow(2, ((score.tonicPc - 9 + 12) % 12) / 12),
        level: 0.07 * real,
        pan: 0,
      },
      rng,
    );

  /* the stages, each louder than the last */
  for (const st of b.stages) {
    const ramp = lerp(0.35, 1, (st.t0 - b.start) / T);
    playStage(c, b, st, ramp, real);
    // the gated sub chops faster at every step (abyss and maelstrom)
    if (b.mode !== "halving" && st.layer >= 1)
      gatedSub(ctx, out, {
        t0: st.t0,
        t1: st.t1,
        hz: midiToHz(24 + ((score.tonicPc + 12) % 12)) * 2,
        level: 0.3 * ramp * real,
        beat,
        subdiv: st.subdiv,
      });
  }

  /* the vacuum: one last slow thump, then only a thin ringing that grows in the silence */
  if (b.vacuumBeats >= 1) {
    heart(ctx, out, vac0, 0.5 * real);
    // the long vacuum keeps one slow, fading thump on every beat of it, and nothing else
    for (let k = 1; k < b.vacuumBeats; k++)
      heart(ctx, out, vac0 + k * beat, 0.4 * real * (1 - k / b.vacuumBeats));
    const ring = oscNode(ctx, "sine", 4400);
    const rg = gainNode(ctx, 0);
    rg.gain.setValueAtTime(0, vac0);
    rg.gain.linearRampToValueAtTime(0.03 * real, b.hit - 0.03);
    rg.gain.setValueAtTime(0, b.hit);
    ring.connect(rg).connect(out);
    ring.start(vac0);
    ring.stop(b.hit + 0.02);
  }

  /* the hit */
  if (b.kind === "arrival") {
    subDrop(ctx, out, b.hit, 0.9 * clamp(b.strength, 0.5, 1));
    bloom(
      ctx,
      out,
      { t: b.hit, vel: 0.5 * b.strength, dur: abyss ? 5.4 : 3.6 },
      rng,
    );
    // the abyss lets go with a second, lower drop under the first
    if (abyss)
      subDrop(ctx, out, b.hit + 0.18, 0.55 * clamp(b.strength, 0.5, 1));
  } else {
    // a false alarm: only a sting, and then the dread of nothing following
    subDrop(ctx, out, b.hit, 0.4);
    heart(ctx, out, b.hit, 0.5);
    bloom(ctx, out, { t: b.hit, vel: 0.14, dur: 1.6 }, rng);
  }
}

/* ------------------------------------------------------------------------- */
/*                                 the soundscape                            */
/* ------------------------------------------------------------------------- */

/** A groan: two detuned saws sinking a little, through a low-pass that opens and closes. */
function groan(
  ctx: Ctx,
  out: AudioNode,
  o: { t: number; dur: number; hz: number; level: number; pan: number },
): void {
  const lp = filterNode(ctx, "lowpass", 220, 2.5);
  lp.frequency.setValueAtTime(220, o.t);
  lp.frequency.exponentialRampToValueAtTime(700, o.t + o.dur * 0.5);
  lp.frequency.exponentialRampToValueAtTime(180, o.t + o.dur);
  const g = gainNode(ctx, 0);
  sweepParam(g.gain, o.t, o.dur, (x) => o.level * bell(x), 64);
  lp.connect(g).connect(panNode(ctx, o.pan)).connect(out);
  const nodes: AudioScheduledSourceNode[] = [];
  for (const d of [-9, 9]) {
    const os = oscNode(ctx, "sawtooth", o.hz, d);
    os.frequency.setValueAtTime(o.hz, o.t);
    os.frequency.exponentialRampToValueAtTime(o.hz * 0.89, o.t + o.dur);
    os.connect(lp);
    os.start(o.t);
    nodes.push(os);
  }
  stopAt(nodes, o.t + o.dur + 0.05);
}

/**
 * The horror soundscape: sparse, slow things in the dark through the WHOLE piece (groans, a
 * breath, a far heartbeat, a creak, a dissonant swell). This is where the horror lives; the
 * one build-up is only its peak. Every event keeps clear of the build-up and its vacuum.
 */
function scape(c: Ctxs): void {
  const { ctx, s, score, out, rng } = c;
  const h = s.horror;
  const beat = score.beat;
  const note = (deg: number) => degreeToMidi(deg, score.tonicPc, score.scale);
  const blocked = (t: number, dur: number) =>
    score.buildups.some((b) => t + dur > b.start - 2 * beat && t < b.hit + 6);
  const kinds = ["groan", "breath", "heart", "creak", "swell"] as const;
  let t = rng.range(6, 12);
  while (t < score.duration - 6) {
    const I = score.intensity(t);
    const sc = (0.5 + 0.5 * I) * (0.4 + 0.6 * h);
    const kind = rng.weighted(kinds, [3, 3, 2, 2, 2]);
    let dur = 4;
    if (kind === "groan") dur = rng.range(6, 11);
    else if (kind === "breath") dur = rng.range(2.5, 4);
    else if (kind === "heart") dur = rng.range(5, 9);
    else if (kind === "creak") dur = rng.range(2, 4);
    else dur = rng.range(7, 12);
    if (blocked(t, dur)) {
      t += 4;
      continue;
    }
    if (kind === "groan") {
      groan(ctx, out, {
        t,
        dur,
        hz: midiToHz(note(rng.pick([0, 0, 1, 3, 4])) - 12),
        level: 0.16 * sc,
        pan: rng.range(-0.7, 0.7),
      });
    } else if (kind === "breath") {
      // in, and then out
      inhale(ctx, out, { t, dur, level: 0.3 * sc }, rng);
      bloom(ctx, out, { t: t + dur, vel: 0.1 * sc, dur: 2.2 }, rng);
      dur += 2.2;
    } else if (kind === "heart") {
      // a far heartbeat that slows and dies
      const per = rng.range(1.0, 1.5);
      const n = Math.floor(dur / per);
      for (let k = 0; k < n; k++) {
        const tk = t + k * per * (1 + 0.04 * k);
        const fade = 1 - k / n;
        heart(ctx, out, tk, 0.4 * sc * fade);
        heart(ctx, out, tk + 0.3 * per, 0.22 * sc * fade);
      }
    } else if (kind === "creak") {
      noiseSweep(
        ctx,
        out,
        {
          t,
          dur,
          from: rng.range(280, 420),
          to: rng.range(650, 1100),
          level: 0.12 * sc,
          pan0: rng.range(-0.8, 0.8),
          pan1: rng.range(-0.8, 0.8),
        },
        rng,
      );
    } else {
      // a held, dissonant swell: neighbouring notes of the mode, slowly opening
      cluster(
        ctx,
        out,
        {
          t0: t,
          t1: t + dur,
          midis: [0, 1, -1].map((d) => note(d)),
          level: 0.13 * sc,
          beat,
          subdiv: 1,
          gate: false,
        },
        rng,
      );
    }
    t += dur + rng.range(6, 16) * lerp(1.5, 0.8, h);
  }
}

/** Add the horror build-up (there is one at most) and the horror soundscape to the graph. */
export function buildHorror(
  ctx: Ctx,
  s: SoundtrackSettings,
  score: Score,
  m: HorrorSends,
): void {
  const rng = makeRng(`${s.seed}:horror`);
  const level = (0.3 + 0.7 * s.horror) * dbToGain(HORROR_CAL_DB);
  const input = gainNode(ctx, level);
  const tone = filterNode(ctx, "lowpass", lerp(14000, 4500, s.darkness), 0.5);
  input
    .connect(tone)
    .connect(shaperNode(ctx, tanhCurve(1.3)))
    .connect(ctx.destination);
  input.connect(gainNode(ctx, 0.75 * m.sendScale)).connect(m.revIn);
  input.connect(gainNode(ctx, 0.12)).connect(m.dlyIn);
  const c: Ctxs = { ctx, s, score, out: input, m, rng };
  for (const b of score.buildups) playBuildup(c, b);
  // the soundscape around it, from its own random stream so it never changes the build-up
  scape({ ...c, rng: makeRng(`${s.seed}:scape`) });
}
