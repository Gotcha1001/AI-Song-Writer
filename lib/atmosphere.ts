// lib/atmosphere.ts
// A mystical, ambient bed that runs underneath the whole song.
//
// Everything else in the band is sampled; this is the one SYNTHESIZED layer, on
// purpose: a sampled note always fades away, but a pad has to keep breathing for
// as long as the song lasts. It is built from:
//
//   - PAD      four voices (triangle + sine + a little saw) that hold the chord in
//              a wide, open voicing. They never re-trigger: when the chord changes
//              they GLIDE to the new notes, so the harmony melts from one chord
//              into the next. Each voice swells in and out on its own slow cycle,
//              and a slow filter sweep opens and closes the whole pad.
//   - DRONE    the chord's bass note, two octaves below the pad, very soft.
//   - SHIMMER  two high sine "stars" (root and fifth) that fade in and out and feed
//              a long, dark ping-pong echo, so they trail off like glass.
//   - AIR      a little band-passed noise, drifting up and down like wind.
//
// All of it goes through the session's own reverb (session.wet), so it sits in the
// same room as the band. The pad follows the song's chords (setChord) and its
// loudness is set by the player (setLevel): bigger when the band is small (intro,
// bridge, outro), lower under a full chorus.
//
// Nothing is created until createAtmosphere() is called, and stop() ends every
// oscillator, so nothing keeps running after the song.
import { chordTones, midiToHz } from "@/lib/music";
import type { Session } from "@/lib/audioEngine";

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

/** Overall loudness of the bed at level 1. */
const BASE_GAIN = 0.3;

const mod = (n: number, m: number) => ((n % m) + m) % m;

/** The note with pitch class `pc` that is closest to `center` (MIDI). */
function nearest(pc: number, center: number): number {
  const below = center - mod(center - pc, 12);
  return center - below <= below + 12 - center ? below : below + 12;
}

/** Where the four pad voices sit (E3 B3 E4 B4): an open, wide voicing. */
const PAD_CENTERS = [52, 59, 64, 71];
const PAD_PANS = [-0.55, -0.2, 0.25, 0.6];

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
 */
export function padVoicing(chord: string): PadVoicing | null {
  const t = chordTones(chord);
  if (!t) return null;
  const [root, third, fifth, ...extras] = t.pcs;
  // root, fifth, third, then the seventh / ninth: open and airy
  const order = [root, fifth, third, ...extras];
  return {
    pad: PAD_CENTERS.map((c, i) => nearest(order[i % order.length], c)),
    drone: 36 + mod(t.bass - 36, 12),
    // a fifth up high; if the chord has no plain fifth (dim, aug) use the root
    shimmer: [
      nearest(root, 84),
      nearest(t.intervals[2] === 7 ? fifth : root, 91),
    ],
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

export function createAtmosphere(session: Session): Atmosphere {
  const ctx = session.ctx;
  const sources: AudioScheduledSourceNode[] = [];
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

  /* ---- pad ---- */
  const padLp = ctx.createBiquadFilter();
  padLp.type = "lowpass";
  padLp.frequency.value = 1300;
  padLp.Q.value = 0.4;
  padLp.connect(master);
  lfo(0.043, 450, padLp.frequency); // the filter slowly opens and closes
  lfo(0.017, 300, padLp.frequency);

  const padOscs: OscillatorNode[][] = PAD_CENTERS.map((_, i) => {
    const vg = gain(0.11);
    // every voice swells in and out on its own cycle
    lfo(0.05 + i * 0.019, 0.04, vg.gain);
    const pan = ctx.createStereoPanner();
    pan.pan.value = PAD_PANS[i];
    vg.connect(pan).connect(padLp);
    const parts: [OscillatorType, number, number][] = [
      ["triangle", 0.5, -7],
      ["sine", 0.5, 5],
      ["sawtooth", 0.14, 11],
    ];
    return parts.map(([type, level, detune]) => {
      const o = osc(type, 220, detune);
      o.connect(gain(level)).connect(vg);
      return o;
    });
  });

  /* ---- drone: the bass note, soft and clean ---- */
  const droneOscs = [osc("sine"), osc("sine")];
  droneOscs[0].connect(gain(0.15)).connect(master);
  droneOscs[1].connect(gain(0.05)).connect(master); // an octave above, barely there

  /* ---- shimmer: high stars into a long, dark ping-pong echo ---- */
  const shimIn = gain(1);
  const shimOscs = [osc("sine"), osc("sine")];
  shimOscs.forEach((o, i) => {
    const sg = gain(0.045);
    lfo(0.06 + i * 0.045, 0.035, sg.gain); // fades in and out like twinkling
    o.connect(sg).connect(shimIn);
  });
  shimIn.connect(gain(0.35)).connect(master);
  (
    [
      [0.43, -0.75],
      [0.67, 0.75],
    ] as const
  ).forEach(([time, pan]) => {
    const d = ctx.createDelay(1);
    d.delayTime.value = time;
    const fb = gain(0.52);
    const fbLp = ctx.createBiquadFilter();
    fbLp.type = "lowpass";
    fbLp.frequency.value = 4200; // each repeat is darker than the last
    const p = ctx.createStereoPanner();
    p.pan.value = pan;
    shimIn.connect(d);
    d.connect(fb).connect(fbLp).connect(d);
    d.connect(gain(0.8)).connect(p).connect(master);
  });

  /* ---- air: soft wind that drifts up and down ---- */
  const air = ctx.createBufferSource();
  air.buffer = noiseBuffer(ctx, 4);
  air.loop = true;
  sources.push(air);
  const bp = ctx.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.value = 1800;
  bp.Q.value = 1.2;
  lfo(0.037, 700, bp.frequency);
  const airGain = gain(0.03);
  lfo(0.06, 0.018, airGain.gain);
  air.connect(bp).connect(airGain).connect(master);

  const t0 = ctx.currentTime;
  sources.forEach((s) => s.start(t0));

  return {
    setChord(chord, when, settle = 1.2) {
      if (stopped || chord === current) return;
      const v = padVoicing(chord);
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
      g.setTargetAtTime(BASE_GAIN * Math.max(0, level), when, seconds / 3);
    },

    stop(fade = 0.5) {
      if (stopped) return;
      stopped = true;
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
