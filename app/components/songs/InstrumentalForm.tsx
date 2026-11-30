// app/components/songs/InstrumentalForm.tsx
// The create form of the "Instrumental" page. No lyrics: the AI writes a chord
// chart, a lead melody (the head) and an improvised solo, played by a lead
// guitar or a sax over the band. Same song engine as SongForm / HeavySongForm.
"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Guitar, Loader2, Music4 } from "lucide-react";
import { GeneratingModal } from "@/app/components/GeneratingModal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  detectGenreFromStyle,
  EXTRA_INSTRUMENTS,
  INSTRUMENTAL_DEFAULT_TEMPO,
  INSTRUMENTAL_GENRES,
  INSTRUMENTAL_MOODS,
  INSTRUMENTAL_STYLE_EXAMPLES,
  instrumentalGenreNotes,
  KEY_OPTIONS,
  LEAD_INSTRUMENTS,
  LENGTH_OPTIONS,
  LIMITS,
  TIME_SIGNATURES,
  type BeatsPerBar,
  type ExtraInstrumentKey,
  type InstrumentalGenre,
  type LeadInstrumentKey,
  type LengthKey,
} from "@/convex/lib/songOptions";
import type { Id } from "@/convex/_generated/dataModel";
import { useSong, useSongActions } from "@/hooks/useSongs";
import { cn } from "@/lib/utils";

/** What each length gives you, for an instrumental. */
const LENGTH_BLURB: Record<LengthKey, string> = {
  short: "Head + one solo",
  standard: "Intro, head, solo, head, outro",
  full: "Three solos, a bridge and a final head",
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

export function InstrumentalForm() {
  const router = useRouter();
  const { create } = useSongActions();

  const [topic, setTopic] = useState("");
  const [lead, setLead] = useState<LeadInstrumentKey>("leadGuitar");
  const [mood, setMood] = useState<string>("Soulful");
  const [pickedGenre, setPickedGenre] = useState<InstrumentalGenre>("Rock");
  const [styleReference, setStyleReference] = useState("");
  const [lengthKey, setLengthKey] = useState<LengthKey>("standard");
  const [key, setKey] = useState("auto");
  const [autoTempo, setAutoTempo] = useState(true);
  const [tempo, setTempo] = useState(INSTRUMENTAL_DEFAULT_TEMPO.Rock);
  const [beatsPerBar, setBeatsPerBar] = useState<BeatsPerBar>(4);
  const [chordStyle, setChordStyle] = useState<"simple" | "rich">("simple");
  const [extraInstruments, setExtraInstruments] = useState<
    ExtraInstrumentKey[]
  >([]);
  const [submitting, setSubmitting] = useState(false);
  const [songId, setSongId] = useState<Id<"songs"> | null>(null);
  const song = useSong(songId ?? undefined);

  // A style prompt that names a heavy genre / artist ("like Metallica") decides the genre.
  const detected = detectGenreFromStyle(styleReference);
  const genre = detected ?? pickedGenre;
  const overridden = !!detected && detected !== pickedGenre;
  const notes = instrumentalGenreNotes(genre);

  const pickGenre = (g: InstrumentalGenre) => {
    setPickedGenre(g);
    setTempo(INSTRUMENTAL_DEFAULT_TEMPO[g]);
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
      language: "English", // unused: there are no lyrics
      lengthKey,
      key: key === "auto" ? undefined : key,
      tempo: autoTempo ? undefined : tempo,
      beatsPerBar,
      chordStyle,
      extraInstruments: extraInstruments.length ? extraInstruments : undefined,
      styleReference: styleReference.trim() || undefined,
      instrumental: true,
      leadInstrument: lead,
    });
    if (id) setSongId(id);
    else setSubmitting(false);
  };

  useEffect(() => {
    if (songId && song && song.status !== "generating") {
      router.push(`/songs/${songId}`);
    }
  }, [song, songId, router]);

  const leadLabel = LEAD_INSTRUMENTS.find((i) => i.key === lead)?.label;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Field
        label="What is the piece about?"
        htmlFor="topic"
        hint={`A scene, a feeling or a story for the music to tell. ${topic.length}/${LIMITS.topicMax}`}
      >
        <Textarea
          id="topic"
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          maxLength={LIMITS.topicMax}
          rows={3}
          placeholder="e.g. Driving alone along the coast at midnight, the city lights fading behind…"
        />
      </Field>

      <Field label="Lead instrument">
        <div className="grid gap-2 sm:grid-cols-2">
          {LEAD_INSTRUMENTS.map((i) => (
            <Tile
              key={i.key}
              selected={lead === i.key}
              onClick={() => setLead(i.key)}
            >
              <span className="flex items-center gap-2 font-bold">
                {i.key === "leadGuitar" ? (
                  <Guitar className="size-4" />
                ) : (
                  <Music4 className="size-4" />
                )}
                {i.label}
              </span>
              <span className="text-xs text-muted-foreground">
                {i.description}
              </span>
            </Tile>
          ))}
        </div>
        <p className="pt-1 text-xs text-muted-foreground">
          The {leadLabel?.toLowerCase()} plays the written melody and takes the
          improvised solo, over piano, bass and drums.
        </p>
      </Field>

      <Field label="Genre">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {INSTRUMENTAL_GENRES.map((g) => (
            <Tile
              key={g}
              selected={pickedGenre === g && !overridden}
              onClick={() => pickGenre(g)}
            >
              <span className="block font-bold">{g}</span>
            </Tile>
          ))}
        </div>
        {overridden && (
          <p className="pt-1 text-xs text-fuchsia-300">
            Your style prompt asks for {detected}, so the piece will be{" "}
            {detected}.
          </p>
        )}
        {notes && <p className="pt-1 text-xs text-muted-foreground">{notes}</p>}
      </Field>

      <Field
        label="Style prompt (optional)"
        htmlFor="style"
        hint={`Name an artist or describe a vibe. ${styleReference.length}/${LIMITS.styleMax}`}
      >
        <Textarea
          id="style"
          value={styleReference}
          onChange={(e) => setStyleReference(e.target.value)}
          maxLength={LIMITS.styleMax}
          rows={2}
          placeholder="e.g. Slow, crying blues guitar like B.B. King, with a big final solo…"
        />
        <div className="flex flex-wrap gap-1.5 pt-1">
          {INSTRUMENTAL_STYLE_EXAMPLES[lead].map((s) => (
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
      </Field>

      <Field label="Mood" htmlFor="mood">
        <Input
          id="mood"
          value={mood}
          onChange={(e) => setMood(e.target.value)}
          maxLength={LIMITS.moodMax}
        />
        <div className="flex flex-wrap gap-1.5 pt-1">
          {INSTRUMENTAL_MOODS.map((m) => (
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
              <span className="text-xs text-muted-foreground">
                {LENGTH_BLURB[o.key]}
              </span>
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
              Mostly triads: easy to solo or play along over.
            </span>
          </Tile>
          <Tile
            selected={chordStyle === "rich"}
            onClick={() => setChordStyle("rich")}
          >
            <span className="block font-bold">Rich</span>
            <span className="text-xs text-muted-foreground">
              7ths, 9ths, sus and slash chords: jazzier colour.
            </span>
          </Tile>
        </div>
      </Field>

      <Field
        label="Extra band instruments"
        hint="Piano, bass, strings and drums are always available in the player. Pick extras to switch on from the start."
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
        {submitting ? <Loader2 className="animate-spin" /> : <Guitar />}
        {submitting
          ? "Starting…"
          : `Write my ${genre.toLowerCase()} instrumental`}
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
