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

/**
 * A small, dark room: about `seconds` long, with the high end dying first. It is the "slight
 * reverb" for the voices that haunt the silence after the big build-up.
 */
export function roomImpulse(ctx: Ctx, seconds = 1.5): AudioBuffer {
  const rt60 = seconds * 0.62;
  const sr = ctx.sampleRate;
  const len = Math.floor(sr * seconds);
  const buf = ctx.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    let seed = ch === 0 ? 0x2c9b1d37 : 0x51ed270b;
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
      const fadeIn = Math.pow(Math.min(1, t / 0.015), 2);
      const k = 0.06 + 0.5 * Math.exp(-t / (rt60 * 0.3));
      const n = rnd() * 2 - 1;
      lp1 += k * (n - lp1);
      lp2 += k * (lp1 - lp2);
      d[i] = lp2 * env * fadeIn;
    }
    const taper = Math.floor(sr * 0.1);
    for (let i = 0; i < taper; i++) d[len - 1 - i] *= i / taper;
  }
  return buf;
}

/**
 * A bright, glittering tail for the "shimmer" send: about 6 s of noise with the low
 * end stripped out, slowly swelling and ebbing (a different rate in each ear), so
 * everything sent through it blooms and sparkles instead of just fading.
 */
export function shimmerImpulse(ctx: Ctx): AudioBuffer {
  const seconds = 6;
  const rt60 = 4.6;
  const sr = ctx.sampleRate;
  const len = Math.floor(sr * seconds);
  const buf = ctx.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    let seed = ch === 0 ? 0x2468ace1 : 0x13579bdf;
    const rnd = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const d = buf.getChannelData(ch);
    const rate = ch === 0 ? 0.31 : 0.43;
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const env = Math.exp((-6.91 * t) / rt60);
      const fadeIn = Math.pow(Math.min(1, t / 0.12), 2);
      const n = rnd() * 2 - 1;
      lp += 0.07 * (n - lp);
      const bright = n - lp * 0.95;
      const ebb = 0.62 + 0.38 * Math.sin(2 * Math.PI * rate * t + ch * 1.9);
      d[i] = bright * env * fadeIn * ebb;
    }
    const taper = Math.floor(sr * 0.25);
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

export interface TineOpts {
  t: number;
  midi: number;
  vel: number;
  pan?: number;
}

/**
 * A solo cello: bowed, so it fades in rather than striking. Three detuned saws with a
 * late vibrato, a rosin scratch at the start of every bow stroke, and two body
 * resonances that give it its wood.
 */
export function cello(ctx: Ctx, out: AudioNode, o: LeadOpts, rng: Rng): void {
  const f = midiToHz(o.midi);
  const rel = 0.7;
  const lp = filterNode(ctx, "lowpass", 700, 0.7);
  lp.frequency.setValueAtTime(500, o.t);
  lp.frequency.linearRampToValueAtTime(1300 + 1700 * o.vel, o.t + 0.45);
  lp.frequency.linearRampToValueAtTime(1000 + 700 * o.vel, o.t + o.dur);
  const body1 = filterNode(ctx, "peaking", 280, 1.1);
  body1.gain.value = 6;
  const body2 = filterNode(ctx, "peaking", 1100, 1.4);
  body2.gain.value = 4;
  lp.connect(body1).connect(body2);
  const amp = gainNode(ctx, 0);
  const peak = 0.3 * o.vel;
  amp.gain.setValueAtTime(0, o.t);
  amp.gain.linearRampToValueAtTime(peak, o.t + 0.26);
  amp.gain.linearRampToValueAtTime(peak * 0.85, o.t + o.dur);
  amp.gain.exponentialRampToValueAtTime(EPS, o.t + o.dur + rel);
  body2.connect(amp);
  const lfo = oscNode(ctx, "sine", rng.range(4.8, 5.4));
  const depth = gainNode(ctx, 0);
  depth.gain.setValueAtTime(0, o.t);
  depth.gain.linearRampToValueAtTime(14, o.t + Math.max(0.7, o.dur * 0.6));
  lfo.connect(depth);
  const nodes: AudioScheduledSourceNode[] = [lfo];
  const add = (type: OscillatorType, hz: number, det: number, lv: number) => {
    const os = oscNode(ctx, type, hz, det);
    depth.connect(os.detune);
    os.connect(gainNode(ctx, lv)).connect(lp);
    os.start(o.t);
    nodes.push(os);
  };
  add("sawtooth", f, -6, 0.38);
  add("sawtooth", f, 0, 0.3);
  add("sawtooth", f, 6, 0.38);
  add("triangle", f / 2, 0, 0.25);
  lfo.start(o.t);
  // bow scratch
  const nz = noiseSource(ctx, "white", o.t, 0.22, rng);
  const nb = filterNode(ctx, "bandpass", Math.min(f * 4, 3500), 1.2);
  const ng = gainNode(ctx, 0);
  ng.gain.setValueAtTime(0, o.t);
  ng.gain.linearRampToValueAtTime(0.06 * o.vel, o.t + 0.04);
  ng.gain.exponentialRampToValueAtTime(EPS, o.t + 0.22);
  nz.connect(nb).connect(ng).connect(lp);
  if (o.pan !== undefined) amp.connect(panNode(ctx, o.pan)).connect(out);
  else amp.connect(out);
  stopAt(nodes, o.t + o.dur + rel + 0.1);
}

/**
 * A music box: a plucked metal tine. A bright, slightly sour set of partials, the
 * lowest one doubled a few cents apart so it wobbles as it rings out, and a tiny
 * tick from the comb.
 */
export function musicBox(
  ctx: Ctx,
  out: AudioNode,
  o: TineOpts,
  rng: Rng,
): void {
  const f = midiToHz(o.midi);
  const dest = o.pan === undefined ? out : panNode(ctx, o.pan);
  if (o.pan !== undefined) dest.connect(out);
  const nodes: AudioScheduledSourceNode[] = [];
  const parts: Array<[number, number, number, number]> = [
    // ratio, level, decay (s), detune (cents)
    [1, 0.5, 2.6, -4],
    [1, 0.35, 2.3, 4],
    [4.02, 0.2, 0.9, 0],
    [6.27, 0.12, 0.45, 0],
    [9.8, 0.06, 0.22, 0],
  ];
  for (const [ratio, lv, tau, det] of parts) {
    const hz = f * ratio;
    if (hz > 12500) continue;
    const os = oscNode(ctx, "sine", hz, det);
    const g = gainNode(ctx, 0);
    percussiveEnv(g.gain, o.t, lv * o.vel, tau, 0.002);
    os.connect(g).connect(dest);
    os.start(o.t);
    os.stop(o.t + tau + 0.1);
    nodes.push(os);
  }
  const nz = noiseSource(ctx, "white", o.t, 0.03, rng);
  const hp = filterNode(ctx, "highpass", 5000, 0.7);
  const ng = gainNode(ctx, 0);
  percussiveEnv(ng.gain, o.t, 0.04 * o.vel, 0.025, 0.0008);
  nz.connect(hp).connect(ng).connect(dest);
}

/**
 * A kalimba (thumb piano): soft and woody. A warm fundamental, a quick high "ting"
 * from the tine, and a hollow thump from the wooden box underneath.
 */
export function kalimba(ctx: Ctx, out: AudioNode, o: TineOpts, rng: Rng): void {
  const f = midiToHz(o.midi);
  const dest = o.pan === undefined ? out : panNode(ctx, o.pan);
  if (o.pan !== undefined) dest.connect(out);
  const lp = filterNode(ctx, "lowpass", 2400 + 2600 * o.vel, 0.4);
  lp.connect(dest);
  const parts: Array<[OscillatorType, number, number, number]> = [
    ["sine", 1, 0.62, 1.7],
    ["sine", 2, 0.14, 0.7],
    ["sine", 5.4, 0.1, 0.16],
    ["triangle", 0.5, 0.12, 0.55],
  ];
  for (const [type, ratio, lv, tau] of parts) {
    const os = oscNode(ctx, type, f * ratio);
    const g = gainNode(ctx, 0);
    percussiveEnv(g.gain, o.t, lv * o.vel, tau, 0.003);
    os.connect(g).connect(lp);
    os.start(o.t);
    os.stop(o.t + tau + 0.1);
  }
  // the thump of the box
  const nz = noiseSource(ctx, "white", o.t, 0.07, rng);
  const bp = filterNode(ctx, "bandpass", 420 + f * 0.4, 1.6);
  const ng = gainNode(ctx, 0);
  percussiveEnv(ng.gain, o.t, 0.1 * o.vel, 0.06, 0.001);
  nz.connect(bp).connect(ng).connect(lp);
}

/**
 * A breathy concert flute: a pure tone with a little octave in it, a late vibrato,
 * a hiss of breath that rides with the note, and a small "chiff" as it speaks.
 */
export function flute(ctx: Ctx, out: AudioNode, o: LeadOpts, rng: Rng): void {
  const f = midiToHz(o.midi);
  const rel = 0.5;
  const amp = gainNode(ctx, 0);
  const peak = 0.34 * o.vel;
  amp.gain.setValueAtTime(0, o.t);
  amp.gain.linearRampToValueAtTime(peak, o.t + 0.14);
  amp.gain.linearRampToValueAtTime(peak * 0.82, o.t + o.dur);
  amp.gain.exponentialRampToValueAtTime(EPS, o.t + o.dur + rel);
  const lfo = oscNode(ctx, "sine", rng.range(5, 5.6));
  const depth = gainNode(ctx, 0);
  depth.gain.setValueAtTime(0, o.t);
  depth.gain.linearRampToValueAtTime(7, o.t + Math.max(0.5, o.dur * 0.7));
  lfo.connect(depth);
  const nodes: AudioScheduledSourceNode[] = [lfo];
  const add = (type: OscillatorType, mult: number, lv: number) => {
    const os = oscNode(ctx, type, f * mult);
    depth.connect(os.detune);
    os.connect(gainNode(ctx, lv)).connect(amp);
    os.start(o.t);
    nodes.push(os);
  };
  add("sine", 1, 1);
  add("triangle", 2, 0.14);
  add("sine", 3, 0.05);
  lfo.start(o.t);
  const breath = noiseSource(ctx, "pink", o.t, o.dur + rel + 0.1, rng);
  const bb = filterNode(ctx, "bandpass", Math.min(f * 2.2, 6000), 1.6);
  breath.connect(bb).connect(gainNode(ctx, 0.5)).connect(amp);
  const ch = noiseSource(ctx, "white", o.t, 0.09, rng);
  const cb = filterNode(ctx, "bandpass", Math.min(f * 3, 7000), 2);
  const cg = gainNode(ctx, 0);
  percussiveEnv(cg.gain, o.t, 0.08 * o.vel, 0.08, 0.004);
  ch.connect(cb).connect(cg).connect(amp);
  if (o.pan !== undefined) amp.connect(panNode(ctx, o.pan)).connect(out);
  else amp.connect(out);
  stopAt(nodes, o.t + o.dur + rel + 0.1);
}

/**
 * A single ghostly voice singing the theme: detuned saws with a slow vibrato and a
 * breath of noise through vowel formants that glide from "oo" to "ah" as the note
 * opens up.
 */
export function ghostVoice(
  ctx: Ctx,
  out: AudioNode,
  o: LeadOpts,
  rng: Rng,
): void {
  const f = midiToHz(o.midi);
  const rel = 1;
  const a = VOWELS.o;
  const b = VOWELS.a;
  const src = gainNode(ctx, 1);
  const nodes: AudioScheduledSourceNode[] = [];
  const vib = oscNode(ctx, "sine", rng.range(4.8, 5.5));
  const vd = gainNode(ctx, 0);
  vd.gain.setValueAtTime(0, o.t);
  vd.gain.linearRampToValueAtTime(12, o.t + Math.max(0.6, o.dur * 0.7));
  vib.connect(vd);
  nodes.push(vib);
  for (const det of [-11, 0, 11]) {
    const os = oscNode(ctx, "sawtooth", f, det + rng.range(-2, 2));
    vd.connect(os.detune);
    os.connect(gainNode(ctx, 0.3)).connect(src);
    nodes.push(os);
  }
  const nz = noiseSource(ctx, "pink", o.t, o.dur + rel + 0.1, rng);
  nz.connect(gainNode(ctx, 0.14)).connect(src);
  const sum = gainNode(ctx, 1);
  const open = Math.min(o.dur, 1.6);
  [1, 0.7, 0.35].forEach((w, i) => {
    const bp = filterNode(ctx, "bandpass", a[i], 7);
    bp.frequency.setValueAtTime(a[i], o.t);
    bp.frequency.linearRampToValueAtTime(b[i], o.t + open);
    src
      .connect(bp)
      .connect(gainNode(ctx, 3.2 * w))
      .connect(sum);
  });
  const soft = filterNode(ctx, "lowpass", 4200, 0.5);
  const amp = gainNode(ctx, 0);
  const peak = 0.3 * o.vel;
  amp.gain.setValueAtTime(0, o.t);
  amp.gain.linearRampToValueAtTime(peak, o.t + 0.35);
  amp.gain.linearRampToValueAtTime(peak * 0.8, o.t + o.dur);
  amp.gain.exponentialRampToValueAtTime(EPS, o.t + o.dur + rel);
  sum.connect(soft).connect(amp);
  if (o.pan !== undefined) amp.connect(panNode(ctx, o.pan)).connect(out);
  else amp.connect(out);
  for (const n of nodes) n.start(o.t);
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

/* ------------------------------ murmuring voices ------------------------------ */

export type MurmurMood = "whisper" | "murmur" | "crushed" | "low";
type Onset = "s" | "t" | "h" | "none";
const ONSETS: readonly Onset[] = ["s", "t", "h", "none"];

export interface MurmurSyllable {
  vowel: string;
  /** What starts the syllable: a hiss (s), a click (t), a long breath (h) or nothing. */
  onset: Onset;
  dur: number;
  /** Pitch of the voiced part, in semitones from the base. */
  semi: number;
  /** Seconds of silence after it. */
  gap: number;
}

export interface MurmurPhrase {
  syllables: MurmurSyllable[];
  /** Whole length in seconds. */
  dur: number;
}

/** Two to six syllables of nonsense speech: it has the rhythm of talking and no words. */
export function makeMurmurPhrase(rng: Rng): MurmurPhrase {
  const n = rng.int(2, 6);
  const syllables: MurmurSyllable[] = [];
  let dur = 0;
  let semi = 0;
  for (let i = 0; i < n; i++) {
    semi = clamp(semi + rng.range(-2.5, 2.5), -6, 5);
    const sy: MurmurSyllable = {
      vowel: rng.pick(VOWEL_NAMES),
      onset: rng.weighted(ONSETS, [2, 2, 2, 3]),
      dur: rng.range(0.16, 0.38),
      semi,
      gap: rng.chance(0.2) ? rng.range(0.15, 0.4) : rng.range(0.02, 0.1),
    };
    syllables.push(sy);
    dur += sy.dur + sy.gap;
  }
  return { syllables, dur };
}

/**
 * Half-heard talking. A phrase of syllables is made of noise (and, for the voiced moods, a
 * buzzing voice) pushed through vowel formants, so it has the shape of speech and no words in
 * it. The moods make it unclear on purpose:
 *   whisper   breath only, no pitch at all
 *   murmur    a low, breathy voice under the breath
 *   crushed   a breathy whisper with only a trace of voice and a slight, soft distortion
 *             (warm saturation, no bit-crushing: it used to sound robotic)
 *   low       slowed-down formants and a very low voice: something large, speaking
 * Some phrases swell in backwards (slow rise, sudden cut), so they feel played in reverse.
 * The same `phrase` can be played again and again for the repeating, haunting effect.
 */
export function murmur(
  ctx: Ctx,
  out: AudioNode,
  o: {
    t: number;
    phrase: MurmurPhrase;
    mood: MurmurMood;
    /** Pitch of the voiced part, in Hz. */
    hz: number;
    level: number;
    pan0: number;
    pan1: number;
    /** 0..1, how much of the top end is rolled off (the later echoes are darker). */
    dark?: number;
    reverse?: boolean;
  },
  rng: Rng,
): void {
  const { phrase, mood } = o;
  const T = phrase.dur + 0.15;
  const voiced = mood !== "whisper";
  const shift = mood === "low" ? 0.78 : 1;
  const src = gainNode(ctx, 1);
  const nz = noiseSource(ctx, "white", o.t, T + 0.1, rng);
  // the whisper used to be pure noise with no pitch under it: it hissed like white noise.
  // It is now mostly breath with a faint, low voice under it, like the other moods
  nz.connect(gainNode(ctx, voiced ? 0.55 : 0.75)).connect(src);
  const nodes: AudioScheduledSourceNode[] = [];
  const saw = oscNode(ctx, "sawtooth", o.hz);
  const vib = oscNode(ctx, "sine", rng.range(3.5, 6));
  vib.connect(gainNode(ctx, 22)).connect(saw.detune);
  // the "crushed" mood is mostly breath: a buzzing voice under it sounded robotic
  saw
    .connect(
      gainNode(ctx, mood === "whisper" ? 0.12 : mood === "crushed" ? 0.1 : 0.3),
    )
    .connect(src);
  nodes.push(saw, vib);

  const first = VOWELS[phrase.syllables[0]?.vowel] ?? VOWELS.a;
  const amp = gainNode(ctx, 0);
  const chainIn = filterNode(ctx, "highpass", mood === "low" ? 110 : 240, 0.7);
  const sum = gainNode(ctx, 1);
  sum.connect(amp).connect(chainIn);
  const formants = [1, 0.6, 0.3].map((w, i) => {
    const bp = filterNode(ctx, "bandpass", first[i] * shift, 9);
    src
      .connect(bp)
      .connect(gainNode(ctx, 5 * w))
      .connect(sum);
    return bp;
  });

  // every syllable: glide the formants to its vowel, bend the pitch, shape the loudness
  amp.gain.setValueAtTime(0, o.t);
  let t = o.t;
  for (const sy of phrase.syllables) {
    const f = VOWELS[sy.vowel] ?? VOWELS.a;
    formants.forEach((bp, i) =>
      bp.frequency.setTargetAtTime(f[i] * shift, t, 0.03),
    );
    saw.frequency.setTargetAtTime(o.hz * 2 ** (sy.semi / 12), t, 0.05);
    const peak = 0.65 + 0.35 * rng.next();
    const rise = sy.onset === "h" ? 0.55 : 0.22;
    if (o.reverse) {
      amp.gain.setValueAtTime(0.0001, t);
      amp.gain.exponentialRampToValueAtTime(peak, t + sy.dur * 0.88);
      amp.gain.linearRampToValueAtTime(0, t + sy.dur);
    } else {
      amp.gain.setValueAtTime(0, t);
      amp.gain.linearRampToValueAtTime(peak, t + sy.dur * rise);
      amp.gain.linearRampToValueAtTime(peak * 0.55, t + sy.dur * 0.72);
      amp.gain.linearRampToValueAtTime(0, t + sy.dur);
    }
    // consonants: a hiss, or a dry click
    if (sy.onset === "s" || sy.onset === "t") {
      const hiss = sy.onset === "s";
      const bn = noiseSource(ctx, "white", t, 0.14, rng);
      const bf = filterNode(
        ctx,
        hiss ? "bandpass" : "highpass",
        hiss ? 3400 : 1900,
        hiss ? 1.0 : 0.7,
      );
      const bg = gainNode(ctx, 0);
      percussiveEnv(bg.gain, t, hiss ? 0.32 : 0.7, hiss ? 0.1 : 0.03, 0.004);
      bn.connect(bf).connect(bg).connect(chainIn);
    }
    t += sy.dur + sy.gap;
  }
  amp.gain.setValueAtTime(0, t + 0.01);

  // never clear: low-passed, and for some moods slightly saturated as well
  const lp = filterNode(
    ctx,
    "lowpass",
    lerp(
      mood === "whisper"
        ? 3400
        : mood === "murmur"
          ? 4200
          : mood === "low"
            ? 1800
            : 3200,
      900,
      clamp(o.dark ?? 0, 0, 1),
    ),
    0.6,
  );
  if (mood === "whisper") {
    // EQ: take the hiss off the top and add a little warmth underneath
    const tilt = filterNode(ctx, "highshelf", 2200, 0.7);
    tilt.gain.value = -7;
    const warm = filterNode(ctx, "lowshelf", 260, 0.7);
    warm.gain.value = 4;
    chainIn.connect(warm).connect(tilt).connect(lp);
  } else if (mood === "crushed") {
    // a slight, soft distortion only: warm saturation, no bit-crushing, no hard clipping
    chainIn
      .connect(gainNode(ctx, 1.7))
      .connect(shaperNode(ctx, tanhCurve(1.6)))
      .connect(gainNode(ctx, 0.5))
      .connect(lp);
  } else if (mood === "low") {
    chainIn
      .connect(gainNode(ctx, 2))
      .connect(shaperNode(ctx, tanhCurve(2)))
      .connect(gainNode(ctx, 0.5))
      .connect(lp);
  } else {
    chainIn.connect(lp);
  }
  const pan = panNode(ctx, o.pan0);
  pan.pan.setValueAtTime(o.pan0, o.t);
  pan.pan.linearRampToValueAtTime(o.pan1, o.t + T);
  lp.connect(gainNode(ctx, o.level)).connect(pan).connect(out);

  for (const n of nodes) {
    n.start(o.t);
    n.stop(o.t + T + 0.1);
  }
}

/** The moods of a spoken word: the four unclear ones, and "clear" (clean, no distortion). */
export type SpeechMood = MurmurMood | "clear" | "drone";

/** Detune of each layer of the drone voice, in cents, and how loud each one is. */
const DRONE_LAYERS: ReadonlyArray<
  [cents: number, gain: number, delay: number]
> = [
  [-24, 0.7, 0.0],
  [0, 1.0, 0.035],
  [19, 0.7, 0.08],
  [-1200 + 7, 0.55, 0.0], // an octave below, a hair flat: the weight of the drone
];

/**
 * The "drone" mood of a spoken word: the word slowed to about half speed, so it drags out
 * and drops in pitch, and played as several copies a few cents apart (plus one an octave
 * down) so they slowly beat against each other like a detuned drone. It is warm and dark:
 * soft saturation, a low-pass, and a slow swell in and out so nothing clicks. Returns how
 * long it lasts.
 */
function droneVoice(
  ctx: Ctx,
  out: AudioNode,
  o: {
    t: number;
    buffer: AudioBuffer;
    rate: number;
    level: number;
    pan0: number;
    pan1: number;
    dark?: number;
  },
  rng: Rng,
): number {
  const base = o.rate * 0.5;
  // the slowest layer sets the length
  const slowest =
    base * 2 ** (Math.min(...DRONE_LAYERS.map((l) => l[0])) / 1200);
  const dur = o.buffer.duration / slowest;
  const sum = gainNode(ctx, 1);
  const nodes: AudioScheduledSourceNode[] = [];
  for (const [cents, gain, delay] of DRONE_LAYERS) {
    const src = ctx.createBufferSource();
    src.buffer = o.buffer;
    const r = base * 2 ** (cents / 1200);
    src.playbackRate.value = r;
    // each copy drifts a little on its own, so the beating never settles
    const wob = oscNode(ctx, "sine", rng.range(0.15, 0.6));
    wob.connect(gainNode(ctx, 0.012 * r)).connect(src.playbackRate);
    src.connect(gainNode(ctx, gain)).connect(sum);
    src.start(o.t + delay);
    src.stop(o.t + delay + o.buffer.duration / r + 0.05);
    wob.start(o.t);
    wob.stop(o.t + dur + 0.2);
    nodes.push(src, wob);
  }
  // a slow swell in and out
  const amp = gainNode(ctx, 0);
  const swell = Math.min(0.35, dur * 0.25);
  amp.gain.setValueAtTime(0, o.t);
  amp.gain.linearRampToValueAtTime(1, o.t + swell);
  amp.gain.setValueAtTime(1, Math.max(o.t + swell, o.t + dur - swell * 1.4));
  amp.gain.linearRampToValueAtTime(0, o.t + dur);
  const hp = filterNode(ctx, "highpass", 55, 0.7);
  const lp = filterNode(
    ctx,
    "lowpass",
    lerp(1900, 700, clamp(o.dark ?? 0, 0, 1)),
    0.6,
  );
  sum
    .connect(amp)
    .connect(hp)
    .connect(gainNode(ctx, 1.6))
    .connect(shaperNode(ctx, tanhCurve(1.4)))
    .connect(gainNode(ctx, 0.55))
    .connect(lp);
  const pan = panNode(ctx, o.pan0);
  pan.pan.setValueAtTime(o.pan0, o.t);
  pan.pan.linearRampToValueAtTime(o.pan1, o.t + dur);
  lp.connect(gainNode(ctx, o.level * DRONE_LEVEL))
    .connect(pan)
    .connect(out);
  return dur;
}

/** Loudness of the drone voice against the other moods (it is slow and low, so it needs a lift). */
const DRONE_LEVEL = 1.0;

/**
 * Loudness of the spoken words (not the drone). Taking the hiss out of the voices also took out
 * some of what makes them audible, so the words are lifted a little: it is what lets them sit
 * above the pads and drones. Raise it if the voices are too quiet, lower it if too loud.
 */
const WORD_LEVEL = 1.5;
/** Lift (dB) at about 2 kHz, the range that carries a voice through a busy mix. */
const WORD_PRESENCE_DB = 4;

/**
 * A real recorded-in-code word (whispered by eSpeak, see soundtrackSpeech.ts). Most moods play
 * it the unclear way of the murmurs: slowed or sped, warbling in pitch, low-passed, and for
 * some moods slightly saturated. The "clear" mood is the opposite: the word as it is, with a
 * steady pitch, an open top end and a little lift where the consonants are, so it can be
 * understood. Returns how long it lasts, so the caller can space its repeats.
 */
export function speechVoice(
  ctx: Ctx,
  out: AudioNode,
  o: {
    t: number;
    buffer: AudioBuffer;
    mood: SpeechMood;
    /** Playback speed: below 1 is slower and lower. */
    rate: number;
    level: number;
    pan0: number;
    pan1: number;
    dark?: number;
  },
  rng: Rng,
): number {
  if (o.mood === "drone") return droneVoice(ctx, out, o, rng);
  const rate =
    o.rate * (o.mood === "low" ? 0.74 : o.mood === "murmur" ? 0.92 : 1);
  const dur = o.buffer.duration / rate;
  const src = ctx.createBufferSource();
  src.buffer = o.buffer;
  src.playbackRate.value = rate;
  // a slow, small wobble in the pitch: tape that is not quite steady
  const wob = oscNode(ctx, "sine", rng.range(0.4, 1.6));
  const clear = o.mood === "clear";
  wob
    .connect(gainNode(ctx, (clear ? 0.005 : 0.025) * rate))
    .connect(src.playbackRate);
  // the same lift for every mood, so the voice carries through the pads and drones
  const lift = filterNode(ctx, "peaking", 2000, 0.8);
  lift.gain.value = clear ? WORD_PRESENCE_DB * 0.4 : WORD_PRESENCE_DB;
  src.connect(lift);
  const hp = filterNode(
    ctx,
    "highpass",
    o.mood === "low" ? 90 : clear ? 130 : 180,
    0.7,
  );
  const lp = filterNode(
    ctx,
    "lowpass",
    lerp(
      clear
        ? 6400
        : o.mood === "whisper"
          ? 4600
          : o.mood === "murmur"
            ? 4500
            : o.mood === "low"
              ? 2200
              : 3400,
      900,
      clamp(o.dark ?? 0, 0, 1),
    ),
    0.6,
  );
  if (o.mood === "crushed") {
    // a slight, soft distortion only: warm saturation, no bit-crushing, no hard clipping
    lift
      .connect(hp)
      .connect(gainNode(ctx, 1.7))
      .connect(shaperNode(ctx, tanhCurve(1.6)))
      .connect(gainNode(ctx, 0.5))
      .connect(lp);
  } else if (o.mood === "low") {
    lift
      .connect(hp)
      .connect(gainNode(ctx, 2))
      .connect(shaperNode(ctx, tanhCurve(2)))
      .connect(gainNode(ctx, 0.5))
      .connect(lp);
  } else if (clear) {
    // a little lift where the consonants live, so the word stays understandable, but lower
    // and softer than before (+4 dB at 2.6 kHz made it hiss), with the top end shelved down
    // and some warmth underneath so it sits with the other voices
    const presence = filterNode(ctx, "peaking", 2200, 0.8);
    presence.gain.value = 3.5;
    const tilt = filterNode(ctx, "highshelf", 3200, 0.7);
    tilt.gain.value = -2.5;
    const warm = filterNode(ctx, "lowshelf", 260, 0.7);
    warm.gain.value = 4;
    lift.connect(hp).connect(warm).connect(presence).connect(tilt).connect(lp);
  } else if (o.mood === "whisper") {
    // the same EQ treatment: less hiss on top, a little body underneath
    const tilt = filterNode(ctx, "highshelf", 2800, 0.7);
    tilt.gain.value = -2.5;
    const warm = filterNode(ctx, "lowshelf", 260, 0.7);
    warm.gain.value = 3;
    lift.connect(hp).connect(warm).connect(tilt).connect(lp);
  } else {
    lift.connect(hp).connect(lp);
  }
  const pan = panNode(ctx, o.pan0);
  pan.pan.setValueAtTime(o.pan0, o.t);
  pan.pan.linearRampToValueAtTime(o.pan1, o.t + dur);
  // the clear words (the ones after the build-up) get the full lift; the vague, echoing ones
  // are already wrapped in reverb and delay, so a little less
  lp.connect(gainNode(ctx, o.level * WORD_LEVEL * (clear ? 1 : 0.88)))
    .connect(pan)
    .connect(out);
  src.start(o.t);
  src.stop(o.t + dur + 0.05);
  wob.start(o.t);
  wob.stop(o.t + dur + 0.05);
  return dur;
}

/* ------------------------ pulsing subs, ether and texture ------------------------ */

/** A random walk that stays between lo and hi: for things that should breathe, not jump. */
export function walkCurve(
  rng: Rng,
  n: number,
  lo: number,
  hi: number,
  step = 0.3,
): Float32Array {
  const v = new Float32Array(Math.max(2, n));
  let x = rng.next();
  for (let i = 0; i < v.length; i++) {
    x = clamp(x + (rng.next() - 0.5) * step, 0, 1);
    v[i] = lerp(lo, hi, x);
  }
  return v;
}

/** A cosine wave: it peaks at t = 0, so a pump built on it lands exactly on the beat. */
export function cosineWave(ctx: Ctx): PeriodicWave {
  return ctx.createPeriodicWave(
    new Float32Array([0, 1]),
    new Float32Array([0, 0]),
  );
}

/**
 * Turns a -1..1 wave into a 0..1 throb. `sharp` 1 is a plain round swell; higher is a
 * shorter, punchier pulse that falls away to nothing between beats.
 */
export function throbShaper(ctx: Ctx, sharp: number): WaveShaperNode {
  const n = 1024;
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    c[i] = Math.pow((x + 1) / 2, sharp);
  }
  return shaperNode(ctx, c, "none");
}

/** A long, falling sub: 84 Hz sinking to 27 Hz, with a body an octave up that dies sooner. */
export function subDrop(
  ctx: Ctx,
  out: AudioNode,
  t: number,
  vel: number,
): void {
  const amp = gainNode(ctx, 0);
  percussiveEnv(amp.gain, t, vel * 0.9, 4.4, 0.012);
  const sh = shaperNode(ctx, tanhCurve(1.5));
  amp.connect(sh).connect(out);
  const s = oscNode(ctx, "sine", 84);
  s.frequency.setValueAtTime(84, t);
  s.frequency.exponentialRampToValueAtTime(27, t + 2.4);
  s.connect(amp);
  const body = oscNode(ctx, "triangle", 54);
  body.frequency.setValueAtTime(54, t);
  body.frequency.exponentialRampToValueAtTime(34, t + 1.6);
  const bg = gainNode(ctx, 0);
  percussiveEnv(bg.gain, t, vel * 0.3, 1.8, 0.012);
  body.connect(bg).connect(sh);
  for (const n of [s, body]) {
    n.start(t);
    n.stop(t + 4.6);
  }
}

/** The breath in before a drop: a sub that rises and swells, then cuts off exactly at t + dur. */
export function subSuck(
  ctx: Ctx,
  out: AudioNode,
  o: { t: number; dur: number; level: number },
): void {
  const g = gainNode(ctx, 0);
  sweepParam(
    g.gain,
    o.t,
    o.dur,
    (x) => o.level * Math.pow(x, 2.2) * smoothstep((1 - x) / 0.03),
    96,
  );
  g.connect(out);
  const a = oscNode(ctx, "sine", 27);
  a.frequency.setValueAtTime(27, o.t);
  a.frequency.exponentialRampToValueAtTime(62, o.t + o.dur);
  const b = oscNode(ctx, "triangle", 54);
  b.frequency.setValueAtTime(54, o.t);
  b.frequency.exponentialRampToValueAtTime(124, o.t + o.dur);
  a.connect(g);
  b.connect(gainNode(ctx, 0.25)).connect(g);
  for (const n of [a, b]) {
    n.start(o.t);
    n.stop(o.t + o.dur + 0.05);
  }
}

export interface EtherOpts {
  t: number;
  dur: number;
  /** Hz of the lowest partial. */
  base: number;
  level: number;
  /** How many partials, 3..10. */
  partials: number;
  /** 0..1: how far the partials wander across the stereo field. */
  motion: number;
}

/** Ratios that are part consonant (1.5, 2, 3) and part inharmonic (3.51, 4.17, 5.43...). */
const ETHER_RATIOS = [1, 1.5, 2.01, 2.99, 3.51, 4.17, 5.43, 6.79, 8.12, 9.64];

/**
 * A cloud of glass: a handful of pure partials that each breathe on their own random
 * walk, drift a few cents and slide slowly across the stereo field. They never form a
 * melody or a rhythm; the ear just hears a shimmering, slowly changing light.
 */
export function etherCloud(
  ctx: Ctx,
  out: AudioNode,
  o: EtherOpts,
  rng: Rng,
): void {
  const n = clamp(Math.round(o.partials), 3, ETHER_RATIOS.length);
  const pts = clamp(Math.ceil(o.dur * 3), 24, 160);
  const nodes: AudioScheduledSourceNode[] = [];
  for (let i = 0; i < n; i++) {
    const hz = o.base * ETHER_RATIOS[i] * (1 + rng.range(-0.003, 0.003));
    if (hz > 9500) continue;
    const os = oscNode(ctx, i % 3 === 2 ? "triangle" : "sine", hz);
    const drift = oscNode(ctx, "sine", rng.range(0.02, 0.11));
    drift.connect(gainNode(ctx, rng.range(4, 14))).connect(os.detune);

    const walk = walkCurve(rng, pts, 0.05, 1, 0.22);
    const lv = (o.level / Math.sqrt(n)) * (1 / (1 + 0.18 * i));
    const curve = new Float32Array(pts);
    for (let k = 0; k < pts; k++)
      curve[k] =
        lv * walk[k] * Math.pow(swellShape(k / (pts - 1), 0.32, 0.38), 1.3);
    const g = gainNode(ctx, 0);
    g.gain.setValueCurveAtTime(curve, o.t, o.dur);

    const pan = panNode(ctx, rng.range(-0.9, 0.9) * (0.5 + 0.5 * o.motion));
    const panLfo = oscNode(ctx, "sine", rng.range(0.025, 0.12));
    panLfo.connect(gainNode(ctx, 0.15 + 0.4 * o.motion)).connect(pan.pan);

    os.connect(g).connect(pan).connect(out);
    for (const x of [os, drift, panLfo]) {
      x.start(o.t);
      nodes.push(x);
    }
  }
  stopAt(nodes, o.t + o.dur + 0.1);
}

export interface ChoirOpts {
  t: number;
  dur: number;
  midi: number;
  level: number;
  from: string;
  to: string;
  pan: number;
}

/**
 * One voice of a ghost choir: four detuned saws with a slow, uneven vibrato and a
 * breath of noise, pushed through three vowel formants that glide from one vowel to
 * another while the whole thing swells in and out over many seconds.
 */
export function choirVoice(
  ctx: Ctx,
  out: AudioNode,
  o: ChoirOpts,
  rng: Rng,
): void {
  const a = VOWELS[o.from] ?? VOWELS.a;
  const b = VOWELS[o.to] ?? VOWELS.o;
  const f = midiToHz(o.midi);
  const src = gainNode(ctx, 1);
  const nodes: AudioScheduledSourceNode[] = [];

  const vib = oscNode(ctx, "sine", rng.range(4.6, 5.6));
  const vibDepth = gainNode(ctx, 0);
  vibDepth.gain.setValueAtTime(0, o.t);
  vibDepth.gain.linearRampToValueAtTime(9, o.t + o.dur * 0.5);
  vib.connect(vibDepth);
  const sway = oscNode(ctx, "sine", rng.range(0.13, 0.31));
  const swayDepth = gainNode(ctx, 14);
  sway.connect(swayDepth);
  nodes.push(vib, sway);

  for (const det of [-14, -5, 6, 15]) {
    const os = oscNode(ctx, "sawtooth", f, det + rng.range(-2, 2));
    vibDepth.connect(os.detune);
    swayDepth.connect(os.detune);
    os.connect(gainNode(ctx, 0.22)).connect(src);
    nodes.push(os);
  }
  const nz = noiseSource(ctx, "pink", o.t, o.dur + 0.1, rng);
  nz.connect(gainNode(ctx, 0.2)).connect(src);

  const sum = gainNode(ctx, 1);
  [1, 0.7, 0.35].forEach((w, i) => {
    const bp = filterNode(ctx, "bandpass", a[i], 7);
    bp.frequency.setValueAtTime(a[i], o.t);
    bp.frequency.linearRampToValueAtTime(b[i], o.t + o.dur);
    src
      .connect(bp)
      .connect(gainNode(ctx, 3.2 * w))
      .connect(sum);
  });
  const soft = filterNode(ctx, "lowpass", 4200, 0.5);
  const amp = gainNode(ctx, 0);
  sweepParam(
    amp.gain,
    o.t,
    o.dur,
    (x) => o.level * Math.pow(swellShape(x, 0.45, 0.45), 1.25),
    128,
  );
  sum.connect(soft).connect(amp).connect(panNode(ctx, o.pan)).connect(out);
  for (const n of nodes) n.start(o.t);
  stopAt(nodes, o.t + o.dur + 0.1);
}

/** One tiny glassy sparkle: a pure tone that blooms for a moment and dies away. */
export function grain(
  ctx: Ctx,
  out: AudioNode,
  o: {
    t: number;
    hz: number;
    dur: number;
    level: number;
    pan: number;
    wave?: OscillatorType;
  },
): void {
  const os = oscNode(ctx, o.wave ?? "sine", o.hz);
  const g = gainNode(ctx, 0);
  g.gain.setValueAtTime(0, o.t);
  g.gain.linearRampToValueAtTime(o.level, o.t + o.dur * 0.18);
  g.gain.exponentialRampToValueAtTime(EPS, o.t + o.dur);
  os.connect(g).connect(panNode(ctx, o.pan)).connect(out);
  os.start(o.t);
  os.stop(o.t + o.dur + 0.02);
}

export interface PipeOpts {
  t: number;
  dur: number;
  /** Where the pipe is tuned, and when it glides there. The first entry sets the start. */
  schedule: Array<{ t: number; hz: number }>;
  q: number;
  level: number;
  /** Breathing rate in Hz (a full in-and-out takes 1 / rate seconds). */
  rate: number;
  pan: number;
}

/**
 * Wind blowing across a pipe: pink noise through a very sharp resonance (and a fainter
 * one a twelfth above) that glides to each new chord, with a slow breath in the level.
 */
export function breathPipe(
  ctx: Ctx,
  out: AudioNode,
  o: PipeOpts,
  rng: Rng,
): void {
  const nz = noiseSource(ctx, "pink", o.t, o.dur + 0.1, rng);
  const sum = gainNode(ctx, 1);
  const makeup = 0.6 * Math.sqrt(o.q);
  [
    { mult: 1, w: 1 },
    { mult: 3, w: 0.35 },
  ].forEach(({ mult, w }) => {
    const bp = filterNode(ctx, "bandpass", o.schedule[0].hz * mult, o.q);
    o.schedule.forEach((p, i) => {
      if (i === 0) bp.frequency.setValueAtTime(p.hz * mult, o.t);
      else bp.frequency.setTargetAtTime(p.hz * mult, p.t, 0.9);
    });
    nz.connect(bp)
      .connect(gainNode(ctx, makeup * w))
      .connect(sum);
  });
  const breath = gainNode(ctx, 0.55 * o.level);
  const lfo = oscNode(ctx, "sine", o.rate);
  lfo.connect(gainNode(ctx, 0.45 * o.level)).connect(breath.gain);
  lfo.start(o.t);
  stopAt([lfo], o.t + o.dur + 0.1);
  sum.connect(breath).connect(panNode(ctx, o.pan)).connect(out);
}

/* --------------------------------- guitars --------------------------------- */
// Three electric-guitar voices, all from oscillators pushed through a distortion curve and
// a "cabinet" (a mid bump and a low-pass). Nothing here is a sample.

const guitarCurves = new Map<number, Float32Array<ArrayBuffer>>();
/** The distortion curve depends only on the drive, so each drive is made once. */
function guitarCurve(drive: number): Float32Array<ArrayBuffer> {
  const key = Math.round(drive * 2) / 2;
  let c = guitarCurves.get(key);
  if (!c) guitarCurves.set(key, (c = tanhCurve(key)));
  return c;
}

export interface GuitarChugOpts {
  t: number;
  midi: number;
  /** Length of the note in seconds (the longest it can ring). */
  dur: number;
  level: number;
  /** 0..1: how hard the amp is pushed. */
  drive: number;
  /** 0 = ringing, 1 = tight palm mute (the note dies almost at once). */
  mute: number;
  /** Cabinet low-pass, in Hz. */
  cutoff: number;
  /** Add the octave above (a fatter, heavier sound). */
  octave?: boolean;
  /** Add the fifth (a power chord). */
  fifth?: boolean;
  /** Hold the note, then stop it dead instead of letting it die away (the explosion). */
  choke?: boolean;
  pan?: number;
}

/** A heavy distorted guitar note or power chord: the riff and its explosion. */
export function guitarChug(ctx: Ctx, out: AudioNode, o: GuitarChugOpts): void {
  const f = midiToHz(o.midi);
  const mix = gainNode(ctx, 1);
  const nodes: AudioScheduledSourceNode[] = [];
  const add = (type: OscillatorType, hz: number, det: number, lv: number) => {
    const os = oscNode(ctx, type, hz, det);
    os.connect(gainNode(ctx, lv)).connect(mix);
    os.start(o.t);
    nodes.push(os);
  };
  add("sawtooth", f, -6, 0.34);
  add("sawtooth", f, 6, 0.34);
  add("square", f / 2, 0, 0.22); // the chunk underneath
  if (o.fifth) {
    add("sawtooth", f * 1.4983, -5, 0.28);
    add("sawtooth", f * 1.4983, 5, 0.28);
  }
  if (o.octave) add("sawtooth", f * 2, 3, 0.2);

  const hp = filterNode(ctx, "highpass", 75, 0.7);
  const dist = shaperNode(ctx, guitarCurve(2.5 + 15 * clamp(o.drive, 0, 1)));
  const mid = filterNode(ctx, "peaking", 1100, 0.9);
  mid.gain.value = 5;
  const cab = filterNode(ctx, "lowpass", o.cutoff, 0.8);
  const open = !o.choke && o.mute < 0.5;
  // open chords hold for their whole length and overlap the next one
  const ring = Math.max(
    0.1,
    o.choke
      ? o.dur
      : open
        ? o.dur * 1.15 + 0.9
        : o.dur * lerp(1.3, 0.55, o.mute),
  );
  // the cabinet closes a little as the note dies: that is the "chug"
  cab.frequency.setValueAtTime(o.cutoff, o.t);
  cab.frequency.exponentialRampToValueAtTime(
    Math.max(300, o.cutoff * (0.4 + 0.4 * (1 - o.mute))),
    o.t + ring,
  );

  const amp = gainNode(ctx, 0);
  const peak = Math.max(EPS * 2, o.level);
  amp.gain.setValueAtTime(0, o.t);
  amp.gain.linearRampToValueAtTime(peak, o.t + 0.004);
  if (o.choke) {
    amp.gain.exponentialRampToValueAtTime(peak * 0.45, o.t + ring);
    amp.gain.linearRampToValueAtTime(0, o.t + ring + 0.5);
  } else if (open) {
    // an open distorted chord SUSTAINS: the amp compresses it, so it must not die like a pluck
    amp.gain.linearRampToValueAtTime(peak * 0.8, o.t + 0.03);
    amp.gain.linearRampToValueAtTime(
      peak * 0.7,
      o.t + Math.max(0.05, ring * 0.9),
    );
    amp.gain.linearRampToValueAtTime(0, o.t + ring + 1.2);
  } else {
    amp.gain.exponentialRampToValueAtTime(peak * 0.5, o.t + 0.03);
    amp.gain.exponentialRampToValueAtTime(EPS, o.t + ring + 0.04);
  }

  mix.connect(hp).connect(dist).connect(mid).connect(cab).connect(amp);
  if (o.pan !== undefined) amp.connect(panNode(ctx, o.pan)).connect(out);
  else amp.connect(out);
  stopAt(nodes, o.t + ring + 1.3);
}

export interface GuitarScreechOpts {
  t: number;
  dur: number;
  midi: number;
  level: number;
  /** Semitones it climbs into its pitch over the note (negative: it falls into it). */
  glide: number;
  /** How far it swirls from side to side and in tone, 0..1. */
  swirl: number;
  /** Swirl speed in Hz. */
  rate: number;
  /** 0..1: how distorted. */
  drive: number;
  /** Swell all the way to the end and be cut dead there (the lead-in to an explosion). */
  cut?: boolean;
}

/** A distorted, feedback-like screech that swirls around the stereo field. */
export function guitarScreech(
  ctx: Ctx,
  out: AudioNode,
  o: GuitarScreechOpts,
  rng: Rng,
): void {
  const f = midiToHz(o.midi);
  const f0 = f * Math.pow(2, -o.glide / 12);
  const mix = gainNode(ctx, 1);

  // vibrato that grows, so the note starts steady and ends wild
  const vib = oscNode(ctx, "sine", 5.4 + rng.range(-0.4, 0.4));
  const vibDepth = gainNode(ctx, 0);
  vibDepth.gain.setValueAtTime(0, o.t);
  vibDepth.gain.linearRampToValueAtTime(34, o.t + Math.min(1.6, o.dur * 0.6));
  vib.connect(vibDepth);
  vib.start(o.t);
  const nodes: AudioScheduledSourceNode[] = [vib];

  const add = (type: OscillatorType, mult: number, det: number, lv: number) => {
    const os = oscNode(ctx, type, f0 * mult, det);
    if (o.glide !== 0) {
      os.frequency.setValueAtTime(f0 * mult, o.t);
      os.frequency.exponentialRampToValueAtTime(f * mult, o.t + o.dur * 0.6);
    }
    vibDepth.connect(os.detune);
    os.connect(gainNode(ctx, lv)).connect(mix);
    os.start(o.t);
    nodes.push(os);
  };
  add("triangle", 1, -9, 0.5);
  add("triangle", 1, 9, 0.5);
  add("sine", 2, 0, 0.35); // the harmonic that screams
  add("sine", 3, 0, 0.12);

  const dist = shaperNode(ctx, guitarCurve(4 + 14 * clamp(o.drive, 0, 1)));
  // a resonance that drifts around the second harmonic: the tonal half of the swirl
  const res = filterNode(ctx, "peaking", Math.min(f * 2, 9000), 5);
  res.gain.value = 9;
  const sweep = oscNode(ctx, "sine", o.rate * 0.8);
  sweep.connect(gainNode(ctx, f * 0.9 * o.swirl)).connect(res.frequency);
  sweep.start(o.t);
  nodes.push(sweep);
  const hp = filterNode(ctx, "highpass", Math.min(900, f * 0.7), 0.7);

  const amp = gainNode(ctx, 0);
  let tail: number;
  if (o.cut) {
    sweepParam(amp.gain, o.t, o.dur, (x) => o.level * Math.pow(x, 1.6));
    amp.gain.setValueAtTime(0, o.t + o.dur + 0.01);
    tail = 0.05;
  } else {
    const atk = Math.min(o.dur * 0.45, 1.6);
    amp.gain.setValueAtTime(0, o.t);
    amp.gain.linearRampToValueAtTime(o.level, o.t + atk);
    amp.gain.setValueAtTime(o.level, o.t + o.dur * 0.62);
    amp.gain.exponentialRampToValueAtTime(EPS, o.t + o.dur + 1.2);
    tail = 1.3;
  }

  // the stereo swirl: a slow pan that goes one way or the other
  const panner = ctx.createStereoPanner();
  const lfo = oscNode(ctx, "sine", o.rate);
  lfo
    .connect(gainNode(ctx, (rng.chance(0.5) ? 1 : -1) * clamp(o.swirl, 0, 1)))
    .connect(panner.pan);
  lfo.start(o.t);
  nodes.push(lfo);

  mix.connect(dist).connect(res).connect(hp).connect(amp).connect(panner);
  panner.connect(out);
  stopAt(nodes, o.t + o.dur + tail + 0.1);
}

export interface GuitarLeadOpts {
  t: number;
  dur: number;
  midi: number;
  /** 0..1 */
  vel: number;
  /** 0..1: how overdriven (low = nearly clean and glassy). */
  drive: number;
  pan?: number;
}

/** A slow, singing, lightly overdriven lead: a volume swell, a scoop up into the note, late vibrato. */
export function guitarLead(ctx: Ctx, out: AudioNode, o: GuitarLeadOpts): void {
  const f = midiToHz(o.midi);
  const rel = 0.8;
  const hold = Math.max(0.25, o.dur);
  const mix = gainNode(ctx, 1);

  const vib = oscNode(ctx, "sine", 4.7);
  const depth = gainNode(ctx, 0);
  depth.gain.setValueAtTime(0, o.t);
  depth.gain.setValueAtTime(0, o.t + 0.35);
  depth.gain.linearRampToValueAtTime(24, o.t + Math.max(1, hold * 0.8));
  vib.connect(depth);
  vib.start(o.t);
  const nodes: AudioScheduledSourceNode[] = [vib];

  const add = (type: OscillatorType, mult: number, det: number, lv: number) => {
    const os = oscNode(ctx, type, f * mult, det);
    // it slides up into the note from just below it
    os.frequency.setValueAtTime(f * mult * Math.pow(2, -0.9 / 12), o.t);
    os.frequency.exponentialRampToValueAtTime(f * mult, o.t + 0.13);
    depth.connect(os.detune);
    os.connect(gainNode(ctx, lv)).connect(mix);
    os.start(o.t);
    nodes.push(os);
  };
  add("sawtooth", 1, -3, 0.22);
  add("sawtooth", 1, 3, 0.22);
  add("triangle", 1, 0, 0.7);
  add("sine", 0.5, 0, 0.18); // warmth underneath

  const pre = filterNode(ctx, "lowpass", 1100 + 700 * o.vel, 0.7);
  const dist = shaperNode(ctx, guitarCurve(3 + 4 * clamp(o.drive, 0, 1)));
  const cab = filterNode(ctx, "lowpass", 2300, 0.7);
  const amp = gainNode(ctx, 0);
  const peak = 0.3 * o.vel;
  amp.gain.setValueAtTime(0, o.t);
  amp.gain.linearRampToValueAtTime(peak, o.t + 0.08);
  amp.gain.linearRampToValueAtTime(peak * 0.85, o.t + hold);
  amp.gain.exponentialRampToValueAtTime(EPS, o.t + hold + rel);

  mix.connect(pre).connect(dist).connect(cab).connect(amp);
  if (o.pan !== undefined) amp.connect(panNode(ctx, o.pan)).connect(out);
  else amp.connect(out);
  stopAt(nodes, o.t + hold + rel + 0.1);
}
