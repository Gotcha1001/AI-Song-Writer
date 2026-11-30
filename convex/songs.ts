// convex/songs.ts
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { getCurrentUser } from "./lib/auth";
import {
  CHORD_RE,
  CUSTOM_GENRE,
  canonicalGenre,
  detectGenreFromStyle,
  LENGTH_OPTIONS,
  LIMITS,
  STYLE_AUTO_GENRE,
} from "./lib/songOptions";
import {
  arrangementValidator,
  beatsPerBarValidator,
  chordStyleValidator,
  extraInstrumentsValidator,
  leadInstrumentValidator,
  lengthKeyValidator,
  melodyValidator,
  sectionsValidator,
} from "./lib/songValidators";
import {
  EXTRA_INSTRUMENT_KEYS,
  type ExtraInstrumentKey,
} from "./lib/songOptions";

/* --------------------------------- helpers --------------------------------- */

async function userOrThrow(ctx: QueryCtx | MutationCtx): Promise<Doc<"users">> {
  const user = await getCurrentUser(ctx);
  if (!user) throw new ConvexError("Please sign in first.");
  return user;
}

async function ownedSong(
  ctx: QueryCtx | MutationCtx,
  songId: Id<"songs">,
): Promise<{ user: Doc<"users">; song: Doc<"songs"> }> {
  const user = await userOrThrow(ctx);
  const song = await ctx.db.get(songId);
  if (!song || song.userId !== user._id)
    throw new ConvexError("Song not found.");
  return { user, song };
}

/** Throws if the user already used today's AI calls; otherwise records one. */
async function spendGeneration(
  ctx: MutationCtx,
  userId: Id<"users">,
  songId: Id<"songs">,
): Promise<void> {
  const since = Date.now() - 24 * 60 * 60 * 1000;
  const recent = await ctx.db
    .query("songGenerations")
    .withIndex("by_user_at", (q) => q.eq("userId", userId).gt("at", since))
    .take(LIMITS.dailyGenerations);
  if (recent.length >= LIMITS.dailyGenerations) {
    throw new ConvexError(
      `Daily limit reached (${LIMITS.dailyGenerations} generations per 24 hours). Try again later.`,
    );
  }
  await ctx.db.insert("songGenerations", { userId, songId, at: Date.now() });
}

async function startGeneration(
  ctx: MutationCtx,
  userId: Id<"users">,
  songId: Id<"songs">,
): Promise<void> {
  await spendGeneration(ctx, userId, songId);
  await ctx.db.patch(songId, {
    status: "generating",
    error: undefined,
    generationStartedAt: Date.now(),
    // a new song needs a new melody
    melody: undefined,
    melodyStatus: undefined,
    melodyError: undefined,
    melodyStartedAt: undefined,
    arrangement: undefined,
    arrangementStatus: undefined,
    arrangementError: undefined,
    arrangementStartedAt: undefined,
    // a new piece needs a new improvisation too (instrumentals only)
    solo: undefined,
    soloStatus: undefined,
    soloError: undefined,
    soloStartedAt: undefined,
    updatedAt: Date.now(),
  });
  await ctx.scheduler.runAfter(0, internal.ai.generateSong, { songId });
}

function firstLyric(song: Doc<"songs">): string {
  for (const section of song.sections) {
    for (const bar of section.bars) {
      const text = bar.segments
        .map((s) => s.lyric)
        .join("")
        .trim();
      if (text) return text;
    }
  }
  return "";
}

/* --------------------------------- queries --------------------------------- */

/** Light summaries for the library + sidebar (no full chord charts). */
export const list = query({
  args: {},
  handler: async (ctx) => {
    const user = await getCurrentUser(ctx);
    if (!user) return [];
    const songs = await ctx.db
      .query("songs")
      .withIndex("by_user", (q) => q.eq("userId", user._id))
      .order("desc")
      .take(100);
    return songs.map((s) => ({
      _id: s._id,
      _creationTime: s._creationTime,
      title: s.title,
      topic: s.topic,
      mood: s.mood,
      genre: s.genre,
      key: s.key,
      tempo: s.tempo,
      lengthKey: s.lengthKey,
      status: s.status,
      isFavorite: s.isFavorite,
      barCount: s.sections.reduce((n, sec) => n + sec.bars.length, 0),
      preview: firstLyric(s),
      instrumental: s.instrumental === true,
      leadInstrument: s.leadInstrument,
    }));
  },
});

/** One full song. `songId` is a plain string so a bad URL returns null, not a crash. */
export const get = query({
  args: { songId: v.string() },
  handler: async (ctx, { songId }) => {
    const user = await getCurrentUser(ctx);
    if (!user) return null;
    const id = ctx.db.normalizeId("songs", songId);
    if (!id) return null;
    const song = await ctx.db.get(id);
    if (!song || song.userId !== user._id) return null;
    return song;
  },
});

/* -------------------------------- mutations -------------------------------- */

export const request = mutation({
  args: {
    topic: v.string(),
    mood: v.string(),
    genre: v.string(),
    language: v.string(),
    lengthKey: lengthKeyValidator,
    key: v.optional(v.string()),
    tempo: v.optional(v.number()),
    beatsPerBar: beatsPerBarValidator,
    chordStyle: chordStyleValidator,
    extraInstruments: v.optional(extraInstrumentsValidator),
    /** Free-text style prompt, e.g. "dark industrial like Nine Inch Nails". */
    styleReference: v.optional(v.string()),
    /** An instrumental piece: no lyrics, a lead melody and an improvised solo. */
    instrumental: v.optional(v.boolean()),
    /** Who plays the lead of an instrumental. */
    leadInstrument: v.optional(leadInstrumentValidator),
  },
  handler: async (ctx, args) => {
    const user = await userOrThrow(ctx);

    const topic = args.topic.trim();
    if (topic.length < LIMITS.topicMin)
      throw new ConvexError("Tell me a bit more about the song topic.");
    if (topic.length > LIMITS.topicMax)
      throw new ConvexError(
        `Keep the topic under ${LIMITS.topicMax} characters.`,
      );

    const mood = args.mood.trim().slice(0, LIMITS.moodMax) || "Heartfelt";
    const styleReference =
      args.styleReference
        ?.replace(/\s+/g, " ")
        .trim()
        .slice(0, LIMITS.styleMax) || undefined;
    let genre = args.genre.trim().slice(0, 40) || "Pop";
    if (genre === STYLE_AUTO_GENRE) {
      if (!styleReference)
        throw new ConvexError(
          "Describe the style you want, or pick a genre from the list.",
        );
      genre = CUSTOM_GENRE; // replaced by the style brief's genre tag
    }
    // A style prompt that names a genre or an artist ("like Nine Inch Nails")
    // decides the genre, whatever the list says: that song is Industrial.
    const detected = detectGenreFromStyle(styleReference);
    if (detected) genre = detected;
    const language =
      args.language.trim().slice(0, LIMITS.languageMax) || "English";
    const targetBars = LENGTH_OPTIONS.find(
      (l) => l.key === args.lengthKey,
    )!.bars;

    const key = args.key?.trim() || undefined;
    if (key && !/^[A-G][#b]?m?$/.test(key))
      throw new ConvexError("That key isn't valid.");
    const tempo =
      args.tempo === undefined
        ? undefined
        : Math.min(
            LIMITS.maxTempo,
            Math.max(LIMITS.minTempo, Math.round(args.tempo)),
          );

    const allowed = new Set(EXTRA_INSTRUMENT_KEYS);
    const extraInstruments = (args.extraInstruments ?? [])
      .filter((k): k is ExtraInstrumentKey =>
        allowed.has(k as ExtraInstrumentKey),
      )
      .slice(0, 6);

    const songId = await ctx.db.insert("songs", {
      userId: user._id,
      topic,
      mood,
      genre,
      language,
      lengthKey: args.lengthKey,
      targetBars,
      requestedKey: key,
      requestedTempo: tempo,
      beatsPerBar: args.beatsPerBar,
      chordStyle: args.chordStyle,
      extraInstruments: extraInstruments.length ? extraInstruments : undefined,
      styleReference,
      ...(args.instrumental
        ? {
            instrumental: true,
            leadInstrument: args.leadInstrument ?? ("leadGuitar" as const),
          }
        : {}),
      title: args.instrumental
        ? "Writing your instrumental…"
        : "Writing your song…",
      key: key ?? "C",
      tempo: tempo ?? 90,
      sections: [],
      status: "generating",
      isFavorite: false,
      updatedAt: Date.now(),
    });

    await startGeneration(ctx, user._id, songId);
    return songId;
  },
});

/** Write the song again from the same brief (also used for "Try again" after a failure). */
export const regenerate = mutation({
  args: { songId: v.id("songs") },
  handler: async (ctx, { songId }) => {
    const { user, song } = await ownedSong(ctx, songId);
    const stuck =
      song.status === "generating" &&
      Date.now() - (song.generationStartedAt ?? 0) < 2 * 60 * 1000;
    if (stuck) throw new ConvexError("Still writing — give it a moment.");
    await startGeneration(ctx, user._id, songId);
  },
});

/**
 * Ask the AI for a different melody over the same lyrics and chords
 * (also used for "Try again" after a failed melody).
 */
export const regenerateMelody = mutation({
  args: { songId: v.id("songs") },
  handler: async (ctx, { songId }) => {
    const { user, song } = await ownedSong(ctx, songId);
    if (song.status !== "ready")
      throw new ConvexError("Wait for the song to finish writing.");
    const busy =
      song.melodyStatus === "composing" &&
      Date.now() - (song.melodyStartedAt ?? 0) < 3 * 60 * 1000;
    if (busy) throw new ConvexError("Still composing — give it a moment.");

    await spendGeneration(ctx, user._id, songId);
    const startedAt = Date.now();
    await ctx.db.patch(songId, {
      melodyStatus: "composing",
      melodyError: undefined,
      melodyStartedAt: startedAt,
      // new melody invalidates any previous band plan
      arrangement: undefined,
      arrangementStatus: undefined,
      arrangementError: undefined,
      arrangementStartedAt: undefined,
      updatedAt: startedAt,
    });
    // An instrumental gets a new lead melody AND a new improvisation.
    await ctx.scheduler.runAfter(
      0,
      song.instrumental ? internal.ai.composeLead : internal.ai.composeMelody,
      { songId, startedAt },
    );
  },
});

/**
 * Ask the AI for a different improvised solo over the same chords and the same
 * lead melody (instrumentals only; also "Try again" after a failed solo).
 */
export const regenerateSolo = mutation({
  args: { songId: v.id("songs") },
  handler: async (ctx, { songId }) => {
    const { user, song } = await ownedSong(ctx, songId);
    if (!song.instrumental)
      throw new ConvexError("Only instrumentals have an improvisation.");
    if (song.status !== "ready")
      throw new ConvexError("Wait for the piece to finish writing.");
    if (song.melodyStatus === "composing")
      throw new ConvexError("Wait for the lead melody to finish first.");
    const busy =
      song.soloStatus === "composing" &&
      Date.now() - (song.soloStartedAt ?? 0) < 3 * 60 * 1000;
    if (busy) throw new ConvexError("Still improvising — give it a moment.");

    await spendGeneration(ctx, user._id, songId);
    const startedAt = Date.now();
    await ctx.db.patch(songId, {
      soloStatus: "composing",
      soloError: undefined,
      soloStartedAt: startedAt,
      updatedAt: startedAt,
    });
    await ctx.scheduler.runAfter(0, internal.ai.composeSolo, {
      songId,
      startedAt,
    });
  },
});

/** Save edited / transposed chart content. */
export const updateContent = mutation({
  args: {
    songId: v.id("songs"),
    sections: sectionsValidator,
    key: v.optional(v.string()),
  },
  handler: async (ctx, { songId, sections, key }) => {
    const { song } = await ownedSong(ctx, songId);
    if (song.status === "generating")
      throw new ConvexError("Wait for the song to finish writing.");

    let bars = 0;
    for (const section of sections) {
      if (section.name.length > 40)
        throw new ConvexError("Section name too long.");
      for (const bar of section.bars) {
        bars += 1;
        if (
          bar.segments.length < 1 ||
          bar.segments.length > LIMITS.maxSegmentsPerBar
        ) {
          throw new ConvexError(
            `A bar can have 1 to ${LIMITS.maxSegmentsPerBar} chords.`,
          );
        }
        for (const seg of bar.segments) {
          if (seg.lyric.length > LIMITS.lyricMax)
            throw new ConvexError("A lyric line is too long.");
          if (seg.chord !== undefined && !CHORD_RE.test(seg.chord)) {
            throw new ConvexError(`"${seg.chord}" isn't a chord I recognise.`);
          }
        }
      }
    }
    if (bars === 0 || bars > LIMITS.maxBars)
      throw new ConvexError("Song size is out of range.");
    if (key !== undefined && !/^[A-G][#b]?m?$/.test(key))
      throw new ConvexError("That key isn't valid.");

    await ctx.db.patch(songId, {
      sections,
      ...(key !== undefined ? { key } : {}),
      // chart edits change the grid the band was written against
      arrangement: undefined,
      arrangementStatus: undefined,
      arrangementError: undefined,
      arrangementStartedAt: undefined,
      updatedAt: Date.now(),
    });
  },
});

export const patchMeta = mutation({
  args: {
    songId: v.id("songs"),
    title: v.optional(v.string()),
    isFavorite: v.optional(v.boolean()),
  },
  handler: async (ctx, { songId, title, isFavorite }) => {
    await ownedSong(ctx, songId);
    const patch: Partial<Doc<"songs">> = { updatedAt: Date.now() };
    if (title !== undefined) {
      const t = title.trim().slice(0, LIMITS.titleMax);
      if (!t) throw new ConvexError("A song needs a title.");
      patch.title = t;
    }
    if (isFavorite !== undefined) patch.isFavorite = isFavorite;
    await ctx.db.patch(songId, patch);
  },
});

export const remove = mutation({
  args: { songId: v.id("songs") },
  handler: async (ctx, { songId }) => {
    await ownedSong(ctx, songId);
    await ctx.db.delete(songId);
  },
});

/* ------------------------- internal (used by ai.ts) ------------------------- */

export const getForGeneration = internalQuery({
  args: { songId: v.id("songs") },
  handler: async (ctx, { songId }) => await ctx.db.get(songId),
});

/** Stores the style brief before the song is written. */
export const saveStyleBrief = internalMutation({
  args: {
    songId: v.id("songs"),
    brief: v.string(),
    genre: v.optional(v.string()),
  },
  handler: async (ctx, { songId, brief, genre }) => {
    const song = await ctx.db.get(songId);
    if (!song) return;
    await ctx.db.patch(songId, {
      styleBrief: brief,
      // only a "Custom" song takes its genre from the brief
      ...(genre && song.genre === CUSTOM_GENRE
        ? { genre: canonicalGenre(genre) ?? genre }
        : {}),
    });
  },
});

export const saveGenerated = internalMutation({
  args: {
    songId: v.id("songs"),
    title: v.string(),
    key: v.string(),
    tempo: v.number(),
    sections: sectionsValidator,
  },
  handler: async (ctx, { songId, ...fields }) => {
    const song = await ctx.db.get(songId);
    if (!song) return; // deleted while generating
    const startedAt = Date.now();
    await ctx.db.patch(songId, {
      ...fields,
      status: "ready",
      error: undefined,
      // the lyrics are done; the AI now composes the tune over them
      melody: undefined,
      melodyStatus: "composing",
      melodyError: undefined,
      melodyStartedAt: startedAt,
      arrangement: undefined,
      arrangementStatus: undefined,
      arrangementError: undefined,
      arrangementStartedAt: undefined,
      // an instrumental's improvisation is composed together with its melody
      solo: undefined,
      soloStatus: undefined,
      soloError: undefined,
      soloStartedAt: undefined,
      updatedAt: startedAt,
    });
    // vocal songs get a sung melody, instrumentals a lead melody + solo
    await ctx.scheduler.runAfter(
      0,
      song.instrumental ? internal.ai.composeLead : internal.ai.composeMelody,
      { songId, startedAt },
    );
  },
});

export const saveMelody = internalMutation({
  args: {
    songId: v.id("songs"),
    startedAt: v.number(),
    melody: melodyValidator,
    /** Instrumentals: the improvised solo, one list of notes per bar. */
    solo: v.optional(melodyValidator),
    /** Instrumentals: set when the AI could not improvise (the app plays its own solo). */
    soloError: v.optional(v.string()),
  },
  handler: async (ctx, { songId, startedAt, melody, solo, soloError }) => {
    const song = await ctx.db.get(songId);
    // deleted, rewritten, or a newer melody was asked for: drop this result
    if (!song || song.melodyStartedAt !== startedAt) return;
    const arrStarted = Date.now();
    await ctx.db.patch(songId, {
      melody,
      melodyStatus: "ready",
      melodyError: undefined,
      ...(solo
        ? {
            solo,
            soloStatus: soloError ? ("failed" as const) : ("ready" as const),
            soloError: soloError?.slice(0, 300),
            soloStartedAt: undefined,
          }
        : {}),
      // kick off the band arranger as soon as the tune is in
      arrangement: undefined,
      arrangementStatus: "arranging",
      arrangementError: undefined,
      arrangementStartedAt: arrStarted,
      updatedAt: arrStarted,
    });
    await ctx.scheduler.runAfter(0, internal.ai.composeArrangement, {
      songId,
      startedAt: arrStarted,
    });
  },
});

export const markMelodyFailed = internalMutation({
  args: { songId: v.id("songs"), startedAt: v.number(), error: v.string() },
  handler: async (ctx, { songId, startedAt, error }) => {
    const song = await ctx.db.get(songId);
    if (!song || song.melodyStartedAt !== startedAt) return;
    // Melody failed: still try a band plan so the song is playable with rules + any hooks.
    const arrStarted = Date.now();
    await ctx.db.patch(songId, {
      melodyStatus: "failed",
      melodyError: error.slice(0, 300),
      arrangementStatus: "arranging",
      arrangementError: undefined,
      arrangementStartedAt: arrStarted,
      updatedAt: arrStarted,
    });
    await ctx.scheduler.runAfter(0, internal.ai.composeArrangement, {
      songId,
      startedAt: arrStarted,
    });
  },
});

export const saveArrangement = internalMutation({
  args: {
    songId: v.id("songs"),
    startedAt: v.number(),
    arrangement: arrangementValidator,
  },
  handler: async (ctx, { songId, startedAt, arrangement }) => {
    const song = await ctx.db.get(songId);
    if (!song || song.arrangementStartedAt !== startedAt) return;
    await ctx.db.patch(songId, {
      arrangement,
      arrangementStatus: "ready",
      arrangementError: undefined,
      updatedAt: Date.now(),
    });
  },
});

export const saveSolo = internalMutation({
  args: {
    songId: v.id("songs"),
    startedAt: v.number(),
    solo: melodyValidator,
  },
  handler: async (ctx, { songId, startedAt, solo }) => {
    const song = await ctx.db.get(songId);
    // deleted, rewritten, or a newer solo was asked for: drop this result
    if (!song || song.soloStartedAt !== startedAt) return;
    await ctx.db.patch(songId, {
      solo,
      soloStatus: "ready",
      soloError: undefined,
      updatedAt: Date.now(),
    });
  },
});

export const markSoloFailed = internalMutation({
  args: { songId: v.id("songs"), startedAt: v.number(), error: v.string() },
  handler: async (ctx, { songId, startedAt, error }) => {
    const song = await ctx.db.get(songId);
    if (!song || song.soloStartedAt !== startedAt) return;
    await ctx.db.patch(songId, {
      soloStatus: "failed",
      soloError: error.slice(0, 300),
      updatedAt: Date.now(),
    });
  },
});

export const markArrangementFailed = internalMutation({
  args: { songId: v.id("songs"), startedAt: v.number(), error: v.string() },
  handler: async (ctx, { songId, startedAt, error }) => {
    const song = await ctx.db.get(songId);
    if (!song || song.arrangementStartedAt !== startedAt) return;
    await ctx.db.patch(songId, {
      arrangementStatus: "failed",
      arrangementError: error.slice(0, 300),
      updatedAt: Date.now(),
    });
  },
});

export const markFailed = internalMutation({
  args: { songId: v.id("songs"), error: v.string() },
  handler: async (ctx, { songId, error }) => {
    const song = await ctx.db.get(songId);
    if (!song) return;
    await ctx.db.patch(songId, {
      status: "failed",
      error: error.slice(0, 300),
      updatedAt: Date.now(),
    });
  },
});
