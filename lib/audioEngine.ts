// lib/audioEngine.ts
// The band, 100 % sampled. Every instrument plays real samples loaded by
// lib/sampleBank.ts (smplr); there are NO oscillators and no synth fallbacks.
// Industrial, metal, trance and dubstep songs play their own drum kit and their
// own bass / pad / guitar samples (lib/genreSound.ts) and groove (GROOVES below).
// A note whose instrument is not loaded is silent, which is why the player waits
// for the samples before it starts (waitForSamples).
//
//   piano / bass / strings / violin / guitar / flute / warm   sampled instruments
//   electricGuitar / bell / voice (choir)                     sampled, loaded on first use
//   drums, shaker, tambourine, hand percussion, click         sampled drum-machine kits
//
// Master chain (createSession): high-pass -> dry + a separate room (pre-delay,
// filtered, convolver; picked per genre by roomForGenre) -> compressor (dry only)
// -> soft tanh limiter -> high-shelf air -> output.
// (The room's impulse response is generated math, not an oscillator or a sample.)
//
// All times are on the AudioContext clock, so the player can schedule ahead
// and stay in time even when the browser is busy.
import { getGenreStyle } from "@/lib/genreArrangement";
import { soundProfileFor, type SoundProfile } from "@/lib/genreSound";
import { pianoCompFor } from "@/lib/pianoComp";
import {
  connectReverbSend,
  sampleBass,
  sampleBell,
  sampleDrum,
  sampleElectric,
  sampleFlute,
  sampleGuitar,
  sampleLead,
  samplePiano,
  sampleStrings,
  sampleViolin,
  sampleVoice,
  sampleWarm,
  type DrumPiece,
  type SampleKind,
} from "@/lib/sampleBank";

/* ------------------------------- shared bits ------------------------------- */

/* --------------------------------- reverb ---------------------------------- */

/** The size of the room the band is playing in. */
export type ReverbRoom = "tight" | "studio" | "hall" | "cavern";

interface RoomCfg {
  /** Seconds for the tail to fall 60 dB. */
  rt60: number;
  /** Length of the impulse response in seconds. */
  seconds: number;
  /** Gap before the first reflection (seconds): keeps the dry note clear. */
  pre: number;
  /** How much of the whole mix goes into the room. */
  send: number;
  /** Level of the room coming back. */
  ret: number;
  /** The room only gets the part of the sound above this (Hz): no boomy bass in the reverb. */
  hp: number;
  /** ...and below this (Hz): a dark, smooth tail instead of a hissy one. */
  lp: number;
}

const ROOMS: Record<ReverbRoom, RoomCfg> = {
  tight: {
    rt60: 1.05,
    seconds: 1.4,
    pre: 0.006,
    send: 0.09,
    ret: 0.8,
    hp: 260,
    lp: 6500,
  },
  studio: {
    rt60: 1.75,
    seconds: 2.2,
    pre: 0.014,
    send: 0.11,
    ret: 0.9,
    hp: 220,
    lp: 7000,
  },
  hall: {
    rt60: 2.75,
    seconds: 3.4,
    pre: 0.024,
    send: 0.13,
    ret: 0.95,
    hp: 200,
    lp: 6000,
  },
  // industrial: a huge, dark, empty hall (a factory floor): long and dull
  cavern: {
    rt60: 3.6,
    seconds: 4,
    pre: 0.032,
    send: 0.15,
    ret: 1,
    hp: 180,
    lp: 3800,
  },
};

/** One knob for the whole reverb: 0 = dry, 1 = as designed, 1.5 = wetter. */
const REVERB_AMOUNT = 1;

/** Which room suits a genre: ballads and soft songs get a hall, rock and dance stay tight. */
export function roomForGenre(genre?: string): ReverbRoom {
  const style = getGenreStyle(genre);
  if (style === "industrial") return "cavern";
  if (style === "trance") return "hall";
  if (style === "metal") return "tight";
  if (style === "dubstep") return "studio";
  const id = pianoCompFor(genre ?? "pop").id;
  if (id === "block" || id === "soft") return "hall";
  if (id === "rock" || id === "dance") return "tight";
  return "studio";
}

/** Small seeded random generator, so the room sounds the same on every page load. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const reverbCache = new WeakMap<AudioContext, Map<ReverbRoom, AudioBuffer>>();

/**
 * A room built to sound smooth, not hissy:
 *   - early reflections: ten discrete bounces off the walls, each already
 *     softened by the air, different on the left and the right (width)
 *   - a late tail: noise run through TWO low-pass stages whose cutoff keeps
 *     falling, so the high frequencies die first, like in a real room
 *   - a slow fade-in so the tail does not flutter, and a taper at the very end
 *     so it never clicks when it stops
 * Seeded, so it sounds the same on every load.
 */
function reverbImpulse(ctx: AudioContext, room: ReverbRoom): AudioBuffer {
  let rooms = reverbCache.get(ctx);
  if (!rooms) reverbCache.set(ctx, (rooms = new Map()));
  const hit = rooms.get(room);
  if (hit) return hit;

  const cfg = ROOMS[room];
  const sr = ctx.sampleRate;
  const len = Math.floor(sr * cfg.seconds);
  const buf = ctx.createBuffer(2, len, sr);
  // early reflection times (s) and strengths: the room's first bounces
  const scale = cfg.seconds / 2.2;
  const taps: Array<[number, number]> = [
    [0.004, 0.85],
    [0.009, -0.7],
    [0.014, 0.62],
    [0.02, -0.55],
    [0.027, 0.47],
    [0.035, -0.4],
    [0.044, 0.33],
    [0.054, -0.27],
    [0.066, 0.22],
    [0.079, -0.17],
  ].map(([t, a]) => [t * Math.max(0.6, Math.min(1.6, scale)), a]);

  for (let ch = 0; ch < 2; ch++) {
    const rnd = mulberry32(ch === 0 ? 0x1badf00d : 0x0defaced);
    const d = buf.getChannelData(ch);
    let lp1 = 0;
    let lp2 = 0;
    const tailStart = Math.floor(sr * 0.018);
    for (let i = tailStart; i < len; i++) {
      const t = (i - tailStart) / sr;
      const env = Math.exp((-6.91 * t) / cfg.rt60);
      const fadeIn = Math.min(1, t / 0.05) ** 2; // density builds up smoothly
      const k = 0.05 + 0.5 * Math.exp(-t / (cfg.rt60 * 0.45)); // darker as it decays
      const n = rnd() * 2 - 1;
      lp1 += k * (n - lp1);
      lp2 += k * (lp1 - lp2); // second stage: 12 dB/oct instead of 6
      d[i] = lp2 * env * fadeIn;
    }
    // early reflections, each a small softened burst; the right side is a hair later
    taps.forEach(([tt, amp], j) => {
      const idx = Math.floor((tt + (ch ? 0.0011 * (j + 1) : 0)) * sr);
      let soft = 0;
      for (let n = 0; n < 24 && idx + n < len; n++) {
        soft += 0.45 * ((n === 0 ? 1 : 0) - soft); // one-pole = air absorption
        d[idx + n] += amp * soft * 1.4;
      }
    });
    // taper the last 120 ms to silence
    const taper = Math.floor(sr * 0.12);
    for (let i = 0; i < taper; i++) d[len - 1 - i] *= i / taper;
  }
  rooms.set(room, buf);
  return buf;
}

export interface Session {
  ctx: AudioContext;
  /** Connect instruments here. */
  input: GainNode;
  /** Extra reverb: feed this (as well as `input`) for a wetter sound. */
  wet: GainNode;
  /** Which drum kit, bass, pad and guitar samples this song plays (its genre's sound). */
  sound: SoundProfile;
  /** Fade out and disconnect. */
  stop(fadeSeconds?: number): void;
}

export function createSession(
  ctx: AudioContext,
  room: ReverbRoom = "studio",
  sound: SoundProfile = soundProfileFor(undefined),
): Session {
  const input = ctx.createGain();
  const cfg = ROOMS[room];

  // ---- master chain ----
  //   input -> HPF -+-> dry ------------------------> comp -> limiter -> air -> out
  //                 +-> send -> room -------------------------^ (the room skips the compressor)
  //   room = pre-delay -> HPF -> LPF -> convolver -> return
  // The room only hears the middle of the sound (no bass or kick: they turn it to mud)
  // and it comes back AFTER the compressor, so the tail does not pump with the beat.

  // Cut sub-rumble so the mix stays clean when bass + kick land together.
  const hpf = ctx.createBiquadFilter();
  hpf.type = "highpass";
  hpf.frequency.value = 35;
  hpf.Q.value = 0.7;

  const dry = ctx.createGain();
  dry.gain.value = 1;

  // the room
  const send = ctx.createGain();
  send.gain.value = cfg.send * REVERB_AMOUNT; // the whole mix, a little
  const wet = ctx.createGain(); // instrument strips send here too (sampleBank)
  wet.gain.value = 1;
  const verbIn = ctx.createGain();
  const pre = ctx.createDelay(0.2);
  pre.delayTime.value = cfg.pre;
  const verbHp = ctx.createBiquadFilter();
  verbHp.type = "highpass";
  verbHp.frequency.value = cfg.hp;
  verbHp.Q.value = 0.6;
  const verbLp = ctx.createBiquadFilter();
  verbLp.type = "lowpass";
  verbLp.frequency.value = cfg.lp;
  verbLp.Q.value = 0.5;
  const verb = ctx.createConvolver();
  verb.buffer = reverbImpulse(ctx, room);
  const ret = ctx.createGain();
  ret.gain.value = cfg.ret * REVERB_AMOUNT;

  // Music-oriented compressor (glues the band without squashing the piano).
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -18;
  comp.knee.value = 18;
  comp.ratio.value = 3.2;
  comp.attack.value = 0.008;
  comp.release.value = 0.22;

  // Soft limiter (tanh) so peaks from stacked instruments never clip the output.
  const limiter = ctx.createWaveShaper();
  {
    const curve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) {
      const x = i / 512 - 1;
      // gentle soft-knee: linear in the centre, smooth roll-off at the edges
      curve[i] = Math.tanh(x * 1.35) * 0.97;
    }
    limiter.curve = curve;
    limiter.oversample = "2x";
  }

  // Presence / air so the mix feels open rather than boxed-in.
  const air = ctx.createBiquadFilter();
  air.type = "highshelf";
  air.frequency.value = 7500;
  air.gain.value = 1.6;

  const out = ctx.createGain();
  out.gain.value = 0.85; // headroom for the limiter

  input.connect(hpf);
  hpf.connect(dry).connect(comp).connect(limiter);
  hpf.connect(send).connect(verbIn);
  wet.connect(verbIn);
  verbIn
    .connect(pre)
    .connect(verbHp)
    .connect(verbLp)
    .connect(verb)
    .connect(ret);
  ret.connect(limiter);
  limiter.connect(air).connect(out).connect(ctx.destination);
  // sampled instruments send part of their signal into the same room
  connectReverbSend(ctx, wet);

  return {
    ctx,
    input,
    wet,
    sound,
    stop(fade = 0.12) {
      const t = ctx.currentTime;
      out.gain.cancelScheduledValues(t);
      out.gain.setValueAtTime(out.gain.value, t);
      out.gain.linearRampToValueAtTime(0, t + fade);
      setTimeout(
        () => {
          try {
            out.disconnect();
          } catch {
            /* already gone */
          }
        },
        (fade + 0.1) * 1000,
      );
    },
  };
}

/* ------------------------------- instruments ------------------------------- */

export interface PianoOptions {
  /** Seconds the key is held (with the pedal down this is when the pedal lifts). */
  hold: number;
  /** 0 to 1 */
  velocity: number;
  /** Pedal down: the note rings on and releases softly. */
  pedal: boolean;
}

export function pianoNote(
  s: Session,
  midi: number,
  when: number,
  { hold, velocity, pedal }: PianoOptions,
): void {
  samplePiano(
    s.ctx,
    midi,
    when,
    Math.max(0.08, hold) * (pedal ? 1.35 : 1),
    velocity,
  );
}

/** Bass guitar. */
export function bassNote(
  s: Session,
  midi: number,
  when: number,
  seconds: number,
  velocity = 0.85,
): void {
  sampleBass(
    s.ctx,
    midi,
    when,
    Math.max(0.08, seconds),
    velocity,
    s.sound.bass,
  );
}

/** String section. Play several notes for a chord. */
export function stringsNote(
  s: Session,
  midi: number,
  when: number,
  seconds: number,
  velocity = 0.65,
): void {
  sampleStrings(
    s.ctx,
    midi,
    when,
    Math.max(0.1, seconds),
    velocity,
    s.sound.strings,
  );
}

/** Solo violin. */
export function violinNote(
  s: Session,
  midi: number,
  when: number,
  seconds: number,
  velocity = 0.75,
): void {
  sampleViolin(s.ctx, midi, when, Math.max(0.15, seconds), velocity);
}

/** Clean electric guitar. */
export function electricGuitarNote(
  s: Session,
  midi: number,
  when: number,
  seconds: number,
  velocity = 0.8,
): void {
  sampleElectric(s.ctx, midi, when, Math.max(0.12, seconds), velocity);
}

/**
 * One string of a strummed acoustic guitar. Play 4-5 of these a few
 * milliseconds apart for a whole chord.
 */
export function guitarStrumNote(
  s: Session,
  midi: number,
  when: number,
  seconds: number,
  velocity = 0.7,
): void {
  sampleGuitar(
    s.ctx,
    midi,
    when,
    Math.max(0.08, seconds),
    velocity,
    s.sound.guitar,
  );
}

/**
 * One note of the lead instrument of an instrumental (lead guitar or sax).
 * `kind` is the sample picked by lib/instrumental.ts -> leadVoiceFor().
 */
export function leadNote(
  s: Session,
  kind: SampleKind,
  midi: number,
  when: number,
  seconds: number,
  velocity = 0.85,
): void {
  sampleLead(
    s.ctx,
    kind,
    midi,
    when,
    Math.max(0.1, seconds),
    Math.min(1, Math.max(0.05, velocity)),
  );
}

/* ---------------------------------- melody ---------------------------------- */

/** Instruments the melody can be played on. "voice" is a sampled choir. */
export type MelodySound = "flute" | "warm" | "bell" | "voice";

/**
 * Plays one melody note on a sampled instrument.
 *   flute  sampled flute
 *   warm   sampled clarinet
 *   bell   sampled music box
 */
export function melodyNote(
  s: Session,
  sound: Exclude<MelodySound, "voice">,
  midi: number,
  when: number,
  seconds: number,
  velocity = 0.8,
): void {
  const dur = Math.max(0.12, seconds);
  const vel = Math.min(1, Math.max(0.05, velocity));
  if (sound === "flute") sampleFlute(s.ctx, midi, when, dur, vel);
  else if (sound === "warm") sampleWarm(s.ctx, midi, when, dur, vel);
  else sampleBell(s.ctx, midi, when, Math.max(0.5, dur), vel);
}

/* ---------------------------------- voice ---------------------------------- */

export type Vowel = "ah" | "eh" | "ee" | "oh" | "oo";

/** The vowel of a syllable ("wan-" -> ah, "dering" -> eh, ...). */
export function vowelFor(text: string): Vowel {
  const m = /[aeiouy]/i.exec(text);
  switch (m?.[0].toLowerCase()) {
    case "e":
      return "eh";
    case "i":
    case "y":
      return "ee";
    case "o":
      return "oh";
    case "u":
      return "oo";
    default:
      return "ah";
  }
}

/** A sung note on the sampled choir. "oh" / "oo" use the ooh choir, the rest aah. */
export function voiceNote(
  s: Session,
  midi: number,
  when: number,
  seconds: number,
  vowel: Vowel,
  velocity = 0.8,
): void {
  sampleVoice(s.ctx, vowel, midi, when, Math.max(0.12, seconds), velocity);
}

/* ------------------------------- percussion -------------------------------- */

/** One drum hit from the sampled kits. `vel` is 0..1. */
export function drumHit(
  s: Session,
  piece: DrumPiece,
  when: number,
  vel: number,
): void {
  sampleDrum(
    s.ctx,
    piece,
    when,
    Math.min(1, Math.max(0.05, vel)),
    s.sound.drums,
  );
}

/** Shaker (sampled maraca / cabasa / shaker). */
export function shakerNote(s: Session, when: number, velocity = 0.55): void {
  drumHit(s, "shaker", when, velocity);
}

/** Tambourine (sampled). */
export function tambourineNote(s: Session, when: number, velocity = 0.6): void {
  drumHit(s, "tambourine", when, velocity);
}

/**
 * Light hand percussion (conga / bongo). `pitch` is a relative height
 * (0 = low conga, 1 = high bongo).
 */
export function handPercNote(
  s: Session,
  when: number,
  pitch = 0.4,
  velocity = 0.65,
): void {
  drumHit(s, pitch < 0.5 ? "congaLow" : "congaHigh", when, velocity);
}

/** Metronome click: a sampled clave / rim hit, louder on the accent. */
export function click(s: Session, when: number, accent: boolean): void {
  // always the standard kit's clave: the metronome should not change with the genre
  sampleDrum(s.ctx, "clave", when, accent ? 0.9 : 0.55, "default");
}

/** Single hits kept for any caller that still uses them (vol is the old 0..0.5 scale). */
export function kick(s: Session, when: number, vol = 0.45): void {
  drumHit(s, "kick", when, vol / 0.5);
}
export function snare(s: Session, when: number, vol = 0.22): void {
  drumHit(s, "snare", when, vol / 0.26);
}
export function hat(s: Session, when: number, vol = 0.06): void {
  drumHit(s, "hat", when, vol / 0.08);
}

/* ------------------------------- groove engine ------------------------------ */

/** What kind of section a bar belongs to (drives how the drummer plays it). */
export type DrumSectionKind =
  | "intro"
  | "verse"
  | "pre"
  | "chorus"
  | "bridge"
  | "outro"
  | "other";

/** Everything the drummer needs to know beyond the beat itself. All optional. */
export interface DrumContext {
  /** The song's genre ("Rock", "Reggae", ...): picks the groove. */
  genre?: string;
  /** The kind of section the bar is in. */
  kind?: DrumSectionKind;
  /** 0-based bar position inside its section. */
  barInSection?: number;
  /** How many bars the section has. */
  sectionBars?: number;
  /** The kind of the next section (a fill leads into it). Undefined = song end. */
  nextKind?: DrumSectionKind;
  /** Loudness scale of the bar (section dynamics, about 0.8 to 1.1). */
  level?: number;
}

interface Groove {
  kick: number[];
  snare: number[];
  rim: number[];
  clap: number[];
  hat: number[];
  /** Steps where an open hat rings during choruses. */
  chorusOpen: number[];
  /** Steps where an open hat rings in every section (trance: the off-beat open hat). */
  openAlways: number[];
  /** A busier kick pattern for choruses (metal: the double kick). */
  chorusKick?: number[];
  /** Keep the whole kick pattern in a thin intro (trance and dubstep never drop the kick). */
  introKick: boolean;
  /** The fill into the next section (4/4, steps 9..15), instead of the standard snare / tom fill. */
  fill?: Record<number, FillHit[]>;
  /** 0 = straight eighths, 1 = full triplet shuffle on the off-beat. */
  swing: number;
}

/**
 * "9... ..6. 8... .5.." -> one velocity per 16th step: "." = rest, 1..9 = soft..hard.
 * Spaces are ignored. Short patterns are padded with rests.
 */
const P = (pattern: string, steps = 16): number[] => {
  const out = pattern
    .replace(/[^.0-9]/g, "")
    .split("")
    .map((c) => (c === "." ? 0 : Number(c) / 9));
  while (out.length < steps) out.push(0);
  return out.slice(0, steps);
};

const NONE = P("");

function groove(g: Partial<Groove> & { swing?: number }): Groove {
  return {
    kick: g.kick ?? NONE,
    snare: g.snare ?? NONE,
    rim: g.rim ?? NONE,
    clap: g.clap ?? NONE,
    hat: g.hat ?? NONE,
    chorusOpen: g.chorusOpen ?? [],
    openAlways: g.openAlways ?? [],
    chorusKick: g.chorusKick,
    introKick: g.introKick ?? false,
    fill: g.fill,
    swing: g.swing ?? 0,
  };
}

type FillHit = [DrumPiece, number];

/* ---- fills of the heavy / electronic genres (4/4, steps 9..15; step 8 plays the groove) ---- */

/** Industrial: a hard snare / low-tom march that stops dead on the downbeat. */
const FILL_INDUSTRIAL: Record<number, FillHit[]> = {
  10: [["snare", 0.7]],
  12: [
    ["snare", 0.85],
    ["tomLow", 0.7],
  ],
  14: [
    ["snare", 0.95],
    ["tomLow", 0.85],
  ],
  15: [["snare", 1]],
};

/** Metal: double-kick run with a tom cascade. */
const FILL_METAL: Record<number, FillHit[]> = {
  9: [["kick", 0.8]],
  10: [["tomHigh", 0.85]],
  11: [["kick", 0.8]],
  12: [["tomHigh", 0.9]],
  13: [["tomLow", 0.9]],
  14: [
    ["tomLow", 0.95],
    ["kick", 0.9],
  ],
  15: [
    ["snare", 1],
    ["kick", 1],
  ],
};

/** Trance: the classic snare roll that builds into the drop, getting louder every step. */
const FILL_TRANCE: Record<number, FillHit[]> = {
  8: [["snare", 0.3]],
  9: [["snare", 0.36]],
  10: [["snare", 0.43]],
  11: [["snare", 0.5]],
  12: [["snare", 0.6]],
  13: [["snare", 0.72]],
  14: [["snare", 0.84]],
  15: [["snare", 0.97]],
};

/** Dubstep: nearly nothing, a breath before the drop: a single clap and a reverse-style tail of hats. */
const FILL_DUBSTEP: Record<number, FillHit[]> = {
  12: [["clap", 0.8]],
  14: [["snare", 0.7]],
  15: [["snare", 0.95]],
};

const GROOVES: Record<string, Groove> = {
  pop: groove({
    kick: P("9... ..6. 8... .5.."),
    snare: P(".... 9... .... 9..."),
    hat: P("7.5. 7.5. 7.5. 7.5."),
    chorusOpen: [14],
  }),
  rock: groove({
    kick: P("9.5. ..6. 9... ..7."),
    snare: P(".... 9... .... 9..."),
    hat: P("8.6. 8.6. 8.6. 8.6."),
    chorusOpen: [6, 14],
  }),
  folk: groove({
    kick: P("8... .... 7... ...."),
    rim: P(".... 5... .... 5..."),
    hat: P("5.3. 5.3. 5.3. 5.3."),
  }),
  reggae: groove({
    kick: P(".... .... 9... ...."),
    rim: P(".... .... 8... ...."),
    hat: P("3.6. 3.6. 3.6. 3.6."),
    chorusOpen: [14],
  }),
  latin: groove({
    kick: P("8... ..6. 8... ..6."),
    rim: P("6..5 ..6. ..6. 6..."),
    hat: P("5.3. 5.3. 5.3. 5.3."),
  }),
  jazz: groove({
    kick: P("4... .... 4... ...."),
    rim: P(".... .... ..3. ...."),
    hat: P("6... 6.4. 6... 6.4."),
    swing: 0.9,
  }),
  blues: groove({
    kick: P("9... .... 8... ...."),
    snare: P(".... 9... .... 9..."),
    hat: P("7.5. 7.5. 7.5. 7.5."),
    swing: 1,
  }),
  soul: groove({
    kick: P("9..5 .... 8.5. ..6."),
    snare: P(".... 9..3 .... 9.3."),
    hat: P("6.4. 6.4. 6.4. 6.4."),
    chorusOpen: [14],
  }),
  dance: groove({
    kick: P("9... 9... 9... 9..."),
    clap: P(".... 9... .... 9..."),
    hat: P("4.4. 4.4. 4.4. 4.4."),
    chorusOpen: [2, 6, 10, 14],
  }),
  soft: groove({
    kick: P("8... .... ...5 ...."),
    rim: P(".... 4... .... 4..."),
    hat: P("3.2. 3.2. 3.2. 3.2."),
  }),
  ballad: groove({
    kick: P("8... .... ..6. ...."),
    snare: P(".... 7... .... 7..."),
    hat: P("2.2. 2.2. 2.2. 2.2."),
  }),
  // industrial: heavy, mechanical, a little behind the beat of a machine. Kick and
  // snare are doubled with a clap, the hats tick on the sixteenths.
  industrial: groove({
    kick: P("9..6 ..7. 9... ..5."),
    snare: P(".... 9... .... 9..."),
    clap: P(".... 6... .... 6..."),
    hat: P("6.4. 6.4. 6.4. 6.4."),
    chorusOpen: [6, 14],
    fill: FILL_INDUSTRIAL,
  }),
  // metal: verses chug on eighth-note kicks, choruses run the double kick
  metal: groove({
    kick: P("9.6. 9.7. 9.6. 9.7."),
    chorusKick: P("9696 9797 9696 9797"),
    snare: P(".... 9... .... 9..."),
    hat: P("8.6. 8.6. 8.6. 8.6."),
    chorusOpen: [6, 14],
    fill: FILL_METAL,
  }),
  // trance: four on the floor, a clap on 2 and 4, the open hat on every off-beat
  trance: groove({
    kick: P("9... 9... 9... 9..."),
    clap: P(".... 9... .... 9..."),
    hat: P("5.4. 5.4. 5.4. 5.4."),
    openAlways: [2, 6, 10, 14],
    introKick: true,
    fill: FILL_TRANCE,
  }),
  // dubstep: half-time. The kick on 1, the snare on 3 (with a clap), fast hats
  dubstep: groove({
    kick: P("9... .... .... ..6."),
    snare: P(".... .... 9... ...."),
    clap: P(".... .... 6... ...."),
    hat: P("6.3. 6.3. 6.3. 6.3."),
    chorusOpen: [14],
    introKick: true,
    fill: FILL_DUBSTEP,
  }),
};

/** 3/4: 12 sixteenth steps, "oom-pah-pah". */
const WALTZ = groove({
  kick: P("9... .... ....", 12),
  rim: P(".... 5... 5...", 12),
  hat: P("5.3. 5.3. 5.3.", 12),
});

function grooveFor(genre?: string): Groove {
  const style = getGenreStyle(genre);
  if (style) return GROOVES[style];
  const id = pianoCompFor(genre ?? "pop").id;
  if (id === "block") return GROOVES.ballad;
  return GROOVES[id] ?? GROOVES.pop;
}

/** The drummer's fill into the next section (4/4, steps 9..15; step 8 plays the groove). */
const FILL_44: Record<number, FillHit[]> = {
  8: [["snare", 0.5]],
  9: [["tomHigh", 0.65]],
  10: [["snare", 0.5]],
  11: [["tomHigh", 0.7]],
  12: [["snare", 0.6]],
  13: [["tomLow", 0.8]],
  14: [["snare", 0.8]],
  15: [
    ["snare", 0.95],
    ["kick", 0.8],
  ],
};

/** A small pickup in the middle of a long section (last two 16ths of the bar). */
const FILL_PICKUP: Record<number, FillHit[]> = {
  14: [["snare", 0.6]],
  15: [["snare", 0.85]],
};

/** 3/4 fill: the last beat. */
const FILL_34: Record<number, FillHit[]> = {
  8: [["snare", 0.5]],
  10: [["snare", 0.7]],
  11: [["snare", 0.9]],
};

export interface DrumHit {
  piece: DrumPiece;
  /** Where in the beat the hit lands, 0 (on the beat) to just under 1. */
  frac: number;
  /** 0..1, already scaled by the bar's level and the section feel. */
  vel: number;
}

/**
 * The hits of one scheduler beat, as plain data (no audio). `drums()` plays
 * them and the MIDI export writes them, so both always agree.
 */
export function drumBeatHits(
  beat: number,
  beatsPerBar: number,
  dc: DrumContext = {},
): DrumHit[] {
  const out: DrumHit[] = [];
  const kind = dc.kind ?? "other";
  const level = dc.level ?? 1;
  const nb = dc.sectionBars ?? 0;
  const bis = dc.barInSection ?? 0;
  const lastBar =
    nb >= 2 && bis === nb - 1 && kind !== "outro" && dc.nextKind !== undefined;
  const pickupBar = nb >= 8 && bis === Math.floor(nb / 2) - 1;
  const thin = kind === "intro";
  const quiet = thin || kind === "verse" || kind === "bridge";
  const chorus = kind === "chorus";
  const mul = thin ? 0.8 : quiet ? 0.9 : chorus ? 1.04 : 1;

  const hit = (piece: DrumPiece, frac: number, v: number) => {
    if (v <= 0) return;
    out.push({ piece, frac, vel: v * level * mul });
  };

  // crash on the first downbeat of a chorus (and the outro)
  if (beat === 0 && bis === 0 && (chorus || kind === "outro")) {
    hit("crash", 0, 0.75);
  }

  /* ---- 6/8 ---- */
  if (beatsPerBar === 6) {
    if (lastBar && beat >= 4) {
      hit("snare", 0, beat === 4 ? 0.6 : 0.9);
      return out;
    }
    if (beat === 0) hit("kick", 0, 0.9);
    else if (beat === 3 && !thin) hit("snare", 0, 0.8);
    else if (beat === 2 && chorus) hit("kick", 0, 0.5);
    if (chorus && beat === 5) hit("openHat", 0, 0.65);
    else hit("hat", 0, beat % 3 === 0 ? 0.65 : 0.35);
    return out;
  }

  /* ---- 3/4 and 4/4: four sixteenth steps per beat ---- */
  const waltz = beatsPerBar === 3;
  const g = waltz ? WALTZ : grooveFor(dc.genre);
  for (let sub = 0; sub < 4; sub++) {
    const step = beat * 4 + sub;
    let frac = sub / 4;
    if (g.swing > 0 && sub === 2) frac = 0.5 + g.swing / 6;

    // fills replace the groove
    if (lastBar) {
      const table = waltz ? FILL_34 : (g.fill ?? FILL_44);
      const from = waltz ? 8 : 9;
      if (step >= from) {
        for (const [piece, v] of table[step] ?? []) hit(piece, frac, v);
        continue;
      }
    } else if (pickupBar && !waltz && step >= 14) {
      for (const [piece, v] of FILL_PICKUP[step] ?? []) hit(piece, frac, v);
      continue;
    }

    const openHere =
      g.openAlways.includes(step) || (chorus && g.chorusOpen.includes(step));

    // a thin intro keeps only the kick on the downbeat (trance and dubstep keep it all)
    const kickPattern = chorus && g.chorusKick ? g.chorusKick : g.kick;
    if (kickPattern[step] > 0 && (!thin || step === 0 || g.introKick))
      hit("kick", frac, kickPattern[step]);
    if (!thin) {
      if (g.snare[step] > 0)
        hit("snare", frac, g.snare[step] * (chorus ? 1.04 : 1));
      if (g.rim[step] > 0) hit("rim", frac, g.rim[step]);
      if (g.clap[step] > 0) hit("clap", frac, g.clap[step]);
    }
    if (openHere) hit("openHat", frac, 0.7);
    else if (g.hat[step] > 0)
      hit("hat", frac, g.hat[step] * (kind === "pre" ? 1.1 : 1));
  }
  return out;
}

/**
 * One scheduler beat of a groove.
 *   4/4: `beat` is a quarter note (4 sixteenth steps per call)
 *   3/4: `beat` is a quarter note, waltz groove
 *   6/8: `beat` is an eighth-note pulse, kick on 1, snare on 4
 * Pass a DrumContext and the drummer plays like one: a groove for the genre,
 * a thin intro, open hats in the chorus, a crash on the downbeat of a chorus,
 * and a fill into the next section. Without a context it plays a plain pop beat.
 */
export function drums(
  s: Session,
  when: number,
  beat: number,
  beatsPerBar: number,
  beatSeconds: number,
  dc: DrumContext = {},
): void {
  for (const h of drumBeatHits(beat, beatsPerBar, dc)) {
    drumHit(s, h.piece, when + h.frac * beatSeconds, h.vel);
  }
}
