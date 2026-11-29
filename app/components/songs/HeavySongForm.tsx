// app/components/songs/HeavySongForm.tsx
// The create form of the "Heavy & electronic" page: industrial, metal, trance,
// dubstep and techno / house. Same song engine as SongForm, but:
//   - the genre list is HEAVY_GENRES (each has its own drum kit and sounds)
//   - a style prompt that names one of those worlds ("like Nine Inch Nails")
//     overrides the list: the song becomes Industrial (detectGenreFromStyle)
"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Zap } from "lucide-react";
import { GeneratingModal } from "@/app/components/GeneratingModal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  detectGenreFromStyle,
  EXTRA_INSTRUMENTS,
  genreNotes,
  HEAVY_GENRES,
  HEAVY_MOODS,
  HEAVY_STYLE_EXAMPLES,
  KEY_OPTIONS,
  LENGTH_OPTIONS,
  LIMITS,
  TIME_SIGNATURES,
  type BeatsPerBar,
  type ExtraInstrumentKey,
  type HeavyGenre,
  type LengthKey,
} from "@/convex/lib/songOptions";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { Id } from "@/convex/_generated/dataModel";
import { useSong, useSongActions } from "@/hooks/useSongs";
import { cn } from "@/lib/utils";

/** What each genre sounds like in the player: shown under the genre tiles. */
const SOUND_BLURB: Record<HeavyGenre, string> = {
  Industrial:
    "Distorted TR-909 and LinnDrum kit, harsh synth bass, distortion guitar and a cold, dirty machine ambience (static, hum, distant metal).",
  Metal:
    "Slammed DDD-1 drums with a double-kick chorus, pick bass and distortion guitar, under a heavy dark drone.",
  Trance:
    "Clean TR-909 four-on-the-floor with off-beat open hats, a snare-roll build, synth bass and a bright, wide pad.",
  Dubstep:
    "Half-time 808 sub kicks, a distorted 909 snare, sub bass and a deep dark bed.",
};

const DEFAULT_TEMPO: Record<HeavyGenre, number> = {
  Industrial: 105,
  Metal: 150,
  Trance: 138,
  Dubstep: 140,
};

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

export function HeavySongForm() {
  const router = useRouter();
  const { create } = useSongActions();

  const [topic, setTopic] = useState("");
  const [mood, setMood] = useState<string>("Dark");
  const [pickedGenre, setPickedGenre] = useState<HeavyGenre>("Industrial");
  const [styleReference, setStyleReference] = useState("");
  const [language, setLanguage] = useState("English");
  const [lengthKey, setLengthKey] = useState<LengthKey>("standard");
  const [key, setKey] = useState("auto");
  const [autoTempo, setAutoTempo] = useState(true);
  const [tempo, setTempo] = useState(DEFAULT_TEMPO.Industrial);
  const [beatsPerBar, setBeatsPerBar] = useState<BeatsPerBar>(4);
  const [chordStyle, setChordStyle] = useState<"simple" | "rich">("simple");
  const [extraInstruments, setExtraInstruments] = useState<
    ExtraInstrumentKey[]
  >([]);
  const [submitting, setSubmitting] = useState(false);
  const [songId, setSongId] = useState<Id<"songs"> | null>(null);
  const song = useSong(songId ?? undefined);

  // A style prompt that names a genre (artist or word) decides the genre.
  const detected = detectGenreFromStyle(styleReference);
  const genre = detected ?? pickedGenre;
  const overridden = !!detected && detected !== pickedGenre;
  const known = (HEAVY_GENRES as readonly string[]).includes(genre);
  const notes = genreNotes(genre);

  const pickGenre = (g: HeavyGenre) => {
    setPickedGenre(g);
    setTempo(DEFAULT_TEMPO[g]);
  };

  const ready =
    topic.trim().length >= LIMITS.topicMin && mood.trim().length > 0;

  const submit = async () => {
    if (!ready || submitting) return;
    setSubmitting(true);
    const id = await create({
      topic,
      mood,
      genre,
      language,
      lengthKey,
      key: key === "auto" ? undefined : key,
      tempo: autoTempo ? undefined : tempo,
      beatsPerBar,
      chordStyle,
      extraInstruments: extraInstruments.length ? extraInstruments : undefined,
      styleReference: styleReference.trim() || undefined,
    });
    if (id) setSongId(id);
    else setSubmitting(false);
  };

  useEffect(() => {
    if (songId && song && song.status !== "generating") {
      router.push(`/songs/${songId}`);
    }
  }, [song, songId, router]);

  const examples = known
    ? HEAVY_STYLE_EXAMPLES[genre as HeavyGenre]
    : HEAVY_STYLE_EXAMPLES[pickedGenre];

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Field
        label="What is the song about?"
        htmlFor="topic"
        hint={`${topic.length}/${LIMITS.topicMax}`}
      >
        <Textarea
          id="topic"
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          maxLength={LIMITS.topicMax}
          rows={4}
          placeholder="e.g. A machine that slowly forgets the person who built it…"
        />
      </Field>

      <Field label="Genre">
        <div className="grid gap-2 sm:grid-cols-3">
          {HEAVY_GENRES.map((g) => (
            <Tile key={g} selected={genre === g} onClick={() => pickGenre(g)}>
              <span className="block font-bold">{g}</span>
            </Tile>
          ))}
        </div>
        {known && (
          <p className="pt-1 text-xs text-muted-foreground">
            {SOUND_BLURB[genre as HeavyGenre]}
          </p>
        )}
        {overridden && (
          <p className="pt-1 text-xs text-fuchsia-300">
            Your style prompt asks for {detected}, so the song will be{" "}
            {detected}.
          </p>
        )}
      </Field>

      <Field
        label="Style prompt (optional)"
        htmlFor="style"
        hint={`Name an artist or song, or describe a vibe. ${styleReference.length}/${LIMITS.styleMax}`}
      >
        <Textarea
          id="style"
          value={styleReference}
          onChange={(e) => setStyleReference(e.target.value)}
          maxLength={LIMITS.styleMax}
          rows={2}
          placeholder="e.g. Like Nine Inch Nails – Closer, but colder…"
        />
        <div className="flex flex-wrap gap-1.5 pt-1">
          {examples.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setStyleReference(s)}
              className={cn(
                "rounded-full border px-3 py-1 text-xs transition",
                styleReference === s
                  ? "border-fuchsia-400 bg-fuchsia-500/15"
                  : "border-border hover:border-fuchsia-400/50",
              )}
            >
              {s}
            </button>
          ))}
        </div>
        {notes && <p className="pt-1 text-xs text-muted-foreground">{notes}</p>}
      </Field>

      <Field label="Mood" htmlFor="mood">
        <Input
          id="mood"
          value={mood}
          onChange={(e) => setMood(e.target.value)}
          maxLength={LIMITS.moodMax}
        />
        <div className="flex flex-wrap gap-1.5 pt-1">
          {HEAVY_MOODS.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMood(m)}
              className={cn(
                "rounded-full border px-3 py-1 text-xs transition",
                mood === m
                  ? "border-fuchsia-400 bg-fuchsia-500/15"
                  : "border-border hover:border-fuchsia-400/50",
              )}
            >
              {m}
            </button>
          ))}
        </div>
      </Field>

      <Field label="Lyrics language" htmlFor="language">
        <Input
          id="language"
          value={language}
          onChange={(e) => setLanguage(e.target.value)}
          maxLength={LIMITS.languageMax}
        />
      </Field>

      <Field label="Length">
        <div className="grid gap-2 sm:grid-cols-3">
          {LENGTH_OPTIONS.map((o) => (
            <Tile
              key={o.key}
              selected={lengthKey === o.key}
              onClick={() => setLengthKey(o.key)}
            >
              <span className="block font-bold">
                {o.label} · {o.bars} bars
              </span>
              <span className="text-xs text-muted-foreground">{o.blurb}</span>
            </Tile>
          ))}
        </div>
      </Field>

      <div className="grid gap-6 sm:grid-cols-2">
        <Field label="Key">
          <Select value={key} onValueChange={setKey}>
            <SelectTrigger className="w-full" aria-label="Key">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="auto">Let the AI choose</SelectItem>
              {KEY_OPTIONS.map((k) => (
                <SelectItem key={k} value={k}>
                  {k.endsWith("m") ? `${k.slice(0, -1)} minor` : `${k} major`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>

        <Field label="Time signature">
          <div className="flex gap-2">
            {TIME_SIGNATURES.map((t) => (
              <Tile
                key={t.label}
                selected={beatsPerBar === t.beats}
                onClick={() => setBeatsPerBar(t.beats)}
              >
                <span className="font-mono font-bold">{t.label}</span>
              </Tile>
            ))}
          </div>
        </Field>
      </div>

      <Field label="Tempo">
        <div className="flex items-center gap-3">
          <Switch
            id="auto-tempo"
            checked={autoTempo}
            onCheckedChange={setAutoTempo}
          />
          <Label htmlFor="auto-tempo" className="text-sm">
            Let the AI choose (it knows the genre)
          </Label>
        </div>
        {!autoTempo && (
          <div className="flex items-center gap-4 pt-2">
            <Slider
              value={[tempo]}
              min={50}
              max={200}
              step={1}
              onValueChange={([n]) => setTempo(n)}
              aria-label="Tempo"
            />
            <span className="w-20 shrink-0 text-right font-mono text-sm">
              {tempo} BPM
            </span>
          </div>
        )}
      </Field>

      <Field label="Chords">
        <div className="grid gap-2 sm:grid-cols-2">
          <Tile
            selected={chordStyle === "simple"}
            onClick={() => setChordStyle("simple")}
          >
            <span className="block font-bold">Simple</span>
            <span className="text-xs text-muted-foreground">
              Mostly triads and power chords.
            </span>
          </Tile>
          <Tile
            selected={chordStyle === "rich"}
            onClick={() => setChordStyle("rich")}
          >
            <span className="block font-bold">Rich</span>
            <span className="text-xs text-muted-foreground">
              7ths, 9ths, sus and slash chords.
            </span>
          </Tile>
        </div>
      </Field>

      <Field
        label="Extra instruments"
        hint="Drums and distorted guitar switch on by themselves for these genres. Pick extras for richer arrangements in the player."
      >
        <div className="grid gap-2 sm:grid-cols-2">
          {EXTRA_INSTRUMENTS.map((inst) => {
            const selected = extraInstruments.includes(inst.key);
            return (
              <Tile
                key={inst.key}
                selected={selected}
                onClick={() =>
                  setExtraInstruments((prev) =>
                    selected
                      ? prev.filter((k) => k !== inst.key)
                      : [...prev, inst.key],
                  )
                }
              >
                <span className="block font-bold">{inst.label}</span>
                <span className="text-xs text-muted-foreground">
                  {inst.description}
                </span>
              </Tile>
            );
          })}
        </div>
      </Field>

      <Button
        size="lg"
        className="w-full"
        onClick={submit}
        disabled={!ready || submitting}
      >
        {submitting ? <Loader2 className="animate-spin" /> : <Zap />}
        {submitting ? "Starting…" : `Write my ${genre} song`}
      </Button>

      <GeneratingModal
        open={songId !== null}
        topic={topic}
        onDismiss={() => {
          if (songId) router.push(`/songs/${songId}`);
        }}
      />
    </div>
  );
}
