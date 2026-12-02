// app/components/soundtrack/ChordBars.tsx
// The play-along chord chart: one cell per bar with the chord of that bar, a big
// "now / next" readout and the four beats of the bar, so a live player can follow the
// composition and be on the right chord at the right moment. Click a bar to jump there
// (handy for practising one part). It only reads the score and the playhead: it never
// touches the audio.
"use client";

import { memo, useEffect, useMemo, useRef, useState } from "react";
import {
  barAt,
  barCount,
  barsPerChordOf,
  buildBarGrid,
  type BarCell,
} from "@/lib/soundtrackChords";
import type { Score } from "@/lib/soundtrackScore";
import { cn } from "@/lib/utils";

interface Props {
  score: Score;
  /** Playhead, in seconds. */
  pos: number;
  playing: boolean;
  /** Jump to a time (seconds). */
  onSeek: (t: number) => void;
}

interface GridProps {
  cells: BarCell[];
  current: number;
  cols: number;
  onSeek: (t: number) => void;
}

/** The grid itself. It re-renders once per bar (when `current` changes), not on every frame. */
const BarGrid = memo(function BarGrid({
  cells,
  current,
  cols,
  onSeek,
}: GridProps) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const cellRefs = useRef<Array<HTMLButtonElement | null>>([]);

  // keep the current bar in view, inside the box only (the page itself never scrolls)
  useEffect(() => {
    const box = boxRef.current;
    const el = cellRefs.current[current];
    if (!box || !el) return;
    const top = el.offsetTop - box.clientHeight / 2 + el.clientHeight / 2;
    box.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
  }, [current]);

  return (
    <div
      ref={boxRef}
      className="relative max-h-64 overflow-y-auto rounded-lg border bg-black/20 p-2"
    >
      <div
        className="grid gap-1.5"
        style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
      >
        {cells.map((c) => {
          const isNow = c.index === current;
          return (
            <button
              key={c.index}
              ref={(el) => {
                cellRefs.current[c.index] = el;
              }}
              type="button"
              onClick={() => onSeek(c.start)}
              aria-label={`Bar ${c.index + 1}, ${c.symbol}${c.firstOfChord ? ", chord change" : ""}`}
              aria-current={isNow ? "true" : undefined}
              className={cn(
                "relative flex min-h-14 flex-col items-center justify-center rounded-md border px-1 pb-1 pt-4 text-center transition-colors",
                isNow
                  ? "border-fuchsia-400 bg-fuchsia-500/30 shadow-[0_0_14px_-4px_var(--accent-400)]"
                  : c.firstOfChord
                    ? "border-fuchsia-400/40 bg-fuchsia-500/10 hover:bg-fuchsia-500/20"
                    : "border-border/60 hover:bg-white/5",
              )}
            >
              <span className="absolute left-1.5 top-0.5 font-mono text-[10px] opacity-60">
                {c.index + 1}
              </span>
              {c.firstOfSection && (
                <span className="absolute right-1.5 top-0.5 max-w-[70%] truncate text-[9px] font-bold uppercase tracking-wide text-fuchsia-300">
                  {c.section}
                </span>
              )}
              <span
                className={cn(
                  "w-full truncate font-black leading-tight",
                  c.firstOfChord ? "text-lg" : "text-base opacity-55",
                )}
              >
                {c.symbol}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
});

export function ChordBars({ score, pos, playing, onSeek }: Props) {
  const cells = useMemo(() => buildBarGrid(score), [score]);
  const bpc = barsPerChordOf(score);
  const total = barCount(score);

  // two chords to a row when there is room, one when there is not: chords never split across rows
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [wide, setWide] = useState(true);
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWide(el.clientWidth >= 520));
    ro.observe(el);
    setWide(el.clientWidth >= 520);
    return () => ro.disconnect();
  }, []);
  const cols = Math.max(2, wide ? bpc * 2 : bpc);

  const current = barAt(score, pos);
  const cell = cells[current];
  const next = cells.find((c) => c.index > current && c.firstOfChord);
  const barsToNext = next ? next.index - current : 0;
  const inBar = Math.min(1, Math.max(0, (pos - cell.start) / score.bar));
  const beatNow = playing
    ? Math.min(3, Math.max(0, Math.floor(inBar * 4 + 1e-6)))
    : -1;

  return (
    <div ref={wrapRef} className="space-y-3">
      <div className="rounded-lg border border-fuchsia-400/40 bg-black/30 p-3">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
              Now
            </p>
            <p
              className="text-5xl font-black leading-none tracking-tight"
              aria-live="off"
            >
              {cell.symbol}
            </p>
            <p className="mt-1 font-mono text-xs text-muted-foreground">
              {cell.notes.join(" · ")}
            </p>
          </div>

          <div className="min-w-32">
            <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
              Next
            </p>
            {next ? (
              <>
                <p className="text-3xl font-black leading-none tracking-tight opacity-80">
                  {next.symbol}
                </p>
                <p
                  className={cn(
                    "mt-1 text-xs",
                    barsToNext === 1
                      ? "font-bold text-fuchsia-300"
                      : "text-muted-foreground",
                  )}
                >
                  {barsToNext === 1 ? "next bar" : `in ${barsToNext} bars`}
                </p>
              </>
            ) : (
              <p className="text-sm text-muted-foreground">
                last chord: let it ring
              </p>
            )}
          </div>

          <div className="ml-auto text-right">
            <p className="font-mono text-sm tabular-nums">
              bar {current + 1} / {total}
            </p>
            <p className="text-xs text-muted-foreground">{cell.section}</p>
            <p className="text-xs text-muted-foreground">
              {score.bpm} BPM · 4/4 · chord every {bpc}{" "}
              {bpc === 1 ? "bar" : "bars"}
            </p>
            <div
              className="mt-2 flex justify-end gap-1.5"
              role="img"
              aria-label={
                beatNow >= 0 ? `Beat ${beatNow + 1} of 4` : "Beat indicator"
              }
            >
              {[0, 1, 2, 3].map((b) => (
                <span
                  key={b}
                  className={cn(
                    "rounded-full transition-colors duration-75",
                    b === 0 ? "size-4" : "size-3.5",
                    b === beatNow
                      ? b === 0
                        ? "bg-fuchsia-400 shadow-[0_0_10px_var(--accent-400)]"
                        : "bg-white"
                      : "bg-white/15",
                  )}
                />
              ))}
            </div>
          </div>
        </div>
        <div className="mt-3 h-1 overflow-hidden rounded-full bg-white/10">
          <div
            className="h-full bg-fuchsia-400"
            style={{ width: `${(inBar * 100).toFixed(1)}%` }}
          />
        </div>
      </div>

      <BarGrid cells={cells} current={current} cols={cols} onSeek={onSeek} />
      <p className="text-xs text-muted-foreground">
        Bar 1 is the very start of the file, and the chord changes on the bold
        bars. The strings swell in slowly, so the change is clearest in the bass
        (when that layer is on) and, with the drum beat on, in the low metal
        bell and the stronger thump on the first bar of each chord. Click any
        bar to jump to it.
      </p>
    </div>
  );
}
