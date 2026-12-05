// app/components/soundtrack/BeatMap.tsx
// The drum beat, bar by bar: how heavy it is in every bar (sparse, steady, driving,
// climax), where the fills, crashes and big arrival hits are, and (in the player) where
// the playhead is. It only reads the beat plan, the same plan the audio is rendered
// from, so it always shows what you will hear.
"use client";

import { memo, useMemo } from "react";
import type { BeatPlan } from "@/lib/soundtrackBeatPlan";
import { BEAT_TIERS, type BeatTier } from "@/lib/soundtrackTypes";
import { cn } from "@/lib/utils";

export const TIER_COLORS: Record<BeatTier, string> = {
  0: "bg-slate-400/40",
  1: "bg-violet-400/60",
  2: "bg-fuchsia-400/85",
  3: "bg-orange-500",
};

interface Props {
  plan: BeatPlan;
  /** Length of the piece in seconds. */
  duration: number;
  /** Playhead in seconds. Leave out for a static preview. */
  pos?: number;
  onSeek?: (t: number) => void;
}

const Strip = memo(function Strip({
  plan,
  duration,
  onSeek,
}: Omit<Props, "pos">) {
  const n = plan.bars.length;
  const sections = useMemo(() => {
    const out: Array<{ name: string; bars: number }> = [];
    for (const b of plan.bars) {
      const last = out[out.length - 1];
      if (last && last.name === b.section) last.bars++;
      else out.push({ name: b.section, bars: 1 });
    }
    return out;
  }, [plan]);
  const gap = n > 90 ? "gap-0" : "gap-px";
  const pct = (i: number) => `${((i + 0.5) / n) * 100}%`;

  return (
    <div className="space-y-1">
      <div
        className={cn(
          "relative h-24 rounded-lg border bg-black/30 px-1.5 pb-1 pt-5",
          onSeek && "cursor-pointer",
        )}
        onClick={(e) => {
          if (!onSeek) return;
          const r = e.currentTarget.getBoundingClientRect();
          onSeek(
            Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * duration,
          );
        }}
      >
        <div className={cn("flex h-full items-end", gap)}>
          {plan.bars.map((b) => (
            <div
              key={b.index}
              className={cn(
                "min-w-0 flex-1 rounded-t-[2px]",
                TIER_COLORS[b.tier],
              )}
              style={{ height: `${(b.tier + 1) * 25}%` }}
              title={`Bar ${b.index + 1}: ${BEAT_TIERS[b.tier].label}${b.fill ? ", fill" : ""}${b.crash ? ", crash" : ""}${b.impact ? ", big hit" : ""}`}
            />
          ))}
        </div>
        {/* markers sit in the strip of space above the bars */}
        {plan.bars.map((b) => (
          <span key={b.index}>
            {b.impact && (
              <span
                aria-hidden
                className="absolute inset-y-1 w-px bg-orange-200/70"
                style={{ left: pct(b.index) }}
              />
            )}
            {b.crash && (
              <span
                aria-hidden
                className="absolute top-1.5 size-2 -translate-x-1/2 rotate-45 bg-white"
                style={{ left: pct(b.index) }}
              />
            )}
            {b.fill && !b.crash && (
              <span
                aria-hidden
                className="absolute top-2 h-1 w-1.5 -translate-x-1/2 rounded-full bg-fuchsia-200"
                style={{ left: pct(b.index) }}
              />
            )}
          </span>
        ))}
      </div>
      <div className="flex text-[10px] text-muted-foreground" aria-hidden>
        {sections.map((s, i) => (
          <span
            key={i}
            className="truncate border-l border-white/10 pl-1"
            style={{ width: `${(s.bars / n) * 100}%` }}
          >
            {s.name}
          </span>
        ))}
      </div>
    </div>
  );
});

export function BeatMap({ plan, duration, pos, onSeek }: Props) {
  const n = plan.bars.length;
  const barSec = n > 1 ? plan.bars[1].start : duration;
  const current =
    pos === undefined
      ? -1
      : Math.min(n - 1, Math.max(0, Math.floor(pos / Math.max(1e-6, barSec))));
  const now = current >= 0 ? plan.bars[current] : null;

  return (
    <div className="space-y-2">
      <div className="relative">
        <Strip plan={plan} duration={duration} onSeek={onSeek} />
        {pos !== undefined && (
          <span
            aria-hidden
            className="pointer-events-none absolute top-0 h-24 w-0.5 bg-white shadow-[0_0_8px_white]"
            style={{ left: `${Math.min(100, (pos / duration) * 100)}%` }}
          />
        )}
      </div>

      {now && (
        <p className="text-sm" aria-live="off">
          <span className="font-bold">{BEAT_TIERS[now.tier].label}</span>
          <span className="text-muted-foreground">
            {" "}
            · bar {current + 1} of {n}
            {now.impact ? " · building to a big hit" : ""}
            {now.fill && !now.impact ? " · fill at the end of this bar" : ""}
          </span>
        </p>
      )}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {BEAT_TIERS.map((t) => (
          <span key={t.id} className="inline-flex items-center gap-1.5">
            <span className={cn("size-2.5 rounded-sm", TIER_COLORS[t.id])} />
            {t.label} {plan.counts[t.id]}
          </span>
        ))}
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2 rotate-45 bg-white" /> crash
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-1 w-1.5 rounded-full bg-fuchsia-200" /> fill
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3 w-px bg-orange-200/70" /> big hit
        </span>
      </div>
      <p className="sr-only">
        {`The beat has ${plan.counts[0]} sparse bars, ${plan.counts[1]} steady, ${plan.counts[2]} driving and ${plan.counts[3]} climax bars, with ${plan.fills} fills and ${plan.crashes} crashes.`}
      </p>
    </div>
  );
}
