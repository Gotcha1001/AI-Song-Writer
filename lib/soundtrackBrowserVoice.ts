// lib/soundtrackBrowserVoice.ts
// A voice from the BROWSER, as an optional live layer on top of the player.
//
// The browser's speech engine (speechSynthesis) talks straight to the speakers: a web page
// cannot record it, filter it or put it through the soundtrack's echo, and it can never be part
// of the rendered WAV. So this layer is LIVE ONLY, and it is made to sound as little like clear
// speech as the browser allows: very quiet, very low and slow, short broken fragments, each one
// repeated a few times, softer and softer, as a stand-in for an echo. The murmuring voices
// layer of the engine (which IS in the file) does the real layering, delay and distortion.
//
// What is said, and when, is planned from the seed, so the same piece always whispers the
// same things at the same moments.
import { makeRng } from "@/lib/soundtrackMath";
import type { Score } from "@/lib/soundtrackScore";

export interface VoiceCue {
  /** Seconds from the start of the piece. */
  t: number;
  text: string;
  rate: number;
  pitch: number;
  volume: number;
}

const FRAGMENTS = [
  "behind you",
  "don't look",
  "it's coming",
  "listen",
  "come closer",
  "no",
  "go away",
  "can you hear it",
  "it sees you",
  "wake up",
  "too late",
  "help me",
  "hush",
  "down here",
  "they're watching",
  "stay still",
  "I'm still here",
  "not alone",
  "close your eyes",
  "mm hmm",
  "ahh",
  "shhh",
];

/** A rough length in seconds of a spoken fragment at the given rate. */
const spokenSeconds = (text: string, rate: number) =>
  (0.35 + text.length * 0.075) / Math.max(0.3, rate);

export function planBrowserVoice(
  seed: number,
  score: Pick<Score, "duration" | "beat" | "buildups" | "intensity">,
): VoiceCue[] {
  const rng = makeRng(`${seed}:browser-voice`);
  const cues: VoiceCue[] = [];
  let t = rng.range(8, 16);
  while (t < score.duration - 8) {
    // keep out of the build-up and its vacuum: the silence has to be empty
    const bu = score.buildups.find(
      (b) => t > b.start - 2 * score.beat && t < b.hit + 4,
    );
    if (bu) {
      t = bu.hit + 4 + rng.range(2, 6);
      continue;
    }
    const I = score.intensity(t);
    const text = rng.chance(0.3)
      ? `${rng.pick(FRAGMENTS)}... ${rng.pick(FRAGMENTS)}`
      : rng.pick(FRAGMENTS);
    const rate = rng.range(0.45, 0.85);
    const pitch = rng.chance(0.15) ? rng.range(1.5, 1.9) : rng.range(0.1, 0.7);
    const base = rng.range(0.12, 0.3) * (0.7 + 0.5 * I);
    const repeats = rng.weighted([1, 2, 3, 4], [2, 4, 3, 2]);
    const len = spokenSeconds(text, rate);
    let at = t;
    for (let r = 0; r < repeats; r++) {
      cues.push({
        t: at,
        text,
        // each repeat is quieter and a little lower and slower: an echo, more or less
        rate: rate * (1 - 0.06 * r),
        pitch: Math.max(0, pitch * (1 - 0.08 * r)),
        volume: Math.max(0.03, base * Math.pow(0.65, r)),
      });
      at += len + rng.range(0.8, 2.4);
    }
    t = at + rng.range(12, 30) * (1.25 - 0.5 * I);
  }
  return cues;
}

export const browserVoiceSupported = () =>
  typeof window !== "undefined" && "speechSynthesis" in window;

/**
 * Start speaking the cues that fall after `from` (seconds into the piece). Returns a function
 * that stops everything at once (on pause, on seek, or when the player goes away).
 */
export function startBrowserVoice(cues: VoiceCue[], from: number): () => void {
  if (!browserVoiceSupported()) return () => undefined;
  const synth = window.speechSynthesis;
  const timers: number[] = [];
  let stopped = false;
  const voice = () => {
    const all = synth.getVoices();
    return all.find((v) => /^en/i.test(v.lang)) ?? all[0] ?? null;
  };
  for (const cue of cues) {
    if (cue.t < from) continue;
    timers.push(
      window.setTimeout(
        () => {
          // never pile up: if the last one is still talking, this one is simply lost
          if (stopped || synth.speaking || synth.pending) return;
          const u = new SpeechSynthesisUtterance(cue.text);
          const v = voice();
          if (v) u.voice = v;
          u.rate = Math.min(10, Math.max(0.1, cue.rate));
          u.pitch = Math.min(2, Math.max(0, cue.pitch));
          u.volume = Math.min(1, Math.max(0, cue.volume));
          synth.speak(u);
        },
        Math.max(0, (cue.t - from) * 1000),
      ),
    );
  }
  return () => {
    stopped = true;
    for (const id of timers) window.clearTimeout(id);
    synth.cancel();
  };
}
