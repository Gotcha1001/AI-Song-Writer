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
