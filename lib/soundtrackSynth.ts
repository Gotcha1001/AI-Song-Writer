// lib/soundtrackSynth.ts
// The voices of the soundtrack. Every sound is built from oscillators and shaped
// noise (no samples), and every function schedules itself on the AudioContext
// clock, so the same code works in an OfflineAudioContext (the download) as in a
// live one.
//
// Each voice connects itself to `out`, starts at `t` and stops itself, so nothing
// keeps running after its note. Long, evolving shapes (swells, fly-bys, scrapes) use
// value curves, which are smooth and, being data, completely repeatable.
import {
  clamp,
  lerp,
  midiToHz,
  smoothstep,
  type Rng,
} from "@/lib/soundtrackMath";

export type Ctx = BaseAudioContext;
const EPS = 0.0001;

/* ------------------------------- primitives ------------------------------- */

export const gainNode = (ctx: Ctx, v = 1) => {
  const g = ctx.createGain();
  g.gain.value = v;
  return g;
};

export function oscNode(
  ctx: Ctx,
  type: OscillatorType,
  hz: number,
  detune = 0,
): OscillatorNode {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.value = hz;
  o.detune.value = detune;
  return o;
}

export function filterNode(
  ctx: Ctx,
  type: BiquadFilterType,
  hz: number,
  q = 0.7,
): BiquadFilterNode {
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = hz;
  f.Q.value = q;
  return f;
}

export function panNode(ctx: Ctx, pan: number): StereoPannerNode {
  const p = ctx.createStereoPanner();
  p.pan.value = clamp(pan, -1, 1);
  return p;
}

/** Sample a function on [0, 1] into a value curve. */
export function curveOf(n: number, fn: (x: number) => number): Float32Array {
  const c = new Float32Array(Math.max(2, n));
  for (let i = 0; i < c.length; i++) c[i] = fn(i / (c.length - 1));
  return c;
}

/** Play `fn(x)` (x runs 0..1 over `dur` seconds) into a parameter, as a smooth curve. */
export function sweepParam(
  p: AudioParam,
  t: number,
  dur: number,
  fn: (x: number) => number,
  points?: number,
): void {
  if (dur < 0.02) return;
  const n = points ?? clamp(Math.ceil(dur * 24), 16, 512);
  p.setValueCurveAtTime(curveOf(n, fn), t, dur);
}

/** Fast attack (a), then an exponential fall to silence at `t + dur`. */
export function percussiveEnv(
  p: AudioParam,
  t: number,
  peak: number,
  dur: number,
  attack = 0.004,
): void {
  p.setValueAtTime(0, t);
  p.linearRampToValueAtTime(Math.max(EPS * 2, peak), t + attack);
  p.exponentialRampToValueAtTime(EPS, t + dur);
}

/** Raised-sine bell, 0 at both ends and 1 in the middle. */
export const bell = (x: number) =>
  Math.pow(Math.sin(Math.PI * clamp(x, 0, 1)), 2);

/** Rise over the first `a` of the note, fall over the last `r`. */
export const swellShape = (x: number, a: number, r: number) =>
  Math.min(
    smoothstep(x / Math.max(a, 1e-6)),
    smoothstep((1 - x) / Math.max(r, 1e-6)),
  );

export function stopAt(nodes: AudioScheduledSourceNode[], t: number): void {
  for (const n of nodes) {
    try {
      n.stop(t);
    } catch {
      /* already stopped */
    }
  }
}

/* --------------------------------- noise ---------------------------------- */

export type NoiseKind = "white" | "pink" | "brown";
const noiseCache = new WeakMap<Ctx, Map<NoiseKind, AudioBuffer>>();
const NOISE_SECONDS = 6;

/** A seamless 6-second stereo noise loop (equal-power cross-faded at the loop point). */
export function noiseBuffer(ctx: Ctx, kind: NoiseKind): AudioBuffer {
  let m = noiseCache.get(ctx);
  if (!m) noiseCache.set(ctx, (m = new Map()));
  const hit = m.get(kind);
  if (hit) return hit;

  const sr = ctx.sampleRate;
  const len = Math.floor(sr * NOISE_SECONDS);
  const xf = Math.floor(sr * 0.25);
  const buf = ctx.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    let seed = (kind === "white" ? 7 : kind === "pink" ? 91 : 1337) + ch * 7919;
    const rnd = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296 - 0.5;
    };
    const raw = new Float32Array(len + xf);
    let b0 = 0,
      b1 = 0,
      b2 = 0,
      b3 = 0,
      b4 = 0,
      b5 = 0,
      b6 = 0,
      brown = 0;
    for (let i = 0; i < raw.length; i++) {
      const w = rnd() * 2;
      if (kind === "white") raw[i] = w;
      else if (kind === "pink") {
        b0 = 0.99886 * b0 + w * 0.0555179;
        b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.969 * b2 + w * 0.153852;
        b3 = 0.8665 * b3 + w * 0.3104856;
        b4 = 0.55 * b4 + w * 0.5329522;
        b5 = -0.7616 * b5 - w * 0.016898;
        raw[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.22;
        b6 = w * 0.115926;
      } else {
        brown = (brown + 0.02 * w) / 1.02;
        raw[i] = brown * 3.2;
      }
    }
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) d[i] = raw[i];
    // blend the head with the continuation of the tail: no click at the loop
    for (let i = 0; i < xf; i++) {
      const a = (i / xf) * (Math.PI / 2);
      d[i] = raw[i] * Math.sin(a) + raw[len + i] * Math.cos(a);
    }
    // settle the level so every kind is about the same loudness
    let sum = 0;
    for (let i = 0; i < len; i++) sum += d[i] * d[i];
    const rms = Math.sqrt(sum / len) || 1;
    const k = 0.3 / rms;
    for (let i = 0; i < len; i++) d[i] *= k;
  }
  m.set(kind, buf);
  return buf;
}

/** A started noise source that stops by itself at t + dur. */
export function noiseSource(
  ctx: Ctx,
  kind: NoiseKind,
  t: number,
  dur: number,
  rng: Rng,
): AudioBufferSourceNode {
  const n = ctx.createBufferSource();
  n.buffer = noiseBuffer(ctx, kind);
  n.loop = true;
  n.start(t, rng.range(0, NOISE_SECONDS - 0.5));
  n.stop(t + dur);
  return n;
}

/** Sparse random clicks and pops (a worn record / bad cable), looped. */
const crackleCache = new WeakMap<Ctx, AudioBuffer>();
export function crackleBuffer(ctx: Ctx): AudioBuffer {
  const hit = crackleCache.get(ctx);
  if (hit) return hit;
  const sr = ctx.sampleRate;
  const len = Math.floor(sr * 8);
  const buf = ctx.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    let seed = 4242 + ch * 313;
    const rnd = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const d = buf.getChannelData(ch);
    const clicks = 70;
    for (let c = 0; c < clicks; c++) {
      const at = Math.floor(rnd() * (len - 200));
      const amp =
        (rnd() < 0.15 ? 0.9 : 0.25 + rnd() * 0.35) * (rnd() < 0.5 ? -1 : 1);
      const width = 2 + Math.floor(rnd() * 14);
      for (let i = 0; i < width; i++)
        d[at + i] += amp * Math.exp(-i / (width * 0.4));
    }
  }
  crackleCache.set(ctx, buf);
  return buf;
}

/* ------------------------------ waveshapers ------------------------------- */

/** tanh soft-clip: the "dirt". */
export function tanhCurve(drive: number): Float32Array<ArrayBuffer> {
  const n = 2048;
  const c = new Float32Array(n);
  const norm = Math.tanh(drive);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    c[i] = Math.tanh(x * drive) / norm;
  }
  return c;
}

/** Bit-crusher: the signal is rounded to 2^bits steps. */
export function crushCurve(bits: number): Float32Array<ArrayBuffer> {
  const n = 4096;
  const steps = Math.pow(2, bits);
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    c[i] = Math.round(x * steps) / steps;
  }
  return c;
}

export function shaperNode(
  ctx: Ctx,
  curve: Float32Array<ArrayBuffer>,
  oversample: OverSampleType = "2x",
): WaveShaperNode {
  const s = ctx.createWaveShaper();
  s.curve = curve;
  s.oversample = oversample;
  return s;
}

/* -------------------------------- reverb IR -------------------------------- */

/**
 * A big, dark hall made of maths: noise whose high end dies first. `size` 0..1 goes
 * from a big room (about 3 s) to a cathedral (about 7 s).
 */
export function hallImpulse(ctx: Ctx, size: number): AudioBuffer {
  const seconds = 3 + 4 * size;
  const rt60 = 2.2 + 3.8 * size;
  const sr = ctx.sampleRate;
  const len = Math.floor(sr * seconds);
  const buf = ctx.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    let seed = ch === 0 ? 0x1badf00d : 0x0defaced;
    const rnd = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const d = buf.getChannelData(ch);
    let lp1 = 0;
    let lp2 = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const env = Math.exp((-6.91 * t) / rt60);
      const fadeIn = Math.pow(Math.min(1, t / 0.06), 2);
      const k = 0.035 + 0.45 * Math.exp(-t / (rt60 * 0.3));
      const n = rnd() * 2 - 1;
      lp1 += k * (n - lp1);
      lp2 += k * (lp1 - lp2);
      d[i] = lp2 * env * fadeIn;
    }
    const taper = Math.floor(sr * 0.2);
    for (let i = 0; i < taper; i++) d[len - 1 - i] *= i / taper;
  }
  return buf;
}

/* ------------------------------ tonal voices ------------------------------- */

export interface PadVoiceOpts {
  t: number;
  /** Seconds until the release starts. */
  hold: number;
  attack: number;
  release: number;
  midi: number;
  level: number;
  /** Top of the low-pass at full swell, Hz. */
  cutoff: number;
  pan: number;
  /** Detune of the outer saws, cents. */
  spread: number;
  /** Vibrato depth, cents. */
  vibrato: number;
}

/** One string-like voice: detuned saws and a triangle through a swelling low-pass. */
export function padVoice(
  ctx: Ctx,
  out: AudioNode,
  o: PadVoiceOpts,
  rng: Rng,
): void {
  const total = o.hold + o.release;
  const a = clamp(o.attack / total, 0.02, 0.9);
  const r = clamp(o.release / total, 0.02, 0.9);
  const shape = (x: number) => Math.pow(swellShape(x, a, r), 1.4);

  const amp = gainNode(ctx, 0);
  sweepParam(amp.gain, o.t, total, (x) => o.level * shape(x), 160);
  const lp = filterNode(ctx, "lowpass", o.cutoff, 0.5);
  sweepParam(
    lp.frequency,
    o.t,
    total,
    (x) => o.cutoff * (0.35 + 0.75 * shape(x)),
    160,
  );
  const pan = panNode(ctx, o.pan);
  lp.connect(amp).connect(pan).connect(out);

  const f = midiToHz(o.midi);
  const lfo = oscNode(ctx, "sine", rng.range(4.8, 5.8));
  const lfoDepth = gainNode(ctx, 0);
  lfoDepth.gain.setValueAtTime(0, o.t);
  lfoDepth.gain.linearRampToValueAtTime(o.vibrato, o.t + total * 0.5);
  lfo.connect(lfoDepth);

  const parts: Array<[OscillatorType, number, number]> = [
    ["sawtooth", 0.3, -o.spread],
    ["sawtooth", 0.3, o.spread],
    ["sawtooth", 0.22, rng.range(-3, 3)],
    ["triangle", 0.5, 0],
  ];
  const nodes: AudioScheduledSourceNode[] = [lfo];
  for (const [type, lv, det] of parts) {
    const os = oscNode(ctx, type, f, det);
    lfoDepth.connect(os.detune);
    os.connect(gainNode(ctx, lv)).connect(lp);
    os.start(o.t);
    nodes.push(os);
  }
  lfo.start(o.t);
  stopAt(nodes, o.t + total + 0.1);
}

export interface PluckOpts {
  t: number;
  midi: number;
  vel: number;
  dur: number;
  cutoff: number;
  wave?: OscillatorType;
  pan?: number;
}

/** A short synth pluck: two oscillators and a sub through a closing filter. */
export function pluck(ctx: Ctx, out: AudioNode, o: PluckOpts): void {
  const f = midiToHz(o.midi);
  const lp = filterNode(ctx, "lowpass", o.cutoff, 3.5);
  lp.frequency.setValueAtTime(
    clamp(o.cutoff * (0.5 + 0.9 * o.vel), 200, 12000),
    o.t,
  );
  lp.frequency.exponentialRampToValueAtTime(
    Math.max(140, o.cutoff * 0.1),
    o.t + o.dur,
  );
  const amp = gainNode(ctx, 0);
  percussiveEnv(amp.gain, o.t, o.vel * 0.5, o.dur, 0.004);
  const wave = o.wave ?? "sawtooth";
  const nodes: AudioScheduledSourceNode[] = [];
  const add = (type: OscillatorType, hz: number, det: number, lv: number) => {
    const os = oscNode(ctx, type, hz, det);
    os.connect(gainNode(ctx, lv)).connect(lp);
    os.start(o.t);
    nodes.push(os);
  };
  add(wave, f, -6, 0.5);
  add(wave, f, 8, 0.4);
  add("square", f / 2, 0, 0.25);
  lp.connect(amp);
  if (o.pan !== undefined) amp.connect(panNode(ctx, o.pan)).connect(out);
  else amp.connect(out);
  stopAt(nodes, o.t + o.dur + 0.1);
}

export interface PianoOpts {
  t: number;
  midi: number;
  vel: number;
  /** Tape / out-of-tune amount, 0..1: widens the detune of the second string. */
  grit: number;
  pan?: number;
}

/** A soft, felt-muted piano built from inharmonic sine partials and a hammer thump. */
export function feltPiano(
  ctx: Ctx,
  out: AudioNode,
  o: PianoOpts,
  rng: Rng,
): void {
  const f = midiToHz(o.midi);
  const ring = clamp(2.2 + ((84 - o.midi) / 24) * 1.6, 1.4, 5.2);
  const lp = filterNode(ctx, "lowpass", 1400 + o.vel * 3600, 0.3);
  const pan = o.pan === undefined ? null : panNode(ctx, o.pan);
  if (pan) lp.connect(pan).connect(out);
  else lp.connect(out);

  const base = [1, 0.55, 0.36, 0.2, 0.12, 0.07];
  const nodes: AudioScheduledSourceNode[] = [];
  for (let k = 1; k <= base.length; k++) {
    const hz = f * k * Math.sqrt(1 + 0.0004 * k * k);
    if (hz > 12000) break;
    const lvl = base[k - 1] * Math.pow(0.5 + 0.7 * o.vel, k - 1) * o.vel * 0.55;
    const tau = ring / (1 + 0.7 * (k - 1));
    const strings = k === 1 ? 2 : 1;
    for (let s = 0; s < strings; s++) {
      const det =
        s === 0 ? 0 : (2.5 + o.grit * 14) * (rng.chance(0.5) ? 1 : -1);
      const os = oscNode(ctx, "sine", hz, det);
      const g = gainNode(ctx, 0);
      const peak = lvl * (s === 0 ? 1 : 0.6);
      g.gain.setValueAtTime(0, o.t);
      g.gain.linearRampToValueAtTime(peak, o.t + 0.004);
      g.gain.exponentialRampToValueAtTime(
        Math.max(EPS * 2, peak * 0.45),
        o.t + Math.min(0.4, tau * 0.25),
      );
      g.gain.exponentialRampToValueAtTime(EPS, o.t + tau);
      os.connect(g).connect(lp);
      os.start(o.t);
      os.stop(o.t + tau + 0.05);
      nodes.push(os);
    }
  }
  // hammer: a very short band of noise
  const nz = noiseSource(ctx, "white", o.t, 0.06, rng);
  const bp = filterNode(ctx, "bandpass", 900 + o.vel * 900, 0.9);
  const ng = gainNode(ctx, 0);
  percussiveEnv(ng.gain, o.t, 0.05 * o.vel, 0.04, 0.001);
  nz.connect(bp).connect(ng).connect(lp);
}

export interface BellOpts {
  t: number;
  midi: number;
  vel: number;
  dur: number;
  /** FM ratio: 3.5 is glassy, 1.4 is music-box-like. */
  ratio?: number;
  pan?: number;
}

/** An FM bell: a sine carrier modulated by a sine whose strength dies away. */
export function fmBell(ctx: Ctx, out: AudioNode, o: BellOpts): void {
  const f = midiToHz(o.midi);
  const ratio = o.ratio ?? 3.5;
  const car = oscNode(ctx, "sine", f);
  const mod = oscNode(ctx, "sine", f * ratio);
  const modGain = gainNode(ctx, 0);
  const index = f * (1.4 + o.vel * 1.6);
  modGain.gain.setValueAtTime(index, o.t);
  modGain.gain.exponentialRampToValueAtTime(
    Math.max(0.5, f * 0.02),
    o.t + o.dur * 0.4,
  );
  mod.connect(modGain).connect(car.frequency);
  const amp = gainNode(ctx, 0);
  percussiveEnv(amp.gain, o.t, o.vel * 0.4, o.dur, 0.002);
  car.connect(amp);
  // a ringing, inharmonic partial: the "metal" in the bell
  const ring = oscNode(ctx, "sine", f * 2.76);
  const rg = gainNode(ctx, 0);
  percussiveEnv(rg.gain, o.t, o.vel * 0.1, Math.min(o.dur, 1.4), 0.002);
  ring.connect(rg).connect(amp);
  const dest = o.pan === undefined ? out : panNode(ctx, o.pan);
  if (o.pan !== undefined) dest.connect(out);
  amp.connect(dest);
  for (const n of [car, mod, ring]) {
    n.start(o.t);
    n.stop(o.t + o.dur + 0.1);
  }
}

export interface LeadOpts {
  t: number;
  midi: number;
  vel: number;
  dur: number;
  pan?: number;
}

/** A slow, singing synth horn: it blooms, then sways with a late vibrato. */
export function warmLead(ctx: Ctx, out: AudioNode, o: LeadOpts): void {
  const f = midiToHz(o.midi);
  const rel = 0.9;
  const lp = filterNode(ctx, "lowpass", 600, 0.8);
  lp.frequency.setValueAtTime(380, o.t);
  lp.frequency.linearRampToValueAtTime(900 + 1900 * o.vel, o.t + 0.35);
  lp.frequency.linearRampToValueAtTime(800 + 500 * o.vel, o.t + o.dur);
  const amp = gainNode(ctx, 0);
  const peak = 0.3 * o.vel;
  amp.gain.setValueAtTime(0, o.t);
  amp.gain.linearRampToValueAtTime(peak, o.t + 0.16);
  amp.gain.linearRampToValueAtTime(peak * 0.8, o.t + o.dur);
  amp.gain.exponentialRampToValueAtTime(EPS, o.t + o.dur + rel);
  const lfo = oscNode(ctx, "sine", 5.2);
  const depth = gainNode(ctx, 0);
  depth.gain.setValueAtTime(0, o.t);
  depth.gain.linearRampToValueAtTime(11, o.t + Math.max(0.6, o.dur * 0.7));
  lfo.connect(depth);
  const nodes: AudioScheduledSourceNode[] = [lfo];
  const add = (type: OscillatorType, hz: number, det: number, lv: number) => {
    const os = oscNode(ctx, type, hz, det);
    depth.connect(os.detune);
    os.connect(gainNode(ctx, lv)).connect(lp);
    os.start(o.t);
    nodes.push(os);
  };
  add("sawtooth", f, -7, 0.4);
  add("sawtooth", f, 7, 0.4);
  add("triangle", f / 2, 0, 0.5);
  lfo.start(o.t);
  lp.connect(amp);
  if (o.pan !== undefined) amp.connect(panNode(ctx, o.pan)).connect(out);
  else amp.connect(out);
  stopAt(nodes, o.t + o.dur + rel + 0.1);
}

/* --------------------------- impacts and low end --------------------------- */

export interface BraamOpts {
  t: number;
  midi: number;
  dur: number;
  /** 0..1 */
  strength: number;
}

/**
 * A "braam": seven detuned saws and a square an octave down, through a distortion
 * stage and a filter that snaps open and then closes, with a sub underneath.
 * The pitch starts a little sharp and sags.
 */
export function braam(ctx: Ctx, out: AudioNode, o: BraamOpts, rng: Rng): void {
  const f = midiToHz(o.midi);
  const amp = gainNode(ctx, 0);
  const peak = 0.5 * (0.4 + 0.6 * o.strength);
  amp.gain.setValueAtTime(0, o.t);
  amp.gain.linearRampToValueAtTime(peak, o.t + 0.03);
  amp.gain.exponentialRampToValueAtTime(peak * 0.4, o.t + 1.1);
  amp.gain.exponentialRampToValueAtTime(EPS, o.t + o.dur);
  const shaper = shaperNode(ctx, tanhCurve(2.6));
  const lp = filterNode(ctx, "lowpass", 300, 1.1);
  lp.frequency.setValueAtTime(260, o.t);
  lp.frequency.exponentialRampToValueAtTime(
    1500 + 2400 * o.strength,
    o.t + 0.1,
  );
  lp.frequency.exponentialRampToValueAtTime(420, o.t + o.dur * 0.6);
  lp.connect(shaper).connect(amp).connect(out);

  const nodes: AudioScheduledSourceNode[] = [];
  const spread = [-38, -22, -9, 0, 9, 22, 38];
  for (const c of spread) {
    const os = oscNode(ctx, "sawtooth", f, 0);
    const base = c + rng.range(-3, 3);
    os.detune.setValueAtTime(base + 60, o.t);
    os.detune.linearRampToValueAtTime(base, o.t + 0.3);
    os.detune.linearRampToValueAtTime(base - 35, o.t + o.dur);
    os.connect(gainNode(ctx, 0.11)).connect(lp);
    os.start(o.t);
    nodes.push(os);
  }
  const sq = oscNode(ctx, "square", f / 2);
  sq.connect(gainNode(ctx, 0.2)).connect(lp);
  sq.start(o.t);
  nodes.push(sq);
  const sub = oscNode(ctx, "sine", f / 4);
  sub.connect(gainNode(ctx, 0.5)).connect(amp);
  sub.start(o.t);
  nodes.push(sub);
  // the blast of air at the very start
  const nz = noiseSource(ctx, "white", o.t, 0.7, rng);
  const nlp = filterNode(ctx, "lowpass", 1100, 0.7);
  const ng = gainNode(ctx, 0);
  percussiveEnv(ng.gain, o.t, 0.25 * o.strength, 0.6, 0.01);
  nz.connect(nlp).connect(ng).connect(out);
  stopAt(nodes, o.t + o.dur + 0.1);
}

/** A deep sub boom: a sine that falls from 110 Hz to 34 Hz, a click and a body. */
export function boom(
  ctx: Ctx,
  out: AudioNode,
  t: number,
  vel: number,
  rng: Rng,
): void {
  const amp = gainNode(ctx, 0);
  percussiveEnv(amp.gain, t, vel * 0.95, 2.4, 0.004);
  const shaper = shaperNode(ctx, tanhCurve(1.7));
  amp.connect(shaper).connect(out);
  const s = oscNode(ctx, "sine", 110);
  s.frequency.setValueAtTime(110, t);
  s.frequency.exponentialRampToValueAtTime(34, t + 0.5);
  s.connect(amp);
  const body = oscNode(ctx, "triangle", 62);
  body.frequency.setValueAtTime(62, t);
  body.frequency.exponentialRampToValueAtTime(40, t + 0.4);
  const bg = gainNode(ctx, 0);
  percussiveEnv(bg.gain, t, vel * 0.4, 1.2, 0.004);
  body.connect(bg).connect(shaper);
  for (const n of [s, body]) {
    n.start(t);
    n.stop(t + 2.6);
  }
  const nz = noiseSource(ctx, "white", t, 0.08, rng);
  const nlp = filterNode(ctx, "lowpass", 1600, 0.7);
  const ng = gainNode(ctx, 0);
  percussiveEnv(ng.gain, t, 0.25 * vel, 0.05, 0.001);
  nz.connect(nlp).connect(ng).connect(out);
}

/** A taiko-like drum hit: a quick pitch drop, a woody noise crack and a short body. */
export function taiko(
  ctx: Ctx,
  out: AudioNode,
  t: number,
  vel: number,
  rng: Rng,
  pitch = 1,
): void {
  const amp = gainNode(ctx, 0);
  percussiveEnv(amp.gain, t, vel * 0.8, 0.7, 0.003);
  const shaper = shaperNode(ctx, tanhCurve(1.5));
  amp.connect(shaper).connect(out);
  const s = oscNode(ctx, "sine", 170 * pitch);
  s.frequency.setValueAtTime(170 * pitch, t);
  s.frequency.exponentialRampToValueAtTime(66 * pitch, t + 0.16);
  s.connect(amp);
  const tri = oscNode(ctx, "triangle", 96 * pitch);
  tri.frequency.setValueAtTime(96 * pitch, t);
  tri.frequency.exponentialRampToValueAtTime(58 * pitch, t + 0.3);
  const tg = gainNode(ctx, 0);
  percussiveEnv(tg.gain, t, vel * 0.35, 0.5, 0.003);
  tri.connect(tg).connect(shaper);
  for (const n of [s, tri]) {
    n.start(t);
    n.stop(t + 0.8);
  }
  const nz = noiseSource(ctx, "white", t, 0.14, rng);
  const bp = filterNode(ctx, "bandpass", 700 * pitch, 0.9);
  const ng = gainNode(ctx, 0);
  percussiveEnv(ng.gain, t, 0.3 * vel, 0.1, 0.001);
  nz.connect(bp).connect(ng).connect(out);
}

/* -------------------------------- rising -------------------------------- */

export interface ShepardOpts {
  t: number;
  dur: number;
  /** Lowest starting frequency, Hz. */
  f0: number;
  level: number;
  pan: number;
}

/**
 * A Shepard-Risset glissando: seven triangle waves, an octave apart, all gliding up
 * one octave while a bell-shaped window fades the lowest in and the highest out.
 * You keep hearing it rise and it never gets anywhere: pure tension.
 */
export function shepard(
  ctx: Ctx,
  out: AudioNode,
  o: ShepardOpts,
  rng: Rng,
): void {
  const K = 7;
  const nodes: AudioScheduledSourceNode[] = [];
  for (let j = 0; j < K; j++) {
    const a = o.f0 * Math.pow(2, j);
    const os = oscNode(ctx, "triangle", a);
    os.frequency.setValueAtTime(a, o.t);
    os.frequency.exponentialRampToValueAtTime(a * 2, o.t + o.dur);
    const g = gainNode(ctx, 0);
    const fadeIn = (x: number) => smoothstep(x / 0.18);
    const fadeOut = (x: number) => smoothstep((1 - x) / 0.03);
    sweepParam(
      g.gain,
      o.t,
      o.dur,
      (x) => o.level * bell((j + x) / K) * fadeIn(x) * fadeOut(x),
      192,
    );
    const p = panNode(ctx, clamp(o.pan + rng.range(-0.25, 0.25), -1, 1));
    os.connect(g).connect(p).connect(out);
    os.start(o.t);
    nodes.push(os);
  }
  stopAt(nodes, o.t + o.dur + 0.1);
}

/** A white-noise swell whose band-pass sweeps up (a reversed cymbal / jet). */
export function noiseRiser(
  ctx: Ctx,
  out: AudioNode,
  o: { t: number; dur: number; level: number; pan: number },
  rng: Rng,
): void {
  const nz = noiseSource(ctx, "white", o.t, o.dur + 0.1, rng);
  const bp = filterNode(ctx, "bandpass", 250, 1.4);
  bp.frequency.setValueAtTime(250, o.t);
  bp.frequency.exponentialRampToValueAtTime(8000, o.t + o.dur);
  const hp = filterNode(ctx, "highpass", 150, 0.7);
  const g = gainNode(ctx, 0);
  sweepParam(
    g.gain,
    o.t,
    o.dur,
    (x) => o.level * Math.pow(x, 2.2) * smoothstep((1 - x) / 0.02),
    128,
  );
  nz.connect(bp)
    .connect(hp)
    .connect(g)
    .connect(panNode(ctx, o.pan))
    .connect(out);
}

/* --------------------------- scrapes and machines --------------------------- */

export type ScrapeKind = "drag" | "screech" | "grind";

export interface ScrapeOpts {
  t: number;
  dur: number;
  kind: ScrapeKind;
  /** Fundamental of the first resonance, Hz. */
  f0: number;
  pan0: number;
  pan1: number;
  level: number;
}

/**
 * Metal being dragged or bowed. Noise (and, for a screech, a bowed saw) is excited by
 * an irregular STICK-SLIP amplitude (the thing that makes friction sound like
 * friction), then rung through a bank of sharp, inharmonic resonances that slide as
 * the "object" moves, and the whole thing travels across the stereo field.
 */
export function scrape(
  ctx: Ctx,
  out: AudioNode,
  o: ScrapeOpts,
  rng: Rng,
): void {
  const rate = o.kind === "screech" ? 90 : o.kind === "drag" ? 36 : 56;
  const n = Math.max(16, Math.ceil(o.dur * rate));
  const vals = new Float32Array(n);
  let x = 0;
  let dropout = 0;
  for (let i = 0; i < n; i++) {
    x = x * 0.7 + (rng.next() - 0.5) * 0.9;
    let v = 0.22 + clamp(Math.abs(x) * 2.4, 0, 0.78);
    if (dropout > 0) {
      v *= 0.12;
      dropout--;
    } else if (rng.chance(0.012)) dropout = Math.ceil(rate * 0.09);
    const u = i / (n - 1);
    vals[i] = v * smoothstep(u / 0.14) * smoothstep((1 - u) / 0.3);
  }
  const exc = gainNode(ctx, 0);
  exc.gain.setValueCurveAtTime(vals, o.t, o.dur);

  const nz = noiseSource(ctx, "white", o.t, o.dur + 0.1, rng);
  nz.connect(exc);
  const nodes: AudioScheduledSourceNode[] = [];
  const sweep = rng.range(0.62, 1.5);
  if (o.kind !== "grind") {
    const bow = oscNode(ctx, "sawtooth", o.f0 * (o.kind === "screech" ? 2 : 1));
    bow.frequency.setValueAtTime(bow.frequency.value, o.t);
    bow.frequency.exponentialRampToValueAtTime(
      bow.frequency.value * sweep,
      o.t + o.dur,
    );
    bow.connect(gainNode(ctx, o.kind === "screech" ? 0.5 : 0.14)).connect(exc);
    bow.start(o.t);
    nodes.push(bow);
  }

  const ratios =
    o.kind === "screech" ? [1, 1.51, 2.76, 4.1] : [1, 2.32, 3.87, 5.43, 7.91];
  const res = gainNode(ctx, 1);
  ratios.forEach((r, i) => {
    const q = o.kind === "grind" ? 5 + rng.range(0, 4) : 26 + rng.range(0, 34);
    const f = o.f0 * r;
    const bp = filterNode(ctx, "bandpass", f, q);
    bp.frequency.setValueAtTime(f, o.t);
    bp.frequency.exponentialRampToValueAtTime(
      clamp(f * sweep, 60, 14000),
      o.t + o.dur,
    );
    // a sharp filter passes little noise, so the narrower it is, the more makeup it gets
    const makeup =
      (o.kind === "grind" ? 2.4 : 0.55 * Math.sqrt(q)) / (1 + i * 0.7);
    exc.connect(bp).connect(gainNode(ctx, makeup)).connect(res);
  });
  const pan = panNode(ctx, o.pan0);
  pan.pan.setValueAtTime(o.pan0, o.t);
  pan.pan.linearRampToValueAtTime(o.pan1, o.t + o.dur);
  const lv = gainNode(ctx, o.level);
  res.connect(lv).connect(pan).connect(out);
  stopAt(nodes, o.t + o.dur + 0.1);
}

/** A far-off piece of metal being struck: inharmonic partials that ring and fade. */
export function clank(
  ctx: Ctx,
  out: AudioNode,
  o: { t: number; hz: number; level: number; pan: number; ring: number },
): void {
  const amp = gainNode(ctx, 0);
  percussiveEnv(amp.gain, o.t, o.level, o.ring, 0.004);
  const bp = filterNode(ctx, "bandpass", o.hz * 2.5, 0.7);
  amp.connect(bp).connect(panNode(ctx, o.pan)).connect(out);
  [1, 2.76, 5.4, 8.93].forEach((ratio, i) => {
    const os = oscNode(ctx, i === 0 ? "triangle" : "sine", o.hz * ratio);
    os.connect(gainNode(ctx, 1 / (1 + i * 1.3))).connect(amp);
    os.start(o.t);
    os.stop(o.t + o.ring + 0.1);
  });
}

/** A sonar / HEV-style ping: a clean sine with a soft click. */
export function ping(
  ctx: Ctx,
  out: AudioNode,
  o: { t: number; hz: number; level: number; pan: number },
): void {
  const os = oscNode(ctx, "sine", o.hz);
  const h = oscNode(ctx, "sine", o.hz * 2);
  const g = gainNode(ctx, 0);
  g.gain.setValueAtTime(0, o.t);
  g.gain.linearRampToValueAtTime(o.level, o.t + 0.006);
  g.gain.exponentialRampToValueAtTime(EPS, o.t + 0.7);
  os.connect(g);
  h.connect(gainNode(ctx, 0.15)).connect(g);
  g.connect(panNode(ctx, o.pan)).connect(out);
  for (const n of [os, h]) {
    n.start(o.t);
    n.stop(o.t + 0.8);
  }
}

/** A burst of steam: high noise that swells and fades. */
export function steam(
  ctx: Ctx,
  out: AudioNode,
  o: { t: number; dur: number; level: number; pan: number },
  rng: Rng,
): void {
  const nz = noiseSource(ctx, "white", o.t, o.dur + 0.1, rng);
  const hp = filterNode(ctx, "highpass", 2600, 0.6);
  const bp = filterNode(ctx, "bandpass", 5500, 0.5);
  const g = gainNode(ctx, 0);
  sweepParam(
    g.gain,
    o.t,
    o.dur,
    (x) => o.level * Math.pow(Math.sin(Math.PI * Math.pow(x, 0.6)), 2),
    64,
  );
  nz.connect(hp)
    .connect(bp)
    .connect(g)
    .connect(panNode(ctx, o.pan))
    .connect(out);
}

/** A distant piston / pump thud. */
export function piston(
  ctx: Ctx,
  out: AudioNode,
  o: { t: number; level: number; pan: number },
  rng: Rng,
): void {
  const g = gainNode(ctx, 0);
  percussiveEnv(g.gain, o.t, o.level, 0.45, 0.005);
  const s = oscNode(ctx, "sine", 78);
  s.frequency.setValueAtTime(78, o.t);
  s.frequency.exponentialRampToValueAtTime(44, o.t + 0.14);
  s.connect(g);
  s.start(o.t);
  s.stop(o.t + 0.5);
  const nz = noiseSource(ctx, "brown", o.t, 0.2, rng);
  const lp = filterNode(ctx, "lowpass", 420, 0.7);
  const ng = gainNode(ctx, 0);
  percussiveEnv(ng.gain, o.t, o.level * 0.8, 0.15, 0.002);
  nz.connect(lp).connect(ng).connect(g);
  g.connect(panNode(ctx, o.pan)).connect(out);
}

/* --------------------------------- movers --------------------------------- */

export interface FlyByOpts {
  t: number;
  dur: number;
  hz: number;
  pan0: number;
  pan1: number;
  level: number;
}

/**
 * Something large passing by: a growl of saws and noise that swells as it
 * approaches, gets brighter, sweeps across the speakers, then falls away with a
 * Doppler drop in pitch. `far` gets the reverb-heavy "distance" signal: loud when
 * the object is far away, quiet when it is close.
 */
export function flyBy(
  ctx: Ctx,
  near: AudioNode,
  far: AudioNode,
  o: FlyByOpts,
  rng: Rng,
): void {
  const mix = gainNode(ctx, 1);
  const lp = filterNode(ctx, "lowpass", 400, 1.2);
  sweepParam(
    lp.frequency,
    o.t,
    o.dur,
    (x) => 300 + 3800 * Math.pow(bell(x), 1.4),
  );
  mix.connect(lp);
  const nodes: AudioScheduledSourceNode[] = [];
  const dopp = (x: number) => 130 * (1 - 2 * smoothstep((x - 0.3) / 0.4));
  const add = (type: OscillatorType, hz: number, det: number, lv: number) => {
    const os = oscNode(ctx, type, hz, det);
    sweepParam(os.detune, o.t, o.dur, (x) => det + dopp(x));
    os.connect(gainNode(ctx, lv)).connect(mix);
    os.start(o.t);
    nodes.push(os);
  };
  add("sawtooth", o.hz, 0, 0.32);
  add("sawtooth", o.hz * 1.007, 6, 0.28);
  add("square", o.hz / 2, -5, 0.3);
  const nz = noiseSource(ctx, "pink", o.t, o.dur + 0.1, rng);
  nz.connect(gainNode(ctx, 0.9)).connect(mix);

  const pan = panNode(ctx, o.pan0);
  sweepParam(pan.pan, o.t, o.dur, (x) =>
    lerp(o.pan0, o.pan1, smoothstep((x - 0.12) / 0.76)),
  );
  const dry = gainNode(ctx, 0);
  sweepParam(dry.gain, o.t, o.dur, (x) => o.level * Math.pow(bell(x), 1.2));
  const wet = gainNode(ctx, 0);
  sweepParam(
    wet.gain,
    o.t,
    o.dur,
    (x) => o.level * 0.55 * Math.pow(bell(x), 0.6) * (1.2 - bell(x)),
  );
  lp.connect(pan);
  pan.connect(dry).connect(near);
  pan.connect(wet).connect(far);
  stopAt(nodes, o.t + o.dur + 0.1);
}

/**
 * A drone that circles the listener: its pan and its brightness follow the same slow
 * LFO, so it seems to rotate around the head.
 */
export function orbit(
  ctx: Ctx,
  out: AudioNode,
  o: {
    t: number;
    dur: number;
    midi: number;
    level: number;
    rate: number;
    width: number;
  },
  rng: Rng,
): void {
  const f = midiToHz(o.midi);
  const lp = filterNode(ctx, "lowpass", 700, 2.2);
  const amp = gainNode(ctx, 0);
  sweepParam(
    amp.gain,
    o.t,
    o.dur,
    (x) => o.level * swellShape(x, 0.25, 0.3),
    96,
  );
  const pan = panNode(ctx, 0);
  lp.connect(amp).connect(pan).connect(out);
  const lfo = oscNode(ctx, "sine", o.rate);
  lfo.connect(gainNode(ctx, o.width)).connect(pan.pan);
  lfo.connect(gainNode(ctx, 420)).connect(lp.frequency);
  const nodes: AudioScheduledSourceNode[] = [lfo];
  for (const [type, det, lv] of [
    ["sawtooth", -9, 0.4],
    ["sawtooth", 8, 0.4],
    ["triangle", 0, 0.5],
  ] as Array<[OscillatorType, number, number]>) {
    const os = oscNode(ctx, type, f, det + rng.range(-2, 2));
    os.connect(gainNode(ctx, lv)).connect(lp);
    os.start(o.t);
    nodes.push(os);
  }
  lfo.start(o.t);
  stopAt(nodes, o.t + o.dur + 0.1);
}

/** A resonant noise sweep that crosses the field from one side to the other. */
export function noiseSweep(
  ctx: Ctx,
  out: AudioNode,
  o: {
    t: number;
    dur: number;
    from: number;
    to: number;
    level: number;
    pan0: number;
    pan1: number;
  },
  rng: Rng,
): void {
  const nz = noiseSource(ctx, "white", o.t, o.dur + 0.1, rng);
  const bp = filterNode(ctx, "bandpass", o.from, 9);
  bp.frequency.setValueAtTime(o.from, o.t);
  bp.frequency.exponentialRampToValueAtTime(o.to, o.t + o.dur);
  const g = gainNode(ctx, 0);
  sweepParam(g.gain, o.t, o.dur, (x) => o.level * bell(x), 96);
  const pan = panNode(ctx, o.pan0);
  pan.pan.setValueAtTime(o.pan0, o.t);
  pan.pan.linearRampToValueAtTime(o.pan1, o.t + o.dur);
  nz.connect(bp).connect(g).connect(pan).connect(out);
}

/* -------------------------------- whispers -------------------------------- */

const VOWELS: Record<string, [number, number, number]> = {
  a: [800, 1150, 2900],
  o: [450, 800, 2830],
  u: [325, 700, 2530],
  e: [400, 1600, 2700],
  i: [270, 2300, 3000],
};
export const VOWEL_NAMES = Object.keys(VOWELS);

/**
 * A breathy, wordless voice: noise and a faint buzz pushed through three vowel
 * formants that glide from one vowel to another, drifting across the field.
 */
export function whisper(
  ctx: Ctx,
  out: AudioNode,
  o: {
    t: number;
    dur: number;
    midi: number;
    level: number;
    from: string;
    to: string;
    pan0: number;
    pan1: number;
  },
  rng: Rng,
): void {
  const a = VOWELS[o.from] ?? VOWELS.a;
  const b = VOWELS[o.to] ?? VOWELS.o;
  const src = gainNode(ctx, 1);
  const nz = noiseSource(ctx, "white", o.t, o.dur + 0.1, rng);
  nz.connect(gainNode(ctx, 0.9)).connect(src);
  const saw = oscNode(ctx, "sawtooth", midiToHz(o.midi));
  const vib = oscNode(ctx, "sine", rng.range(4.8, 6));
  vib.connect(gainNode(ctx, 14)).connect(saw.detune);
  saw.connect(gainNode(ctx, 0.28)).connect(src);
  const amp = gainNode(ctx, 0);
  sweepParam(amp.gain, o.t, o.dur, (x) => o.level * bell(x), 96);
  const pan = panNode(ctx, o.pan0);
  pan.pan.setValueAtTime(o.pan0, o.t);
  pan.pan.linearRampToValueAtTime(o.pan1, o.t + o.dur);
  const sum = gainNode(ctx, 1);
  sum.connect(amp).connect(pan).connect(out);
  [1, 0.6, 0.3].forEach((w, i) => {
    const bp = filterNode(ctx, "bandpass", a[i], 9);
    bp.frequency.setValueAtTime(a[i], o.t);
    bp.frequency.linearRampToValueAtTime(b[i], o.t + o.dur);
    src
      .connect(bp)
      .connect(gainNode(ctx, 5 * w))
      .connect(sum);
  });
  for (const n of [saw, vib]) {
    n.start(o.t);
    n.stop(o.t + o.dur + 0.1);
  }
}
