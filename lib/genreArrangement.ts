// lib/genreArrangement.ts
// Pure genre vocabulary shared by the arrangement planner, the drummer, the
// piano, the ambient bed and the sample bank.
//
// Two levels:
//   - ArrangementFamily: the seven broad families the guitar / flute / violin
//     planner (lib/arrangement.ts) knows about.
//   - GenreStyle: four heavier / electronic genres (industrial, metal, trance,
//     dubstep) that go further than a family: they get their OWN drum kit from
//     the sample pack, their own bass / pad / guitar samples, their own groove,
//     their own piano comping and their own ambient bed (see lib/genreSound.ts).
//     Each style still maps onto an ArrangementFamily for the guitar planner.

export type ArrangementFamily =
  | "latin"
  | "acoustic"
  | "rock"
  | "jazz"
  | "ambient"
  | "dance"
  | "pop";

export type GenreStyle = "industrial" | "metal" | "trance" | "dubstep";

/**
 * The heavy / electronic style a genre text asks for, or null for everything
 * else. Order matters: "industrial metal" is industrial, and "dubstep" must be
 * tested before anything that looks for "dub" (reggae).
 */
export function getGenreStyle(genre?: string): GenreStyle | null {
  const g = (genre ?? "").toLowerCase();
  if (!g) return null;
  if (
    /industrial|\bebm\b|aggrotech|nine\s*inch|\bnin\b|rammstein|ministry|skinny\s*puppy/.test(
      g,
    )
  )
    return "industrial";
  if (/dubstep|brostep|riddim|drumstep/.test(g)) return "dubstep";
  if (/trance|psytrance|\bgoa\b/.test(g)) return "trance";
  if (/metal|thrash|djent|metalcore|deathcore/.test(g)) return "metal";
  return null;
}

/** The family each style borrows its guitar / flute / violin plan from. */
const STYLE_FAMILY: Record<GenreStyle, ArrangementFamily> = {
  industrial: "rock",
  metal: "rock",
  trance: "dance",
  dubstep: "dance",
};

/**
 * Genre families used by the player. Kept as a small pure helper so the
 * arrangement vocabulary is documented and reusable.
 */
export function getArrangementFamily(genre: string): ArrangementFamily {
  const style = getGenreStyle(genre);
  if (style) return STYLE_FAMILY[style];
  if (/latin|salsa|regga|bossa/i.test(genre)) return "latin";
  if (/country|bluegrass|folk/i.test(genre)) return "acoustic";
  if (/rock|punk|alternative/i.test(genre)) return "rock";
  if (/jazz|swing|blues/i.test(genre)) return "jazz";
  if (/ambient|cinematic|classical|soundtrack/i.test(genre)) return "ambient";
  if (/dance|edm|electro|house|techno/i.test(genre)) return "dance";
  return "pop";
}
