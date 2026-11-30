// convex/ai.ts
"use node";

import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalAction } from "./_generated/server";
import {
  buildLeadPrompt,
  buildLeadSpecs,
  normalizeInstrumentalSections,
  parseLeadJson,
  pickLeadHints,
  soloMirrorMap,
  type LeadBarSpec,
  type LeadMode,
} from "./lib/instrumentalPrompt";
import {
  buildBarSpecs,
  buildMelodyPrompt,
  parseMelodyJson,
  pickHints,
  unitsPerBar,
  type StoredBar,
} from "./lib/melodyPrompt";
import { callModel, hasAiKey, ModelError, sleep } from "./lib/openrouter";
import { buildPrompt, parseSongJson } from "./lib/songPrompt";
import {
  buildBriefPrompt,
  formatBrief,
  parseBrief,
  styleNoteOf,
} from "./lib/stylePrompt";

/**
 * Env (set in the Convex dashboard, or `npx convex env set …`):
 *   OPENROUTER_API_KEY   and/or
 *   GEMINI_API_KEY       at least one of the two is required
 *   OPENROUTER_MODELS / GEMINI_MODELS / AI_PRIMARY are optional, see lib/openrouter.ts
 * Several models are tried in turn, so one flaky free model doesn't sink a song.
 */
const MAX_ATTEMPTS = 3;

export const generateSong = internalAction({
  args: { songId: v.id("songs") },
  handler: async (ctx, { songId }): Promise<void> => {
    const song = await ctx.runQuery(internal.songs.getForGeneration, {
      songId,
    });
    if (!song || song.status !== "generating") return;

    const fail = (error: string) =>
      ctx.runMutation(internal.songs.markFailed, { songId, error });

    if (!hasAiKey()) {
      console.error(
        "[songs] No AI key is set. Run `npx convex env set OPENROUTER_API_KEY <key>` and/or `npx convex env set GEMINI_API_KEY <key>`.",
      );
      await fail("The AI isn't configured yet (missing API key).");
      return;
    }

    // Optional step: turn the style prompt into a brief using the AI's own
    // knowledge. Reused on "regenerate" (saves an AI call) and never fatal: if
    // it fails the song is written from the raw prompt.
    let styleBrief = song.styleBrief;
    if (song.styleReference && !styleBrief) {
      try {
        const p = buildBriefPrompt(song.styleReference);
        const raw = await callModel({
          system: p.system,
          user: p.user,
          temperature: 0.4,
          maxTokens: 3000,
          title: "Song Writer style brief",
          label: "style",
          totalTimeoutMs: 90_000,
        });
        const brief = parseBrief(raw);
        styleBrief = formatBrief(brief);
        await ctx.runMutation(internal.songs.saveStyleBrief, {
          songId,
          brief: styleBrief,
          genre: brief.genre || undefined,
        });
      } catch (e) {
        console.error(
          "[style] brief failed, using the raw prompt:",
          e instanceof Error ? e.message : String(e),
        );
      }
    }

    const { system, user } = buildPrompt({
      styleReference: song.styleReference,
      styleBrief,
      topic: song.topic,
      mood: song.mood,
      genre: song.genre,
      language: song.language,
      lengthKey: song.lengthKey,
      targetBars: song.targetBars,
      requestedKey: song.requestedKey,
      requestedTempo: song.requestedTempo,
      beatsPerBar: song.beatsPerBar,
      chordStyle: song.chordStyle,
      // an instrumental is a chord chart only: no lyrics
      instrumental: song.instrumental
        ? { lead: song.leadInstrument ?? "leadGuitar" }
        : undefined,
    });

    let lastError = "Unknown error";
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        const raw = await callModel({
          system,
          user,
          label: "song",
          rotate: attempt - 1, // a retry asks a different model first
        });
        const parsed = parseSongJson(raw, song.requestedKey, {
          instrumental: !!song.instrumental,
        });
        // Instrumentals must have their Solo sections (the lead improvises there).
        const sections = song.instrumental
          ? normalizeInstrumentalSections(parsed.sections, song.lengthKey)
          : parsed.sections;

        // Saving also starts the melody step (see songs.saveGenerated).
        await ctx.runMutation(internal.songs.saveGenerated, {
          songId,
          title: parsed.title,
          key: parsed.key,
          tempo: song.requestedTempo ?? parsed.tempo,
          sections,
        });
        return;
      } catch (e) {
        lastError = e instanceof Error ? e.message : String(e);
        console.error(
          `[songs] attempt ${attempt}/${MAX_ATTEMPTS} failed:`,
          lastError,
        );
        if (attempt < MAX_ATTEMPTS) {
          await sleep(e instanceof ModelError ? e.retryAfterMs : 1500);
        }
      }
    }

    await fail(
      `Couldn't write the ${song.instrumental ? "instrumental" : "song"} (${lastError}). Try again.`,
    );
  },
});

/**
 * Second AI step: compose the vocal melody from the finished lyrics + chords.
 * Every bar is checked (lengths add up, one note per syllable). Bars that fail
 * are asked for again, up to MAX_ATTEMPTS times; anything still missing is left
 * empty and the app draws its built-in tune for just those bars.
 */
export const composeMelody = internalAction({
  args: { songId: v.id("songs"), startedAt: v.number() },
  handler: async (ctx, { songId, startedAt }): Promise<void> => {
    const song = await ctx.runQuery(internal.songs.getForGeneration, {
      songId,
    });
    if (
      !song ||
      song.status !== "ready" ||
      song.melodyStatus !== "composing" ||
      song.melodyStartedAt !== startedAt
    )
      return;

    const fail = (error: string) =>
      ctx.runMutation(internal.songs.markMelodyFailed, {
        songId,
        startedAt,
        error,
      });

    if (!hasAiKey()) {
      await fail("The AI isn't configured yet (missing API key).");
      return;
    }

    // genre + tempo decide how the lyric is phrased (breath sizes, phrase length)
    const specs = buildBarSpecs(song.sections, song.beatsPerBar, {
      genre: song.genre,
      tempo: song.tempo,
      language: song.language,
    });
    const U = unitsPerBar(song.beatsPerBar);
    const sungBars = specs.filter((s) => s.syllables.length > 0);
    if (sungBars.length === 0) {
      await fail("This song has no lyrics to put a melody to.");
      return;
    }

    const hints = pickHints(2);
    const done = new Map<number, StoredBar>();
    let lastError = "Unknown error";

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const wanted = sungBars.map((s) => s.index).filter((i) => !done.has(i));
      if (wanted.length === 0) break;

      try {
        const { system, user } = buildMelodyPrompt({
          title: song.title,
          key: song.key,
          tempo: song.tempo,
          beatsPerBar: song.beatsPerBar,
          mood: song.mood,
          genre: song.genre,
          styleNote: styleNoteOf(song.styleBrief),
          language: song.language,
          specs,
          wanted,
          done,
          hints,
        });
        const raw = await callModel({
          system,
          user,
          temperature: 0.9,
          title: "Song Writer melody",
          label: "melody",
          rotate: attempt - 1, // a retry asks a different model first
        });
        const got = parseMelodyJson(raw, specs, wanted, song.beatsPerBar);
        for (const [i, bar] of got) done.set(i, bar);
        if (got.size < wanted.length) {
          lastError = `${wanted.length - got.size} bars didn't fit the lyrics`;
        }
      } catch (e) {
        lastError = e instanceof Error ? e.message : String(e);
        console.error(
          `[melody] attempt ${attempt}/${MAX_ATTEMPTS} failed:`,
          lastError,
        );
        if (attempt < MAX_ATTEMPTS) {
          await sleep(e instanceof ModelError ? e.retryAfterMs : 1500);
        }
      }
    }

    if (done.size === 0) {
      await fail(`Couldn't compose a melody (${lastError}). Try again.`);
      return;
    }

    // One list per bar, in song order. Instrumental bars are one long rest;
    // bars the AI never got right stay [] (the app fills those in itself).
    const melody: StoredBar[] = specs.map((spec) =>
      spec.syllables.length === 0 ? [{ d: U }] : (done.get(spec.index) ?? []),
    );

    await ctx.runMutation(internal.songs.saveMelody, {
      songId,
      startedAt,
      melody,
    });
  },
});

/* ------------------------------- instrumental ------------------------------ */

/**
 * Asks the AI for the notes of some bars of an instrumental (the written head
 * or the improvised solo). Every bar is checked and tidied (see
 * lib/instrumentalPrompt.ts); bars that fail are asked for again, up to
 * `attempts` times. Returns what passed; the rest stays missing and the app
 * plays its own notes for just those bars.
 */
async function composeLeadBars(opts: {
  mode: LeadMode;
  song: Doc<"songs">;
  specs: LeadBarSpec[];
  wanted: number[];
  attempts: number;
  /** Solo only: the first bars of the finished head, so the solo can quote it. */
  motif?: { d: number; deg?: number }[][];
  /** Solo only: the finished head, one list of notes per bar (by bar index). */
  head?: (index: number) => { d: number; deg?: number }[] | undefined;
}): Promise<{
  bars: Map<number, { d: number; deg?: number }[]>;
  lastError: string;
}> {
  const { mode, song, specs } = opts;
  const done = new Map<number, { d: number; deg?: number }[]>();
  const hints = pickLeadHints(mode, 2);
  let lastError = "Unknown error";

  // The solo is a second pass over the whole song form: every solo bar sits
  // over the same chords as a bar of the head, and may embellish its melody.
  const mirrorOf = mode === "solo" ? soloMirrorMap(specs) : undefined;
  const mirror = new Map<number, { d: number; deg?: number }[]>();
  if (mirrorOf && opts.head) {
    for (const from of new Set(mirrorOf.values())) {
      const bar = opts.head(from);
      if (bar) mirror.set(from, bar);
    }
  }

  for (let attempt = 1; attempt <= opts.attempts; attempt++) {
    const wanted = opts.wanted.filter((i) => !done.has(i));
    if (wanted.length === 0) break;
    try {
      const { system, user } = buildLeadPrompt({
        mode,
        title: song.title,
        key: song.key,
        tempo: song.tempo,
        beatsPerBar: song.beatsPerBar,
        mood: song.mood,
        genre: song.genre,
        styleNote: styleNoteOf(song.styleBrief),
        lead: song.leadInstrument ?? "leadGuitar",
        specs,
        wanted,
        done,
        hints,
        motif: opts.motif,
        mirror,
        mirrorOf,
      });
      const raw = await callModel({
        system,
        user,
        temperature: mode === "solo" ? 1 : 0.9,
        title:
          mode === "solo"
            ? "Song Writer improvisation"
            : "Song Writer lead melody",
        label: mode === "solo" ? "solo" : "lead",
        rotate: attempt - 1, // a retry asks a different model first
        timeoutMs: 70_000,
        totalTimeoutMs: 100_000,
      });
      const got = parseLeadJson(
        raw,
        specs,
        wanted,
        song.beatsPerBar,
        song.key,
        mode,
        done,
      );
      for (const [i, bar] of got) done.set(i, bar);
      if (got.size < wanted.length) {
        lastError = `${wanted.length - got.size} bars didn't fit`;
      }
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
      console.error(
        `[${mode}] attempt ${attempt}/${opts.attempts} failed:`,
        lastError,
      );
      if (attempt < opts.attempts) {
        await sleep(e instanceof ModelError ? e.retryAfterMs : 1500);
      }
    }
  }
  return { bars: done, lastError };
}

/** The first bars of the head that have notes (the solo may quote them). */
function motifOf(
  specs: LeadBarSpec[],
  head: (index: number) => { d: number; deg?: number }[] | undefined,
): { d: number; deg?: number }[][] {
  const out: { d: number; deg?: number }[][] = [];
  for (const s of specs) {
    if (s.kind !== "head") continue;
    const bar = head(s.index);
    if (bar && bar.some((n) => n.deg !== undefined)) out.push(bar);
    if (out.length >= 2) break;
  }
  return out;
}

/**
 * Second AI step of an INSTRUMENTAL (instead of composeMelody): the lead
 * melody (the head) over the head sections, then the improvised solo over the
 * solo sections. The head is required; a failed solo is not fatal (the app
 * plays a built-in solo for the bars the AI did not give us).
 */
export const composeLead = internalAction({
  args: { songId: v.id("songs"), startedAt: v.number() },
  handler: async (ctx, { songId, startedAt }): Promise<void> => {
    const song = await ctx.runQuery(internal.songs.getForGeneration, {
      songId,
    });
    if (
      !song ||
      !song.instrumental ||
      song.status !== "ready" ||
      song.melodyStatus !== "composing" ||
      song.melodyStartedAt !== startedAt
    )
      return;

    const fail = (error: string) =>
      ctx.runMutation(internal.songs.markMelodyFailed, {
        songId,
        startedAt,
        error,
      });

    if (!hasAiKey()) {
      await fail("The AI isn't configured yet (missing API key).");
      return;
    }

    const specs = buildLeadSpecs(song.sections, song.beatsPerBar);
    const headBars = specs.filter((s) => s.kind === "head").map((s) => s.index);
    const soloBars = specs.filter((s) => s.kind === "solo").map((s) => s.index);
    const U = unitsPerBar(song.beatsPerBar);

    if (headBars.length + soloBars.length === 0) {
      await fail("This piece has no bars to play a melody over.");
      return;
    }

    // 1. the head (the written melody)
    const head = await composeLeadBars({
      mode: "head",
      song,
      specs,
      wanted: headBars,
      attempts: MAX_ATTEMPTS,
    });
    if (headBars.length > 0 && head.bars.size === 0) {
      await fail(
        `Couldn't compose the lead melody (${head.lastError}). Try again.`,
      );
      return;
    }

    // 2. the improvisation (not fatal when it fails)
    let solo = new Map<number, { d: number; deg?: number }[]>();
    let soloError: string | undefined;
    if (soloBars.length > 0) {
      const r = await composeLeadBars({
        mode: "solo",
        song,
        specs,
        wanted: soloBars,
        attempts: 2,
        motif: motifOf(specs, (i) => head.bars.get(i)),
        head: (i) => head.bars.get(i),
      });
      solo = r.bars;
      if (solo.size === 0)
        soloError = `The AI couldn't improvise (${r.lastError}). A built-in solo plays instead.`;
    }

    // One list per bar, in piece order. Bars that belong to the other track are
    // one long rest; bars the AI never got right stay [] (the app fills them).
    const melody = specs.map((sp) =>
      sp.kind === "head" ? (head.bars.get(sp.index) ?? []) : [{ d: U }],
    );
    const soloTrack = specs.map((sp) =>
      sp.kind === "solo" ? (solo.get(sp.index) ?? []) : [{ d: U }],
    );

    await ctx.runMutation(internal.songs.saveMelody, {
      songId,
      startedAt,
      melody,
      solo: soloTrack,
      soloError,
    });
  },
});

/**
 * "New improvisation": a different solo over the same chords and the same lead
 * melody. Only the solo bars change.
 */
export const composeSolo = internalAction({
  args: { songId: v.id("songs"), startedAt: v.number() },
  handler: async (ctx, { songId, startedAt }): Promise<void> => {
    const song = await ctx.runQuery(internal.songs.getForGeneration, {
      songId,
    });
    if (
      !song ||
      !song.instrumental ||
      song.status !== "ready" ||
      song.soloStatus !== "composing" ||
      song.soloStartedAt !== startedAt
    )
      return;

    const fail = (error: string) =>
      ctx.runMutation(internal.songs.markSoloFailed, {
        songId,
        startedAt,
        error,
      });

    if (!hasAiKey()) {
      await fail("The AI isn't configured yet (missing API key).");
      return;
    }

    const specs = buildLeadSpecs(song.sections, song.beatsPerBar);
    const soloBars = specs.filter((s) => s.kind === "solo").map((s) => s.index);
    if (soloBars.length === 0) {
      await fail("This piece has no solo section.");
      return;
    }
    const U = unitsPerBar(song.beatsPerBar);
    const stored = song.melody ?? [];

    const r = await composeLeadBars({
      mode: "solo",
      song,
      specs,
      wanted: soloBars,
      attempts: MAX_ATTEMPTS,
      motif: motifOf(specs, (i) => stored[i]),
      head: (i) => stored[i],
    });
    if (r.bars.size === 0) {
      await fail(`Couldn't improvise (${r.lastError}). Try again.`);
      return;
    }

    const soloTrack = specs.map((sp) =>
      sp.kind === "solo" ? (r.bars.get(sp.index) ?? []) : [{ d: U }],
    );
    await ctx.runMutation(internal.songs.saveSolo, {
      songId,
      startedAt,
      solo: soloTrack,
    });
  },
});

/**
 * Third AI step: high-level band arrangement (density, roles, short hooks).
 * Guitar stays mechanical (rules). Flute / violin hooks are validated; anything
 * that fails is left empty so the client rules engine fills those bars.
 * Capped at 2 attempts — a failure still leaves a complete song via rules.
 */
const ARRANGEMENT_ATTEMPTS = 2;

export const composeArrangement = internalAction({
  args: { songId: v.id("songs"), startedAt: v.number() },
  handler: async (ctx, { songId, startedAt }): Promise<void> => {
    const song = await ctx.runQuery(internal.songs.getForGeneration, {
      songId,
    });
    if (
      !song ||
      song.status !== "ready" ||
      song.arrangementStatus !== "arranging" ||
      song.arrangementStartedAt !== startedAt
    )
      return;

    const fail = (error: string) =>
      ctx.runMutation(internal.songs.markArrangementFailed, {
        songId,
        startedAt,
        error,
      });

    if (!hasAiKey()) {
      await fail("The AI isn't configured yet (missing API key).");
      return;
    }

    // Need a finished melody (or at least ready status) so hooks answer the vocal.
    if (song.melodyStatus !== "ready" && song.melodyStatus !== "failed") {
      await fail("Melody is not ready yet.");
      return;
    }

    const {
      buildArrangementPrompt,
      parseArrangementPlan,
      plansToArrangement,
      arrangementCoverage,
    } = await import("./lib/arrangementPrompt");

    let lastError = "Unknown error";
    let best = null as ReturnType<typeof plansToArrangement> | null;
    let bestCoverage = 0;

    for (let attempt = 1; attempt <= ARRANGEMENT_ATTEMPTS; attempt++) {
      try {
        const { system, user } = buildArrangementPrompt({
          title: song.title,
          key: song.key,
          tempo: song.tempo,
          beatsPerBar: song.beatsPerBar,
          mood: song.mood,
          genre: song.genre,
          styleNote: styleNoteOf(song.styleBrief),
          sections: song.sections,
          extraInstruments: song.extraInstruments,
        });
        const raw = await callModel({
          system,
          user,
          temperature: 0.7,
          title: "Song Writer arrangement",
          label: "arrangement",
          rotate: attempt - 1,
        });
        const plans = parseArrangementPlan(
          raw,
          song.sections,
          song.beatsPerBar,
        );
        if (plans.length === 0) {
          lastError = "Model returned no usable section plans";
          continue;
        }
        const totalBars = song.sections.reduce((n, s) => n + s.bars.length, 0);
        const arrangement = plansToArrangement(
          plans,
          song.key,
          song.beatsPerBar,
          totalBars,
        );
        const coverage = arrangementCoverage(arrangement);
        if (coverage > bestCoverage) {
          best = arrangement;
          bestCoverage = coverage;
        }
        if (coverage > 0) break; // good enough
        lastError = "Hooks produced no playable notes";
      } catch (e) {
        lastError = e instanceof Error ? e.message : String(e);
        console.error(
          `[arrangement] attempt ${attempt}/${ARRANGEMENT_ATTEMPTS} failed:`,
          lastError,
        );
        if (attempt < ARRANGEMENT_ATTEMPTS) {
          await sleep(e instanceof ModelError ? e.retryAfterMs : 1200);
        }
      }
    }

    if (!best || bestCoverage === 0) {
      // Soft failure: mark failed but the player still has full rules fallback.
      await fail(
        `Couldn't arrange the band (${lastError}). Using rule-based band.`,
      );
      return;
    }

    await ctx.runMutation(internal.songs.saveArrangement, {
      songId,
      startedAt,
      arrangement: best,
    });
  },
});
