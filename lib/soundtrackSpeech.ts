// lib/soundtrackSpeech.ts
// REAL WORDS for the Murmuring voices layer, made so they can go into the downloaded file.
//
// The browser's own speech engine (speechSynthesis) plays straight to the speakers and cannot be
// recorded. So the words are made with eSpeak instead (the `mespeak` package: eSpeak compiled to
// JavaScript), which runs inside the page and hands back the actual audio samples. They are made
// in eSpeak's WHISPER voices, slowly and low, and then the engine treats them like every other
// sound: echo, reverb, repeats, crushing and distortion, all rendered into the WAV.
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
          variant: h % 2 ? "whisperf" : "whisper",
          speed: 110 + (h % 30),
          pitch: 25 + ((h >>> 5) % 25),
          wordgap: 4,
          amplitude: 100,
        });
        const wav = raw ? parseWav(raw) : null;
        clip = wav ? { text, ...wav } : null;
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
