// app/components/soundtrack/SoundtrackAiMelody.tsx
// Optional: let the AI write the melody. Everything else stays in your hands. The AI is
// told the key, the mode, the four chords and the instrument that YOU chose, and writes
// the notes of the theme for exactly those. It changes no setting. The built-in theme
// writer stays the default, and "Back to the built-in melody" returns to it at any time.
"use client";

import { useState } from "react";
import { useAction } from "convex/react";
import { ConvexError } from "convex/values";
import { Loader2, Music2, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/convex/_generated/api";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { acceptAiMelody, briefFor } from "@/lib/soundtrackAiTheme";
import type { SoundtrackSettings } from "@/lib/soundtrackTypes";

const MAX_MOOD = 200;

interface Props {
  /** The settings as the person has set them. */
  settings: SoundtrackSettings;
  /** "active": the AI melody plays. "stale": there is one, but the progression changed. */
  state: "none" | "active" | "stale";
  /** Called with the settings plus the new melody, or without it to go back. */
  onChange: (next: SoundtrackSettings) => void;
}

export function SoundtrackAiMelody({ settings, state, onChange }: Props) {
  const write = useAction(api.soundtrackAi.writeMelody);
  const [mood, setMood] = useState("");
  const [busy, setBusy] = useState(false);

  const compose = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const brief = briefFor(settings);
      const res = await write({
        mood,
        scale: brief.scale,
        mode: brief.mode,
        tempo: brief.tempo,
        voice: brief.voiceLabel,
        chords: brief.chords,
        variation: Math.floor(Math.random() * 1000),
      });
      const theme = acceptAiMelody(brief, res.phrases, res.note);
      if (!theme) {
        toast.error("The AI's melody was not usable. Try again.");
        return;
      }
      onChange({ ...settings, aiTheme: theme });
      toast.success("Melody ready: press Generate to hear it");
    } catch (e) {
      console.error(e);
      toast.error(
        e instanceof ConvexError && typeof e.data === "string"
          ? e.data
          : "The AI could not write a melody just now. Try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  const back = () => {
    const next = { ...settings };
    delete next.aiTheme;
    onChange(next);
  };

  return (
    <div className="space-y-3 rounded-xl border border-fuchsia-400/40 bg-fuchsia-500/5 p-4">
      <div className="space-y-1">
        <Label htmlFor="soundtrack-mood" className="text-sm font-bold">
          Melody by AI (optional)
        </Label>
        <p className="text-xs text-muted-foreground">
          Set the key, the mode, the progression and the instrument yourself,
          then let the AI write the melody for exactly those chords. Nothing
          else is changed. You can write a new one as often as you like.
        </p>
      </div>

      <Textarea
        id="soundtrack-mood"
        value={mood}
        maxLength={MAX_MOOD}
        rows={2}
        disabled={busy}
        placeholder="Optional mood, e.g. a lullaby that forgot its ending"
        onChange={(e) => setMood(e.target.value)}
      />

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" onClick={() => void compose()} disabled={busy}>
          {busy ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Music2 className="size-4" />
          )}
          {busy
            ? "Writing the melody..."
            : state === "none"
              ? "Write the melody with AI"
              : "Write a new melody"}
        </Button>
        {state !== "none" && (
          <Button
            type="button"
            variant="outline"
            onClick={back}
            disabled={busy}
          >
            <Undo2 className="size-4" />
            Back to the built-in melody
          </Button>
        )}
      </div>

      {state === "active" && (
        <p className="text-sm text-muted-foreground" role="status">
          AI melody is on.
          {settings.aiTheme?.note ? ` ${settings.aiTheme.note}` : ""}
        </p>
      )}
      {state === "stale" && (
        <p className="text-sm text-amber-500" role="status">
          You changed the progression, so the AI melody no longer fits and the
          built-in melody is playing. Write a new one for these chords.
        </p>
      )}
    </div>
  );
}
