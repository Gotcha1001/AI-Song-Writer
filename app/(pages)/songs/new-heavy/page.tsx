// app/(pages)/songs/new-heavy/page.tsx   →   URL: /songs/new-heavy
"use client";

import { HeavySongForm } from "@/app/components/songs/HeavySongForm";

export default function NewHeavySongPage() {
  return (
    <div className="space-y-6">
      <header className="mx-auto max-w-3xl">
        <h1 className="text-3xl font-black tracking-tight">
          Heavy &amp; electronic
        </h1>
        <p className="text-muted-foreground">
          Industrial, metal, trance and dubstep. Each genre plays its own drum
          kit, bass and guitar samples and a matching ambient bed. Name an
          artist like Nine Inch Nails and the song becomes industrial.
        </p>
      </header>
      <HeavySongForm />
    </div>
  );
}
