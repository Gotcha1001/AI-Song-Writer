// lib/soundtrackSpeech.ts
// REAL WORDS for the Murmuring voices layer, made so they can go into the downloaded file.
//
// The browser's own speech engine (speechSynthesis) plays straight to the speakers and cannot be
// recorded. So the words are made with eSpeak instead (the `mespeak` package: eSpeak compiled to
// JavaScript), which runs inside the page and hands back the actual audio samples. They are made
// in eSpeak's WHISPER voices, slowly and low, and then `breathy()` turns that robotic formant
// sound into a soft human-like whisper (see below), and the engine treats the result like every
// other sound: echo, delay, reverb, repeats and a little distortion, all rendered into the WAV.
//
// eSpeak is licensed under the GPL. It is loaded only when the voices layer is on, and only in
// the browser, so it never touches the server or the other pages.
import { hashSeed } from "@/lib/soundtrackMath";

/** What is whispered when the person has not typed their own words. */
export const DEFAULT_VOICE_WORDS = [
  "go straight",
  "they're watching",
  "find it",
  "it's too late",
  "irreversible",
  "behind you",
  "don't look",
  "it's coming",
  "come closer",
  "can you hear it",
  "wake up",
  "help me",
  "down here",
  "stay still",
  "not alone",
  "close your eyes",
];

export const MAX_VOICE_WORDS = 24;
export const MAX_WORD_LENGTH = 60;

/** Words or phrases separated by new lines, commas or semicolons. Empty means the defaults. */
export function parseVoiceWords(text: string): string[] {
  const words = text
    .split(/[\n,;]+/)
    .map((w) => w.replace(/\s+/g, " ").trim().slice(0, MAX_WORD_LENGTH))
    .filter((w) => w.length > 0);
  const unique = [...new Set(words)].slice(0, MAX_VOICE_WORDS);
  return unique.length ? unique : DEFAULT_VOICE_WORDS;
}

export interface SpeechClip {
  text: string;
  samples: Float32Array;
  sampleRate: number;
}

/** Read a 16-bit PCM WAV (what eSpeak writes) into samples, peak-normalised to 0.9. */
export function parseWav(
  buf: ArrayBuffer,
): { samples: Float32Array; sampleRate: number } | null {
  if (buf.byteLength < 48) return null;
  const dv = new DataView(buf);
  const tag = (o: number) =>
    String.fromCharCode(
      dv.getUint8(o),
      dv.getUint8(o + 1),
      dv.getUint8(o + 2),
      dv.getUint8(o + 3),
    );
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE") return null;
  let pos = 12;
  let sampleRate = 22050;
  let channels = 1;
  let bits = 16;
  while (pos + 8 <= buf.byteLength) {
    const id = tag(pos);
    let size = dv.getUint32(pos + 4, true);
    if (id === "fmt ") {
      channels = Math.max(1, dv.getUint16(pos + 10, true));
      sampleRate = dv.getUint32(pos + 12, true);
      bits = dv.getUint16(pos + 22, true);
    } else if (id === "data") {
      // eSpeak streams its output, so the size in the header can be wrong: trust the buffer
      const avail = buf.byteLength - (pos + 8);
      if (size === 0 || size > avail) size = avail;
      if (bits !== 16) return null;
      const n = Math.floor(size / 2 / channels);
      const out = new Float32Array(n);
      let peak = 0;
      for (let i = 0; i < n; i++) {
        const v = dv.getInt16(pos + 8 + i * 2 * channels, true) / 32768;
        out[i] = v;
        if (Math.abs(v) > peak) peak = Math.abs(v);
      }
      if (peak < 1e-4) return null;
      const g = 0.9 / peak;
      for (let i = 0; i < n; i++) out[i] *= g;
      return { samples: out, sampleRate };
    }
    pos += 8 + size + (size % 2);
  }
  return null;
}

/** A small, fast, seeded noise: the same word always gets the same breath. */
function noiseGen(seed: number): () => number {
  let x = seed >>> 0 || 1;
  return () => {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    return x / 2147483648 - 1;
  };
}

/** Band-pass biquad (constant 0 dB peak), as coefficients. */
function bandpass(sr: number, hz: number, q: number) {
  const w = (2 * Math.PI * hz) / sr;
  const alpha = Math.sin(w) / (2 * q);
  const a0 = 1 + alpha;
  return {
    b0: alpha / a0,
    b2: -alpha / a0,
    a1: (-2 * Math.cos(w)) / a0,
    a2: (1 - alpha) / a0,
  };
}

function runBandpass(
  x: Float32Array,
  c: ReturnType<typeof bandpass>,
): Float32Array {
  const y = new Float32Array(x.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = c.b0 * x[i] + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
    x2 = x1;
    x1 = x[i];
    y2 = y1;
    y1 = v;
    y[i] = v;
  }
  return y;
}

/** Share (0..1, as power) of the low and middle bands that is a soft voice, not breath. */
const VOICED = 0.8;

/**
 * From robot to whisper. eSpeak is a formant synthesizer: even in its whisper voices the vowels
 * are a few sharp, steady resonances, and the loudness moves crisply from sound to sound. That
 * is the robotic sound, and no amount of echo changes it. So each word is re-made as a NOISE
 * VOCODER: the word is split into 22 narrow bands, the loudness of every band is followed
 * (smoothly, so the crisp edges soften), and that loudness is laid on soft noise of the same
 * band. The words stay as understandable as a real whisper, the sharp ringing resonances are
 * smeared into a breath, the harsh top end is eased off, and a little air and a slow, uneven
 * breathing are added. What comes out has no pitch and no synthetic edge.
 */
export function breathy(
  samples: Float32Array,
  sampleRate: number,
  seed: number,
): Float32Array {
  const n = samples.length;
  if (n < 64) return samples;
  const rand = noiseGen(seed ^ 0x9e3779b9);
  const BANDS = 22;
  const LO = 170;
  // the top used to reach 6.4 kHz: that is where a noise-only whisper turns into white-noise hiss
  const HI = Math.min(6000, sampleRate * 0.45);
  // each band a little more than one band-spacing wide, so the bands overlap and blur together
  const spacing = Math.log2(HI / LO) / (BANDS - 1);
  const bw = spacing * 1.25;
  const q = 1 / (2 * Math.sinh((Math.LN2 / 2) * bw));
  const atk = 1 - Math.exp(-1 / (sampleRate * 0.006));
  const rel = 1 - Math.exp(-1 / (sampleRate * 0.024));

  const out = new Float32Array(n);
  const total = new Float32Array(n); // overall loudness, for the breath
  const white = new Float32Array(n);
  for (let i = 0; i < n; i++) white[i] = rand();

  // A soft, low VOICE under the breath. A pure-noise vocoder has no pitch at all, and that is
  // the "white noise voice": it hissed, and sat apart from the murmuring voices (which all
  // have a voice in them). So the low and middle bands are also driven by a slow, uneven
  // buzz of about 85 to 125 Hz, a murmur rather than a hiss. The top bands stay noise, as
  // the consonants of real murmured speech do.
  const buzz = new Float32Array(n);
  {
    const f0 = 85 + (seed % 41);
    let phase = 0;
    let drift = 0;
    let driftTarget = 0;
    const driftK = 1 - Math.exp(-1 / (sampleRate * 0.12));
    const step = Math.max(1, Math.floor(sampleRate * 0.14));
    for (let i = 0; i < n; i++) {
      if (i % step === 0) driftTarget = rand() * 0.09; // a slow, uneven bend in the pitch
      drift += (driftTarget - drift) * driftK;
      phase += (f0 * (1 + drift)) / sampleRate;
      phase -= Math.floor(phase);
      buzz[i] = 2 * phase - 1;
    }
  }

  for (let b = 0; b < BANDS; b++) {
    const hz = LO * Math.pow(HI / LO, b / (BANDS - 1));
    const coef = bandpass(sampleRate, hz, q);
    // how loud this band is, moment by moment: band-pass, square, smooth (quick up, slower down)
    // two in a row: steep sides, so a loud low band does not leak into the quiet high ones
    const band = runBandpass(runBandpass(samples, coef), coef);
    const env = new Float32Array(n);
    let e2 = 0;
    for (let i = 0; i < n; i++) {
      const p = band[i] * band[i];
      e2 += (p - e2) * (p > e2 ? atk : rel);
      env[i] = Math.sqrt(e2);
    }
    // soft noise of the same band, scaled to unit loudness
    const carrier = runBandpass(runBandpass(white, coef), coef);
    let ss = 0;
    for (let i = 0; i < n; i++) ss += carrier[i] * carrier[i];
    const norm = 1 / Math.sqrt(ss / n + 1e-12);
    // how much of this band is voice rather than breath: most of it down low, none up high
    const vw =
      hz < 1800 ? VOICED : hz < 3600 ? VOICED * (1 - (hz - 1800) / 1800) : 0;
    let vCarrier: Float32Array | null = null;
    let vNorm = 0;
    if (vw > 0.001) {
      vCarrier = runBandpass(runBandpass(buzz, coef), coef);
      let vs = 0;
      for (let i = 0; i < n; i++) vs += vCarrier[i] * vCarrier[i];
      vNorm = 1 / Math.sqrt(vs / n + 1e-12);
    }
    const nGain = Math.sqrt(1 - vw);
    const vGain = Math.sqrt(vw);
    // the synthetic hiss lives up here: ease it off (from lower down, and steeper, than before)
    const tilt = hz > 3400 ? Math.pow(3400 / hz, 1.5) : 1;
    const g = norm * tilt;
    for (let i = 0; i < n; i++) {
      const c = vCarrier
        ? carrier[i] * nGain + (vCarrier[i] * vNorm * vGain) / norm
        : carrier[i];
      const v = env[i] * c * g;
      out[i] += v;
      total[i] += env[i] * env[i] * tilt * tilt;
    }
  }

  // a breath of air that follows the words, and a slow, uneven breathing in the loudness
  const air = runBandpass(white, bandpass(sampleRate, 1900, 0.5));
  let airRms = 0;
  for (let i = 0; i < n; i++) airRms += air[i] * air[i];
  airRms = Math.sqrt(airRms / n + 1e-12);
  let smooth = 0;
  let wob = 0;
  let wobTarget = 0;
  const smoothK = 1 - Math.exp(-1 / (sampleRate * 0.07));
  const wobK = 1 - Math.exp(-1 / (sampleRate * 0.25));
  for (let i = 0; i < n; i++) {
    smooth += (Math.sqrt(total[i]) - smooth) * smoothK;
    if (i % Math.max(1, Math.floor(sampleRate * 0.18)) === 0)
      wobTarget = rand();
    wob += (wobTarget - wob) * wobK;
    out[i] = (out[i] + (air[i] / airRms) * smooth * 0.035) * (1 + 0.14 * wob);
  }

  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(out[i]));
  if (peak < 1e-6) return samples;
  const g = 0.9 / peak;
  for (let i = 0; i < n; i++) out[i] *= g;
  return out;
}

interface MeSpeak {
  loadConfig(cfg: object): void;
  loadVoice(v: object): void;
  speak(text: string, opts: Record<string, unknown>): ArrayBuffer | null;
}

let engine: Promise<MeSpeak> | null = null;
function loadEngine(): Promise<MeSpeak> {
  if (!engine) {
    engine = (async () => {
      const [mod, cfg, voice] = await Promise.all([
        import("mespeak"),
        import("mespeak/src/mespeak_config.json"),
        import("mespeak/voices/en/en-us.json"),
      ]);
      const me = ((mod as { default?: MeSpeak }).default ??
        (mod as unknown as MeSpeak)) as MeSpeak;
      me.loadConfig((cfg as { default?: object }).default ?? cfg);
      me.loadVoice((voice as { default?: object }).default ?? voice);
      return me;
    })();
    engine.catch(() => {
      engine = null;
    });
  }
  return engine;
}

/**
 * eSpeak's female whisper ("whisperf") is a high, thin hiss: its energy sits around 2.5 kHz
 * (about a fifth of it above 3 kHz), where the male whisper sits around 650 Hz (1 to 3 % above
 * 3 kHz). The voice was picked from the word itself, so the same words always came out as that
 * high white-noise voice. Keep this false so every word uses the lower, rounder male whisper.
 */
const USE_FEMALE_WHISPER = false;

/** Clips already made, by word: a second render does not run eSpeak again. */
const cache = new Map<string, SpeechClip | null>();
const tick = () => new Promise<void>((r) => setTimeout(r, 0));

/**
 * Whisper every word. One clip per word: the voice (a man's whisper or a woman's) and the
 * slow speed are chosen from the word itself, so the same words always sound the same.
 * Words that fail are left out; if everything fails the layer simply uses its murmurs.
 */
export async function loadSpeechClips(
  words: string[],
  onProgress?: (done: number, total: number) => void,
): Promise<SpeechClip[]> {
  const me = await loadEngine();
  const clips: SpeechClip[] = [];
  for (let i = 0; i < words.length; i++) {
    const text = words[i];
    let clip = cache.get(text);
    if (clip === undefined) {
      const h = hashSeed(text);
      try {
        const raw = me.speak(text, {
          rawdata: true,
          variant: USE_FEMALE_WHISPER && h % 2 ? "whisperf" : "whisper",
          speed: 110 + (h % 30),
          pitch: 25 + ((h >>> 5) % 25),
          wordgap: 4,
          amplitude: 100,
        });
        const wav = raw ? parseWav(raw) : null;
        // robot to whisper: the same words, as breath instead of synthetic resonances
        clip = wav
          ? {
              text,
              samples: breathy(wav.samples, wav.sampleRate, h),
              sampleRate: wav.sampleRate,
            }
          : null;
      } catch {
        clip = null;
      }
      cache.set(text, clip);
      // let the page breathe: eSpeak runs on the main thread
      await tick();
    }
    if (clip) clips.push(clip);
    onProgress?.(i + 1, words.length);
  }
  return clips;
}
