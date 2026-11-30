// app/(pages)/songs/new-instrumental/page.tsx   →   URL: /songs/new-instrumental
"use client";

import { InstrumentalForm } from "@/app/components/songs/InstrumentalForm";

export default function NewInstrumentalPage() {
  return (
    <div className="space-y-6">
      <header className="mx-auto max-w-3xl">
        <h1 className="text-3xl font-black tracking-tight">Instrumental</h1>
        <p className="text-muted-foreground">
          No lyrics: a chord chart, a lead melody and an improvised solo, played
          by a lead guitar or a sax over piano, bass and drums. Switch the
          melody and the solo on and off in the player, and ask for a new
          improvisation any time.
        </p>
      </header>
      <InstrumentalForm />
    </div>
  );
}
