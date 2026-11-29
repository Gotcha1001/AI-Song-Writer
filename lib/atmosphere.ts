// lib/atmosphere.ts
// The ambient bed that runs underneath the whole song.
//
// Everything else in the band is sampled; this is the one SYNTHESIZED layer, on
// purpose: a sampled note always fades away, but a bed has to keep breathing for
// as long as the song lasts. It has a CHARACTER per genre:
//
//   mystic      (default) a warm, mystical bed: four slow pad voices, a soft
//               drone, high glassy shimmer in a dark echo, a little wind.
//   industrial  the Nine Inch Nails kind of ambience. Cold, detuned saw / square
//               pads pushed through a distortion stage, a sub drone, a minor-2nd
//               shimmer that never quite resolves, a mains hum, a dirty noise
//               bed with a slow tape wobble, random static crackle and now and
//               then a distant metallic clank in the reverb.
//   dark        (metal, dubstep) a low, heavy bed: sub drone and a dark pad that
//               swells, almost no sparkle.
//   trance      a bright, wide supersaw-style pad with a slow filter sweep and
//               a glittering dotted echo.
//
// All of it goes through the session's own reverb (session.wet), so it sits in the
// same room as the band. The bed follows the song's chords (setChord) and its
// loudness is set by the player (setLevel): bigger when the band is small (intro,
// bridge, outro), lower under a full chorus.
//
// Nothing is created until createAtmosphere() is called, and stop() ends every
// oscillator and timer, so nothing keeps running after the song.
import { chordTones, midiToHz } from "@/lib/music";
import type { Session } from "@/lib/audioEngine";

export type AtmosphereCharacter = "mystic" | "industrial" | "dark" | "trance";

export interface Atmosphere {
  /** Glide the pad to this chord at `when` (AudioContext time). `settle` = seconds to arrive. */
  setChord(chord: string, when: number, settle?: number): void;
  /** True once a chord has been set (the player calls setChord until it is). */
  hasChord(): boolean;
  /** Fade the whole bed to `level` (0 = silent, 1 = as designed) over about `seconds`. */
  setLevel(level: number, when: number, seconds?: number): void;
  /** Fade out and stop every oscillator. Safe to call more than once. */
  stop(fade?: number): void;
}

type PadPart = [OscillatorType, number, number]; // waveform, level, detune (cents)

interface CharacterCfg {
  /** Overall loudness of the bed at level 1. */
  baseGain: number;
  /** Where the four pad voices sit (MIDI): an open, wide voicing. */
  centers: number[];
  pans: number[];
  /** Waveforms stacked in every pad voice. */
  parts: PadPart[];
  voiceGain: number;
  /** Pad low-pass: cutoff, how far the two slow LFOs move it, and its resonance. */
  lpBase: number;
  lpSweep: [number, number];
  lpQ: number;
  /** Drive of the distortion stage after pad + drone (0 = clean). */
  dirt: number;
  /** Drone: waveform of the upper partner and the level of both voices. */
  droneType: OscillatorType;
  drone: [number, number];
  /** High "stars" and their echo; level 0 turns them off. */
  shimmer: number;
  shimmerDissonant: boolean;
  echo: ReadonlyArray<readonly [number, number]>; // [delay seconds, pan]
  echoFeedback: number;
  echoLp: number;
  /** Noise bed: wind (band-passed), its level, how far it drifts, and the extras. */
  air: { level: number; hz: number; drift: number; q: number };
  /** Slow pitch wobble of the pad, in cents (tape / failing machine). */
  wobble: number;
  /** Industrial extras. */
  hum: boolean;
  rumble: number;
  hiss: number;
  crackle: boolean;
  clanks: boolean;
}

const CHARACTERS: Record<AtmosphereCharacter, CharacterCfg> = {
  mystic: {
    baseGain: 0.3,
    centers: [52, 59, 64, 71], // E3 B3 E4 B4
    pans: [-0.55, -0.2, 0.25, 0.6],
    parts: [
      ["triangle", 0.5, -7],
      ["sine", 0.5, 5],
      ["sawtooth", 0.14, 11],
    ],
    voiceGain: 0.11,
    lpBase: 1300,
    lpSweep: [450, 300],
    lpQ: 0.4,
    dirt: 0,
    droneType: "sine",
    drone: [0.15, 0.05],
    shimmer: 0.045,
    shimmerDissonant: false,
    echo: [
      [0.43, -0.75],
      [0.67, 0.75],
    ],
    echoFeedback: 0.52,
    echoLp: 4200,
    air: { level: 0.03, hz: 1800, drift: 700, q: 1.2 },
    wobble: 0,
    hum: false,
    rumble: 0,
    hiss: 0,
    crackle: false,
    clanks: false,
  },

  industrial: {
    baseGain: 0.36,
    centers: [45, 52, 57, 64], // A2 E3 A3 E4: low, cold, close together
    pans: [-0.7, -0.25, 0.3, 0.75],
    parts: [
      ["sawtooth", 0.5, -13],
      ["square", 0.18, 9],
      ["sawtooth", 0.34, 17],
    ],
    voiceGain: 0.1,
    lpBase: 640,
    lpSweep: [260, 180],
    lpQ: 3.2, // a resonant, vocal "wah" that opens and closes very slowly
    dirt: 3.4,
    droneType: "sawtooth",
    drone: [0.26, 0.05],
    shimmer: 0.03,
    shimmerDissonant: true,
    echo: [
      [0.31, -0.8],
      [0.53, 0.8],
    ],
    echoFeedback: 0.6,
    echoLp: 2300,
    air: { level: 0.06, hz: 900, drift: 520, q: 2.4 },
    wobble: 14,
    hum: true,
    rumble: 0.09,
    hiss: 0.012,
    crackle: true,
    clanks: true,
  },

  dark: {
    baseGain: 0.34,
    centers: [40, 47, 52, 59], // E2 B2 E3 B3
    pans: [-0.5, -0.15, 0.2, 0.5],
    parts: [
      ["sawtooth", 0.3, -9],
      ["triangle", 0.5, 6],
    ],
    voiceGain: 0.1,
    lpBase: 520,
    lpSweep: [200, 140],
    lpQ: 1.2,
    dirt: 1.6,
    droneType: "triangle",
    drone: [0.3, 0.06],
    shimmer: 0,
    shimmerDissonant: false,
    echo: [[0.5, -0.6]],
    echoFeedback: 0.4,
    echoLp: 1800,
    air: { level: 0.018, hz: 500, drift: 250, q: 1 },
    wobble: 5,
    hum: false,
    rumble: 0.06,
    hiss: 0,
    crackle: false,
    clanks: false,
  },

  trance: {
    baseGain: 0.3,
    centers: [57, 64, 69, 76], // A3 E4 A4 E5
    pans: [-0.8, -0.3, 0.3, 0.8],
    parts: [
      ["sawtooth", 0.3, -16],
      ["sawtooth", 0.3, 0],
      ["sawtooth", 0.3, 16],
    ],
    voiceGain: 0.075,
    lpBase: 2700,
    lpSweep: [1100, 600],
    lpQ: 0.8,
    dirt: 0,
    droneType: "sine",
    drone: [0.1, 0.03],
    shimmer: 0.05,
    shimmerDissonant: false,
    echo: [
      [0.375, -0.7],
      [0.5, 0.7],
    ],
    echoFeedback: 0.45,
    echoLp: 6500,
    air: { level: 0.022, hz: 3200, drift: 1400, q: 0.9 },
    wobble: 0,
    hum: false,
    rumble: 0,
    hiss: 0,
    crackle: false,
    clanks: false,
  },
};

const mod = (n: number, m: number) => ((n % m) + m) % m;

/** The note with pitch class `pc` that is closest to `center` (MIDI). */
function nearest(pc: number, center: number): number {
  const below = center - mod(center - pc, 12);
  return center - below <= below + 12 - center ? below : below + 12;
}

export interface PadVoicing {
  /** Four pad notes (MIDI), one per voice. */
  pad: number[];
  /** The drone: the chord's bass note in C2..B2. */
  drone: number;
  /** Two high shimmer notes. */
  shimmer: number[];
}

/**
 * The notes of the bed for one chord. Voices keep to fixed registers, so the
 * movement from chord to chord is always small (good voice leading for free).
 * The industrial bed adds the minor 2nd above the root (and keeps the shimmer
 * on it), the note that makes a minor chord feel menacing.
 */
export function padVoicing(
  chord: string,
  character: AtmosphereCharacter = "mystic",
): PadVoicing | null {
  const t = chordTones(chord);
  if (!t) return null;
  const cfg = CHARACTERS[character];
  const [root, third, fifth, ...extras] = t.pcs;
  const flat2 = mod(root + 1, 12);
  // root, fifth, third, then the seventh / ninth: open and airy
  // (industrial: root, fifth, the minor 2nd, third: tight and unresolved)
  const order =
    character === "industrial"
      ? [root, fifth, flat2, third, ...extras]
      : character === "trance"
        ? [root, third, fifth, ...extras]
        : [root, fifth, third, ...extras];
  return {
    pad: cfg.centers.map((c, i) => nearest(order[i % order.length], c)),
    drone: 36 + mod(t.bass - 36, 12),
    // a fifth up high; if the chord has no plain fifth (dim, aug) use the root
    shimmer:
      character === "industrial"
        ? [nearest(flat2, 84), nearest(fifth, 91)]
        : [nearest(root, 84), nearest(t.intervals[2] === 7 ? fifth : root, 91)],
  };
}

/** Soft, dark noise (pink-ish), looped. Seeded so it is the same every time. */
function noiseBuffer(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  let seed = 12345;
  const rnd = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296 - 0.5;
  };
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < len; i++) {
      const w = rnd();
      b0 = 0.99765 * b0 + w * 0.099046;
      b1 = 0.963 * b1 + w * 0.2965164;
      b2 = 0.57 * b2 + w * 1.0526913;
      d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.5;
    }
    // a short fade at both ends so the loop point never clicks
    const f = Math.floor(ctx.sampleRate * 0.05);
    for (let i = 0; i < f; i++) {
      d[i] *= i / f;
      d[len - 1 - i] *= i / f;
    }
  }
  return buf;
}

/** A tanh soft-clip curve: the "dirt" of the industrial and dark beds. */
function dirtCurve(drive: number): Float32Array<ArrayBuffer> {
  const n = 2048;
  const curve = new Float32Array(n);
  const norm = Math.tanh(drive);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * drive) / norm;
  }
  return curve;
}

export function createAtmosphere(
  session: Session,
  character: AtmosphereCharacter = "mystic",
): Atmosphere {
  const ctx = session.ctx;
  const cfg = CHARACTERS[character];
  const sources: AudioScheduledSourceNode[] = [];
  const timers: ReturnType<typeof setTimeout>[] = [];
  let stopped = false;
  let current: string | null = null;

  const gain = (v: number) => {
    const g = ctx.createGain();
    g.gain.value = v;
    return g;
  };
  const osc = (type: OscillatorType, hz = 220, detune = 0) => {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = hz;
    o.detune.value = detune;
    sources.push(o);
    return o;
  };
  /** A slow sine that moves an AudioParam by +-depth. */
  const lfo = (rate: number, depth: number, target: AudioParam) => {
    const o = osc("sine", rate);
    o.connect(gain(depth)).connect(target);
  };

  /* ---- output: dry into the mix, and a generous send into the room ---- */
  const master = gain(0); // faded in by the player (setLevel)
  master.connect(gain(0.7)).connect(session.input);
  master.connect(gain(1)).connect(session.wet);

  /* ---- the dirt stage: pad and drone go through it, the noise and sparkle do not ---- */
  const tonal = gain(1);
  if (cfg.dirt > 0) {
    const shaper = ctx.createWaveShaper();
    shaper.curve = dirtCurve(cfg.dirt);
    shaper.oversample = "2x";
    const afterDirt = ctx.createBiquadFilter();
    afterDirt.type = "lowpass";
    afterDirt.frequency.value = character === "industrial" ? 3200 : 2200;
    afterDirt.Q.value = 0.5;
    tonal.connect(shaper).connect(afterDirt).connect(gain(0.8)).connect(master);
  } else {
    tonal.connect(master);
  }

  /* ---- pad ---- */
  const padLp = ctx.createBiquadFilter();
  padLp.type = "lowpass";
  padLp.frequency.value = cfg.lpBase;
  padLp.Q.value = cfg.lpQ;
  padLp.connect(tonal);
  lfo(0.043, cfg.lpSweep[0], padLp.frequency); // the filter slowly opens and closes
  lfo(0.017, cfg.lpSweep[1], padLp.frequency);

  const padOscs: OscillatorNode[][] = cfg.centers.map((_, i) => {
    const vg = gain(cfg.voiceGain);
    // every voice swells in and out on its own cycle
    lfo(0.05 + i * 0.019, cfg.voiceGain * 0.36, vg.gain);
    const pan = ctx.createStereoPanner();
    pan.pan.value = cfg.pans[i];
    vg.connect(pan).connect(padLp);
    return cfg.parts.map(([type, level, detune]) => {
      const o = osc(type, 220, detune);
      if (cfg.wobble > 0) lfo(0.23 + i * 0.07, cfg.wobble, o.detune); // tape wobble
      o.connect(gain(level)).connect(vg);
      return o;
    });
  });

  /* ---- drone: the bass note ---- */
  const droneOscs = [osc("sine"), osc(cfg.droneType)];
  droneOscs[0].connect(gain(cfg.drone[0])).connect(tonal);
  droneOscs[1].connect(gain(cfg.drone[1])).connect(tonal); // an octave above, barely there

  /* ---- shimmer: high stars into a long, dark ping-pong echo ---- */
  const shimOscs: OscillatorNode[] = [];
  if (cfg.shimmer > 0) {
    const shimIn = gain(1);
    shimOscs.push(osc("sine"), osc(cfg.shimmerDissonant ? "triangle" : "sine"));
    shimOscs.forEach((o, i) => {
      const sg = gain(cfg.shimmer);
      lfo(0.06 + i * 0.045, cfg.shimmer * 0.78, sg.gain); // fades in and out like twinkling
      o.connect(sg).connect(shimIn);
    });
    shimIn.connect(gain(0.35)).connect(master);
    cfg.echo.forEach(([time, pan]) => {
      const d = ctx.createDelay(1);
      d.delayTime.value = time;
      const fb = gain(cfg.echoFeedback);
      const fbLp = ctx.createBiquadFilter();
      fbLp.type = "lowpass";
      fbLp.frequency.value = cfg.echoLp; // each repeat is darker than the last
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      shimIn.connect(d);
      d.connect(fb).connect(fbLp).connect(d);
      d.connect(gain(0.8)).connect(p).connect(master);
    });
  }

  /* ---- noise: wind that drifts up and down (and, for industrial, the machine room) ---- */
  const noise = noiseBuffer(ctx, 4);
  const noiseSource = () => {
    const n = ctx.createBufferSource();
    n.buffer = noise;
    n.loop = true;
    sources.push(n);
    return n;
  };

  const air = noiseSource();
  const bp = ctx.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.value = cfg.air.hz;
  bp.Q.value = cfg.air.q;
  lfo(0.037, cfg.air.drift, bp.frequency);
  const airGain = gain(cfg.air.level);
  lfo(0.06, cfg.air.level * 0.6, airGain.gain);
  air.connect(bp).connect(airGain).connect(master);

  if (cfg.rumble > 0) {
    // a low, slow rumble, like a big machine in the next room
    const r = noiseSource();
    const rl = ctx.createBiquadFilter();
    rl.type = "lowpass";
    rl.frequency.value = 110;
    rl.Q.value = 0.9;
    const rg = gain(cfg.rumble);
    lfo(0.05, cfg.rumble * 0.5, rg.gain);
    r.playbackRate.value = 0.7;
    r.connect(rl).connect(rg).connect(master);
  }

  if (cfg.hiss > 0) {
    // thin, cold hiss on top: dirty tape
    const h = noiseSource();
    const hh = ctx.createBiquadFilter();
    hh.type = "highpass";
    hh.frequency.value = 5200;
    const hg = gain(cfg.hiss);
    lfo(0.09, cfg.hiss * 0.6, hg.gain);
    h.playbackRate.value = 1.9;
    h.connect(hh).connect(hg).connect(master);
  }

  if (cfg.hum) {
    // mains hum: a buzzing 50 Hz with a few harmonics, very low
    const buzz = osc("sawtooth", 50);
    const buzzLp = ctx.createBiquadFilter();
    buzzLp.type = "lowpass";
    buzzLp.frequency.value = 420;
    const buzzGain = gain(0.022);
    lfo(0.07, 0.01, buzzGain.gain);
    buzz.connect(buzzLp).connect(buzzGain).connect(master);
    const hum2 = osc("sine", 100);
    hum2.connect(gain(0.012)).connect(master);
  }

  /* ---- industrial random events: static crackle and distant metallic clanks ---- */
  const later = (fn: () => void, ms: number) => {
    const id = setTimeout(() => {
      if (!stopped) fn();
    }, ms);
    timers.push(id);
    if (timers.length > 64) timers.splice(0, timers.length - 32);
  };

  const crackle = () => {
    // a few short bursts of filtered noise, like a failing cable
    const t = ctx.currentTime + 0.02;
    const bursts = 1 + Math.floor(Math.random() * 4);
    for (let i = 0; i < bursts; i++) {
      const src = ctx.createBufferSource();
      src.buffer = noise;
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = 2400 + Math.random() * 3600;
      const g = gain(0);
      const p = ctx.createStereoPanner();
      p.pan.value = Math.random() * 2 - 1;
      const at = t + i * (0.02 + Math.random() * 0.06);
      const dur = 0.012 + Math.random() * 0.04;
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(0.05 + Math.random() * 0.06, at + 0.003);
      g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
      src.connect(hp).connect(g).connect(p).connect(master);
      src.start(at, Math.random() * 3);
      src.stop(at + dur + 0.05);
    }
    later(crackle, 500 + Math.random() * 2600);
  };

  const clank = () => {
    // a distant piece of metal being struck: inharmonic partials that ring and fade
    const v = current ? padVoicing(current, character) : null;
    if (v) {
      const base = midiToHz(v.drone + 24 + (Math.random() < 0.5 ? 0 : 7));
      const t = ctx.currentTime + 0.05;
      const out = gain(0);
      const bpf = ctx.createBiquadFilter();
      bpf.type = "bandpass";
      bpf.frequency.value = base * 2.5;
      bpf.Q.value = 0.7;
      const p = ctx.createStereoPanner();
      p.pan.value = Math.random() * 1.6 - 0.8;
      out.connect(bpf).connect(p);
      p.connect(gain(0.5)).connect(master);
      p.connect(gain(0.9)).connect(session.wet); // mostly reverb: it is far away
      const ring = 1.4 + Math.random() * 1.8;
      out.gain.setValueAtTime(0, t);
      out.gain.linearRampToValueAtTime(0.1, t + 0.004);
      out.gain.exponentialRampToValueAtTime(0.0001, t + ring);
      [1, 2.76, 5.4, 8.93].forEach((ratio, i) => {
        const o = ctx.createOscillator();
        o.type = i === 0 ? "triangle" : "sine";
        o.frequency.value = base * ratio;
        const pg = gain(1 / (1 + i * 1.3));
        o.connect(pg).connect(out);
        o.start(t);
        o.stop(t + ring + 0.1);
      });
      later(
        () => {
          try {
            out.disconnect();
          } catch {
            /* already gone */
          }
        },
        (ring + 0.5) * 1000,
      );
    }
    later(clank, 4200 + Math.random() * 7000);
  };

  if (cfg.crackle) later(crackle, 1800);
  if (cfg.clanks) later(clank, 5200);

  const t0 = ctx.currentTime;
  sources.forEach((s) => s.start(t0));

  return {
    setChord(chord, when, settle = 1.2) {
      if (stopped || chord === current) return;
      const v = padVoicing(chord, character);
      if (!v) return;
      const first = current === null;
      current = chord;
      const tc = Math.max(0.05, settle / 3); // ~95 % there after `settle` seconds
      const go = (o: OscillatorNode, midi: number) => {
        const p = o.frequency;
        p.cancelScheduledValues(when);
        if (first) p.setValueAtTime(midiToHz(midi), when);
        else p.setTargetAtTime(midiToHz(midi), when, tc);
      };
      padOscs.forEach((group, i) => group.forEach((o) => go(o, v.pad[i])));
      go(droneOscs[0], v.drone);
      go(droneOscs[1], v.drone + 12);
      shimOscs.forEach((o, i) => go(o, v.shimmer[i]));
    },

    hasChord: () => current !== null,

    setLevel(level, when, seconds = 1.5) {
      if (stopped) return;
      const g = master.gain;
      g.cancelScheduledValues(when);
      g.setTargetAtTime(cfg.baseGain * Math.max(0, level), when, seconds / 3);
    },

    stop(fade = 0.5) {
      if (stopped) return;
      stopped = true;
      timers.forEach((id) => clearTimeout(id));
      timers.length = 0;
      try {
        const t = ctx.currentTime;
        master.gain.cancelScheduledValues(t);
        master.gain.setTargetAtTime(0, t, Math.max(0.02, fade / 4));
        const end = t + fade + 0.3;
        sources.forEach((s) => {
          try {
            s.stop(end);
          } catch {
            /* already stopped */
          }
        });
        setTimeout(
          () => {
            try {
              master.disconnect();
            } catch {
              /* already gone */
            }
          },
          (fade + 0.5) * 1000,
        );
      } catch {
        /* the context was closed */
      }
    },
  };
}
