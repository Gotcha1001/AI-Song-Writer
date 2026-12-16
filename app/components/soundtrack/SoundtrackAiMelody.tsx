// app/components/soundtrack/SoundtrackAiMelody.tsx
// Optional AI melody: a switch and a prompt. The melody is written as part of creating the
// soundtrack (see SoundtrackStudio), to suit both the prompt and the chosen settings.
"use client";

import { Loader2, Music2 } from "lucide-react";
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
}

export function SoundtrackAiMelody({
  enabled,
  onEnabledChange,
  prompt,
  onPromptChange,
  busy,
  note,
  onNewMelody,
}: Props) {
  return (
    <div className="space-y-3 rounded-xl border border-fuchsia-400/40 bg-fuchsia-500/5 p-4">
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

      {enabled && (
        <>
          <Textarea
            aria-label="Melody prompt"
            value={prompt}
            maxLength={MAX_MOOD}
            rows={2}
            disabled={busy}
            placeholder="Optional, e.g. a lullaby that forgot its ending"
            onChange={(e) => onPromptChange(e.target.value)}
          />
          {note && (
            <p className="text-sm text-muted-foreground" role="status">
              {note}
            </p>
          )}
          {onNewMelody && (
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
        </>
      )}
    </div>
  );
}
