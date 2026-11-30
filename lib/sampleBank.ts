// lib/sampleBank.ts
// Real instrument samples via `smplr`.
//
// What this file does
//   1. Loads every instrument INDEPENDENTLY. One slow or failed download no
//      longer drops the whole band back to oscillators: each instrument comes
//      online as soon as its own samples are ready, and a failed one is retried
//      on the next Play.
//   2. Gives every instrument its own mixer strip (high-pass, low-pass, pan,
//      level and a reverb send) instead of one shared bus, so the sampled band
//      is mixed properly.
//   3. Loads sampled drum kits (smplr DrumMachine) and classifies their samples
//      into kick / snare / hats / toms / shaker / tambourine / congas / clave ...
//      so lib/audioEngine.ts plays real samples (round-robin variations) for the
//      drums, percussion AND the metronome click. There are no oscillators left.
//   4. Humanizes every sampled note: a few ms of timing drift and a little
//      velocity variation, so nothing sits on a perfectly rigid grid.
//   5. Caches the samples in the browser (Cache API) so the second visit loads
//      almost instantly.
//   6. GENRE SOUND. Industrial, metal, trance and dubstep songs get their own
//      drum kit, built from the "Drum Abuse" sample pack that smplr ships
//      (distorted / slammed TR-909, LinnDrum, DDD-1, 808 sub kicks ...), and
//      their own bass, pad and guitar samples (synth bass, pick bass, synth
//      strings, distortion guitar ...). They load on demand, only for songs
//      in those genres (see lib/genreSound.ts and DRUM_STYLES below).
//
// Rules:
//   - There is NO synth fallback. A sample*() call returns false when that
//     instrument is not loaded and that note is simply silent. To avoid silence,
//     the player waits for the samples (waitForSamples) before it starts.
//   - Rarely used instruments (electric guitar, bell, choir) load on first use.
//   - Instruments are created with destination = their strip input. We never
//     disconnect an instrument's internal output.
//   - On each Play we only reconnect our bus -> session.input (master chain)
//     and our reverb send -> session.wet.

import type { GenreStyle } from "@/lib/genreArrangement";

export type SampleKind =
  | "piano"
  | "bass"
  | "strings"
  | "violin"
  | "flute"
  | "guitar"
  | "warm"
  // loaded on first use:
  | "electric"
  | "leadGuitar" // overdriven lead guitar (instrumental page)
  | "sax" // alto sax (instrumental page)
  | "bell"
  | "voiceAah"
  | "voiceOoh"
  // genre sounds, loaded when a song of that genre is played (lib/genreSound.ts):
  | "bassSynth"
  | "bassPick"
  | "bassSub"
  | "synthStrings"
  | "padSweep"
  | "padHalo"
  | "gtrDist"
  | "gtrMuted";

/** Which drum kit plays: the standard one, or the kit of a heavy / electronic genre. */
export type DrumStyle = "default" | GenreStyle;

/** What a song needs loaded before it can play without gaps. */
export interface SampleNeeds {
  /** The genre's drum kit. */
  drums?: DrumStyle;
  /** Extra instruments (genre bass, pads, guitars). */
  kinds?: SampleKind[];
}

export type DrumPiece =
  | "kick"
  | "snare"
  | "hat"
  | "openHat"
  | "rim"
  | "clap"
  | "tomHigh"
  | "tomLow"
  | "crash"
  | "shaker"
  | "tambourine"
  | "congaHigh"
  | "congaLow"
  | "clave";

type StripId =
  | SampleKind
  | "drums"
  | "drumsIndustrial"
  | "drumsMetal"
  | "drumsTrance"
  | "drumsDubstep";

const DRUM_STRIP: Record<DrumStyle, StripId> = {
  default: "drums",
  industrial: "drumsIndustrial",
  metal: "drumsMetal",
  trance: "drumsTrance",
  dubstep: "drumsDubstep",
};

interface SmplrInstrument {
  start: (opts: {
    note: number | string;
    velocity?: number;
    time?: number;
    duration?: number | null;
  }) => unknown;
  output?: AudioNode;
  loaded?: Promise<unknown>;
  load?: Promise<unknown>;
  ready?: Promise<unknown>;
  getSampleNames?: () => string[];
  /** DrumAbuse: the instrument groups of the set ("Kick", "Snare", "Hi-Hat Closed" ...). */
  getGroupNames?: () => string[];
  getSampleNamesForGroup?: (group: string) => string[];
}

/* -------------------------------- settings --------------------------------- */

/** Humanize sampled notes (timing + velocity drift). Set false for a rigid grid. */
const HUMANIZE = true;

/**
 * Soundfont kit per instrument. "MusyngKite" sounds clearly better than
 * "FluidR3_GM" for violin, flute, strings and guitar but is a bigger download
 * (it is cached after the first visit). If a kit fails, FluidR3_GM is tried.
 */
const KIT: Record<Exclude<SampleKind, "piano">, string> = {
  bassSynth: "FluidR3_GM",
  bassPick: "MusyngKite",
  bassSub: "FluidR3_GM",
  synthStrings: "FluidR3_GM",
  padSweep: "FluidR3_GM",
  padHalo: "FluidR3_GM",
  gtrDist: "MusyngKite",
  gtrMuted: "MusyngKite",
  bass: "FluidR3_GM",
  strings: "MusyngKite",
  violin: "MusyngKite",
  flute: "MusyngKite",
  guitar: "MusyngKite",
  warm: "FluidR3_GM",
  electric: "MusyngKite",
  leadGuitar: "MusyngKite",
  sax: "MusyngKite",
  bell: "MusyngKite",
  voiceAah: "MusyngKite",
  voiceOoh: "MusyngKite",
};

const SOUNDFONT_NAME: Record<Exclude<SampleKind, "piano">, string> = {
  bassSynth: "synth_bass_2",
  bassPick: "electric_bass_pick",
  bassSub: "synth_bass_1",
  synthStrings: "synth_strings_1",
  padSweep: "pad_8_sweep",
  padHalo: "pad_7_halo",
  gtrDist: "distortion_guitar",
  gtrMuted: "electric_guitar_muted",
  bass: "acoustic_bass",
  strings: "string_ensemble_1",
  violin: "violin",
  flute: "flute",
  guitar: "acoustic_guitar_nylon",
  warm: "clarinet",
  electric: "electric_guitar_clean",
  leadGuitar: "overdriven_guitar",
  sax: "alto_sax",
  bell: "music_box",
  voiceAah: "choir_aahs",
  voiceOoh: "voice_oohs",
};

/**
 * Sampled drum kits. ALL are loaded (they are small). The first one with kick +
 * snare + hat is the main kit; any piece it lacks (shaker, tambourine, congas,
 * clave ...) is taken from the other kits.
 */
const DRUM_KITS = ["LM-2", "Roland CR-8000", "Casio-RZ1", "TR-808"];

/**
 * One slice of the "Drum Abuse" sample pack (smplr `DrumAbuse`): a machine and
 * one of its sample sets. `only` limits which drum pieces this slice supplies.
 * A piece is taken from the FIRST source (top to bottom) that has it, so the
 * order is "most characteristic first". Set names come straight from the pack:
 * "Glitch & Distort" is the machine run through heavy distortion, "Slammed" is
 * the same sounds hard-compressed, "Dry" is the plain machine.
 */
interface KitSource {
  machine: string;
  set: string;
  only?: DrumPiece[];
}

/**
 * THE place to tune the genre kits. Swap a machine or a set here and nothing
 * else changes.
 *   industrial  distorted TR-909 body (kick, snare, toms, clap, crash) with
 *               hard-compressed LinnDrum 9000 hats: gritty, mechanical.
 *   metal       Korg DDD-1 slammed: a punchy digital "acoustic" kit with big
 *               toms, plus LinnDrum 9000 cymbals.
 *   trance      clean TR-909 factory kit, the classic trance kick / clap /
 *               off-beat open hat.
 *   dubstep     808 sub kicks, a distorted 909 snare and clap, 808 hats.
 */
const DRUM_STYLES: Record<GenreStyle, KitSource[]> = {
  industrial: [
    {
      machine: "roland-tr-909",
      set: "7/Glitch & Distort",
      only: ["kick", "snare", "clap", "tomHigh", "tomLow", "crash", "rim"],
    },
    { machine: "linn-9000", set: "2/Slammed" },
    { machine: "oberheim-dmx", set: "2/Slammed" },
  ],
  metal: [
    { machine: "korg-ddd-1", set: "2/Slammed" },
    { machine: "linn-9000", set: "2/Slammed", only: ["crash", "openHat"] },
    { machine: "roland-tr-909", set: "7/Slammed" },
  ],
  trance: [
    { machine: "roland-tr-909", set: "10/Claps", only: ["clap"] },
    { machine: "roland-tr-909", set: "10/Hi Hats", only: ["hat", "openHat"] },
    { machine: "roland-tr-909", set: "1" },
  ],
  dubstep: [
    { machine: "roland-tr-808", set: "14/Kicks", only: ["kick"] },
    {
      machine: "roland-tr-909",
      set: "7/Glitch & Distort",
      only: ["snare", "clap", "rim", "crash"],
    },
    { machine: "roland-tr-808", set: "14/Hi Hats", only: ["hat", "openHat"] },
    { machine: "roland-tr-808", set: "14/Toms", only: ["tomHigh", "tomLow"] },
    { machine: "roland-tr-808", set: "1" },
  ],
};

/**
 * A set holds many versions of the same piece (Kick 01 ... Kick 17, different
 * tunings and decays). Cycling through all of them would sound like a different
 * kit on every hit, so only the first few of each piece are used.
 */
const MAX_VARIANTS: Record<DrumPiece, number> = {
  kick: 2,
  snare: 2,
  hat: 3,
  openHat: 2,
  rim: 2,
  clap: 2,
  tomHigh: 3,
  tomLow: 3,
  crash: 2,
  shaker: 3,
  tambourine: 2,
  congaHigh: 2,
  congaLow: 2,
  clave: 2,
};

/** Pieces that are played on the standard kit (real shaker, tambourine, congas, clave) even in a genre kit. */
const PERCUSSION_PIECES: DrumPiece[] = [
  "shaker",
  "tambourine",
  "congaHigh",
  "congaLow",
  "clave",
];

const CACHE_NAME = "song-writer-samples-v1";
const LOAD_TIMEOUT_MS = 40_000;
const RETRY_AFTER_MS = 15_000;

interface StripCfg {
  /** Strip level (1 = unity). */
  gain: number;
  /**
   * smplr turns velocity into loudness with a SQUARE law (velocity 0.5 is -12 dB,
   * 0.3 is -21 dB), so soft notes vanish. Velocity is raised to this power first:
   * 0.5 makes loudness follow velocity linearly. 1 = unchanged.
   */
  velCurve: number;
  /** -1 (left) .. +1 (right). */
  pan: number;
  /** High-pass corner in Hz (0 = off). Clears mud so instruments do not fight. */
  hpf: number;
  /** Low-pass corner in Hz (0 = off). Tames harsh sample tops. */
  lpf: number;
  /** Reverb send, 0..1 (on top of the master chain's own room send). */
  send: number;
  /** Max random timing drift in ms (+/-). */
  jitterMs: number;
  /** Max random velocity drift as a fraction (+/-). */
  velJitter: number;
}

const STRIPS: Record<StripId, StripCfg> = {
  // genre drum kits: each gets its own strip so it can be mixed for its genre
  drumsIndustrial: {
    gain: 1.4,
    velCurve: 0.6,
    pan: 0,
    hpf: 30,
    lpf: 9500,
    send: 0.14,
    jitterMs: 2,
    velJitter: 0.06,
  },
  drumsMetal: {
    gain: 1.45,
    velCurve: 0.6,
    pan: 0,
    hpf: 30,
    lpf: 0,
    send: 0.06,
    jitterMs: 2,
    velJitter: 0.06,
  },
  drumsTrance: {
    gain: 1.35,
    velCurve: 0.6,
    pan: 0,
    hpf: 28,
    lpf: 0,
    send: 0.08,
    jitterMs: 0,
    velJitter: 0.03,
  },
  drumsDubstep: {
    gain: 1.5,
    velCurve: 0.6,
    pan: 0,
    hpf: 22,
    lpf: 0,
    send: 0.1,
    jitterMs: 0,
    velJitter: 0.03,
  },
  // genre instruments
  bassSynth: {
    gain: 1.5,
    velCurve: 0.5,
    pan: 0,
    hpf: 30,
    lpf: 3800,
    send: 0,
    jitterMs: 2,
    velJitter: 0.03,
  },
  bassPick: {
    gain: 1.7,
    velCurve: 0.5,
    pan: 0,
    hpf: 34,
    lpf: 5200,
    send: 0,
    jitterMs: 2,
    velJitter: 0.04,
  },
  bassSub: {
    gain: 1.9,
    velCurve: 0.5,
    pan: 0,
    hpf: 24,
    lpf: 2200,
    send: 0,
    jitterMs: 0,
    velJitter: 0.02,
  },
  synthStrings: {
    gain: 0.7,
    velCurve: 0.75,
    pan: -0.15,
    hpf: 160,
    lpf: 5200,
    send: 0.3,
    jitterMs: 6,
    velJitter: 0.03,
  },
  padSweep: {
    gain: 0.65,
    velCurve: 0.75,
    pan: 0.1,
    hpf: 180,
    lpf: 9000,
    send: 0.35,
    jitterMs: 4,
    velJitter: 0.03,
  },
  padHalo: {
    gain: 0.6,
    velCurve: 0.75,
    pan: 0.1,
    hpf: 180,
    lpf: 4800,
    send: 0.35,
    jitterMs: 4,
    velJitter: 0.03,
  },
  gtrDist: {
    gain: 1.1,
    velCurve: 0.5,
    pan: -0.3,
    hpf: 90,
    lpf: 6500,
    send: 0.08,
    jitterMs: 3,
    velJitter: 0.04,
  },
  gtrMuted: {
    gain: 1.5,
    velCurve: 0.5,
    pan: 0.3,
    hpf: 90,
    lpf: 7000,
    send: 0.06,
    jitterMs: 3,
    velJitter: 0.04,
  },
  // piano: SplendidGrandPiano has real velocity layers, so its velocity is used as is
  piano: {
    gain: 0.95,
    velCurve: 1,
    pan: -0.06,
    hpf: 55,
    lpf: 0,
    send: 0.08,
    jitterMs: 6,
    velJitter: 0.07,
  },
  bass: {
    gain: 1.6,
    velCurve: 0.5,
    pan: 0,
    hpf: 32,
    lpf: 4200,
    send: 0,
    jitterMs: 3,
    velJitter: 0.04,
  },
  // the string pad sits BEHIND the melody: quiet, a softer velocity curve, and a duller top
  strings: {
    gain: 0.55,
    velCurve: 0.75,
    pan: -0.22,
    hpf: 180,
    lpf: 6500,
    send: 0.2,
    jitterMs: 8,
    velJitter: 0.04,
  },
  violin: {
    gain: 1.3,
    velCurve: 0.5,
    pan: 0.28,
    hpf: 220,
    lpf: 11000,
    send: 0.2,
    jitterMs: 8,
    velJitter: 0.05,
  },
  flute: {
    gain: 1.3,
    velCurve: 0.5,
    pan: -0.28,
    hpf: 260,
    lpf: 11000,
    send: 0.18,
    jitterMs: 7,
    velJitter: 0.05,
  },
  // nylon guitar samples are quiet and decay fast: the biggest boost
  guitar: {
    gain: 2.4,
    velCurve: 0.5,
    pan: 0.24,
    hpf: 85,
    lpf: 9500,
    send: 0.1,
    jitterMs: 7,
    velJitter: 0.06,
  },
  warm: {
    gain: 1.2,
    velCurve: 0.5,
    pan: -0.14,
    hpf: 150,
    lpf: 8500,
    send: 0.15,
    jitterMs: 7,
    velJitter: 0.05,
  },
  electric: {
    gain: 1.6,
    velCurve: 0.5,
    pan: 0.3,
    hpf: 90,
    lpf: 8500,
    send: 0.15,
    jitterMs: 7,
    velJitter: 0.06,
  },
  leadGuitar: {
    gain: 1.5,
    velCurve: 0.5,
    pan: 0.15,
    hpf: 110,
    lpf: 7800,
    send: 0.2,
    jitterMs: 4,
    velJitter: 0.05,
  },
  sax: {
    gain: 1.7,
    velCurve: 0.5,
    pan: -0.1,
    hpf: 160,
    lpf: 8000,
    send: 0.22,
    jitterMs: 6,
    velJitter: 0.05,
  },
  bell: {
    gain: 1.3,
    velCurve: 0.5,
    pan: 0.2,
    hpf: 300,
    lpf: 12000,
    send: 0.3,
    jitterMs: 5,
    velJitter: 0.05,
  },
  voiceAah: {
    gain: 1.3,
    velCurve: 0.5,
    pan: -0.1,
    hpf: 180,
    lpf: 9000,
    send: 0.35,
    jitterMs: 9,
    velJitter: 0.05,
  },
  voiceOoh: {
    gain: 1.3,
    velCurve: 0.5,
    pan: -0.1,
    hpf: 180,
    lpf: 9000,
    send: 0.35,
    jitterMs: 9,
    velJitter: 0.05,
  },
  drums: {
    gain: 1.3,
    velCurve: 0.6,
    pan: 0,
    hpf: 28,
    lpf: 0,
    send: 0.05,
    jitterMs: 3,
    velJitter: 0.07,
  },
};

/* ---------------------------------- state ---------------------------------- */

interface DrumSample {
  inst: SmplrInstrument;
  name: string;
}

interface DrumKit {
  /** The main kit's name (kick + snare + hat come from it), or the genre. */
  name: string;
  pieces: Record<DrumPiece, DrumSample[]>;
  rr: Record<DrumPiece, number>;
}

interface Strip {
  input: GainNode;
}

interface Bank {
  /** True when every instrument and the drum kit are loaded. */
  ready: boolean;
  /** True when a load finished and NOTHING could be loaded. */
  failed: boolean;
  loading: Promise<boolean> | null;
  lastAttempt: number;
  /** Shared bus: all strips -> bus -> session.input (or silent while preloading). */
  bus: GainNode | null;
  /** Shared reverb send: all strips -> sendBus -> session.wet. */
  sendBus: GainNode | null;
  wet: AudioNode | null;
  strips: Partial<Record<StripId, Strip>>;
  inst: Partial<Record<SampleKind, SmplrInstrument>>;
  drums: DrumKit | null;
  /** Genre drum kits, loaded on demand. */
  styleDrums: Partial<Record<GenreStyle, DrumKit>>;
  status: Record<string, "loaded" | "failed" | "pending">;
}

const banks = new WeakMap<AudioContext, Bank>();
const lastDest = new WeakMap<AudioContext, AudioNode>();

function getBank(ctx: AudioContext): Bank {
  let b = banks.get(ctx);
  if (!b) {
    b = {
      ready: false,
      failed: false,
      loading: null,
      lastAttempt: 0,
      bus: null,
      sendBus: null,
      wet: null,
      strips: {},
      inst: {},
      drums: null,
      styleDrums: {},
      status: {},
    };
    banks.set(ctx, b);
  }
  return b;
}

/** Loaded up front. Play waits for these. */
const ALL_KINDS: SampleKind[] = [
  "piano",
  "bass",
  "strings",
  "violin",
  "flute",
  "guitar",
  "warm",
];

/** Loaded the first time a note asks for them. */
const LAZY_KINDS: SampleKind[] = [
  "electric",
  "leadGuitar",
  "sax",
  "bell",
  "voiceAah",
  "voiceOoh",
];

/* --------------------------------- helpers --------------------------------- */

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const id = setTimeout(
      () => reject(new Error(`${label} timed out after ${ms} ms`)),
      ms,
    );
    p.then(
      (v) => {
        clearTimeout(id);
        resolve(v);
      },
      (e) => {
        clearTimeout(id);
        reject(e);
      },
    );
  });
}

async function waitLoaded(inst: SmplrInstrument): Promise<void> {
  const p = inst.ready ?? inst.load ?? inst.loaded;
  if (p && typeof (p as Promise<unknown>).then === "function") {
    await p;
  }
}

/** Create a smplr instrument whose output goes to `destination`. */
function makeInstrument(
  Factory: unknown,
  ctx: AudioContext,
  destination: AudioNode,
  options: Record<string, unknown>,
): SmplrInstrument {
  const F = Factory as {
    (c: AudioContext, o?: object): SmplrInstrument;
    new (c: AudioContext, o?: object): SmplrInstrument;
  };
  const opts = { ...options, destination };
  // smplr supports both Soundfont(ctx, opts) and new Soundfont(ctx, opts)
  try {
    return new F(ctx, opts);
  } catch {
    return F(ctx, opts);
  }
}

/** Browser Cache API storage for samples, when available. */
function makeStorage(smplr: unknown): unknown {
  try {
    if (typeof caches === "undefined") return undefined;
    const S = (smplr as { CacheStorage?: new (name?: string) => unknown })
      .CacheStorage;
    return S ? new S(CACHE_NAME) : undefined;
  } catch {
    return undefined;
  }
}

function vel127(v: number): number {
  return Math.round(Math.min(1, Math.max(0.05, v)) * 127);
}

/** Timing + velocity drift for a sampled note. */
function humanize(
  ctx: AudioContext,
  cfg: StripCfg,
  when: number,
  velocity: number,
): { t: number; v: number } {
  const curved = Math.pow(Math.min(1, Math.max(0.05, velocity)), cfg.velCurve);
  if (!HUMANIZE) return { t: when, v: curved };
  const j = ((Math.random() * 2 - 1) * cfg.jitterMs) / 1000;
  // never schedule into the past
  const t = Math.max(when + j, Math.min(when, ctx.currentTime));
  const v = curved * (1 + (Math.random() * 2 - 1) * cfg.velJitter);
  return { t, v: Math.min(1, Math.max(0.05, v)) };
}

/* ------------------------------ mixer strips ------------------------------- */

function ensureBuses(ctx: AudioContext, bank: Bank): void {
  if (!bank.bus) {
    bank.bus = ctx.createGain();
    bank.bus.gain.value = 1;
  }
  if (!bank.sendBus) {
    bank.sendBus = ctx.createGain();
    bank.sendBus.gain.value = 1;
  }
}

function ensureStrip(ctx: AudioContext, bank: Bank, id: StripId): Strip {
  const existing = bank.strips[id];
  if (existing) return existing;
  ensureBuses(ctx, bank);
  const cfg = STRIPS[id];

  const input = ctx.createGain();
  let tail: AudioNode = input;

  if (cfg.hpf > 0) {
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = cfg.hpf;
    hp.Q.value = 0.7;
    tail.connect(hp);
    tail = hp;
  }
  if (cfg.lpf > 0) {
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = cfg.lpf;
    lp.Q.value = 0.6;
    tail.connect(lp);
    tail = lp;
  }
  if (typeof ctx.createStereoPanner === "function" && cfg.pan !== 0) {
    const pan = ctx.createStereoPanner();
    pan.pan.value = cfg.pan;
    tail.connect(pan);
    tail = pan;
  }
  const out = ctx.createGain();
  out.gain.value = cfg.gain;
  tail.connect(out);
  out.connect(bank.bus as GainNode);

  if (cfg.send > 0) {
    const send = ctx.createGain();
    send.gain.value = cfg.send;
    out.connect(send);
    send.connect(bank.sendBus as GainNode);
  }

  const strip: Strip = { input };
  bank.strips[id] = strip;
  return strip;
}

function reconnectOutputs(bank: Bank, dest: AudioNode | null): void {
  if (bank.bus) {
    try {
      bank.bus.disconnect();
    } catch {
      /* first connect */
    }
    if (dest) {
      try {
        bank.bus.connect(dest);
      } catch {
        /* ignore */
      }
    }
  }
  if (bank.sendBus) {
    try {
      bank.sendBus.disconnect();
    } catch {
      /* first connect */
    }
    if (bank.wet) {
      try {
        bank.sendBus.connect(bank.wet);
      } catch {
        /* ignore */
      }
    }
  }
}

/**
 * Called by createSession(): the reverb send of the new session. Sampled
 * instruments send part of their signal here.
 */
export function connectReverbSend(ctx: AudioContext, wet: AudioNode): void {
  const bank = getBank(ctx);
  ensureBuses(ctx, bank);
  bank.wet = wet;
  if (bank.sendBus) {
    try {
      bank.sendBus.disconnect();
    } catch {
      /* first connect */
    }
    try {
      bank.sendBus.connect(wet);
    } catch {
      /* ignore */
    }
  }
}

/* -------------------------------- drum kit --------------------------------- */

function emptyPieces(): Record<DrumPiece, DrumSample[]> {
  return {
    kick: [],
    snare: [],
    hat: [],
    openHat: [],
    rim: [],
    clap: [],
    tomHigh: [],
    tomLow: [],
    crash: [],
    shaker: [],
    tambourine: [],
    congaHigh: [],
    congaLow: [],
    clave: [],
  };
}

/** Sorts a drum machine's sample names into the pieces the groove engine plays. */
function classifyDrums(
  inst: SmplrInstrument,
  names: string[],
): Record<DrumPiece, DrumSample[]> {
  const out = emptyPieces();
  for (const n of names) {
    const s = n.toLowerCase();
    const sample: DrumSample = { inst, name: n };
    if (/hi-?hat|hihat|\bhh\b|\bhat\b|-hat|hat-/.test(s)) {
      if (/open|\boh\b|-o\b/.test(s)) out.openHat.push(sample);
      else out.hat.push(sample);
    } else if (/shaker|maraca|cabasa|shake/.test(s)) {
      out.shaker.push(sample);
    } else if (/tamb/.test(s)) {
      out.tambourine.push(sample);
    } else if (/conga|bongo|tumba/.test(s)) {
      if (/low|lo\b|tumba/.test(s)) out.congaLow.push(sample);
      else out.congaHigh.push(sample);
    } else if (/clave|wood|block/.test(s)) {
      out.clave.push(sample);
    } else if (/crash|cymbal|\bcym|ride/.test(s)) {
      out.crash.push(sample);
    } else if (/rim|stick|side/.test(s)) {
      out.rim.push(sample);
    } else if (/clap/.test(s)) {
      out.clap.push(sample);
    } else if (/tom/.test(s)) {
      if (/low|lo\b|floor/.test(s)) out.tomLow.push(sample);
      else out.tomHigh.push(sample);
    } else if (/kick|\bbd\b|bass-?drum|^bd/.test(s)) {
      out.kick.push(sample);
    } else if (/snare|\bsd\b|^sd/.test(s)) {
      out.snare.push(sample);
    }
  }
  return out;
}

async function loadDrumKits(
  smplr: Record<string, unknown>,
  ctx: AudioContext,
  strip: Strip,
  storage: unknown,
): Promise<DrumKit | null> {
  const results: Array<{
    name: string;
    pieces: Record<DrumPiece, DrumSample[]>;
  } | null> = await Promise.all(
    DRUM_KITS.map(async (name) => {
      for (const st of storage ? [storage, undefined] : [undefined]) {
        try {
          const inst = makeInstrument(smplr.DrumMachine, ctx, strip.input, {
            instrument: name,
            ...(st ? { storage: st } : {}),
          });
          await withTimeout(waitLoaded(inst), LOAD_TIMEOUT_MS, `drums ${name}`);
          const names = inst.getSampleNames?.() ?? [];
          return { name, pieces: classifyDrums(inst, names) };
        } catch (e) {
          console.warn(
            `[sampleBank] drum kit "${name}" failed${st ? " (cached)" : ""}`,
            e,
          );
        }
      }
      return null;
    }),
  );

  const kits = results.filter((k): k is NonNullable<typeof k> => k !== null);
  const main = kits.find(
    (k) => k.pieces.kick.length && k.pieces.snare.length && k.pieces.hat.length,
  );
  if (!main) {
    console.warn("[sampleBank] no drum kit has kick + snare + hat", kits);
    return null;
  }

  // main kit first; a piece it lacks comes from the other kits
  const pieces = emptyPieces();
  const rr = {} as Record<DrumPiece, number>;
  (Object.keys(pieces) as DrumPiece[]).forEach((piece) => {
    pieces[piece] = main.pieces[piece].length
      ? main.pieces[piece]
      : kits.flatMap((k) => k.pieces[piece]);
    rr[piece] = 0;
  });
  console.info(
    `[sampleBank] drums: main kit "${main.name}", kits loaded: ${kits
      .map((k) => k.name)
      .join(", ")}`,
    Object.fromEntries(Object.entries(pieces).map(([k, v]) => [k, v.length])),
  );
  return { name: main.name, pieces, rr };
}

/* -------------------------- genre drum kits (Drum Abuse) ------------------------- */

const isLowTom = (name: string) =>
  /\b(lo|low|floor)\b|lo tom|low tom|tom low|tom lo|tom_lo|lotom/i.test(name);

/** Sorts one Drum Abuse set into drum pieces using the pack's own instrument labels. */
function classifyGroups(
  inst: SmplrInstrument,
): Record<DrumPiece, DrumSample[]> {
  const groups = inst.getGroupNames?.() ?? [];
  if (!groups.length) return classifyDrums(inst, inst.getSampleNames?.() ?? []);
  const out = emptyPieces();
  const rides: DrumSample[] = [];
  for (const group of groups) {
    const g = group.toLowerCase();
    for (const name of inst.getSampleNamesForGroup?.(group) ?? []) {
      const sample: DrumSample = { inst, name };
      if (/hi-?hat/.test(g) && /open/.test(g)) out.openHat.push(sample);
      else if (/hi-?hat/.test(g)) out.hat.push(sample);
      else if (/kick/.test(g)) out.kick.push(sample);
      else if (/snare/.test(g)) out.snare.push(sample);
      else if (/clap/.test(g)) out.clap.push(sample);
      else if (/rim/.test(g)) out.rim.push(sample);
      else if (/shaker|cabasa/.test(g)) out.shaker.push(sample);
      else if (/tamb/.test(g)) out.tambourine.push(sample);
      else if (/clave|wood/.test(g)) out.clave.push(sample);
      else if (/conga|bongo|timbale/.test(g)) {
        (isLowTom(name) ? out.congaLow : out.congaHigh).push(sample);
      } else if (/crash|cymbal/.test(g)) out.crash.push(sample);
      else if (/ride/.test(g)) rides.push(sample);
      else if (/tom/.test(g)) {
        (isLowTom(name) ? out.tomLow : out.tomHigh).push(sample);
      }
    }
  }
  if (!out.crash.length) out.crash.push(...rides);
  return out;
}

/**
 * Builds the drum kit of a genre from the Drum Abuse pack: every source is
 * loaded in parallel, then each piece comes from the first source that has it.
 */
async function loadStyleKit(
  smplr: Record<string, unknown>,
  ctx: AudioContext,
  strip: Strip,
  style: GenreStyle,
  storage: unknown,
): Promise<DrumKit | null> {
  if (typeof smplr.DrumAbuse !== "function") {
    console.warn("[sampleBank] this smplr has no DrumAbuse: update smplr");
    return null;
  }
  const sources = DRUM_STYLES[style];
  const loaded = await Promise.all(
    sources.map(async (src) => {
      for (const st of storage ? [storage, undefined] : [undefined]) {
        try {
          const inst = makeInstrument(smplr.DrumAbuse, ctx, strip.input, {
            source: { kind: "machine", machine: src.machine, set: src.set },
            ...(st ? { storage: st } : {}),
          });
          await withTimeout(
            waitLoaded(inst),
            LOAD_TIMEOUT_MS,
            `${style} drums ${src.machine} ${src.set}`,
          );
          return { src, pieces: classifyGroups(inst) };
        } catch (e) {
          console.warn(
            `[sampleBank] ${style} drums: "${src.machine}" "${src.set}" failed${st ? " (cached)" : ""}`,
            e,
          );
        }
      }
      return null;
    }),
  );

  const pieces = emptyPieces();
  const rr = {} as Record<DrumPiece, number>;
  (Object.keys(pieces) as DrumPiece[]).forEach((piece) => {
    rr[piece] = 0;
    for (const item of loaded) {
      if (!item) continue;
      if (item.src.only && !item.src.only.includes(piece)) continue;
      const list = item.pieces[piece];
      if (list.length) {
        pieces[piece] = list.slice(0, MAX_VARIANTS[piece]);
        break;
      }
    }
  });

  if (!pieces.kick.length || !pieces.snare.length) {
    console.warn(`[sampleBank] ${style} drum kit has no kick + snare`, pieces);
    return null;
  }
  console.info(
    `[sampleBank] ${style} drums ready`,
    Object.fromEntries(Object.entries(pieces).map(([k, v]) => [k, v.length])),
  );
  return { name: style, pieces, rr };
}

/* ------------------------------ instrument load ----------------------------- */

async function loadKind(
  smplr: Record<string, unknown>,
  ctx: AudioContext,
  strip: Strip,
  kind: SampleKind,
  storage: unknown,
): Promise<SmplrInstrument | null> {
  const attempts: Array<() => SmplrInstrument> = [];

  if (kind === "piano") {
    if (typeof smplr.SplendidGrandPiano === "function") {
      if (storage)
        attempts.push(() =>
          makeInstrument(smplr.SplendidGrandPiano, ctx, strip.input, {
            storage,
          }),
        );
      attempts.push(() =>
        makeInstrument(smplr.SplendidGrandPiano, ctx, strip.input, {}),
      );
    }
    // GM piano as the last resort
    attempts.push(() =>
      makeInstrument(smplr.Soundfont, ctx, strip.input, {
        instrument: "acoustic_grand_piano",
        kit: "FluidR3_GM",
      }),
    );
  } else {
    const instrument = SOUNDFONT_NAME[kind];
    const preferred = KIT[kind];
    if (storage)
      attempts.push(() =>
        makeInstrument(smplr.Soundfont, ctx, strip.input, {
          instrument,
          kit: preferred,
          storage,
        }),
      );
    attempts.push(() =>
      makeInstrument(smplr.Soundfont, ctx, strip.input, {
        instrument,
        kit: preferred,
      }),
    );
    if (preferred !== "FluidR3_GM")
      attempts.push(() =>
        makeInstrument(smplr.Soundfont, ctx, strip.input, {
          instrument,
          kit: "FluidR3_GM",
        }),
      );
  }

  for (const make of attempts) {
    try {
      const inst = make();
      await withTimeout(waitLoaded(inst), LOAD_TIMEOUT_MS, kind);
      return inst;
    } catch (e) {
      console.warn(`[sampleBank] ${kind}: attempt failed`, e);
    }
  }
  return null;
}

function recomputeFlags(bank: Bank): void {
  const missing =
    ALL_KINDS.filter((k) => !bank.inst[k]).length + (bank.drums ? 0 : 1);
  bank.ready = missing === 0;
  const loadedAny = ALL_KINDS.some((k) => bank.inst[k]) || !!bank.drums;
  bank.failed = !loadedAny && bank.lastAttempt > 0;
}

function startLoad(
  ctx: AudioContext,
  bank: Bank,
  needs: SampleNeeds = {},
): Promise<boolean> {
  bank.lastAttempt = Date.now();
  return (async () => {
    try {
      const smplr = (await import("smplr")) as unknown as Record<
        string,
        unknown
      >;
      const storage = makeStorage(smplr);

      const jobs: Promise<void>[] = [];

      for (const kind of ALL_KINDS) {
        if (bank.inst[kind]) continue;
        bank.status[kind] = "pending";
        const strip = ensureStrip(ctx, bank, kind);
        jobs.push(
          loadKind(smplr, ctx, strip, kind, storage).then((inst) => {
            if (inst) {
              bank.inst[kind] = inst;
              bank.status[kind] = "loaded";
            } else {
              bank.status[kind] = "failed";
            }
          }),
        );
      }

      if (!bank.drums) {
        bank.status.drums = "pending";
        const strip = ensureStrip(ctx, bank, "drums");
        jobs.push(
          loadDrumKits(smplr, ctx, strip, storage).then((kit) => {
            if (kit) {
              bank.drums = kit;
              bank.status.drums = "loaded";
            } else {
              bank.status.drums = "failed";
            }
          }),
        );
      }

      // genre instruments (synth bass, pads, distortion guitar ...)
      for (const kind of needs.kinds ?? []) {
        if (bank.inst[kind]) continue;
        bank.status[kind] = "pending";
        const strip = ensureStrip(ctx, bank, kind);
        jobs.push(
          loadKind(smplr, ctx, strip, kind, storage).then((inst) => {
            if (inst) {
              bank.inst[kind] = inst;
              bank.status[kind] = "loaded";
            } else {
              bank.status[kind] = "failed";
            }
          }),
        );
      }

      // the genre's drum kit
      const style =
        needs.drums && needs.drums !== "default" ? needs.drums : null;
      if (style && !bank.styleDrums[style]) {
        const key = `drums:${style}`;
        bank.status[key] = "pending";
        const strip = ensureStrip(ctx, bank, DRUM_STRIP[style]);
        jobs.push(
          loadStyleKit(smplr, ctx, strip, style, storage).then((kit) => {
            if (kit) {
              bank.styleDrums[style] = kit;
              bank.status[key] = "loaded";
            } else {
              bank.status[key] = "failed";
            }
          }),
        );
      }

      await Promise.allSettled(jobs);

      // Re-assert routing in case a new session started during the load.
      reconnectOutputs(bank, lastDest.get(ctx) ?? null);

      recomputeFlags(bank);
      const loaded = Object.entries(bank.status)
        .filter(([, s]) => s === "loaded")
        .map(([k]) => k);
      const failed = Object.entries(bank.status)
        .filter(([, s]) => s === "failed")
        .map(([k]) => k);
      console.info("[sampleBank] loaded:", loaded.join(", ") || "none");
      exposeDebug(ctx);
      if (failed.length)
        console.warn(
          "[sampleBank] NOT loaded, silent until it loads (retried on next Play):",
          failed.join(", "),
        );
      return loaded.length > 0;
    } catch (e) {
      console.warn(
        "[sampleBank] Samples unavailable (is `smplr` installed and the network reachable?)",
        e,
      );
      recomputeFlags(bank);
      return false;
    } finally {
      bank.loading = null;
    }
  })();
}

/**
 * Browser-console helpers, to find out why something is not heard:
 *   __sampleStatus()  -> which instruments are loaded / missing
 *   __testGuitar()    -> plays a loud guitar chord right now
 *   __testDrums()     -> plays kick, snare and hat right now
 */
function exposeDebug(ctx: AudioContext): void {
  if (typeof window === "undefined") return;
  const w = window as unknown as Record<string, unknown>;
  w.__sampleStatus = () => sampleStatus(ctx);
  w.__testGuitar = () => {
    void ctx.resume();
    const t = ctx.currentTime + 0.05;
    [40, 47, 52, 56, 59, 64].forEach((m, i) =>
      sampleGuitar(ctx, m, t + i * 0.03, 2, 1),
    );
  };
  w.__testDrums = () => {
    void ctx.resume();
    const t = ctx.currentTime + 0.05;
    sampleDrum(ctx, "kick", t, 1);
    sampleDrum(ctx, "snare", t + 0.5, 1);
    sampleDrum(ctx, "hat", t + 1, 1);
  };
}

/** True when everything a song asked for (genre kit, genre instruments) is loaded. */
function needsMet(bank: Bank, needs: SampleNeeds): boolean {
  if (needs.drums && needs.drums !== "default" && !bank.styleDrums[needs.drums])
    return false;
  return (needs.kinds ?? []).every((k) => !!bank.inst[k]);
}

/**
 * Load samples and route them toward `dest` (session.input).
 * Safe to call every Play: it reconnects the buses, and (re)loads only the
 * instruments that are still missing. `needs` adds the genre kit and the genre
 * instruments of the song. Resolves true when at least one sampled instrument
 * is usable.
 */
export function ensureSamples(
  ctx: AudioContext,
  dest: AudioNode,
  needs: SampleNeeds = {},
): Promise<boolean> {
  const bank = getBank(ctx);
  ensureBuses(ctx, bank);
  lastDest.set(ctx, dest);
  reconnectOutputs(bank, dest);

  // A load is running: when it does not cover what this song needs, ask again afterwards.
  if (bank.loading) {
    return bank.loading.then((ok) =>
      needsMet(bank, needs) ? ok : ensureSamples(ctx, dest, needs),
    );
  }
  if (bank.ready && needsMet(bank, needs)) return Promise.resolve(true);

  // Something is still missing. First attempt starts now; later attempts wait a bit
  // so a flaky network is not hammered on every Play.
  const anyLoaded = ALL_KINDS.some((k) => bank.inst[k]) || !!bank.drums;
  if (bank.lastAttempt > 0 && Date.now() - bank.lastAttempt < RETRY_AFTER_MS) {
    return Promise.resolve(anyLoaded);
  }

  bank.loading = startLoad(ctx, bank, needs);
  return bank.loading;
}

/** True when every sampled instrument and the drum kit are loaded (and what `needs` adds). */
export function samplesReady(
  ctx: AudioContext,
  needs: SampleNeeds = {},
): boolean {
  const bank = getBank(ctx);
  return bank.ready && needsMet(bank, needs);
}

/**
 * Resolves when the samples are loaded (or when `timeoutMs` has passed, whichever
 * comes first), so the player can wait instead of starting silent.
 */
export function waitForSamples(
  ctx: AudioContext,
  dest: AudioNode,
  timeoutMs = 45_000,
  needs: SampleNeeds = {},
): Promise<boolean> {
  return Promise.race([
    ensureSamples(ctx, dest, needs),
    new Promise<boolean>((resolve) =>
      setTimeout(() => resolve(false), timeoutMs),
    ),
  ]);
}

/** Which instruments are loaded and which are missing (for a debug badge). */
export function sampleStatus(ctx: AudioContext): {
  loaded: string[];
  missing: string[];
  drumKit: string | null;
  genreKits: string[];
} {
  const bank = getBank(ctx);
  const loaded: string[] = [];
  const missing: string[] = [];
  for (const k of ALL_KINDS) (bank.inst[k] ? loaded : missing).push(k);
  (bank.drums ? loaded : missing).push("drums");
  return {
    loaded,
    missing,
    drumKit: bank.drums?.name ?? null,
    genreKits: Object.keys(bank.styleDrums),
  };
}

export function hasSampledDrums(ctx: AudioContext): boolean {
  return !!getBank(ctx).drums;
}

/* --------------------------------- playing --------------------------------- */

/** Load one rarely used instrument (electric guitar, bell, choir) the first time it is asked for. */
function loadLazy(ctx: AudioContext, bank: Bank, kind: SampleKind): void {
  if (bank.status[kind] === "pending") return;
  if (
    bank.status[kind] === "failed" &&
    Date.now() - bank.lastAttempt < RETRY_AFTER_MS
  )
    return;
  bank.status[kind] = "pending";
  bank.lastAttempt = Date.now();
  void (async () => {
    try {
      const smplr = (await import("smplr")) as unknown as Record<
        string,
        unknown
      >;
      const strip = ensureStrip(ctx, bank, kind);
      const inst = await loadKind(smplr, ctx, strip, kind, makeStorage(smplr));
      if (inst) {
        bank.inst[kind] = inst;
        bank.status[kind] = "loaded";
        reconnectOutputs(bank, lastDest.get(ctx) ?? null);
      } else bank.status[kind] = "failed";
    } catch (e) {
      bank.status[kind] = "failed";
      console.warn(`[sampleBank] ${kind}: lazy load failed`, e);
    }
  })();
}

function play(
  ctx: AudioContext,
  kind: SampleKind,
  midi: number,
  when: number,
  duration: number,
  velocity: number,
  fallback?: SampleKind,
): boolean {
  const bank = getBank(ctx);
  const inst = bank.inst[kind];
  if (!inst) {
    // a genre instrument that is not there yet: start loading it, and play the
    // standard instrument meanwhile instead of leaving a hole in the band
    if (LAZY_KINDS.includes(kind) || fallback) loadLazy(ctx, bank, kind);
    if (fallback && fallback !== kind)
      return play(ctx, fallback, midi, when, duration, velocity);
    return false;
  }
  const h = humanize(ctx, STRIPS[kind], when, velocity);
  try {
    inst.start({
      note: Math.round(midi),
      velocity: vel127(h.v),
      time: h.t,
      duration: Math.max(0.05, duration),
    });
    return true;
  } catch (e) {
    console.warn(
      `[sampleBank] ${kind} note failed — will reload on next Play`,
      e,
    );
    delete bank.inst[kind];
    recomputeFlags(bank);
    return false;
  }
}

export function samplePiano(
  ctx: AudioContext,
  midi: number,
  when: number,
  duration: number,
  velocity: number,
): boolean {
  return play(ctx, "piano", midi, when, duration, velocity);
}

export function sampleBass(
  ctx: AudioContext,
  midi: number,
  when: number,
  duration: number,
  velocity: number,
  kind: SampleKind = "bass",
): boolean {
  return play(ctx, kind, midi, when, duration, velocity, "bass");
}

export function sampleStrings(
  ctx: AudioContext,
  midi: number,
  when: number,
  duration: number,
  velocity: number,
  kind: SampleKind = "strings",
): boolean {
  return play(ctx, kind, midi, when, duration, velocity * 0.9, "strings");
}

export function sampleViolin(
  ctx: AudioContext,
  midi: number,
  when: number,
  duration: number,
  velocity: number,
): boolean {
  return play(ctx, "violin", midi, when, duration, velocity);
}

export function sampleFlute(
  ctx: AudioContext,
  midi: number,
  when: number,
  duration: number,
  velocity: number,
): boolean {
  return play(ctx, "flute", midi, when, duration, velocity);
}

export function sampleGuitar(
  ctx: AudioContext,
  midi: number,
  when: number,
  duration: number,
  velocity: number,
  kind: SampleKind = "guitar",
): boolean {
  return play(ctx, kind, midi, when, duration, velocity, "guitar");
}

export function sampleWarm(
  ctx: AudioContext,
  midi: number,
  when: number,
  duration: number,
  velocity: number,
): boolean {
  return play(ctx, "warm", midi, when, duration, velocity);
}

export function sampleElectric(
  ctx: AudioContext,
  midi: number,
  when: number,
  duration: number,
  velocity: number,
): boolean {
  return play(ctx, "electric", midi, when, duration, velocity);
}

/**
 * The lead voice of an instrumental: a lead guitar kind ("leadGuitar",
 * "electric", "gtrDist") or "sax". While it is still loading, a clarinet /
 * clean guitar stands in so there is no hole in the piece.
 */
export function sampleLead(
  ctx: AudioContext,
  kind: SampleKind,
  midi: number,
  when: number,
  duration: number,
  velocity: number,
): boolean {
  return play(
    ctx,
    kind,
    midi,
    when,
    duration,
    velocity,
    kind === "sax" ? "warm" : "electric",
  );
}

export function sampleBell(
  ctx: AudioContext,
  midi: number,
  when: number,
  duration: number,
  velocity: number,
): boolean {
  return play(ctx, "bell", midi, when, duration, velocity);
}

/** A sung vowel from the choir samples ("oh" / "oo" use the ooh choir, the rest aah). */
export function sampleVoice(
  ctx: AudioContext,
  vowel: "ah" | "eh" | "ee" | "oh" | "oo",
  midi: number,
  when: number,
  duration: number,
  velocity: number,
): boolean {
  const kind: SampleKind =
    vowel === "oh" || vowel === "oo" ? "voiceOoh" : "voiceAah";
  return play(ctx, kind, midi, when, duration, velocity);
}

/**
 * What to play (sample for another piece, at a lower level) when no loaded
 * kit has a sample for a piece. Still samples: nothing here is synthesized.
 */
const DRUM_FALLBACK: Partial<Record<DrumPiece, Array<[DrumPiece, number]>>> = {
  openHat: [["hat", 1]],
  rim: [
    ["clave", 1],
    ["clap", 0.6],
    ["snare", 0.5],
  ],
  clap: [["snare", 0.85]],
  tomHigh: [["tomLow", 1]],
  tomLow: [["tomHigh", 1]],
  crash: [
    ["openHat", 0.8],
    ["hat", 0.7],
  ],
  shaker: [["hat", 0.5]],
  tambourine: [
    ["openHat", 0.6],
    ["hat", 0.6],
  ],
  congaHigh: [["tomHigh", 0.8]],
  congaLow: [["tomLow", 0.8]],
  clave: [
    ["rim", 1],
    ["hat", 0.8],
  ],
};

/** Finds the sample list to play for a piece in one kit (own piece first, then its fallbacks). */
function resolvePiece(
  kit: DrumKit,
  piece: DrumPiece,
): { use: DrumPiece; level: number } | null {
  if (kit.pieces[piece].length) return { use: piece, level: 1 };
  for (const [alt, lv] of DRUM_FALLBACK[piece] ?? []) {
    if (kit.pieces[alt].length) return { use: alt, level: lv };
  }
  return null;
}

/**
 * Plays one sampled drum hit. Returns false when no kit is loaded or the kit
 * has no sample for the piece (that hit is then silent).
 * Variations of the same piece are used round-robin, so repeated hits do not
 * sound like a machine gun.
 *
 * `style` picks the genre kit (industrial, metal, trance, dubstep) when it is
 * loaded; the standard kit stands in while it is not, and for the hand
 * percussion (shaker, tambourine, congas, clave) that the genre kits lack.
 */
export function sampleDrum(
  ctx: AudioContext,
  piece: DrumPiece,
  when: number,
  velocity: number,
  style: DrumStyle = "default",
): boolean {
  const bank = getBank(ctx);
  const styled = style !== "default" ? (bank.styleDrums[style] ?? null) : null;
  const standard = bank.drums;
  if (!styled && !standard) return false;

  // hand percussion comes from the standard kit's real shaker / tambourine / congas
  const order: DrumKit[] =
    styled && PERCUSSION_PIECES.includes(piece) && standard
      ? [standard, styled]
      : [styled, standard].filter((k): k is DrumKit => !!k);

  let kit: DrumKit | null = null;
  let hit: { use: DrumPiece; level: number } | null = null;
  for (const k of order) {
    const r = resolvePiece(k, piece);
    if (r) {
      kit = k;
      hit = r;
      break;
    }
  }
  if (!kit || !hit) return false;

  const list = kit.pieces[hit.use];
  const pick = list[kit.rr[hit.use] % list.length];
  kit.rr[hit.use] = (kit.rr[hit.use] + 1) % Math.max(1, list.length);

  const strip =
    kit === styled && style !== "default" ? DRUM_STRIP[style] : "drums";
  const h = humanize(ctx, STRIPS[strip], when, velocity * hit.level);
  try {
    pick.inst.start({ note: pick.name, velocity: vel127(h.v), time: h.t });
    return true;
  } catch (e) {
    console.warn("[sampleBank] drum hit failed — will reload on next Play", e);
    if (kit === styled && style !== "default") delete bank.styleDrums[style];
    else bank.drums = null;
    recomputeFlags(bank);
    return false;
  }
}
