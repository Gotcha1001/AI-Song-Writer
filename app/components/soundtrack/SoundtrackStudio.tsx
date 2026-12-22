// app/components/soundtrack/SoundtrackStudio.tsx
// The "Soundtrack" page: pick a style, shape the arc and the layers, then render
// a finished audio file (WAV) built entirely from synthesised oscillators and
// noise. The song engine and MIDI are not used. The file is made in your browser,
// so it costs no credits and the same settings + seed always give the same sound.
// The AI is optional and never makes sound: "Melody by AI" writes the notes of the theme
// for the key, mode and chords you chose, "Beat by AI" writes the drum arrangement (grooves,
// fills and the build-ups into every peak) for the arc you chose, and "Describe it" sets the
// controls from an idea. The engine renders everything; every answer is checked first.
"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AudioWaveform, Dices, Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { SoundtrackPlayer } from "@/app/components/soundtrack/SoundtrackPlayer";
import { useAction } from "convex/react";
import { ConvexError } from "convex/values";
import { api } from "@/convex/_generated/api";
import {
  acceptAiMelody,
  briefFor,
  hasMelodyVoice,
  melodyKey,
} from "@/lib/soundtrackAiTheme";
import { acceptAiBeat, beatBriefFor, beatKey } from "@/lib/soundtrackAiBeat";
import { SoundtrackPromptBox } from "@/app/components/soundtrack/SoundtrackPromptBox";
import { SoundtrackAiMelody } from "@/app/components/soundtrack/SoundtrackAiMelody";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { DEFAULT_VOICE_WORDS, MAX_VOICE_WORDS } from "@/lib/soundtrackSpeech";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { usePersistentState } from "@/hooks/usePersistentState";
import { randomSeed } from "@/lib/soundtrackMath";
import { buildScore, type Score } from "@/lib/soundtrackScore";
import { planBeat } from "@/lib/soundtrackBeatPlan";
import {
  AUTO_PROGRESSION,
  modePalette,
  previewProgression,
  progressionById,
  progressionsForMode,
  scaleNotes,
} from "@/lib/soundtrackProgressions";
import { BeatMap } from "@/app/components/soundtrack/BeatMap";
import { HorrorMap } from "@/app/components/soundtrack/HorrorMap";
import { BeatPatternGrid } from "@/app/components/soundtrack/BeatPatternGrid";
import {
  ARC_OPTIONS,
  BEAT_KITS,
  BEAT_STYLES,
  DURATION_MAX,
  DURATION_MIN,
  KEY_NAMES,
  HORROR_MODES,
  LAYERS,
  MODES,
  MOTIF_VOICES,
  normalizeSettings,
  PRESETS,
  PULSE_STYLES,
  BASS_STYLES,
  BASS_TONES,
  GUITAR_STYLES,
  settingsFromPreset,
  TEMPO_MAX,
  TEMPO_MIN,
  type LayerId,
  type PresetId,
  type SoundtrackSettings,
} from "@/lib/soundtrackTypes";
import { renderSoundtrack, type RenderResult } from "@/lib/soundtrackEngine";
import { cn } from "@/lib/utils";

const STORAGE_KEY = "soundtrack.settings.v1";

const fmtTime = (s: number) =>
  `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;

function Tile({
  selected,
  onClick,
  children,
}: {
  selected: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={cn(
        "rounded-lg border px-3 py-2 text-left text-sm transition",
        selected
          ? "border-fuchsia-400 bg-fuchsia-500/15 shadow-[0_0_14px_-4px_var(--accent-400)]"
          : "border-border hover:border-fuchsia-400/50 hover:bg-fuchsia-500/5",
      )}
    >
      {children}
    </button>
  );
}

function Field({
  label,
  htmlFor,
  hint,
  children,
}: {
  label: string;
  htmlFor?: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={htmlFor} className="text-sm font-bold">
        {label}
      </Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function SliderRow({
  label,
  hint,
  value,
  onChange,
  display,
  min = 0,
  max = 100,
  step = 1,
}: {
  label: string;
  hint?: string;
  value: number;
  onChange: (v: number) => void;
  display: string;
  min?: number;
  max?: number;
  step?: number;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-bold">{label}</span>
        <span className="font-mono text-xs text-muted-foreground">
          {display}
        </span>
      </div>
      <Slider
        value={[value]}
        min={min}
        max={max}
        step={step}
        onValueChange={([v]) => onChange(v)}
        aria-label={label}
      />
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** The intensity arc of the piece, as a small chart with the section names. */
function ArcPreview({ score }: { score: Score }) {
  const W = 600;
  const H = 96;
  const pts: string[] = [];
  const N = 120;
  for (let i = 0; i <= N; i++) {
    const t = (i / N) * score.duration;
    pts.push(
      `${((i / N) * W).toFixed(1)},${(H - 16 - score.intensity(t) * (H - 34)).toFixed(1)}`,
    );
  }
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="h-24 w-full rounded-lg border bg-black/20"
      role="img"
      aria-label="How the intensity of the piece changes over time"
    >
      {score.sections.map((s, i) => {
        const x0 = (s.start / score.duration) * W;
        const x1 = (s.end / score.duration) * W;
        return (
          <g key={s.name}>
            {i % 2 === 1 && (
              <rect
                x={x0}
                y={0}
                width={x1 - x0}
                height={H}
                fill="white"
                opacity={0.035}
              />
            )}
            <line x1={x0} x2={x0} y1={0} y2={H} stroke="white" opacity={0.15} />
            <text x={x0 + 5} y={12} fontSize={10} fill="white" opacity={0.6}>
              {s.name}
            </text>
          </g>
        );
      })}
      <polyline
        points={`0,${H - 16} ${pts.join(" ")} ${W},${H - 16}`}
        fill="var(--accent-400, #d946ef)"
        fillOpacity={0.18}
        stroke="var(--accent-400, #d946ef)"
        strokeWidth={2}
        strokeLinejoin="round"
      />
      <text x={5} y={H - 3} fontSize={10} fill="white" opacity={0.55}>
        0:00
      </text>
      <text
        x={W - 5}
        y={H - 3}
        fontSize={10}
        fill="white"
        opacity={0.55}
        textAnchor="end"
      >
        {fmtTime(score.duration)}
      </text>
    </svg>
  );
}

interface Rendered extends RenderResult {
  id: number;
  used: SoundtrackSettings;
}

export function SoundtrackStudio() {
  const [raw, setRaw] = usePersistentState(STORAGE_KEY, "");
  const settings = useMemo<SoundtrackSettings>(() => {
    try {
      return normalizeSettings(raw ? JSON.parse(raw) : null);
    } catch {
      return normalizeSettings(null);
    }
  }, [raw]);

  const [presetId, setPresetId] = useState<PresetId | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState({ f: 0, stage: "" });
  const [error, setError] = useState<string | null>(null);
  const [rendered, setRendered] = useState<Rendered | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const update = (patch: Partial<SoundtrackSettings>) =>
    setRaw(JSON.stringify({ ...settings, ...patch }));
  const setLayer = (id: LayerId, pct: number) =>
    update({ layers: { ...settings.layers, [id]: pct / 100 } });

  const writeMelody = useAction(api.soundtrackAi.writeMelody);
  const writeBeat = useAction(api.soundtrackAi.writeBeat);
  const [aiOn, setAiOn] = usePersistentState("soundtrack-ai-on", false);
  const [aiBeatOn, setAiBeatOn] = usePersistentState(
    "soundtrack-ai-beat-on",
    false,
  );
  // "Describe it" replaces many settings at once: keep the old ones for one Undo
  const [undoRaw, setUndoRaw] = useState<string | null>(null);
  const [aiPrompt, setAiPrompt] = usePersistentState(
    "soundtrack-ai-prompt",
    "",
  );
  // the AI takes a while: save its melody onto whatever the settings are by then
  const latest = useRef(settings);
  useEffect(() => {
    latest.current = settings;
  }, [settings]);

  /**
   * The settings to render, with the melody they need. An AI melody is kept while the
   * settings and prompt it was written for are unchanged, unless `fresh` asks for another.
   * Returns null if a requested new melody could not be written.
   */
  const withMelody = async (
    base: SoundtrackSettings,
    fresh: boolean,
  ): Promise<SoundtrackSettings | null> => {
    const plain = { ...base };
    delete plain.aiTheme;
    if (!aiOn) return plain;
    if (!hasMelodyVoice(base)) {
      toast.info("Turn up the theme or guitar melody layer to hear a melody.");
      return plain;
    }
    const brief = briefFor(base);
    const key = melodyKey(brief, aiPrompt);
    if (!fresh && base.aiTheme?.key === key) return base;

    setProgress({ f: 0, stage: "Writing the melody" });
    try {
      const res = await writeMelody({
        mood: aiPrompt,
        scale: brief.scale,
        mode: brief.mode,
        tempo: brief.tempo,
        voice: brief.voiceLabel,
        context: brief.context,
        chords: brief.chords,
        variation: Math.floor(Math.random() * 1000),
      });
      const theme = acceptAiMelody(brief, res.phrases, res.note);
      if (!theme) throw new Error("unusable melody");
      const aiTheme = { ...theme, key };
      setRaw(JSON.stringify({ ...latest.current, aiTheme }));
      return { ...base, aiTheme };
    } catch (e) {
      console.error(e);
      const why =
        e instanceof ConvexError && typeof e.data === "string"
          ? e.data
          : "The AI could not write a melody just now.";
      toast.error(fresh ? why : `${why} Using the built-in melody this time.`);
      return fresh ? null : plain;
    }
  };

  /**
   * The settings to render, with the drum arrangement they need. Like the melody, an AI beat
   * is kept while everything it was written for is unchanged, unless `fresh` asks for another.
   * It is written AFTER the melody, so the drums can leave room for it. Returns null if a
   * requested new beat could not be written.
   */
  const withBeat = async (
    base: SoundtrackSettings,
    fresh: boolean,
  ): Promise<SoundtrackSettings | null> => {
    const plain = { ...base };
    delete plain.aiBeat;
    if (!aiBeatOn || !base.beat) return plain;
    const brief = beatBriefFor(base);
    const key = beatKey(brief, aiPrompt);
    if (!fresh && base.aiBeat?.key === key && base.aiBeat.fp === brief.fp)
      return base;

    setProgress({ f: 0, stage: "Writing the drums" });
    try {
      const res = await writeBeat({
        mood: aiPrompt,
        tempo: brief.tempo,
        barSeconds: brief.barSeconds,
        totalBars: brief.totalBars,
        arc: brief.arc,
        styleLabel: brief.styleLabel,
        styleBlurb: brief.styleBlurb,
        kitLabel: brief.kitLabel,
        dynamics: brief.dynamics,
        climax: brief.climax,
        sections: brief.sections,
        peaks: brief.peaks,
        melodyMap: brief.melodyMap,
        context: brief.context,
        horror: brief.horror,
        variation: Math.floor(Math.random() * 1000),
      });
      const beat = acceptAiBeat(brief, res.beat);
      if (!beat) throw new Error("unusable beat");
      const aiBeat = { ...beat, key, note: beat.note || res.note };
      setRaw(
        JSON.stringify({
          ...latest.current,
          ...(base.aiTheme ? { aiTheme: base.aiTheme } : {}),
          aiBeat,
        }),
      );
      return { ...base, aiBeat };
    } catch (e) {
      console.error(e);
      const why =
        e instanceof ConvexError && typeof e.data === "string"
          ? e.data
          : "The AI could not write a beat just now.";
      toast.error(
        fresh ? why : `${why} Using the drum style's own beat this time.`,
      );
      return fresh ? null : plain;
    }
  };

  /** "Describe it": new settings from an idea, with one Undo. */
  const applyIdea = (next: SoundtrackSettings) => {
    setUndoRaw(raw);
    setPresetId(null);
    setRendered(null);
    setRaw(JSON.stringify(next));
  };
  const undoIdea = () => {
    if (undoRaw === null) return;
    setRaw(undoRaw);
    setUndoRaw(null);
    setPresetId(null);
  };

  const applyPreset = (id: PresetId) => {
    setPresetId(id);
    setRaw(
      JSON.stringify(
        settingsFromPreset(id, {
          title: settings.title,
          seed: settings.seed,
          durationSec: settings.durationSec,
          sampleRate: settings.sampleRate,
          beat: settings.beat,
          beatStyle: settings.beatStyle,
          beatKit: settings.beatKit,
          beatLevel: settings.beatLevel,
          beatDynamics: settings.beatDynamics,
          beatClimax: settings.beatClimax,
          beatBreath: settings.beatBreath,
          beatDirt: settings.beatDirt,
          beatFeel: settings.beatFeel,
          horror: settings.horror,
          horrorMode: settings.horrorMode,
          voiceWords: settings.voiceWords,
          voiceWordMix: settings.voiceWordMix,
          voiceClarity: settings.voiceClarity,
          showChords: settings.showChords,
        }),
      ),
    );
  };

  const score = buildScore(settings);
  const activeLayers = LAYERS.filter(
    (l) => settings.layers[l.id] >= 0.01,
  ).length;
  const preset = PRESETS.find((p) => p.id === presetId);
  // how the beat will follow this arc: cheap to compute, and the same plan the audio uses
  // the AI drums only count while "Beat by AI" is on, exactly as in the render
  const beatView: SoundtrackSettings = aiBeatOn
    ? settings
    : { ...settings, aiBeat: undefined };
  const beatPlan = settings.beat ? planBeat(score, beatView) : null;
  const beatStyleLabel = (id: string) =>
    BEAT_STYLES.find((b) => b.id === id)?.label ?? id;
  const beatKitLabel = (id: string) =>
    BEAT_KITS.find((b) => b.id === id)?.label ?? id;
  // the beat is part of the rendered file, so changing it needs a new render
  const beatChanged =
    rendered !== null &&
    (rendered.used.beat !== settings.beat ||
      (settings.beat &&
        (rendered.used.beatStyle !== settings.beatStyle ||
          rendered.used.beatKit !== settings.beatKit ||
          rendered.used.beatLevel !== settings.beatLevel ||
          rendered.used.beatDynamics !== settings.beatDynamics ||
          rendered.used.beatClimax !== settings.beatClimax ||
          rendered.used.beatBreath !== settings.beatBreath ||
          rendered.used.beatDirt !== settings.beatDirt ||
          rendered.used.beatFeel !== settings.beatFeel)));

  // the bass style and tone are part of the rendered file too
  const bassChanged =
    rendered !== null &&
    ((settings.layers.bassline >= 0.01 &&
      (rendered.used.bassStyle !== settings.bassStyle ||
        rendered.used.bassTone !== settings.bassTone)) ||
      (settings.layers.guitarDrive >= 0.01 &&
        rendered.used.guitarStyle !== settings.guitarStyle));

  const generate = async (
    withSeed?: number,
    freshMelody = false,
    freshBeat = false,
  ) => {
    if (busy) return;
    if (typeof OfflineAudioContext === "undefined") {
      setError(
        "This browser cannot render audio offline. Try a recent Chrome, Edge, Firefox or Safari.",
      );
      return;
    }
    if (activeLayers === 0 && !settings.beat) {
      setError("Turn at least one layer up first.");
      return;
    }
    const base =
      withSeed === undefined ? settings : { ...settings, seed: withSeed };
    if (withSeed !== undefined) update({ seed: withSeed });
    setBusy(true);
    setError(null);
    setProgress({ f: 0, stage: "Starting" });
    try {
      const melodic = await withMelody(base, freshMelody);
      if (!melodic || !mounted.current) return;
      const used = await withBeat(melodic, freshBeat);
      if (!used || !mounted.current) return;
      setRendered(null);
      const r = await renderSoundtrack(used, (f, stage) => {
        if (mounted.current) setProgress({ f, stage });
      });
      if (!mounted.current) return;
      setRendered({ ...r, id: Date.now(), used });
      toast.success("Your soundtrack is ready");
    } catch (e) {
      console.error(e);
      if (mounted.current) {
        setError(
          e instanceof Error && /memory|alloc/i.test(e.message)
            ? "Not enough memory for this length. Try a shorter piece or 44.1 kHz."
            : "Something went wrong while rendering. Try again, or a shorter length.",
        );
      }
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <SoundtrackPromptBox
        current={settings}
        onApply={applyIdea}
        onUndo={undoIdea}
        canUndo={undoRaw !== null}
      />
      <Field
        label="Start from a style"
        hint={
          preset
            ? `${preset.tag}: ${preset.blurb}`
            : "Every setting below can be changed afterwards."
        }
      >
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {PRESETS.map((p) => (
            <Tile
              key={p.id}
              selected={presetId === p.id}
              onClick={() => applyPreset(p.id)}
            >
              <span className="block font-bold">{p.label}</span>
              <span className="text-xs text-muted-foreground">{p.tag}</span>
            </Tile>
          ))}
        </div>
      </Field>

      <div className="grid gap-6 sm:grid-cols-2">
        <Field label="Title" htmlFor="sc-title" hint="Used for the file name.">
          <Input
            id="sc-title"
            value={settings.title}
            maxLength={80}
            onChange={(e) => update({ title: e.target.value })}
            placeholder="e.g. Reactor core, level 3"
          />
        </Field>
        <Field
          label="Seed"
          htmlFor="sc-seed"
          hint="Same settings + same seed = the identical file."
        >
          <div className="flex gap-2">
            <Input
              id="sc-seed"
              inputMode="numeric"
              value={settings.seed}
              onChange={(e) => {
                const n = parseInt(
                  e.target.value.replace(/\D/g, "") || "0",
                  10,
                );
                update({ seed: Math.min(n, 2_000_000_000) });
              }}
              className="font-mono"
            />
            <Button
              type="button"
              variant="outline"
              size="icon"
              onClick={() => update({ seed: randomSeed() })}
              aria-label="New random seed"
              title="New random seed"
            >
              <Dices />
            </Button>
          </div>
        </Field>
      </div>

      <div className="grid gap-6 sm:grid-cols-2">
        <SliderRow
          label="Length"
          value={settings.durationSec}
          min={DURATION_MIN}
          max={DURATION_MAX}
          step={15}
          onChange={(v) => update({ durationSec: v })}
          display={fmtTime(settings.durationSec)}
          hint={
            settings.durationSec > 240
              ? "Long pieces take longer to render and use more memory."
              : "A reverb tail is added after this."
          }
        />
        <SliderRow
          label="Tempo"
          value={settings.tempo}
          min={TEMPO_MIN}
          max={TEMPO_MAX}
          onChange={(v) => update({ tempo: v })}
          display={`${settings.tempo} BPM`}
          hint="Drives the pulse, the drums and the echoes."
        />
      </div>

      <div className="space-y-4">
        <div className="grid gap-6 sm:grid-cols-2">
          <Field
            label="Mode"
            hint={MODES.find((m) => m.id === settings.mode)?.blurb}
          >
            <Select
              value={settings.mode}
              onValueChange={(v) =>
                update({
                  mode: v as SoundtrackSettings["mode"],
                  progression: AUTO_PROGRESSION,
                })
              }
            >
              <SelectTrigger className="w-full" aria-label="Mode">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MODES.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field
            label="Home note"
            hint="The note the music comes home to. With the mode it makes the scale."
          >
            <Select
              value={String(settings.keyRoot)}
              onValueChange={(v) => update({ keyRoot: Number(v) })}
            >
              <SelectTrigger className="w-full" aria-label="Home note">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {KEY_NAMES.map((k, i) => (
                  <SelectItem key={k} value={String(i)}>
                    {k}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </div>

        <div className="space-y-2 rounded-lg border bg-black/20 p-3">
          <p className="text-sm">
            <span className="font-bold">
              {KEY_NAMES[settings.keyRoot]}{" "}
              {MODES.find((m) => m.id === settings.mode)?.label}
            </span>
            <span className="text-muted-foreground">
              {" "}
              · {scaleNotes(settings.keyRoot, settings.mode).join("  ")}
            </span>
          </p>
          <div
            className="flex flex-wrap gap-1.5"
            aria-label="Chords that belong to this mode"
          >
            {modePalette(settings.keyRoot, settings.mode).map((c, i) => (
              <span
                key={i}
                className="inline-flex items-baseline gap-1.5 rounded-md border border-white/10 bg-white/5 px-2 py-1 text-xs"
              >
                <span className="text-muted-foreground">{c.roman}</span>
                <span className="font-bold">{c.name}</span>
              </span>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            Every chord is built from these seven notes, so nothing can clash
            with the mode.
          </p>
        </div>

        <ProgressionPicker settings={settings} update={update} />
      </div>

      <Field
        label="Emotional arc"
        hint="How big the piece is over time. Every layer follows it."
      >
        <div className="grid gap-2 sm:grid-cols-2">
          {ARC_OPTIONS.map((a) => (
            <Tile
              key={a.id}
              selected={settings.arc === a.id}
              onClick={() => update({ arc: a.id })}
            >
              <span className="block font-bold">{a.label}</span>
              <span className="text-xs text-muted-foreground">{a.blurb}</span>
            </Tile>
          ))}
        </div>
        <ArcPreview score={score} />
      </Field>

      <div className="space-y-3 rounded-lg border p-3">
        <SliderRow
          label="Horror"
          hint="Start from any style, then turn this up. The piece gains a sparse horror soundscape (groans, breaths, a far heartbeat, creaks) and ONE structured build-up: a count of beats that halves while the pulse doubles, with one new layer entering at every step (heartbeat, a long sucking inhale, dissonant clusters, then 3, 5 and 7 against the beat). It ends in a long vacuum that sucks the whole mix into near silence, then slams it back on the hit, on the first beat of a bar. Higher = longer, denser, deeper."
          value={Math.round(settings.horror * 100)}
          onChange={(v) =>
            // horror brings the whispering voices with it: turned up from a style that has
            // none, the layer comes on too (it can still be turned down or off afterwards)
            update(
              v > 0 && settings.layers.voices < 0.01
                ? {
                    horror: v / 100,
                    layers: { ...settings.layers, voices: 0.7 },
                  }
                : { horror: v / 100 },
            )
          }
          display={
            settings.horror < 0.01
              ? "off"
              : `${Math.round(settings.horror * 100)}%`
          }
        />
        {settings.horror > 0.01 && (
          <div className="space-y-2">
            <p className="text-sm font-bold">How the build-up is built</p>
            <div className="grid gap-2 sm:grid-cols-3">
              {HORROR_MODES.map((m) => (
                <Tile
                  key={m.id}
                  selected={settings.horrorMode === m.id}
                  onClick={() => update({ horrorMode: m.id })}
                >
                  <span className="block font-bold">{m.label}</span>
                  <span className="text-xs text-muted-foreground">
                    {m.blurb}
                  </span>
                </Tile>
              ))}
            </div>
          </div>
        )}
        {settings.horror > 0.01 && score.buildups.length > 0 && (
          <HorrorMap
            buildups={score.buildups}
            duration={score.duration}
            beat={score.beat}
          />
        )}
        {settings.horror > 0.01 && score.buildups.length === 0 && (
          <p className="text-xs text-muted-foreground">
            This arc has no rise long enough for a build-up. Try the Descent
            arc, or a longer piece.
          </p>
        )}
      </div>

      <div className="grid gap-6 sm:grid-cols-2">
        <Field label="Theme voice">
          <div className="grid gap-2">
            {MOTIF_VOICES.map((v) => (
              <Tile
                key={v.id}
                selected={settings.motifVoice === v.id}
                onClick={() => update({ motifVoice: v.id })}
              >
                <span className="block font-bold">{v.label}</span>
                <span className="text-xs text-muted-foreground">{v.blurb}</span>
              </Tile>
            ))}
          </div>
        </Field>
        <Field label="Pulse style">
          <div className="grid gap-2">
            {PULSE_STYLES.map((v) => (
              <Tile
                key={v.id}
                selected={settings.pulseStyle === v.id}
                onClick={() => update({ pulseStyle: v.id })}
              >
                <span className="block font-bold">{v.label}</span>
                <span className="text-xs text-muted-foreground">{v.blurb}</span>
              </Tile>
            ))}
          </div>
        </Field>
      </div>

      {settings.layers.bassline >= 0.01 ? (
        <div className="grid gap-6 sm:grid-cols-2">
          <Field
            label="Bass style"
            hint={
              settings.bassStyle === "kicklock" && !settings.beat
                ? "Kick lock follows the drum kicks: switch on the drum beat below, otherwise it plays an eighth pulse."
                : "Every style grows with the arc: held notes when it is quiet, its full pattern at the peaks. It holds its breath just before a peak and lands heavy on it."
            }
          >
            <div className="grid gap-2">
              {BASS_STYLES.map((v) => (
                <Tile
                  key={v.id}
                  selected={settings.bassStyle === v.id}
                  onClick={() => update({ bassStyle: v.id })}
                >
                  <span className="block font-bold">{v.label}</span>
                  <span className="text-xs text-muted-foreground">
                    {v.blurb}
                  </span>
                </Tile>
              ))}
            </div>
          </Field>
          <Field
            label="Bass tone"
            hint="With the drum beat on, the bass ducks a little under each kick so the low end stays clean."
          >
            <div className="grid gap-2">
              {BASS_TONES.map((v) => (
                <Tile
                  key={v.id}
                  selected={settings.bassTone === v.id}
                  onClick={() => update({ bassTone: v.id })}
                >
                  <span className="block font-bold">{v.label}</span>
                  <span className="text-xs text-muted-foreground">
                    {v.blurb}
                  </span>
                </Tile>
              ))}
            </div>
          </Field>
        </div>
      ) : null}

      <Field
        label="Layers"
        hint="Everything is built from oscillators and noise. Turn a layer to 0 to remove it; the others do not change."
      >
        <div className="grid gap-x-6 gap-y-4 rounded-lg border p-4 sm:grid-cols-2">
          {LAYERS.map((l) => (
            <SliderRow
              key={l.id}
              label={l.label}
              hint={l.blurb}
              value={Math.round(settings.layers[l.id] * 100)}
              onChange={(v) => setLayer(l.id, v)}
              display={
                settings.layers[l.id] < 0.01
                  ? "off"
                  : `${Math.round(settings.layers[l.id] * 100)}%`
              }
            />
          ))}
        </div>
        <div className="mt-3 rounded-lg border p-4">
          <Field
            label="Guitar style"
            hint="Picking a style turns the Driving guitar on. It plays power chords from the first bar, gets fuller with the arc and explodes on every peak."
          >
            <div className="grid gap-2 sm:grid-cols-3">
              {GUITAR_STYLES.map((v) => (
                <Tile
                  key={v.id}
                  selected={
                    settings.layers.guitarDrive >= 0.01 &&
                    settings.guitarStyle === v.id
                  }
                  onClick={() =>
                    update({
                      guitarStyle: v.id,
                      ...(settings.layers.guitarDrive < 0.01
                        ? { layers: { ...settings.layers, guitarDrive: 0.7 } }
                        : {}),
                    })
                  }
                >
                  <span className="block font-bold">{v.label}</span>
                  <span className="text-xs text-muted-foreground">
                    {v.blurb}
                  </span>
                </Tile>
              ))}
            </div>
          </Field>
        </div>
        {settings.layers.voices >= 0.01 && (
          <div className="mt-3 space-y-3 rounded-lg border p-4">
            <SliderRow
              label="Real words in the voices"
              hint="How much of the Murmuring voices layer is whispered words rather than nonsense syllables. The words are made in your browser and are part of the downloaded file, with the same echo, repeats and breakup as the rest."
              value={Math.round(settings.voiceWordMix * 100)}
              onChange={(v) => update({ voiceWordMix: v / 100 })}
              display={
                settings.voiceWordMix < 0.01
                  ? "no words"
                  : `${Math.round(settings.voiceWordMix * 100)}%`
              }
            />
            <SliderRow
              label="Clear voices"
              hint="How often a voice comes through clearly, clean and with an echo behind it, instead of vague and distorted. At 0 every voice stays broken up. Separately, a few clear whispers always haunt the silence after the big build-up when Horror is on."
              value={Math.round(settings.voiceClarity * 100)}
              onChange={(v) => update({ voiceClarity: v / 100 })}
              display={
                settings.voiceClarity < 0.01
                  ? "all vague"
                  : `${Math.round(settings.voiceClarity * 100)}%`
              }
            />
            <div className="space-y-1">
              <Label htmlFor="sc-voice-words" className="text-sm font-bold">
                What they whisper
              </Label>
              <Textarea
                id="sc-voice-words"
                rows={4}
                maxLength={1500}
                value={settings.voiceWords}
                onChange={(e) => update({ voiceWords: e.target.value })}
                placeholder={DEFAULT_VOICE_WORDS.join(", ")}
              />
              <p className="text-xs text-muted-foreground">
                Words or short phrases, separated by commas or new lines (up to{" "}
                {MAX_VOICE_WORDS}). Leave it empty for the built-in list.
                English only. The first render with voices takes a few seconds
                longer while the words are made.
              </p>
            </div>
          </div>
        )}
      </Field>

      <Field
        label="Play-along (optional)"
        hint="Aids for playing live instruments along with the soundtrack. Both are off by default, and with them off the file is exactly what it always was."
      >
        <div className="space-y-4 rounded-lg border p-4">
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <Label htmlFor="sc-beat" className="text-sm font-bold">
                  Industrial drum beat
                </Label>
                <p className="text-xs text-muted-foreground">
                  A mechanical, eerie beat behind the music: a dull press thump,
                  clanking metal and a ticking machine, washed in reverb and
                  echo. It sits exactly on the bars, from bar 1, and is mixed
                  into the file. It follows the arc: sparse in the quiet parts,
                  heavier as the music builds, with fills, crashes and a huge
                  hit where the music reaches a peak.
                </p>
              </div>
              <Switch
                id="sc-beat"
                checked={settings.beat}
                onCheckedChange={(v) => update({ beat: v })}
              />
            </div>
            {settings.beat && (
              <>
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  {BEAT_STYLES.map((b) => (
                    <Tile
                      key={b.id}
                      selected={settings.beatStyle === b.id}
                      onClick={() => update({ beatStyle: b.id })}
                    >
                      <span className="block font-bold">{b.label}</span>
                      <span className="text-xs text-muted-foreground">
                        {b.blurb}
                      </span>
                    </Tile>
                  ))}
                </div>
                <div className="space-y-2">
                  <p className="text-sm font-bold">Drum kit</p>
                  <p className="text-xs text-muted-foreground">
                    The style decides what is played, the kit decides what the
                    kick and the snare sound like. Every kit has a proper
                    industrial snare on the backbeat and in every crescendo,
                    which is tuned up as it climbs. Press Hear below to audition
                    a kit.
                  </p>
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {BEAT_KITS.map((k) => (
                      <Tile
                        key={k.id}
                        selected={settings.beatKit === k.id}
                        onClick={() => update({ beatKit: k.id })}
                      >
                        <span className="block font-bold">{k.label}</span>
                        <span className="text-xs text-muted-foreground">
                          {k.blurb}
                        </span>
                      </Tile>
                    ))}
                  </div>
                </div>
                <BeatPatternGrid
                  settings={beatView}
                  useAi={beatPlan?.ai ?? false}
                />
                <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
                  <SliderRow
                    label="Beat level"
                    hint="Kept low by design so it sits behind the music. Raise it if you need to hear it clearly over your own playing."
                    value={Math.round(settings.beatLevel * 100)}
                    onChange={(v) => update({ beatLevel: v / 100 })}
                    display={`${Math.round(settings.beatLevel * 100)}%`}
                  />
                  <SliderRow
                    label="Dynamics"
                    hint="How much the beat follows the arc. At 0 it is one steady loop; higher and it thins out, builds, plays fills and crashes, and lands big hits on the peaks."
                    value={Math.round(settings.beatDynamics * 100)}
                    onChange={(v) => update({ beatDynamics: v / 100 })}
                    display={
                      settings.beatDynamics < 0.01
                        ? "steady"
                        : `${Math.round(settings.beatDynamics * 100)}%`
                    }
                  />
                  <SliderRow
                    label="Climax weight"
                    hint="How heavy the beat gets at its peaks: extra distortion, sub weight and a harder snare."
                    value={Math.round(settings.beatClimax * 100)}
                    onChange={(v) => update({ beatClimax: v / 100 })}
                    display={`${Math.round(settings.beatClimax * 100)}%`}
                  />
                  <SliderRow
                    label="Machine breath"
                    hint="A quiet, dark undertone that breathes with the beat: it swells through each bar like a machine inhaling, and every kick sucks it out. Meant to be felt more than heard. Raise it only if you want it obvious."
                    value={Math.round(settings.beatBreath * 100)}
                    onChange={(v) => update({ beatBreath: v / 100 })}
                    display={
                      settings.beatBreath < 0.01
                        ? "off"
                        : `${Math.round(settings.beatBreath * 100)}%`
                    }
                  />
                  <SliderRow
                    label="Dirt"
                    hint="Optional extra, off by default. Mixes a crushed, distorted copy of the drums in underneath (the broken drum-machine sound of industrial rock). The drums themselves are not changed, and the low end stays clean."
                    value={Math.round(settings.beatDirt * 100)}
                    onChange={(v) => update({ beatDirt: v / 100 })}
                    display={
                      settings.beatDirt < 0.01
                        ? "clean"
                        : `${Math.round(settings.beatDirt * 100)}%`
                    }
                  />
                  <SliderRow
                    label="Feel"
                    hint="From a machine grid to a human hand: a little swing on the off-sixteenths and tiny drift on the ticks, hiss, toms and ghost notes. The kick, the crashes and the big hits stay exactly on the grid, so you can still lock to it."
                    value={Math.round(settings.beatFeel * 100)}
                    onChange={(v) => update({ beatFeel: v / 100 })}
                    display={
                      settings.beatFeel < 0.01
                        ? "machine"
                        : `${Math.round(settings.beatFeel * 100)}%`
                    }
                  />
                </div>
                {beatPlan && (
                  <div className="space-y-2">
                    <p className="text-sm font-bold">
                      How the beat follows this arc
                      {beatPlan.ai && (
                        <span className="ml-2 rounded-full bg-fuchsia-500/20 px-2 py-0.5 text-xs font-normal text-fuchsia-200">
                          AI arrangement
                        </span>
                      )}
                    </p>
                    <BeatMap plan={beatPlan} duration={score.duration} />
                  </div>
                )}
              </>
            )}
          </div>

          <div className="flex items-start justify-between gap-3 border-t pt-4">
            <div>
              <Label htmlFor="sc-chords" className="text-sm font-bold">
                Chords per bar
              </Label>
              <p className="text-xs text-muted-foreground">
                Under the player: the chord of every bar, what is playing now
                and what comes next, and the four beats of the bar. It follows
                the music and does not change the audio, so you can switch it on
                or off at any time.
              </p>
            </div>
            <Switch
              id="sc-chords"
              checked={settings.showChords}
              onCheckedChange={(v) => update({ showChords: v })}
            />
          </div>
          {bassChanged && (
            <p className="text-xs text-amber-400">
              The bass and guitar styles are part of the file, so create the
              soundtrack again to hear this change.
            </p>
          )}
          {beatChanged && (
            <p className="text-xs text-amber-400">
              The drum beat is part of the file, so create the soundtrack again
              to hear this change.
            </p>
          )}
        </div>
      </Field>

      <Field label="Space and character">
        <div className="grid gap-x-6 gap-y-4 rounded-lg border p-4 sm:grid-cols-2">
          <SliderRow
            label="Space"
            hint="From a big room to a cathedral."
            value={Math.round(settings.space * 100)}
            onChange={(v) => update({ space: v / 100 })}
            display={`${Math.round(settings.space * 100)}%`}
          />
          <SliderRow
            label="Grit"
            hint="Tape wobble, hiss, crackle, distortion and bit-crush."
            value={Math.round(settings.grit * 100)}
            onChange={(v) => update({ grit: v / 100 })}
            display={`${Math.round(settings.grit * 100)}%`}
          />
          <SliderRow
            label="Darkness"
            hint="Rolls off the highs of the whole mix."
            value={Math.round(settings.darkness * 100)}
            onChange={(v) => update({ darkness: v / 100 })}
            display={`${Math.round(settings.darkness * 100)}%`}
          />
          <SliderRow
            label="Motion"
            hint="How far and how often sounds travel across the stereo field."
            value={Math.round(settings.motion * 100)}
            onChange={(v) => update({ motion: v / 100 })}
            display={`${Math.round(settings.motion * 100)}%`}
          />
        </div>
      </Field>

      <Field
        label="Sample rate"
        hint="44.1 kHz suits music and video; 48 kHz suits film and games."
      >
        <div className="grid grid-cols-2 gap-2">
          {([44100, 48000] as const).map((sr) => (
            <Tile
              key={sr}
              selected={settings.sampleRate === sr}
              onClick={() => update({ sampleRate: sr })}
            >
              <span className="block font-mono font-bold">{sr / 1000} kHz</span>
            </Tile>
          ))}
        </div>
      </Field>

      <SoundtrackAiMelody
        enabled={aiOn}
        onEnabledChange={setAiOn}
        prompt={aiPrompt}
        onPromptChange={setAiPrompt}
        busy={busy}
        note={rendered?.used.aiTheme?.note}
        onNewMelody={
          rendered?.used.aiTheme
            ? () => void generate(undefined, true)
            : undefined
        }
        beatEnabled={aiBeatOn}
        onBeatEnabledChange={setAiBeatOn}
        beatOn={settings.beat}
        beatNote={rendered?.used.aiBeat?.note}
        onNewBeat={
          rendered?.used.aiBeat
            ? () => void generate(undefined, false, true)
            : undefined
        }
      />

      <div className="space-y-2">
        <Button
          size="lg"
          className="w-full"
          onClick={() => void generate()}
          disabled={busy}
        >
          {busy ? <Loader2 className="animate-spin" /> : <AudioWaveform />}
          {busy ? `${progress.stage}…` : "Create my soundtrack"}
        </Button>
        {busy && (
          <div className="space-y-1">
            <Progress value={Math.round(progress.f * 100)} />
            <p className="text-xs text-muted-foreground">
              Synthesising every sound from scratch in your browser. Keep this
              tab open.
            </p>
          </div>
        )}
        {!busy && rendered && (
          <Button
            variant="outline"
            className="w-full"
            onClick={() => void generate(randomSeed())}
          >
            <Sparkles />
            Make a different take (new seed)
          </Button>
        )}
        {error && (
          <p role="alert" className="text-sm text-red-400">
            {error}
          </p>
        )}
      </div>

      {rendered && (
        <SoundtrackPlayer
          key={rendered.id}
          buffer={rendered.buffer}
          sections={rendered.score.sections}
          title={rendered.used.title || preset?.label || "soundtrack"}
          seed={rendered.used.seed}
          renderSeconds={rendered.renderSeconds}
          score={rendered.score}
          showChords={settings.showChords}
          beatPlan={
            rendered.used.beat
              ? planBeat(rendered.score, rendered.used)
              : undefined
          }
          beatLabel={
            rendered.used.beat
              ? `drum beat: ${beatStyleLabel(rendered.used.beatStyle)}, ${beatKitLabel(rendered.used.beatKit)} kit`
              : undefined
          }
        />
      )}
    </div>
  );
}

/** Pick the chord progression: "Auto", or one of the named soundtrack progressions for the mode. */
function ProgressionPicker({
  settings,
  update,
}: {
  settings: SoundtrackSettings;
  update: (patch: Partial<SoundtrackSettings>) => void;
}) {
  const list = progressionsForMode(settings.mode);
  const current = progressionById(settings.progression);
  const value =
    current && current.mode === settings.mode ? current.id : AUTO_PROGRESSION;
  const shown = value === AUTO_PROGRESSION ? undefined : progressionById(value);
  const preview = shown
    ? previewProgression(shown, settings.keyRoot, settings.mode)
    : undefined;
  return (
    <Field
      label="Chord progression"
      hint={
        shown
          ? shown.feel
          : "Auto lets the seed choose one that suits the mode. Or pick a classic soundtrack progression."
      }
    >
      <Select value={value} onValueChange={(v) => update({ progression: v })}>
        <SelectTrigger className="w-full" aria-label="Chord progression">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={AUTO_PROGRESSION}>
            Auto (the seed chooses)
          </SelectItem>
          {list.map((p) => (
            <SelectItem key={p.id} value={p.id}>
              {p.label} ·{" "}
              {previewProgression(p, settings.keyRoot, settings.mode).chords}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {preview && (
        <p className="mt-2 text-xs text-muted-foreground">
          <span className="font-mono">{preview.roman}</span>
          {shown?.pedal ? " · the bass holds the home note underneath" : ""}
        </p>
      )}
    </Field>
  );
}
