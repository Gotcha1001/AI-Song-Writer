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
const LANE_PAN = [-0.6, 0.6, 0];
const LANE_DEGREE = [2, 4, 6];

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
  const i = st.index;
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
  if (h >= 0.45 && i >= 2) {
    const lanes = Math.min(RATIOS.length, i - 1);
    for (let lane = 0; lane < lanes; lane++) {
      const r = RATIOS[lane];
      const n = Math.floor(st.beats * r);
      for (let k = 0; k < n; k++) {
        const t = st.t0 + (k * beat) / r;
        const deg = LANE_DEGREE[lane] + (Math.floor(k / r) % 10);
        ping(ctx, out, {
          t,
          hz: midiToHz(note(deg) + 24),
          level: 0.05 * ramp * real * (0.6 + 0.4 * (k / n)),
          pan: LANE_PAN[lane],
        });
      }
    }
  }

  /* a drum roll and metal screams as it gets close */
  if (h >= 0.35 && i >= 3) {
    const per = beat / Math.min(st.subdiv, 4);
    const n = Math.floor((st.beats * beat) / per);
    for (let k = 0; k < n; k++)
      taiko(
        ctx,
        out,
        st.t0 + k * per,
        (0.25 + 0.55 * (k / n)) * ramp * real,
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
  const mid = Math.max(0.05, 1 - 0.3 * b.depth);
  // squared, so a high horror pulls the floor down far faster than the slider rises
  const low = Math.max(0.01, (1 - b.depth) * (1 - b.depth));
  const tA = b.start + 0.5 * T;
  m.suck.gain.setValueAtTime(1, tA);
  m.suck.gain.exponentialRampToValueAtTime(mid, vac0);
  m.suck.gain.exponentialRampToValueAtTime(low, b.hit - 0.04);
  m.suck.gain.setValueAtTime(low, b.hit - 0.002);
  m.suck.gain.linearRampToValueAtTime(1, b.hit + 0.012);

  /*
   * The long inhale and the climbing sub under it. They get louder all the way up and are
   * at their very loudest just as the vacuum begins, and then they are gone: the silence
   * has to be empty, or it is not a vacuum.
   */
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
  // a Shepard glissando that never seems to arrive, for the long ones
  if (s.horror >= 0.4 && T >= 10)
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
  }

  /* the vacuum: one last slow thump, then only a thin ringing that grows in the silence */
  if (b.vacuumBeats >= 1) {
    heart(ctx, out, vac0, 0.5 * real);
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
    bloom(ctx, out, { t: b.hit, vel: 0.5 * b.strength, dur: 3.6 }, rng);
  } else {
    // a false alarm: only a sting, and then the dread of nothing following
    subDrop(ctx, out, b.hit, 0.4);
    heart(ctx, out, b.hit, 0.5);
    bloom(ctx, out, { t: b.hit, vel: 0.14, dur: 1.6 }, rng);
  }
}

/** Add every planned horror build-up to the graph. */
export function buildHorror(
  ctx: Ctx,
  s: SoundtrackSettings,
  score: Score,
  m: HorrorSends,
): void {
  if (!score.buildups.length) return;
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
}
