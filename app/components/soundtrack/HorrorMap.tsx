// app/components/soundtrack/HorrorMap.tsx
// The horror build-ups laid out on the timeline of the piece: each one as a row of stages
// (every stage half as long as the one before, and getting hotter), then the dark gap of the
// vacuum, then the hit. It only reads the plan that the audio is made from, so it always
// shows what you will hear. In the player it also shows the playhead.
"use client";

import { Fragment } from "react";
import type { Buildup } from "@/lib/soundtrackBuildups";
import { cn } from "@/lib/utils";

const STAGE_COLORS = [
  "bg-violet-500/35",
  "bg-violet-400/55",
  "bg-fuchsia-500/60",
  "bg-fuchsia-400/80",
  "bg-orange-500/85",
  "bg-red-500/90",
];

interface Props {
  buildups: Buildup[];
  duration: number;
  beat: number;
  /** Playhead in seconds. Leave out for a static preview. */
  pos?: number;
  onSeek?: (t: number) => void;
}

export function HorrorMap({ buildups, duration, beat, pos, onSeek }: Props) {
  if (!buildups.length) return null;
  const pct = (t: number) => `${(t / duration) * 100}%`;
  const now =
    pos === undefined
      ? undefined
      : buildups.find((b) => pos >= b.start && pos <= b.hit + 0.5);
  let nowText = "";
  if (now && pos !== undefined) {
    const vac0 = now.hit - now.vacuumBeats * beat;
    const st = now.stages.find((x) => pos >= x.t0 && pos < x.t1);
    nowText =
      pos >= now.hit
        ? "The hit"
        : pos >= vac0
          ? "The vacuum: the mix is being sucked out"
          : !st
            ? "The gasp: the mix dips, then the next wave begins"
            : st
              ? `Stage ${st.index + 1} of ${now.stages.length}: ${st.beats} beat${st.beats > 1 ? "s" : ""}, ${st.subdiv} pulse${st.subdiv > 1 ? "s" : ""} per beat`
              : "";
  }

  return (
    <div className="space-y-2">
      <div
        className={cn(
          "relative h-14 rounded-lg border bg-black/30",
          onSeek && "cursor-pointer",
        )}
        onClick={(e) => {
          if (!onSeek) return;
          const r = e.currentTarget.getBoundingClientRect();
          onSeek(
            Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * duration,
          );
        }}
        role="img"
        aria-label={`${buildups.length} horror build-ups on the timeline`}
      >
        {buildups.map((b, n) => {
          return (
            <div
              key={n}
              className={cn(
                "absolute inset-y-2 flex overflow-hidden rounded-sm",
                b.kind === "false" && "opacity-60",
              )}
              style={{ left: pct(b.start), width: pct(b.hit - b.start) }}
              title={
                b.kind === "false"
                  ? "A false alarm: it sucks the mix out, then only a sting"
                  : `${b.mode} build-up of ${b.beats} beats into a peak`
              }
            >
              {b.stages.map((st, si) => {
                const prev = b.stages[si - 1];
                // a gap between two stages is the one-beat gasp between waves (abyss)
                const gap =
                  prev && st.t0 - prev.t1 > 1e-6 ? st.t0 - prev.t1 : 0;
                return (
                  <Fragment key={st.index}>
                    {gap > 0 && (
                      <div
                        className="h-full bg-black/80"
                        title="A gasp: the mix dips, then the next wave begins"
                        style={{ width: `${(gap / (b.hit - b.start)) * 100}%` }}
                      />
                    )}
                    <div
                      className={cn(
                        "h-full border-r border-black/40",
                        STAGE_COLORS[
                          Math.min(st.layer, STAGE_COLORS.length - 1)
                        ],
                      )}
                      style={{
                        width: `${((st.t1 - st.t0) / (b.hit - b.start)) * 100}%`,
                      }}
                    />
                  </Fragment>
                );
              })}
              <div className="h-full flex-1 bg-black/70 ring-1 ring-inset ring-white/20" />
            </div>
          );
        })}
        {buildups.map((b, n) => (
          <span
            key={`h${n}`}
            aria-hidden
            className={cn(
              "absolute inset-y-1 w-0.5",
              b.kind === "false" ? "bg-slate-300/50" : "bg-orange-300",
            )}
            style={{ left: pct(b.hit) }}
          />
        ))}
        {pos !== undefined && (
          <span
            aria-hidden
            className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow-[0_0_8px_white]"
            style={{ left: pct(Math.min(pos, duration)) }}
          />
        )}
      </div>

      {nowText && <p className="text-sm font-bold">{nowText}</p>}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <span className="flex h-2.5 w-10 overflow-hidden rounded-sm">
            {[0, 1, 2, 3, 4].map((i) => (
              <span key={i} className={cn("h-full flex-1", STAGE_COLORS[i])} />
            ))}
          </span>
          layers: each step adds one, the pulse doubles
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-3 rounded-sm bg-black/70 ring-1 ring-white/30" />
          vacuum
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3 w-0.5 bg-orange-300" /> the hit
        </span>
        {buildups.some((b) => b.kind === "false") && (
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-0.5 bg-slate-300/50" /> false alarm
          </span>
        )}
      </div>
    </div>
  );
}
