// app/(pages)/soundtrack/page.tsx   →   URL: /soundtrack
"use client";

import { SoundtrackStudio } from "@/app/components/soundtrack/SoundtrackStudio";

export default function SoundtrackPage() {
  return (
    <div className="space-y-6">
      <header className="mx-auto max-w-3xl">
        <h1 className="text-3xl font-black tracking-tight">Soundtrack</h1>
        <p className="text-muted-foreground">
          Cinematic, emotional and atmospheric: vast swells, a tender theme,
          braams and taiko, plus scraping metal, machinery, whispers and sounds
          that travel around you. Every sound is synthesised from oscillators
          and noise right in your browser, and you download the finished audio
          as a WAV file. No MIDI, no AI credits.
        </p>
      </header>
      <SoundtrackStudio />
    </div>
  );
}
