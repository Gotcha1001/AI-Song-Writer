// app/components/soundtrack/SoundtrackPromptBox.tsx
// "Describe it": write an idea, the AI sets every control of the soundtrack for you.
// The AI only chooses SETTINGS (key, mode, tempo, arc, the voice of the theme, the level
// of every layer). The engine still composes and renders in your browser, and every
// control below stays editable afterwards.
"use client";

import { useState } from "react";
import { useAction } from "convex/react";
import { ConvexError } from "convex/values";
import { Loader2, Sparkles, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/convex/_generated/api";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  applyAiSuggestion,
  buildCatalog,
  MAX_IDEA_CHARS,
} from "@/lib/soundtrackAiCatalog";
import type { SoundtrackSettings } from "@/lib/soundtrackTypes";

const EXAMPLES = [
  "A haunting piano in an empty lighthouse",
  "A slow, lonely guitar answering a dying radio",
  "Cold sea at night, something enormous far below",
  "A music box lullaby that remembers a name",
];

interface Props {
  /** The settings as they are now: what the AI does not mention stays as it is. */
  current: SoundtrackSettings;
  /** Called with the new settings once the AI has answered. */
  onApply: (next: SoundtrackSettings) => void;
  /** Put the settings back as they were before the last idea. */
  onUndo: () => void;
  canUndo: boolean;
}

export function SoundtrackPromptBox({
  current,
  onApply,
  onUndo,
  canUndo,
}: Props) {
  const suggest = useAction(api.soundtrackAi.suggestSettings);
  const [idea, setIdea] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const compose = async () => {
    const prompt = idea.trim();
    if (busy || prompt.length < 3) return;
    setBusy(true);
    setNote(null);
    try {
      const res = await suggest({ prompt, catalog: buildCatalog() });
      onApply(applyAiSuggestion(current, res.settings));
      setNote(
        res.note || "Your settings are ready. Press Generate to hear them.",
      );
      toast.success("Settings ready: press Generate to hear them");
    } catch (e) {
      console.error(e);
      toast.error(
        e instanceof ConvexError && typeof e.data === "string"
          ? e.data
          : "The AI could not compose settings just now. Try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3 rounded-xl border border-fuchsia-400/40 bg-fuchsia-500/5 p-4">
      <div className="space-y-1">
        <Label htmlFor="soundtrack-idea" className="text-sm font-bold">
          Describe it
        </Label>
        <p className="text-xs text-muted-foreground">
          Write the mood or the scene. The AI chooses the key, the mode, the
          tempo, the instrument of the theme and the level of every layer. You
          can change anything afterwards.
        </p>
      </div>

      <Textarea
        id="soundtrack-idea"
        value={idea}
        maxLength={MAX_IDEA_CHARS}
        rows={2}
        disabled={busy}
        placeholder="e.g. A haunting piano in an empty lighthouse"
        onChange={(e) => setIdea(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void compose();
        }}
      />

      <div className="flex flex-wrap gap-2">
        {EXAMPLES.map((ex) => (
          <button
            key={ex}
            type="button"
            disabled={busy}
            onClick={() => setIdea(ex)}
            className="rounded-full border border-border px-3 py-1 text-xs text-muted-foreground transition hover:border-fuchsia-400/60 hover:text-foreground disabled:opacity-50"
          >
            {ex}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          onClick={() => void compose()}
          disabled={busy || idea.trim().length < 3}
        >
          {busy ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Sparkles className="size-4" />
          )}
          {busy ? "Choosing the sounds..." : "Set the sound from my idea"}
        </Button>
        {canUndo && (
          <Button
            type="button"
            variant="outline"
            onClick={onUndo}
            disabled={busy}
          >
            <Undo2 className="size-4" />
            Undo
          </Button>
        )}
      </div>

      {note && (
        <p className="text-sm text-muted-foreground" role="status">
          {note}
        </p>
      )}
    </div>
  );
}
