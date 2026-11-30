// convex/lib/songOptions.ts
// Plain constants shared by the Convex functions AND the React UI.
// (No Convex imports in here, so it is safe to import from client code.)

export const LENGTH_OPTIONS = [
  { key: "short", label: "Short", bars: 16, blurb: "Verse + chorus" },
  {
    key: "standard",
    label: "Standard",
    bars: 32,
    blurb: "2 verses, 2 choruses",
  },
  {
    key: "full",
    label: "Full song",
    bars: 64,
    blurb: "Intro to outro, with a bridge",
  },
] as const;

export type LengthKey = (typeof LENGTH_OPTIONS)[number]["key"];

export const MOOD_SUGGESTIONS = [
  "Hopeful",
  "Melancholy",
  "Nostalgic",
  "Romantic",
  "Angry",
  "Playful",
  "Dreamy",
  "Defiant",
  "Peaceful",
  "Bittersweet",
] as const;

export const GENRES = [
  "Pop",
  "Rock",
  "Folk / Acoustic",
  "Country",
  "Blues",
  "Soul / R&B",
  "Reggae",
  "Indie",
  "Power ballad",
  "Gospel",
  "Jazz",
  "Punk",
  "Lo-fi",
] as const;

/**
 * The genres of the "Heavy & electronic" create page. Each one has its own drum
 * kit (Drum Abuse sample pack), its own bass / pad / guitar samples and its own
 * groove in the player (lib/genreSound.ts).
 */
export const HEAVY_GENRES = [
  "Industrial",
  "Metal",
  "Trance",
  "Dubstep",
] as const;

export type HeavyGenre = (typeof HEAVY_GENRES)[number];

export const HEAVY_MOODS = [
  "Dark",
  "Angry",
  "Cold",
  "Haunting",
  "Defiant",
  "Hypnotic",
  "Euphoric",
  "Aggressive",
  "Desperate",
  "Hopeful",
] as const;

/** Clickable style ideas on the heavy page, per genre. */
export const HEAVY_STYLE_EXAMPLES: Record<HeavyGenre, readonly string[]> = {
  Industrial: [
    "Like Nine Inch Nails – Closer",
    "Cold, mechanical and menacing like Ministry",
    "Dark ambient industrial, whispered vocals, distorted chorus",
  ],
  Metal: [
    "Heavy thrash metal like Metallica",
    "Brooding doom metal, slow and crushing",
    "Modern groove metal like Pantera",
  ],
  Trance: [
    "Uplifting trance like Armin van Buuren",
    "Hypnotic, driving psytrance",
    "Emotional trance with a huge breakdown",
  ],
  Dubstep: [
    "Dark, heavy dubstep like Skrillex",
    "Brooding half-time dubstep with a huge drop",
    "Melodic dubstep, emotional vocals",
  ],
};

/**
 * Pick this in the genre list to let the free-text style prompt decide.
 * The song is stored with CUSTOM_GENRE until the style brief names a real
 * genre (the arrangement / melody engines key off the genre text).
 */
export const STYLE_AUTO_GENRE = "Match my style prompt";
export const CUSTOM_GENRE = "Custom";

/**
 * Words / artists in a free-text style prompt that pin the song to one of the
 * HEAVY_GENRES above. "Like Nine Inch Nails" or "NIN - Closer" must give an
 * Industrial song (industrial drums, a dark industrial bed, ...), whatever is
 * picked in the genre list. The first rule that matches wins, so the more
 * specific genres come first ("industrial metal" is Industrial, not Metal).
 */
const STYLE_GENRE_RULES: ReadonlyArray<{
  genre: HeavyGenre;
  re: RegExp;
}> = [
  {
    genre: "Industrial",
    re: /\b(industrial|ebm|aggrotech|nine\s*inch\s*nails|nin|trent\s*reznor|ministry|rammstein|skinny\s*puppy|front\s*242|nitzer\s*ebb|kmfdm|godflesh|marilyn\s*manson|throbbing\s*gristle|einst[uü]rzende\s*neubauten|fear\s*factory|youth\s*code|the\s*downward\s*spiral|pretty\s*hate\s*machine|the\s*fragile)\b/i,
  },
  {
    genre: "Dubstep",
    re: /\b(dubstep|brostep|riddim|drumstep|skrillex|excision|skream|benga|burial|virtual\s*riot|rusko|zomboy|bassnectar|wobble\s*bass)\b/i,
  },
  {
    genre: "Trance",
    re: /\b(trance|psytrance|uplifting\s*trance|armin\s*van\s*buuren|ti[eë]sto|paul\s*van\s*dyk|above\s*(and|&)\s*beyond|ferry\s*corsten|gareth\s*emery|oceanlab|dash\s*berlin|aly\s*(and|&)\s*fila|astral\s*projection)\b/i,
  },
  {
    genre: "Metal",
    re: /\b(metal|metallica|megadeth|slayer|pantera|sepultura|iron\s*maiden|judas\s*priest|black\s*sabbath|slipknot|gojira|mastodon|meshuggah|lamb\s*of\s*god|machine\s*head|anthrax|mot[oö]rhead|thrash|djent|metalcore|deathcore|nu-?metal|system\s*of\s*a\s*down)\b/i,
  },
];

/**
 * The genre a style prompt asks for, or undefined when it does not clearly name
 * one (the song then keeps the genre picked in the list).
 */
export function detectGenreFromStyle(
  text: string | undefined | null,
): string | undefined {
  const t = (text ?? "").replace(/\s+/g, " ").trim();
  if (!t) return undefined;
  for (const { genre, re } of STYLE_GENRE_RULES) {
    if (re.test(t)) return genre;
  }
  return undefined;
}

/**
 * Turns the model's own genre tag for a style brief ("industrial rock",
 * "dark electro-industrial", "melodic trance") into one of the HEAVY_GENRES, so the
 * song gets the matching drums and sounds. Unknown tags are kept as they are.
 */
export function canonicalGenre(
  tag: string | undefined | null,
): string | undefined {
  const t = (tag ?? "").trim();
  if (!t) return undefined;
  const exact = HEAVY_GENRES.find((g) => g.toLowerCase() === t.toLowerCase());
  if (exact) return exact;
  return detectGenreFromStyle(t) ?? t;
}

/** Typical tempo and feel of the heavier / electronic genres, for the songwriter prompt. */
export function genreNotes(genre: string): string | undefined {
  const g = genre.toLowerCase();
  if (/industrial/.test(g))
    return "Industrial: 85-130 BPM, 4/4, minor keys with a flat 2nd or a tritone for menace, repetitive pulsing bass and riffs, sparse cold verses against a harsh, distorted chorus, spoken-sung or whispered vocals with sudden screams, mechanical drums.";
  if (/metal/.test(g))
    return "Metal: 120-190 BPM, 4/4, minor or phrygian/aeolian riffs built on power chords and chugging eighths or sixteenths, double-kick drums, aggressive shouted or soaring vocals, a heavy breakdown or a solo section.";
  if (/trance/.test(g))
    return "Trance: 128-140 BPM, 4/4, minor keys with long arching chord loops (i - VI - III - VII), a long build-up with a breakdown and a euphoric drop, four-on-the-floor kick with off-beat open hats, soaring uplifting melody.";
  if (/dubstep/.test(g))
    return "Dubstep: 138-142 BPM felt in half-time (the snare lands on beat 3), dark minor keys, very sparse chords, huge sub bass, a tense build-up and a heavy drop, short eerie vocal phrases.";
  return undefined;
}

/** Clickable ideas under the style prompt box. */
export const STYLE_EXAMPLES = [
  "Epic, operatic rock like Queen",
  "Dark industrial like Nine Inch Nails – Closer",

  "Mystical, hypnotic and ethereal",
  "Dreamy shoegaze like My Bloody Valentine",
  "Stripped-back folk storytelling like Nick Drake",
] as const;

export const KEY_OPTIONS = [
  "C",
  "G",
  "D",
  "A",
  "E",
  "B",
  "F#",
  "F",
  "Bb",
  "Eb",
  "Ab",
  "Db",
  "Am",
  "Em",
  "Bm",
  "F#m",
  "C#m",
  "Dm",
  "Gm",
  "Cm",
  "Fm",
  "Bbm",
] as const;

/**
 * `beats` is the number of pulses per bar (what is stored on the song).
 * 6 means 6/8: six eighth-note pulses felt as two groups of three.
 * For 6/8 the tempo (BPM) counts the dotted-quarter, so two beats per bar.
 */
export const TIME_SIGNATURES = [
  { beats: 4, label: "4/4" },
  { beats: 3, label: "3/4" },
  { beats: 6, label: "6/8" },
] as const;

export type BeatsPerBar = (typeof TIME_SIGNATURES)[number]["beats"];

export function timeSignatureLabel(beatsPerBar: number): string {
  return (
    TIME_SIGNATURES.find((t) => t.beats === beatsPerBar)?.label ??
    `${beatsPerBar}/4`
  );
}

export const LIMITS = {
  topicMin: 3,
  topicMax: 600,
  moodMax: 60,
  languageMax: 40,
  styleMax: 300,
  titleMax: 80,
  maxBars: 128,
  maxSegmentsPerBar: 6,
  lyricMax: 120,
  minTempo: 40,
  maxTempo: 220,
  dailyGenerations: 30,
} as const;

/** C, Am, F#m7, Gsus4, Dmaj7, D/F#, Bb7b9 … */
export const CHORD_RE = /^[A-G][#b]?[A-Za-z0-9#b+()°ø\-]{0,10}(\/[A-G][#b]?)?$/;

/**
 * Optional extra instruments the user can request when generating a song.
 * Core layers (piano/chords, bass, strings, drums) are always available.
 * These are synthesised in the browser as separate, toggleable voices.
 */
export const EXTRA_INSTRUMENTS = [
  {
    key: "violin",
    label: "Violin",
    description: "Warm bowed solo violin with vibrato",
  },
  {
    key: "electricGuitar",
    label: "Acoustic Guitar",
    description: "Strummed acoustic guitar with a touch of reverb",
  },
  {
    key: "fluteLead",
    label: "Flute",
    description: "Breathy flute for melody / countermelody",
  },
  {
    key: "shaker",
    label: "Shaker",
    description: "Soft rhythmic shaker / egg shaker",
  },
  {
    key: "tambourine",
    label: "Tambourine",
    description: "Bright tambourine on off-beats",
  },
  {
    key: "percussion",
    label: "Hand Percussion",
    description: "Light conga / bongo fills",
  },
] as const;

export type ExtraInstrumentKey = (typeof EXTRA_INSTRUMENTS)[number]["key"];

export const EXTRA_INSTRUMENT_KEYS = EXTRA_INSTRUMENTS.map(
  (i) => i.key,
) as ExtraInstrumentKey[];

/* ------------------------------- instrumental ------------------------------ */

/**
 * The lead voice of an instrumental piece. It plays the written melody (the
 * "head") and takes the improvised solo. The sound is picked in the player:
 * lead guitar uses a clean, overdriven or distorted guitar to suit the genre.
 */
export const LEAD_INSTRUMENTS = [
  {
    key: "leadGuitar",
    label: "Lead guitar",
    description:
      "Singing electric guitar: long sustained notes, pentatonic licks and fast runs",
  },
  {
    key: "sax",
    label: "Saxophone",
    description:
      "Warm, breathy sax: smooth lines, held notes and the odd quick run",
  },
] as const;

export type LeadInstrumentKey = (typeof LEAD_INSTRUMENTS)[number]["key"];

export const LEAD_INSTRUMENT_KEYS = LEAD_INSTRUMENTS.map(
  (i) => i.key,
) as LeadInstrumentKey[];

export function leadInstrumentLabel(key: string | undefined): string {
  return LEAD_INSTRUMENTS.find((i) => i.key === key)?.label ?? "Lead";
}

/** Genres of the instrumental page. Each one also exists in the band engines. */
export const INSTRUMENTAL_GENRES = [
  "Rock",
  "Blues",
  "Jazz",
  "Smooth jazz",
  "Funk",
  "Soul / R&B",
  "Pop",
  "Power ballad",
  "Hard rock",
  "Metal",
  "Latin",
  "Reggae",
  "Country",
  "Lo-fi",
] as const;

export type InstrumentalGenre = (typeof INSTRUMENTAL_GENRES)[number];

export const INSTRUMENTAL_MOODS = [
  "Soulful",
  "Dreamy",
  "Triumphant",
  "Melancholy",
  "Smoky",
  "Energetic",
  "Romantic",
  "Brooding",
  "Playful",
  "Epic",
] as const;

/** Tempo that suits each instrumental genre (the form's slider starts here). */
export const INSTRUMENTAL_DEFAULT_TEMPO: Record<InstrumentalGenre, number> = {
  Rock: 112,
  Blues: 78,
  Jazz: 120,
  "Smooth jazz": 92,
  Funk: 104,
  "Soul / R&B": 84,
  Pop: 106,
  "Power ballad": 68,
  "Hard rock": 128,
  Metal: 148,
  Latin: 110,
  Reggae: 76,
  Country: 100,
  "Lo-fi": 80,
};

/** Clickable style ideas under the style prompt box, per lead instrument. */
export const INSTRUMENTAL_STYLE_EXAMPLES: Record<
  LeadInstrumentKey,
  readonly string[]
> = {
  leadGuitar: [
    "Soaring, emotional guitar ballad like Gary Moore",
    "Slow minor blues with a crying guitar",
    "Dreamy, spacious, cinematic lead like David Gilmour",
    "Fast, melodic hard rock lead like Joe Satriani",
  ],
  sax: [
    "Smoky late-night smooth jazz sax",
    "Warm, romantic sax ballad",
    "Funky sax groove with a punchy head",
    "Cool, laid-back bossa nova sax",
  ],
};

/** Section names that hold the improvised solo (the rest is the written head). */
export const SOLO_SECTION_RE = /solo|improv/i;

export function isSoloSection(name: string): boolean {
  return SOLO_SECTION_RE.test(name);
}

/** Feel, tempo and soloing habits of the instrumental genres, for the prompts. */
export function instrumentalGenreNotes(genre: string): string | undefined {
  const g = genre.toLowerCase();
  if (/smooth/.test(g))
    return "Smooth jazz: 80-105 BPM, 4/4, warm 7th, 9th and sus chords moving in 2-bar loops (i7 - iv7 - bVII - bIII works), a lyrical, singing head and relaxed, melodic solos that stay close to the chord tones.";
  if (/jazz/.test(g))
    return "Jazz: 100-160 BPM, swung feel, ii - V - I movement with 7th and 9th chords, a memorable head, solos that outline the changes with chord tones, chromatic approach notes and rhythmic variety.";
  if (/blues/.test(g))
    return "Blues: 65-95 BPM, a minor key is best (i - iv - V or a 12-bar shape), call and response between short phrases, solos built on the minor pentatonic with long held notes and lots of space.";
  if (/funk/.test(g))
    return "Funk: 95-115 BPM, 4/4, one- or two-chord vamps built on 7th and 9th chords, a short, punchy, syncopated head, solos that mix rhythmic stabs with quick sixteenth-note runs.";
  if (/soul|r&b/.test(g))
    return "Soul / R&B: 70-95 BPM, rich 7th chords, a smooth, vocal-like head with long notes and room to breathe, expressive solos that build.";
  if (/ballad/.test(g))
    return "Power ballad: 60-76 BPM, 4/4 or 6/8, big open chords (I - V - vi - IV or minor equivalents), a grand, singing head that climbs to a held high note, an emotional solo that builds to a peak.";
  if (/hard\s*rock/.test(g))
    return "Hard rock: 110-140 BPM, 4/4, minor keys, riff-based chords (i - bVII - bVI - bVII), a bold, repeated head and a fiery pentatonic solo with fast runs.";
  if (/metal/.test(g))
    return "Metal: 130-170 BPM, 4/4, minor or phrygian, power-chord progressions, an aggressive, repeated head and a fast, shredding solo (sixteenth-note runs, wide intervals) that ends on a long held note.";
  if (/rock/.test(g))
    return "Rock: 100-130 BPM, 4/4, simple strong chords (I - bVII - IV or i - bVI - bVII), a catchy, direct head and a solo that builds from sparse to busy.";
  if (/latin/.test(g))
    return "Latin: 95-125 BPM, syncopated rhythms, minor chords with 7ths (i7 - iv7 - V7), a rhythmic, dance-like head and a lively, flowing solo.";
  if (/reggae/.test(g))
    return "Reggae: 70-85 BPM, 4/4, laid-back, simple two- or three-chord loops, a short, spacious head with off-beat accents and a relaxed solo with lots of air.";
  if (/country/.test(g))
    return "Country: 90-120 BPM, 4/4, major keys, I - IV - V - I, a sing-along head and a bright, twangy solo built on the major pentatonic with double stops and quick runs.";
  if (/lo-?fi/.test(g))
    return "Lo-fi: 70-90 BPM, mellow 7th and 9th chords in slow loops, a sparse, nostalgic head and a relaxed, hazy solo.";
  if (/pop/.test(g))
    return "Pop: 95-120 BPM, 4/4, I - V - vi - IV style loops, a hooky, repeatable head and a melodic solo that mostly sings the chord tones.";
  return undefined;
}

/**
 * The layout of an instrumental piece. The solo sections hold the
 * improvisation; everything else is the written head.
 */
export const INSTRUMENTAL_LAYOUTS: Record<LengthKey, string> = {
  short: "Head (8 bars) + Solo (8 bars)",
  standard: "Intro (4), Head (8), Solo 1 (8), Head (8), Outro (4)",
  full: "Intro (4), Head A (8), Head B (8), Solo 1 (8), Bridge (8), Solo 2 (8), Solo 3 (8), Final Head (8), Outro (4)",
};
