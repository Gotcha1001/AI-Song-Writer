// app/components/soundtrack/BeatPatternGrid.tsx
// What the chosen drum style plays in each tier (sparse, steady, driving, climax),
// drawn as a sixteen-step grid, with two buttons to HEAR it right now without
// rendering the soundtrack: one tier on its own, or a nine-bar build through all four
// tiers into a big hit. The preview uses the same plan and the same drum voices as
// the soundtrack, so it is a true taste of the beat. When the AI has written the drums for
// this piece (Beat by AI), the grid shows ITS grooves and the buttons play them.
"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Play, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { previewBeat, type BeatPreviewHandle } from "@/lib/soundtrackBeat";
import { BEAT_LANES, tierBars, type Pattern } from "@/lib/soundtrackBeatPlan";
import {
  BEAT_TIERS,
  type BeatTier,
  type SoundtrackSettings,
} from "@/lib/soundtrackTypes";
import { TIER_COLORS } from "@/app/components/soundtrack/BeatMap";
import { cn } from "@/lib/utils";

const LANE_COLORS: Record<string, string> = {
  kick: "bg-fuchsia-400",
  snare: "bg-orange-400",
  tom: "bg-amber-300",
  clank: "bg-sky-400",
  tick: "bg-slate-300",
  hiss: "bg-cyan-300",
};

export function BeatPatternGrid({
  settings,
  useAi = false,
}: {
  settings: SoundtrackSettings;
  /** The AI drum arrangement fits the arc and is switched on: show and play it. */
  useAi?: boolean;
}) {
  const [tier, setTier] = useState<BeatTier>(1);
  const [playing, setPlaying] = useState<"tier" | "build" | null>(null);
  const handle = useRef<BeatPreviewHandle | null>(null);

  const patterns = useMemo(
    () =>
      tierBars(
        settings.beatStyle,
        settings.seed,
        useAi ? settings.aiBeat?.grooves : undefined,
      ),
    [settings.beatStyle, settings.seed, settings.aiBeat, useAi],
  );
  const [barA, barB] = patterns[tier];
  // the second bar differs only where a hit answers once per two bars (it plays every bar when heavy)
  const differs = JSON.stringify(barA) !== JSON.stringify(barB);

  const stop = () => {
    handle.current?.stop();
    handle.current = null;
  };
  // never leave a preview playing behind a page that is gone
  useEffect(() => stop, []);

  const hear = (what: BeatTier | "build") => {
    const kind = what === "build" ? "build" : "tier";
    if (playing === kind) {
      stop();
      return;
    }
    stop();
    setPlaying(kind);
    try {
      const audition = useAi ? settings : { ...settings, aiBeat: undefined };
      handle.current = previewBeat(audition, what, () => {
        handle.current = null;
        setPlaying(null);
      });
    } catch {
      setPlaying(null);
    }
  };

  return (
    <div className="space-y-3 rounded-lg border bg-black/20 p-3">
      <div
        className="flex flex-wrap gap-1.5"
        role="tablist"
        aria-label="Beat tier"
      >
        {BEAT_TIERS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tier === t.id}
            onClick={() => setTier(t.id)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-bold transition",
              tier === t.id
                ? "border-fuchsia-400 bg-fuchsia-500/20"
                : "border-border text-muted-foreground hover:border-fuchsia-400/50",
            )}
          >
            <span className={cn("size-2 rounded-sm", TIER_COLORS[t.id])} />
            {t.label}
          </button>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">{BEAT_TIERS[tier].blurb}</p>

      <div className="space-y-3">
        <PatternBar
          pat={barA}
          label={differs ? "Bar 1" : "Every bar"}
          aria={`Sixteen-step pattern of the ${BEAT_TIERS[tier].label} tier`}
          showBeats
        />
        {differs && <PatternBar pat={barB} label="Bar 2" aria="Second bar" />}
      </div>
      {differs && (
        <p className="text-xs text-muted-foreground">
          Bar 2 has a hit that answers once per two bars. At the Driving and
          Climax tiers it plays every bar, so the beat gets heavier without
          changing its pulse.
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => hear(tier)}
          aria-pressed={playing === "tier"}
        >
          {playing === "tier" ? <Square /> : <Play />}
          {playing === "tier" ? "Stop" : `Hear ${BEAT_TIERS[tier].label}`}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => hear("build")}
          aria-pressed={playing === "build"}
        >
          {playing === "build" ? <Square /> : <Play />}
          {playing === "build" ? "Stop" : "Hear the build to the climax"}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        A quick taste at your tempo and key, with your Dynamics and Climax
        weight settings
        {useAi
          ? ", playing the grooves and the first build-up the AI wrote"
          : ""}
        . It is not the finished soundtrack.
      </p>
    </div>
  );
}

/** One bar of a pattern: six lanes of sixteen steps, grouped by beat. */
function PatternBar({
  pat,
  label,
  aria,
  showBeats,
}: {
  pat: Pattern;
  label: string;
  aria: string;
  showBeats?: boolean;
}) {
  return (
    <div className="overflow-x-auto" role="img" aria-label={aria}>
      <div className="min-w-[22rem] space-y-1">
        <div className="grid grid-cols-[3.5rem_1fr] items-center gap-2 text-[10px] text-muted-foreground">
          <span className="font-bold">{label}</span>
          <div className="grid grid-cols-4 gap-1.5">
            {[1, 2, 3, 4].map((b) => (
              <span key={b} className="pl-0.5">
                {showBeats ? b : ""}
              </span>
            ))}
          </div>
        </div>
        {BEAT_LANES.map((lane) => (
          <div
            key={lane.id}
            className="grid grid-cols-[3.5rem_1fr] items-center gap-2"
          >
            <span className="text-xs text-muted-foreground">{lane.label}</span>
            <div className="grid grid-cols-4 gap-1.5">
              {[0, 1, 2, 3].map((g) => (
                <div key={g} className="grid grid-cols-4 gap-0.5">
                  {[0, 1, 2, 3].map((k) => {
                    const v = pat[lane.id][g * 4 + k];
                    return (
                      <span
                        key={k}
                        className={cn(
                          "h-4 rounded-[3px]",
                          v > 0 ? LANE_COLORS[lane.id] : "bg-white/[0.06]",
                        )}
                        style={
                          v > 0
                            ? { opacity: 0.3 + 0.7 * Math.min(1, v) }
                            : undefined
                        }
                      />
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
