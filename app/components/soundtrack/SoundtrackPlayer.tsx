// app/components/soundtrack/SoundtrackPlayer.tsx
// Plays the rendered soundtrack (an AudioBuffer) and offers the download.
// The buffer IS the file: the preview plays it and the WAV is encoded from it,
// so what you hear is exactly what you download.
"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, Loader2, Pause, Play, Volume2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { BeatMap } from "@/app/components/soundtrack/BeatMap";
import { HorrorMap } from "@/app/components/soundtrack/HorrorMap";
import { ChordBars } from "@/app/components/soundtrack/ChordBars";
import type { BeatPlan } from "@/lib/soundtrackBeatPlan";
import type { Score, ScoreSection } from "@/lib/soundtrackScore";
import {
  browserVoiceSupported,
  planBrowserVoice,
  startBrowserVoice,
} from "@/lib/soundtrackBrowserVoice";
import { wavBlob, wavByteLength, type WavBits } from "@/lib/wav";

interface Props {
  buffer: AudioBuffer;
  sections: ScoreSection[];
  /** Used for the file name. */
  title: string;
  seed: number;
  renderSeconds: number;
  /**
   * Optional play-along chord chart: shown only when `showChords` is on and a score is
   * given. Otherwise the player is exactly what it was.
   */
  score?: Score;
  showChords?: boolean;
  /** The drum beat's plan, when the beat is in the file: draws the beat map with the playhead. */
  beatPlan?: BeatPlan;
  /** e.g. "Industrial beat: Piston", shown in the header when the beat is in the file. */
  beatLabel?: string;
}

const fmtTime = (s: number) => {
  const t = Math.max(0, Math.floor(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
};

const fmtMB = (bytes: number) => `${(bytes / 1_048_576).toFixed(1)} MB`;

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "soundtrack";

/** Min / max of each of `n` slices of the (mixed-down) buffer. */
function computePeaks(buffer: AudioBuffer, n: number): Float32Array {
  const a = buffer.getChannelData(0);
  const b = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : a;
  const out = new Float32Array(n * 2);
  const size = Math.max(1, Math.floor(a.length / n));
  for (let i = 0; i < n; i++) {
    let lo = 0;
    let hi = 0;
    const end = Math.min(a.length, (i + 1) * size);
    for (let j = i * size; j < end; j += 4) {
      const v = (a[j] + b[j]) / 2;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    out[i * 2] = lo;
    out[i * 2 + 1] = hi;
  }
  return out;
}

function accentColour(): string {
  if (typeof document === "undefined") return "#d946ef";
  return (
    getComputedStyle(document.documentElement)
      .getPropertyValue("--accent-400")
      .trim() || "#d946ef"
  );
}

export function SoundtrackPlayer({
  buffer,
  sections,
  title,
  seed,
  renderSeconds,
  score,
  showChords = false,
  beatPlan,
  beatLabel,
}: Props) {
  const duration = buffer.duration;
  const peaks = useMemo(() => computePeaks(buffer, 1200), [buffer]);

  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState(0);
  const [volume, setVolume] = useState(80);
  const [encoding, setEncoding] = useState<WavBits | null>(null);
  // the optional live voice from the browser (never part of the downloaded file)
  const [browserVoice, setBrowserVoice] = useState(false);
  // goes up on every play and every seek, so the voice restarts from the new position
  const [session, setSession] = useState(0);
  const voiceCues = useMemo(
    () => (score ? planBrowserVoice(seed, score) : []),
    [score, seed],
  );

  const ctxRef = useRef<AudioContext | null>(null);
  const gainRef = useRef<GainNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const srcRef = useRef<AudioBufferSourceNode | null>(null);
  const startedAtRef = useRef(0);
  const offsetRef = useRef(0);
  const tokenRef = useRef(0);
  const rafRef = useRef(0);
  const waveRef = useRef<HTMLCanvasElement | null>(null);
  const specRef = useRef<HTMLCanvasElement | null>(null);
  const posRef = useRef(0);

  /* ---------------------------- playback engine ---------------------------- */

  const ensureContext = useCallback(() => {
    if (ctxRef.current) return ctxRef.current;
    const ctx = new AudioContext();
    const gain = ctx.createGain();
    gain.gain.value = 0.8;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.8;
    gain.connect(analyser).connect(ctx.destination);
    ctxRef.current = ctx;
    gainRef.current = gain;
    analyserRef.current = analyser;
    return ctx;
  }, []);

  const stopSource = useCallback(() => {
    tokenRef.current++; // makes any pending onended handler ignore itself
    const s = srcRef.current;
    srcRef.current = null;
    if (s) {
      try {
        s.stop();
      } catch {
        /* not started */
      }
      s.disconnect();
    }
  }, []);

  const play = useCallback(
    async (from: number) => {
      const ctx = ensureContext();
      if (ctx.state === "suspended") await ctx.resume();
      stopSource();
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(gainRef.current!);
      const token = tokenRef.current;
      src.onended = () => {
        if (token !== tokenRef.current) return;
        srcRef.current = null;
        offsetRef.current = 0;
        posRef.current = 0;
        setPos(0);
        setPlaying(false);
      };
      const start = Math.min(Math.max(0, from), Math.max(0, duration - 0.05));
      src.start(0, start);
      srcRef.current = src;
      startedAtRef.current = ctx.currentTime - start;
      offsetRef.current = start;
      setSession((n) => n + 1);
      setPlaying(true);
    },
    [buffer, duration, ensureContext, stopSource],
  );

  const pause = useCallback(() => {
    const ctx = ctxRef.current;
    if (ctx) offsetRef.current = ctx.currentTime - startedAtRef.current;
    stopSource();
    setPlaying(false);
  }, [stopSource]);

  const seek = useCallback(
    (t: number) => {
      const clamped = Math.min(Math.max(0, t), duration);
      offsetRef.current = clamped;
      posRef.current = clamped;
      setPos(clamped);
      if (playing) void play(clamped);
    },
    [duration, play, playing],
  );

  // tidy up when the player goes away
  useEffect(() => {
    return () => {
      stopSource();
      cancelAnimationFrame(rafRef.current);
      void ctxRef.current?.close();
      ctxRef.current = null;
    };
  }, [stopSource]);

  useEffect(() => {
    if (gainRef.current) gainRef.current.gain.value = volume / 100;
  }, [volume]);

  // the browser voice follows the playhead: it starts with play, restarts on a seek, and is
  // silenced on pause, when it is switched off, and when the player goes away
  useEffect(() => {
    if (!playing || !browserVoice || voiceCues.length === 0) return;
    const ctx = ctxRef.current;
    const from = ctx
      ? ctx.currentTime - startedAtRef.current
      : offsetRef.current;
    return startBrowserVoice(voiceCues, from);
  }, [playing, browserVoice, voiceCues, session]);

  /* ------------------------------- drawing ------------------------------- */

  const drawWave = useCallback(() => {
    const canvas = waveRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (
      canvas.width !== Math.round(w * dpr) ||
      canvas.height !== Math.round(h * dpr)
    ) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const g = canvas.getContext("2d");
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const accent = accentColour();
    const mid = h / 2 + 6;
    const amp = (h - 22) / 2;

    // alternating bands for the sections, with their names
    g.font = "11px ui-sans-serif, system-ui, sans-serif";
    g.textBaseline = "top";
    sections.forEach((s, i) => {
      const x0 = (s.start / duration) * w;
      const x1 = (s.end / duration) * w;
      g.fillStyle = i % 2 ? "rgba(255,255,255,0.035)" : "rgba(255,255,255,0.0)";
      g.fillRect(x0, 0, x1 - x0, h);
      g.fillStyle = "rgba(255,255,255,0.12)";
      g.fillRect(x0, 0, 1, h);
      g.fillStyle = "rgba(255,255,255,0.55)";
      if (x1 - x0 > 46) g.fillText(s.name, x0 + 5, 3);
    });

    const bars = peaks.length / 2;
    const playedX = (pos / duration) * w;
    for (let i = 0; i < bars; i++) {
      const x = (i / bars) * w;
      const lo = peaks[i * 2];
      const hi = peaks[i * 2 + 1];
      g.fillStyle = x <= playedX ? accent : "rgba(255,255,255,0.28)";
      const y0 = mid - hi * amp * 1.1;
      const y1 = mid - lo * amp * 1.1;
      g.fillRect(x, y0, Math.max(1, w / bars - 0.3), Math.max(1, y1 - y0));
    }
    g.fillStyle = "#fff";
    g.fillRect(playedX - 0.5, 0, 1.5, h);
  }, [duration, peaks, pos, sections]);

  useEffect(() => {
    drawWave();
  }, [drawWave]);

  useEffect(() => {
    const canvas = waveRef.current;
    if (!canvas) return;
    const ro = new ResizeObserver(() => drawWave());
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [drawWave]);

  // animation loop: moves the playhead and draws the live spectrum
  useEffect(() => {
    if (!playing) {
      const c = specRef.current;
      c?.getContext("2d")?.clearRect(0, 0, c.width, c.height);
      return;
    }
    const analyser = analyserRef.current;
    const bins = analyser ? new Uint8Array(analyser.frequencyBinCount) : null;
    let last = 0;
    const tick = (now: number) => {
      const ctx = ctxRef.current;
      if (ctx) {
        const t = Math.min(duration, ctx.currentTime - startedAtRef.current);
        posRef.current = t;
        if (now - last > 33) {
          last = now;
          setPos(t);
        }
      }
      const canvas = specRef.current;
      if (canvas && analyser && bins) {
        const dpr = window.devicePixelRatio || 1;
        const w = canvas.clientWidth;
        const h = canvas.clientHeight;
        if (canvas.width !== Math.round(w * dpr)) {
          canvas.width = Math.round(w * dpr);
          canvas.height = Math.round(h * dpr);
        }
        const g = canvas.getContext("2d");
        if (g) {
          g.setTransform(dpr, 0, 0, dpr, 0, 0);
          g.clearRect(0, 0, w, h);
          analyser.getByteFrequencyData(bins);
          const n = 72;
          const sr = analyser.context.sampleRate;
          g.fillStyle = accentColour();
          for (let i = 0; i < n; i++) {
            // log-spaced: 30 Hz .. 16 kHz
            const f0 = 30 * Math.pow(16000 / 30, i / n);
            const f1 = 30 * Math.pow(16000 / 30, (i + 1) / n);
            const b0 = Math.floor((f0 / (sr / 2)) * bins.length);
            const b1 = Math.max(
              b0 + 1,
              Math.floor((f1 / (sr / 2)) * bins.length),
            );
            let m = 0;
            for (let b = b0; b < b1; b++) m = Math.max(m, bins[b]);
            const bh = (m / 255) * h;
            g.globalAlpha = 0.85;
            g.fillRect((i / n) * w, h - bh, w / n - 1.5, bh);
          }
          g.globalAlpha = 1;
        }
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [playing, duration]);

  /* -------------------------------- events -------------------------------- */

  const seekFromPointer = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    seek(((e.clientX - r.left) / r.width) * duration);
  };

  const download = (bits: WavBits) => {
    setEncoding(bits);
    // let the button repaint first: encoding is synchronous and takes a moment
    setTimeout(() => {
      try {
        const blob = wavBlob(buffer, bits);
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `${slug(title)}-${seed}-${bits}bit.wav`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30_000);
        toast.success(`Downloaded ${a.download}`);
      } catch (err) {
        console.error(err);
        toast.error("Could not create the WAV file. Try a shorter length.");
      } finally {
        setEncoding(null);
      }
    }, 40);
  };

  const sr = buffer.sampleRate;

  return (
    <div className="space-y-4 rounded-xl border border-fuchsia-400/40 bg-fuchsia-500/5 p-4 shadow-[0_0_24px_-10px_var(--accent-400)]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-lg font-black tracking-tight">Your soundtrack</h3>
          <p className="text-xs text-muted-foreground">
            {fmtTime(duration)} · {(sr / 1000).toFixed(1)} kHz stereo · rendered
            in {renderSeconds.toFixed(0)} s · seed {seed}
            {beatLabel ? ` · ${beatLabel}` : ""}
          </p>
        </div>
      </div>

      <canvas
        ref={waveRef}
        onPointerDown={seekFromPointer}
        onPointerMove={(e) => e.buttons === 1 && seekFromPointer(e)}
        className="h-32 w-full cursor-pointer touch-none rounded-lg border bg-black/30"
        role="slider"
        aria-label="Playback position"
        aria-valuemin={0}
        aria-valuemax={Math.round(duration)}
        aria-valuenow={Math.round(pos)}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "ArrowRight") seek(pos + 5);
          if (e.key === "ArrowLeft") seek(pos - 5);
        }}
      />
      <canvas
        ref={specRef}
        className="h-12 w-full rounded-lg border bg-black/30"
        aria-hidden
      />

      <div className="flex flex-wrap items-center gap-3">
        <Button
          size="lg"
          onClick={() => (playing ? pause() : void play(offsetRef.current))}
          aria-label={playing ? "Pause" : "Play"}
        >
          {playing ? <Pause /> : <Play />}
          {playing ? "Pause" : "Play"}
        </Button>
        <span className="w-24 font-mono text-sm tabular-nums">
          {fmtTime(pos)} / {fmtTime(duration)}
        </span>
        <div className="ml-auto flex min-w-40 items-center gap-2">
          <Volume2 className="size-4 shrink-0 text-muted-foreground" />
          <Slider
            value={[volume]}
            min={0}
            max={100}
            step={1}
            onValueChange={([v]) => setVolume(v)}
            aria-label="Volume"
          />
        </div>
      </div>

      {score && browserVoiceSupported() && (
        <div className="flex items-start gap-3 rounded-lg border p-3">
          <Switch
            checked={browserVoice}
            onCheckedChange={setBrowserVoice}
            aria-label="Browser voice"
          />
          <div>
            <h4 className="text-sm font-bold">Browser voice (live only)</h4>
            <p className="text-xs text-muted-foreground">
              Your browser whispers broken, low, repeated fragments over the
              music while it plays. The browser plays this itself, so it cannot
              be echoed or recorded: it is not in the downloaded WAV. For voices
              that are in the file, use the Murmuring voices layer.
            </p>
          </div>
        </div>
      )}

      {beatPlan && (
        <div className="space-y-3 rounded-lg border p-3">
          <div>
            <h4 className="text-sm font-bold">Drum beat map</h4>
            <p className="text-xs text-muted-foreground">
              How heavy the beat is, bar by bar. Click to jump to a part, for
              instance to practise along with the climax.
            </p>
          </div>
          <BeatMap
            plan={beatPlan}
            duration={duration}
            pos={pos}
            onSeek={seek}
          />
        </div>
      )}

      {score && score.buildups.length > 0 && (
        <div className="space-y-3 rounded-lg border p-3">
          <div>
            <h4 className="text-sm font-bold">Horror build-up</h4>
            <p className="text-xs text-muted-foreground">
              The one build-up counts down in halves to a long vacuum and a hit.
              Click to jump into it.
            </p>
          </div>
          <HorrorMap
            buildups={score.buildups}
            duration={duration}
            beat={score.beat}
            pos={pos}
            onSeek={seek}
          />
        </div>
      )}

      {score && showChords && (
        <div className="space-y-3 rounded-lg border p-3">
          <div>
            <h4 className="text-sm font-bold">Chords per bar</h4>
            <p className="text-xs text-muted-foreground">
              Follow the composition on an instrument, bar by bar.
            </p>
          </div>
          <ChordBars score={score} pos={pos} playing={playing} onSeek={seek} />
        </div>
      )}

      <div className="grid gap-2 sm:grid-cols-2">
        {([16, 24] as const).map((bits) => (
          <Button
            key={bits}
            variant={bits === 16 ? "default" : "outline"}
            onClick={() => download(bits)}
            disabled={encoding !== null}
          >
            {encoding === bits ? (
              <Loader2 className="animate-spin" />
            ) : (
              <Download />
            )}
            Download WAV · {bits}-bit
            <span className="text-xs opacity-70">
              {fmtMB(wavByteLength(duration, sr, bits))}
            </span>
          </Button>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        Uncompressed stereo audio, ready for a video editor, a game engine or a
        DAW. 16-bit is the CD standard; 24-bit keeps the full quiet detail of
        the reverb tails if you plan to process it further.
      </p>
    </div>
  );
}
