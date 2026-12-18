// app/components/soundtrack/SoundtrackAiMelody.tsx
// The two optional AI helpers of the Soundtrack page, in one panel:
//   Melody by AI: writes the notes of the theme.
//   Beat by AI:   writes the drum arrangement (grooves, fills, section moves and the
//                 build-ups into every peak). Only when the drum beat is switched on.
// They share one prompt (the character you want). Both are written as part of creating the
// soundtrack (see SoundtrackStudio), to suit the prompt and the chosen settings, and the
// beat is written AFTER the melody so that the drums can leave room for it.
"use client";

import { Drum, Loader2, Music2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";

const MAX_MOOD = 200;

interface Props {
  enabled: boolean;
  onEnabledChange: (on: boolean) => void;
  prompt: string;
  onPromptChange: (prompt: string) => void;
  busy: boolean;
  /** The AI's sentence about the melody in the soundtrack just made. */
  note?: string;
  /** Present once there is an AI melody to replace. */
  onNewMelody?: () => void;

  /** Beat by AI: its own switch. */
  beatEnabled: boolean;
  onBeatEnabledChange: (on: boolean) => void;
  /** The drum beat itself is switched on (the AI beat needs it). */
  beatOn: boolean;
  /** The AI's sentence about the drums in the soundtrack just made. */
  beatNote?: string;
  /** Present once there is an AI beat to replace. */
  onNewBeat?: () => void;
}

export function SoundtrackAiMelody({
  enabled,
  onEnabledChange,
  prompt,
  onPromptChange,
  busy,
  note,
  onNewMelody,
  beatEnabled,
  onBeatEnabledChange,
  beatOn,
  beatNote,
  onNewBeat,
}: Props) {
  const anyOn = enabled || (beatEnabled && beatOn);
  return (
    <div className="space-y-4 rounded-xl border border-fuchsia-400/40 bg-fuchsia-500/5 p-4">
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor="soundtrack-ai" className="text-sm font-bold">
            Melody by AI
          </Label>
          <Switch
            id="soundtrack-ai"
            checked={enabled}
            onCheckedChange={onEnabledChange}
            disabled={busy}
          />
        </div>
        <p className="text-xs text-muted-foreground">
          {enabled
            ? "When you create the soundtrack, the AI writes a melody to fit your settings and your prompt."
            : "Off: the built-in melody is used."}
        </p>
        {enabled && note && (
          <p className="text-sm text-muted-foreground" role="status">
            {note}
          </p>
        )}
        {enabled && onNewMelody && (
          <Button
            type="button"
            variant="outline"
            onClick={onNewMelody}
            disabled={busy}
          >
            {busy ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Music2 className="size-4" />
            )}
            Generate a new melody
          </Button>
        )}
      </div>

      <div className="space-y-2 border-t border-fuchsia-400/20 pt-4">
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor="soundtrack-ai-beat" className="text-sm font-bold">
            Beat by AI
          </Label>
          <Switch
            id="soundtrack-ai-beat"
            checked={beatEnabled}
            onCheckedChange={onBeatEnabledChange}
            disabled={busy}
          />
        </div>
        <p className="text-xs text-muted-foreground">
          {!beatEnabled
            ? "Off: the drum style you chose plays its own patterns."
            : !beatOn
              ? "Switch the drum beat on (Play-along beat) and the AI will write its grooves, fills and build-ups."
              : "The AI writes the drums for this exact piece: a groove for every weight, fills that fall where the melody rests, what each section does and how to build into every peak. It uses your drum style, kit and weight settings."}
        </p>
        {beatEnabled && beatOn && beatNote && (
          <p className="text-sm text-muted-foreground" role="status">
            {beatNote}
          </p>
        )}
        {beatEnabled && beatOn && onNewBeat && (
          <Button
            type="button"
            variant="outline"
            onClick={onNewBeat}
            disabled={busy}
          >
            {busy ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Drum className="size-4" />
            )}
            Generate a new beat
          </Button>
        )}
      </div>

      {anyOn && (
        <Textarea
          aria-label="Character prompt for the AI melody and beat"
          value={prompt}
          maxLength={MAX_MOOD}
          rows={2}
          disabled={busy}
          placeholder="Optional character, e.g. a lullaby that forgot its ending, or a slow ritual that turns violent"
          onChange={(e) => onPromptChange(e.target.value)}
        />
      )}
    </div>
  );
}
