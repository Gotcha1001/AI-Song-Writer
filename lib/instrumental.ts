// lib/instrumental.ts
// Everything the browser needs to play an INSTRUMENTAL piece (the page that
// writes a chord chart plus a lead guitar / sax melody and an improvised solo).
//
// The two tracks are composed by the AI (convex/ai.ts -> composeLead) and stored
// on the song as scale degrees, one list of notes per bar:
//
//   head  the written lead melody. Stored in `song.melody`, played over the
//         head sections (Intro, Head, Bridge, Outro ...)
//   solo  the improvisation. Stored in `song.solo`, played over the Solo sections
//
// buildLeadTracks() turns the stored notes into the same `Melody` objects the
// sheet music, the MIDI export and the player already understand. Every bar is
// checked against the current chords; a bar that is missing or no longer fits
// (the AI got it wrong, the chord was edited) gets a built-in tune / solo from
// the rules below, so there is always something to play.
import {
  LEAD_MAX_DEG,
  LEAD_MIN_DEG,
  buildLeadSpecs,
  repairLeadBar,
  type LeadBarSpec,
  type LeadMode,
} from "@/convex/lib/instrumentalPrompt";
import {
  NOTE_LENGTHS,
  chordPcs,
  parseKeyLite,
  unitsPerBar,
  type StoredBar,
} from "@/convex/lib/melodyPrompt";
import type { LeadInstrumentKey } from "@/convex/lib/songOptions";
import {
  degreeToMidi,
  parseKeySpec,
  type Melody,
  type MelodyBar,
  type MelodyNote,
} from "@/lib/melody";
import type { SampleKind } from "@/lib/sampleBank";
import type { SongSection } from "@/lib/songTypes";

/* ------------------------------- the instrument ----------------------------- */

/** Which sample plays the lead: the lead instrument + the genre decide. */
export function leadVoiceFor(
  lead: LeadInstrumentKey,
  genre: string | undefined,
): SampleKind {
  if (lead === "sax") return "sax";
  const g = (genre ?? "").toLowerCase();
  if (/metal|industrial|thrash/.test(g)) return "gtrDist"; // distortion guitar
  if (/ballad|rock|blues|punk/.test(g)) return "leadGuitar"; // overdriven guitar
  if (/jazz|smooth|soul|r&b|funk|lo-?fi|latin|reggae|country|pop/.test(g))
    return "electric"; // clean electric guitar
  return "leadGuitar";
}

/** Comfortable sounding range (MIDI notes) of each lead instrument. */
export const LEAD_RANGE: Record<LeadInstrumentKey, { lo: number; hi: number }> =
  {
    leadGuitar: { lo: 52, hi: 88 }, // E3 - E6
    sax: { lo: 50, hi: 80 }, // alto sax: D3 - G#5
  };

/**
 * Shifts that move a whole track (not single notes, which would break the
 * tune) up or down an octave when it sits outside the instrument's range.
 * Returns the semitones to add (0, 12 or -12).
 */
export function octaveShiftFor(
  tracks: (Melody | null | undefined)[],
  lead: LeadInstrumentKey,
): number {
  const { lo, hi } = LEAD_RANGE[lead];
  let min = Infinity;
  let max = -Infinity;
  for (const m of tracks) {
    if (!m) continue;
    for (const bar of m.bars)
      for (const n of bar.notes) {
        if (n.deg === null) continue;
        const midi = degreeToMidi(m.key, n.deg);
        if (midi < min) min = midi;
        if (midi > max) max = midi;
      }
  }
  if (!Number.isFinite(min)) return 0;
  if (max > hi && min - 12 >= lo - 4) return -12;
  if (min < lo && max + 12 <= hi + 4) return 12;
  return 0;
}

/* --------------------------------- helpers --------------------------------- */

const mod7 = (n: number) => ((n % 7) + 7) % 7;

function hash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A stored bar is usable when its lengths are valid and add up to one bar. */
function validStored(
  bar: StoredBar | undefined,
  U: number,
  needsNotes: boolean,
): StoredBar | null {
  if (!bar || bar.length === 0) return null;
  let total = 0;
  let pitched = 0;
  for (const n of bar) {
    if (!NOTE_LENGTHS.includes(n.d)) return null;
    if (n.deg !== undefined) {
      if (!Number.isFinite(n.deg)) return null;
      pitched++;
    }
    total += n.d;
  }
  if (total !== U) return null;
  if (needsNotes && pitched === 0) return null;
  return bar;
}

function toNotes(bar: StoredBar): MelodyNote[] {
  const notes: MelodyNote[] = [];
  let u = 0;
  for (const n of bar) {
    notes.push({
      u,
      d: n.d,
      deg: n.deg === undefined ? null : n.deg,
      text: "",
      joinNext: false,
    });
    u += n.d;
  }
  return notes;
}

/* ------------------------------ fallback writer ----------------------------- */
// Negative numbers are rests. All rows add up to one bar (16 or 12 sixteenths).

const HEAD_RHYTHMS: Record<number, number[][]> = {
  16: [
    [4, 2, 2, 8],
    [-2, 2, 4, 8],
    [6, 2, 4, -4],
    [8, 4, 4],
    [4, 4, 8],
    [2, 2, 4, 2, 2, 4],
    [4, 2, 2, 4, 4],
    [12, -4],
  ],
  12: [
    [4, 4, 4],
    [2, 2, 4, 4],
    [8, 4],
    [4, 2, 2, 4],
    [-2, 2, 4, 4],
    [8, -4],
  ],
};
// 6/8: two groups of three eighths (6 + 6)
const HEAD_RHYTHMS_68: number[][] = [
  [6, 2, 2, 2],
  [6, 6],
  [2, 2, 2, 6],
  [4, 2, 6],
  [-2, 2, 2, 6],
  [6, 4, -2],
];
const HEAD_CADENCE: Record<number, number[][]> = {
  16: [
    [4, 2, 2, 6, -2],
    [2, 2, 4, 8],
    [4, 4, 8],
    [2, 2, 2, 2, 6, -2],
  ],
  12: [
    [4, 2, 2, 4],
    [4, 4, 4],
    [2, 2, 2, 2, 4],
  ],
};
const HEAD_CADENCE_68: number[][] = [
  [6, 2, 2, 2],
  [6, 6],
  [2, 2, 2, 6],
];

const SOLO_RHYTHMS: Record<number, number[][][]> = {
  // [low energy, medium, high]
  16: [
    [
      [8, 4, 4],
      [4, 4, 8],
      [6, 2, 8],
      [-4, 4, 8],
      [4, 2, 2, 8],
      [8, -8],
    ],
    [
      [4, 2, 2, 4, 4],
      [2, 2, 4, 2, 2, 4],
      [-2, 2, 2, 2, 2, 2, 4],
      [6, 2, 4, 4],
      [4, 4, 2, 2, 4],
    ],
    [
      [2, 2, 2, 2, 2, 2, 2, 2],
      [1, 1, 1, 1, 2, 2, 4, 4],
      [2, 1, 1, 2, 2, 4, 4],
      [1, 1, 1, 1, 1, 1, 1, 1, 8],
      [2, 2, 2, 2, 2, 2, 4],
    ],
  ],
  12: [
    [
      [8, 4],
      [4, 8],
      [6, 6],
      [-4, 4, 4],
      [8, -4],
    ],
    [
      [4, 2, 2, 4],
      [2, 2, 4, 4],
      [6, 2, 2, 2],
      [4, 4, 2, 2],
    ],
    [
      [2, 2, 2, 2, 2, 2],
      [1, 1, 1, 1, 2, 2, 4],
      [2, 1, 1, 2, 2, 4],
      [1, 1, 1, 1, 1, 1, 6],
    ],
  ],
};
const SOLO_END: Record<number, number[][]> = {
  16: [[2, 2, 4, 8], [4, 4, 8], [16]],
  12: [[4, 8], [12], [4, 2, 2, 4]],
};

function pick<T>(list: T[], r: () => number): T {
  return list[Math.floor(r() * list.length) % list.length];
}

interface FallbackCtx {
  mode: LeadMode;
  spec: LeadBarSpec;
  key: string;
  beatsPerBar: number;
  seed: string;
  /** Last pitched degree before this bar (null at a section start). */
  prev: number | null;
  /** Which solo this is (0-based) and how many there are. */
  soloIndex: number;
  soloCount: number;
  /** True for the very last bar of the piece. */
  lastBarOfPiece: boolean;
}

/** The built-in head / solo for one bar, when the AI's bar is missing. */
function fallbackBar(c: FallbackCtx): StoredBar {
  const { spec, mode } = c;
  const U = unitsPerBar(c.beatsPerBar);
  const k = parseKeyLite(c.key);
  const compound68 = c.beatsPerBar === 6;
  const beatU = compound68 ? 6 : 4;
  const tuneId = spec.section.toLowerCase().replace(/[^a-z]+/g, "");
  const bi = spec.barInSection - 1;
  const phraseNo = Math.floor(bi / 4);
  const pos = bi % 4;
  const sectionEnd = spec.barInSection === spec.barsInSection;
  const intro = /intro|outro/i.test(spec.section);
  const rand = rng(hash(`${c.seed}|${mode}|${tuneId}|${bi}`));

  /* ---- rhythm ---- */
  let tpl: number[];
  if (mode === "head") {
    const tuneRand = rng(
      hash(`${c.seed}|head|${tuneId}|p${phraseNo}|${pos % 2}`),
    );
    const cadence = pos === 3 || sectionEnd;
    const table = compound68
      ? cadence
        ? HEAD_CADENCE_68
        : HEAD_RHYTHMS_68
      : cadence
        ? HEAD_CADENCE[U]
        : HEAD_RHYTHMS[U];
    tpl = pick(table, tuneRand);
    // intros and outros are sparse: the first bars rest
    if (intro && bi < 2 && /intro/i.test(spec.section) && !c.lastBarOfPiece)
      tpl = [-U];
  } else {
    const level =
      c.soloCount <= 1
        ? 1
        : c.soloIndex === 0
          ? 0
          : c.soloIndex === c.soloCount - 1
            ? 2
            : 1;
    // later bars of a solo get busier
    const progress = spec.barsInSection > 1 ? bi / (spec.barsInSection - 1) : 1;
    const lvl = Math.min(
      2,
      Math.max(0, level + (progress > 0.55 ? 1 : 0) - (progress < 0.2 ? 1 : 0)),
    );
    tpl = sectionEnd
      ? pick(SOLO_END[U], rand)
      : pick(SOLO_RHYTHMS[U][lvl], rand);
  }

  /* ---- pitches ---- */
  const chordAt = (u: number): string | null => {
    let ch: string | null = null;
    for (const x of spec.chords) if (x.u <= u) ch = x.chord;
    return ch ?? spec.chords[0]?.chord ?? null;
  };
  const lo = mode === "head" ? -1 : -2;
  const hi = mode === "head" ? 9 : LEAD_MAX_DEG;
  const allDegs: number[] = [];
  for (let d = Math.max(lo, LEAD_MIN_DEG); d <= hi; d++) allDegs.push(d);
  // minor / major pentatonic as scale-degree classes
  const pentClasses = k.minor ? [0, 2, 3, 4, 6] : [0, 1, 2, 4, 5];
  const pentDegs = allDegs.filter((d) => pentClasses.includes(mod7(d)));

  const shapeBase =
    mode === "head"
      ? /bridge/i.test(spec.section)
        ? 4
        : 2
      : 3 + Math.min(3, c.soloIndex * 1.5);
  const progress = spec.barsInSection > 1 ? bi / (spec.barsInSection - 1) : 0.5;
  const arch =
    mode === "head"
      ? Math.sin((Math.PI * (pos + 0.5)) / 4)
      : Math.min(1, progress * 1.15);
  let target = Math.round(shapeBase + (mode === "head" ? 2 : 4) * arch);
  target = Math.min(hi - 1, Math.max(lo + 1, target));

  const notes: StoredBar = [];
  let prev = c.prev ?? Math.min(hi - 1, Math.max(lo + 1, shapeBase));
  const sungAt: number[] = [];
  let acc = 0;
  tpl.forEach((r, i) => {
    if (r < 0) {
      notes.push({ d: -r });
      acc += -r;
      return;
    }
    notes.push({ d: r, deg: 0 });
    sungAt.push(i);
    acc += r;
  });
  if (acc !== U) return [{ d: U }]; // a template that does not add up: stay silent, never crash

  let u = 0;
  const startOf: number[] = [];
  for (const n of notes) {
    startOf.push(u);
    u += n.d;
  }
  sungAt.forEach((ni, si) => {
    const n = notes[ni];
    const at = startOf[ni];
    const strong = at % beatU === 0;
    const isLast = si === sungAt.length - 1;
    const chord = chordAt(at);
    const pcs = chord ? chordPcs(chord) : null;
    const chordDegs = pcs
      ? allDegs.filter((d) => pcs.includes(k.pcs[mod7(d)]))
      : allDegs;
    const fast = n.d <= 2;

    let pool: number[];
    if (isLast && (sectionEnd || pos === 3 || mode === "solo")) {
      const home = [0, 7].filter((d) => d >= lo && d <= hi);
      pool =
        c.lastBarOfPiece && spec.barInSection === spec.barsInSection
          ? home
          : chordDegs.length
            ? chordDegs
            : allDegs;
    } else if (strong || n.d >= 6) {
      pool = chordDegs.length ? chordDegs : allDegs;
    } else if (mode === "solo") {
      pool = pentDegs.filter((d) => Math.abs(d - prev) <= (fast ? 2 : 4));
    } else {
      pool = allDegs.filter((d) => Math.abs(d - prev) <= 2);
    }
    if (!pool.length) pool = allDegs;

    let best = pool[0];
    let bestCost = Infinity;
    for (const cand of pool) {
      const leap = Math.abs(cand - prev);
      let cost = leap * (strong ? 0.6 : 1) + Math.abs(cand - target) * 0.55;
      if (leap === 0) cost += mode === "solo" && fast ? 0.6 : 1.4;
      if (leap > 5) cost += mode === "solo" ? 1.5 : 4;
      cost += rand() * 1.5;
      if (cost < bestCost) {
        bestCost = cost;
        best = cand;
      }
    }
    n.deg = Math.min(hi, Math.max(lo, best));
    prev = n.deg;
  });

  return notes;
}

/* ------------------------------- public builder ----------------------------- */

export interface LeadTracks {
  /** The written lead melody: notes in head sections, rests in solo sections. */
  head: Melody;
  /** The improvisation: notes in solo sections, rests in head sections. */
  solo: Melody;
  /**
   * Both tracks on one staff: the written melody over the head sections and the
   * improvisation over the solo sections. This is what the melody sheet shows,
   * so the solo is notated right where it is played.
   */
  both: Melody;
  /** True when at least one solo bar came from the built-in writer, not the AI. */
  soloFromRules: boolean;
  /** True when at least one head bar came from the built-in writer, not the AI. */
  headFromRules: boolean;
}

/**
 * @param sections   the (possibly transposed) chord chart
 * @param key        the key of those sections, e.g. "Am"
 * @param seed       anything stable for this piece (its id), so the built-in
 *                   fallback never changes between visits
 * @param storedHead the AI's lead melody, one list of notes per bar
 * @param storedSolo the AI's improvisation, one list of notes per bar
 */
export function buildLeadTracks(
  sections: SongSection[],
  key: string,
  beatsPerBar: number,
  seed: string,
  storedHead?: StoredBar[] | null,
  storedSolo?: StoredBar[] | null,
): LeadTracks {
  const k = parseKeySpec(key);
  const U = unitsPerBar(beatsPerBar);
  const specs = buildLeadSpecs(sections, beatsPerBar);

  const soloNames: string[] = [];
  for (const s of specs)
    if (s.kind === "solo" && !soloNames.includes(s.section))
      soloNames.push(s.section);

  const headBars: MelodyBar[] = [];
  const soloBars: MelodyBar[] = [];
  const bothBars: MelodyBar[] = [];
  let headFromRules = false;
  let soloFromRules = false;
  let prevHead: number | null = null;
  let prevSolo: number | null = null;

  const lastPitch = (bar: StoredBar): number | null => {
    for (let i = bar.length - 1; i >= 0; i--) {
      const d = bar[i].deg;
      if (d !== undefined) return d;
    }
    return null;
  };

  specs.forEach((spec, i) => {
    if (spec.barInSection === 1) {
      prevHead = null;
      prevSolo = null;
    }
    const rest: StoredBar = [{ d: U }];
    let head: StoredBar = rest;
    let solo: StoredBar = rest;

    if (spec.kind === "head") {
      const stored = validStored(storedHead?.[i], U, false);
      if (stored) {
        head = repairLeadBar(
          stored,
          spec.chords,
          key,
          beatsPerBar,
          prevHead,
          "head",
        );
      } else {
        headFromRules = true;
        head = repairLeadBar(
          fallbackBar({
            mode: "head",
            spec,
            key,
            beatsPerBar,
            seed,
            prev: prevHead,
            soloIndex: 0,
            soloCount: soloNames.length,
            lastBarOfPiece: i === specs.length - 1,
          }),
          spec.chords,
          key,
          beatsPerBar,
          prevHead,
          "head",
        );
      }
      const lp = lastPitch(head);
      if (lp !== null) prevHead = lp;
    } else {
      const stored = validStored(storedSolo?.[i], U, true);
      if (stored) {
        solo = repairLeadBar(
          stored,
          spec.chords,
          key,
          beatsPerBar,
          prevSolo,
          "solo",
        );
      } else {
        soloFromRules = true;
        solo = repairLeadBar(
          fallbackBar({
            mode: "solo",
            spec,
            key,
            beatsPerBar,
            seed,
            prev: prevSolo,
            soloIndex: Math.max(0, soloNames.indexOf(spec.section)),
            soloCount: soloNames.length,
            lastBarOfPiece: i === specs.length - 1,
          }),
          spec.chords,
          key,
          beatsPerBar,
          prevSolo,
          "solo",
        );
      }
      const lp = lastPitch(solo);
      if (lp !== null) prevSolo = lp;
    }

    headBars.push({ notes: toNotes(head), chords: spec.chords });
    soloBars.push({ notes: toNotes(solo), chords: spec.chords });
    bothBars.push({
      notes: toNotes(spec.kind === "solo" ? solo : head),
      chords: spec.chords,
    });
  });

  return {
    head: { key: k, beatsPerBar, unitsPerBar: U, bars: headBars },
    solo: { key: k, beatsPerBar, unitsPerBar: U, bars: soloBars },
    both: { key: k, beatsPerBar, unitsPerBar: U, bars: bothBars },
    headFromRules,
    soloFromRules,
  };
}
