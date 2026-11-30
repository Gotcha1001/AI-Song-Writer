// lib/songMidi.ts
// Writes the song as Standard MIDI Files. No dependencies: a .mid file is just
// a few small binary chunks.
//
// One call builds every part of the band as its own track, and gives back:
//   - one file per instrument ("stems": each opens on its own in a DAW), and
//   - one combined file with all of the instruments together.
//
// Instruments (General MIDI channel / program):
//   Melody      ch 1  Synth Voice, with each syllable attached as a MIDI lyric
//   Piano       ch 2  the genre's comping rhythm, voice-led chords
//   Bass        ch 3  Electric Bass (finger): the root of each chord
//   Strings     ch 4  String Ensemble: a 1-5-1 power chord per chord
//   Guitar      ch 5  Nylon Guitar: the fingerpicked / strummed part
//   Flute       ch 6  Flute: the counter-melody
//   Violin      ch 7  Violin: the harmony line
//   Pad         ch 8  Warm Pad: the atmosphere bed under the song
//   Drums       ch 10 the groove, fills and crashes
//   Percussion  ch 10 shaker, tambourine and hand drums
//
// The band follows what the player does: the auto-mix (who plays in which
// section), the section dynamics and the room left under the sung melody.
import { degreeToMidi, type Melody } from "@/lib/melody";
import { bassRoot, stringsPowerChord, voiceChord } from "@/lib/music";
import { padVoicing } from "@/lib/atmosphere";
import { drumBeatHits } from "@/lib/audioEngine";
import type { DrumPiece } from "@/lib/sampleBank";
import { compHitsAt, pianoCompFor } from "@/lib/pianoComp";
import { getArrangementFamily } from "@/lib/genreArrangement";
import type { Arrangement } from "@/lib/arrangement";
import {
  ATMOSPHERE_GENRE,
  ATMOSPHERE_SECTION,
  FULL_MIX,
  MIX_FLOOR,
  bandMix,
  dynamicsAt,
  type BarDynamics,
  type DrumBarPlan,
} from "@/hooks/useSongPlayer";

const PPQ = 480; // ticks per quarter note
const TICKS_PER_SIXTEENTH = PPQ / 4; // melody time is measured in sixteenths

export interface SongMidiOptions {
  title: string;
  /** Same BPM the player shows. In 6/8 it counts dotted quarters. */
  bpm: number;
  melody: Melody;
  /**
   * Instrumental pieces: the melody track is played by a lead instrument (MIDI
   * program, e.g. 29 overdriven guitar, 65 alto sax) instead of a synth voice,
   * and `solo` adds the improvisation as its own track. `shift` is the octave
   * shift (semitones) the player uses to keep both in the instrument's range.
   */
  lead?: {
    label: string;
    program: number;
    shift: number;
    solo?: Melody | null;
  };
  /** Add the chord instruments (piano, bass, strings) under the melody. Default true. */
  includeChords?: boolean;
  /**
   * The rest of the band. Pass what the player uses (player.arrangement,
   * player.drumPlan, player.dynamics) to get guitar, flute, violin, pad,
   * drums and percussion too. Without it you get melody, piano, bass, strings.
   */
  band?: {
    arrangement: Arrangement;
    drumPlan: DrumBarPlan[];
    dynamics: BarDynamics[];
    genre: string;
    /** The band builds through the song (the player's default). */
    autoMix?: boolean;
  };
}

/** One instrument as its own .mid file. */
export interface MidiStem {
  id: string;
  label: string;
  /** Position in the song's track list: use it to number the files. */
  order: number;
  bytes: Uint8Array;
}

export interface SongMidiSet {
  /** Every instrument on its own. */
  stems: MidiStem[];
  /** All instruments together in one file. */
  combined: Uint8Array;
}

/* --------------------------------- bytes --------------------------------- */

const u16 = (n: number) => [(n >> 8) & 0xff, n & 0xff];
const u32 = (n: number) => [
  (n >>> 24) & 0xff,
  (n >>> 16) & 0xff,
  (n >>> 8) & 0xff,
  n & 0xff,
];

/** MIDI variable-length quantity. */
function vlq(value: number): number[] {
  let v = Math.max(0, Math.floor(value));
  const out = [v & 0x7f];
  while ((v >>= 7) > 0) out.unshift((v & 0x7f) | 0x80);
  return out;
}

const textBytes = (s: string) => Array.from(new TextEncoder().encode(s));

/* --------------------------------- events -------------------------------- */

interface Ev {
  tick: number;
  /** Tie-breaker at the same tick: meta, then note-off, lyric, note-on. */
  order: number;
  bytes: number[];
}

const meta = (tick: number, type: number, data: number[], order = 0): Ev => ({
  tick,
  order,
  bytes: [0xff, type, ...vlq(data.length), ...data],
});

const noteOn = (tick: number, ch: number, note: number, vel: number): Ev => ({
  tick,
  order: 3,
  bytes: [0x90 | ch, note & 0x7f, vel & 0x7f],
});

const noteOff = (tick: number, ch: number, note: number): Ev => ({
  tick,
  order: 1,
  bytes: [0x80 | ch, note & 0x7f, 0],
});

const programChange = (ch: number, program: number): Ev => ({
  tick: 0,
  order: 0,
  bytes: [0xc0 | ch, program & 0x7f],
});

/** Sorts events, turns absolute ticks into delta times and wraps them in an MTrk chunk. */
function track(events: Ev[], endTick: number): number[] {
  const sorted = [...events].sort(
    (a, b) => a.tick - b.tick || a.order - b.order,
  );
  const body: number[] = [];
  let last = 0;
  for (const e of sorted) {
    body.push(...vlq(e.tick - last), ...e.bytes);
    last = e.tick;
  }
  body.push(...vlq(Math.max(0, endTick - last)), 0xff, 0x2f, 0x00); // end of track
  return [...textBytes("MTrk"), ...u32(body.length), ...body];
}

/* ------------------------------- song pieces ------------------------------- */

/** Key signatures only go from 7 flats to 7 sharps: fold G# major into Ab, etc. */
function keySignatureFifths(fifths: number): number {
  if (fifths > 7) return fifths - 12;
  if (fifths < -7) return fifths + 12;
  return fifths;
}

function timeSignature(beatsPerBar: number): number[] {
  if (beatsPerBar === 6) return [6, 3, 36, 8]; // 6/8, a click every dotted quarter
  return [beatsPerBar, 2, 24, 8]; // n/4
}

/** MIDI tempo is microseconds per quarter note. In 6/8, BPM counts dotted quarters. */
function microsPerQuarter(bpm: number, beatsPerBar: number): number {
  const quartersPerMinute = beatsPerBar === 6 ? bpm * 1.5 : bpm;
  return Math.round(60_000_000 / Math.max(20, quartersPerMinute));
}

/* ------------------------------ band helpers ------------------------------ */

const clampN = (n: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, n));

/** Player volume (0..1) to MIDI velocity (1..127). */
const vel127 = (v: number) => clampN(Math.round(v * 127), 1, 127);

/** General MIDI drum map (channel 10). */
const GM_DRUM: Record<DrumPiece, number> = {
  kick: 36,
  rim: 37, // side stick
  snare: 38,
  clap: 39,
  tomLow: 45,
  hat: 42,
  openHat: 46,
  tomHigh: 50,
  crash: 49,
  tambourine: 54,
  shaker: 70, // maracas
  congaHigh: 62,
  congaLow: 64,
  clave: 75,
};

interface ChordSpan {
  /** Ticks from the start of the bar. */
  from: number;
  to: number;
  chord: string;
}

/** The chords of one bar as spans of ticks (each runs until the next chord, or the bar end). */
function chordSpans(
  chords: { u: number; chord: string }[],
  unitsPerBar: number,
): ChordSpan[] {
  const sorted = [...chords].sort((a, b) => a.u - b.u);
  return sorted.map((c, i) => ({
    from: c.u * TICKS_PER_SIXTEENTH,
    to:
      (i + 1 < sorted.length ? sorted[i + 1].u : unitsPerBar) *
      TICKS_PER_SIXTEENTH,
    chord: c.chord,
  }));
}

interface Part {
  id: string;
  label: string;
  events: Ev[];
}

/** Builds every instrument's events. Nothing is written to bytes yet. */
function buildParts(o: SongMidiOptions): Part[] {
  const { melody } = o;
  const includeChords = o.includeChords !== false;
  const band = o.band;
  const bpb = melody.beatsPerBar;
  const U = melody.unitsPerBar;
  const barTicks = U * TICKS_PER_SIXTEENTH;
  const beatTicks = barTicks / bpb; // a quarter, or an eighth pulse in 6/8
  const compound = bpb === 6;
  // seconds <-> ticks, for the guitar's tiny strum offsets
  const qpm = compound ? o.bpm * 1.5 : o.bpm;
  const ticksPerSec = (PPQ * qpm) / 60;
  const beatSec = 60 / o.bpm / (compound ? 3 : 1);

  const named = (id: string, label: string, ch: number, program?: number) => {
    const events: Ev[] = [meta(0, 0x03, textBytes(label))];
    if (program !== undefined) events.push(programChange(ch, program));
    return { id, label, events } satisfies Part;
  };

  const barMix = (bi: number) =>
    band && band.autoMix !== false ? bandMix(band.drumPlan[bi]) : FULL_MIX;
  const singing = (bi: number) =>
    !!melody.bars[bi]?.notes.some((n) => n.deg !== null);
  const duckOf = (bi: number) => (singing(bi) ? 0.85 : 1);
  const on = (level: number) => level >= MIX_FLOOR;

  /* ---- melody (channel 1) ---- */
  const lead = named(
    "melody",
    o.lead ? `${o.lead.label} melody` : "Melody",
    0,
    o.lead?.program ?? 54, // Synth Voice unless an instrumental names its lead
  );
  const shift = o.lead?.shift ?? 0;
  melody.bars.forEach((bar, bi) => {
    const barStart = bi * barTicks;
    for (const n of bar.notes) {
      if (n.deg === null) continue;
      const start = barStart + n.u * TICKS_PER_SIXTEENTH;
      // A hair shorter than written so repeated notes are heard separately.
      const len = Math.max(1, n.d * TICKS_PER_SIXTEENTH - 6);
      const midi = degreeToMidi(melody.key, n.deg) + shift;
      if (n.text) {
        // A syllable that continues into the next note gets no trailing space.
        lead.events.push(
          meta(start, 0x05, textBytes(n.joinNext ? n.text : `${n.text} `), 2),
        );
      }
      lead.events.push(
        noteOn(start, 0, midi, 92),
        noteOff(start + len, 0, midi),
      );
    }
  });
  const parts: Part[] = [lead];
  // the improvisation of an instrumental: its own track (channel 11)
  if (o.lead?.solo) {
    const solo = named("solo", `${o.lead.label} solo`, 10, o.lead.program);
    o.lead.solo.bars.forEach((bar, bi) => {
      const barStart = bi * barTicks;
      for (const n of bar.notes) {
        if (n.deg === null) continue;
        const start = barStart + n.u * TICKS_PER_SIXTEENTH;
        const len = Math.max(1, n.d * TICKS_PER_SIXTEENTH - 6);
        const midi = degreeToMidi(o.lead!.solo!.key, n.deg) + shift;
        solo.events.push(
          noteOn(start, 10, midi, 100),
          noteOff(start + len, 10, midi),
        );
      }
    });
    parts.push(solo);
  }
  if (!includeChords) return parts;

  /* ---- piano (channel 2), bass (3), strings (4) ---- */
  const piano = named("piano", "Piano", 1, 0); // Acoustic Grand
  const bass = named("bass", "Bass", 2, 33); // Electric Bass (finger)
  const strings = named("strings", "Strings", 3, 48); // String Ensemble 1
  const compStyle = pianoCompFor(band?.genre ?? "pop");
  let prevHand: number[] | null = null;

  melody.bars.forEach((bar, bi) => {
    const barStart = bi * barTicks;
    const spans = chordSpans(bar.chords, U);
    const mx = barMix(bi);
    const duck = duckOf(bi);
    const dyn = (beat: number) =>
      band ? dynamicsAt(band.dynamics, bi, beat, bpb) : 1;
    const volM = (x: number, level: number, beat = 0) =>
      Math.min(1, x * dyn(beat) * level * duck);

    // voice each chord once, in order, so the hand moves smoothly
    const voiced = spans.map((sp) => {
      const v = voiceChord(sp.chord, prevHand);
      if (v) prevHand = v.hand;
      return v;
    });
    const spanAt = (tick: number) => {
      let at = -1;
      spans.forEach((sp, i) => {
        if (sp.from <= tick) at = i;
      });
      return at;
    };

    /* piano: the genre's own comping rhythm */
    if (on(mx.piano)) {
      for (let beat = 0; beat < bpb; beat++) {
        for (const h of compHitsAt(compStyle, bpb, beat)) {
          const rel = Math.round(h.pos * beatTicks);
          const si = spanAt(rel);
          const v = si >= 0 ? voiced[si] : null;
          if (!v) continue;
          const spanEnd = spans[si].to;
          const toEnd = Math.max(1, spanEnd - rel);
          const start = barStart + rel;
          // a hit that runs to the end of its chord rings until the chord changes
          const len =
            h.len * beatTicks >= toEnd - 1
              ? toEnd
              : Math.min(toEnd, Math.max(30, Math.round(h.len * beatTicks)));
          const hold = Math.max(1, len - 6);
          const b = Math.floor(h.pos);
          if (h.kind === "bass") {
            piano.events.push(
              noteOn(start, 1, v.bass[0], vel127(volM(h.vel, mx.piano, b))),
              noteOff(start + hold, 1, v.bass[0]),
            );
            if (h.full)
              piano.events.push(
                noteOn(
                  start + 2,
                  1,
                  v.bass[1],
                  vel127(volM(h.vel * 0.58, mx.piano, b)),
                ),
                noteOff(start + hold, 1, v.bass[1]),
              );
          } else {
            v.hand.forEach((m, i) => {
              const t =
                start + 1 + Math.round(i * compStyle.roll * ticksPerSec);
              piano.events.push(
                noteOn(
                  t,
                  1,
                  m,
                  vel127(
                    volM(
                      h.vel + (i === v.hand.length - 1 ? 0.06 : 0),
                      mx.piano,
                      b,
                    ),
                  ),
                ),
                noteOff(Math.max(t + 1, start + hold), 1, m),
              );
            });
          }
        }
      }
    }

    /* bass roots and string power chords: one per chord */
    spans.forEach((sp) => {
      const from = barStart + sp.from;
      const beat = Math.min(bpb - 1, Math.floor(sp.from / beatTicks));
      const len = Math.max(1, sp.to - sp.from - 6);
      const root = bassRoot(sp.chord);
      if (root !== null && on(mx.bass))
        bass.events.push(
          noteOn(from, 2, root, vel127(volM(0.85, mx.bass, beat))),
          noteOff(from + len, 2, root),
        );
      if (on(mx.strings)) {
        (stringsPowerChord(sp.chord) ?? []).forEach((m, i) =>
          strings.events.push(
            noteOn(
              from,
              3,
              m,
              vel127(volM(i === 0 ? 0.7 : 0.55, mx.strings, beat)),
            ),
            noteOff(from + len + 40, 3, m), // a little overlap so it never gaps
          ),
        );
      }
    });
  });
  parts.push(piano, bass, strings);
  if (!band) return parts;

  /* ---- guitar (channel 5), flute (6), violin (7): the planned parts ---- */
  const guitar = named("guitar", "Guitar", 4, 24); // Nylon Guitar
  const flute = named("flute", "Flute", 5, 73);
  const violin = named("violin", "Violin", 6, 40);
  const A = band.arrangement;
  const pulse = A.unitsPerBar / bpb; // sixteenths per beat

  melody.bars.forEach((_, bi) => {
    const barStart = bi * barTicks;
    const mx = barMix(bi);
    const duck = duckOf(bi);

    if (on(mx.guitar)) {
      for (const ev of A.guitar[bi] ?? []) {
        // a restrained guitar plays only the down-strokes (a calmer strum)
        if (mx.guitar < 0.75 && ev.dir === "up") continue;
        const start =
          barStart + Math.round((ev.u + ev.shift) * TICKS_PER_SIXTEENTH);
        const len = Math.max(30, Math.round((ev.d / pulse) * beatTicks * 0.95));
        // down-stroke: every string low to high; up-stroke: top strings only
        const notes =
          ev.dir === "down" ? ev.notes : [...ev.notes].reverse().slice(0, 4);
        const spreadSec = Math.min(
          0.09,
          Math.min(0.035, beatSec * (ev.dir === "down" ? 0.07 : 0.05)) *
            ev.spread,
        );
        notes.forEach((m, i) => {
          const t = start + Math.round(i * spreadSec * ticksPerSec);
          guitar.events.push(
            noteOn(t, 4, m, vel127(ev.vel * (1 - i * 0.03) * mx.guitar * duck)),
            noteOff(t + len, 4, m),
          );
        });
      }
    }

    if (on(mx.flute)) {
      for (const ev of A.flute[bi] ?? []) {
        const start = barStart + ev.u * TICKS_PER_SIXTEENTH;
        flute.events.push(
          noteOn(start, 5, ev.midi, vel127(ev.vel * mx.flute)),
          noteOff(
            start + Math.max(30, Math.round(ev.d * TICKS_PER_SIXTEENTH * 0.95)),
            5,
            ev.midi,
          ),
        );
      }
    }

    if (on(mx.violin)) {
      for (const ev of A.violin[bi] ?? []) {
        const start = barStart + ev.u * TICKS_PER_SIXTEENTH;
        violin.events.push(
          noteOn(start, 6, ev.midi, vel127(ev.vel * mx.violin)),
          noteOff(
            start + Math.max(30, Math.round(ev.d * TICKS_PER_SIXTEENTH * 0.97)),
            6,
            ev.midi,
          ),
        );
      }
    }
  });
  parts.push(guitar, flute, violin);

  /* ---- atmosphere pad (channel 8): the warm bed under the whole song ---- */
  const pad = named("pad", "Pad", 7, 89); // Warm Pad
  const family = getArrangementFamily(band.genre);
  melody.bars.forEach((bar, bi) => {
    const barStart = bi * barTicks;
    const kind = band.drumPlan[bi]?.kind ?? "other";
    const level = clampN(
      ATMOSPHERE_SECTION[kind] *
        ATMOSPHERE_GENRE[family] *
        (singing(bi) ? 0.85 : 1) *
        0.4,
      0.12,
      0.6,
    );
    for (const sp of chordSpans(bar.chords, U)) {
      const pv = padVoicing(sp.chord);
      if (!pv) continue;
      const from = barStart + sp.from;
      const to = barStart + sp.to + 60; // glide into the next chord
      pv.pad.forEach((m) =>
        pad.events.push(noteOn(from, 7, m, vel127(level)), noteOff(to, 7, m)),
      );
      pad.events.push(
        noteOn(from, 7, pv.drone, vel127(level * 0.8)),
        noteOff(to, 7, pv.drone),
      );
      pv.shimmer.forEach((m) =>
        pad.events.push(
          noteOn(from, 7, m, vel127(level * 0.45)),
          noteOff(to, 7, m),
        ),
      );
    }
  });
  parts.push(pad);

  /* ---- drums and percussion (both on channel 10) ---- */
  const drumsPart = named("drums", "Drums", 9);
  const percPart = named("percussion", "Percussion", 9);
  const hitLen = 60;
  const tap = (p: Part, tick: number, piece: DrumPiece, vel: number) => {
    const key = GM_DRUM[piece];
    p.events.push(
      noteOn(tick, 9, key, vel127(vel)),
      noteOff(tick + hitLen, 9, key),
    );
  };
  melody.bars.forEach((_, bi) => {
    const barStart = bi * barTicks;
    const dp = band.drumPlan[bi];
    const mx = barMix(bi);
    for (let beat = 0; beat < bpb; beat++) {
      const beatStart = barStart + Math.round(beat * beatTicks);
      const level = dynamicsAt(band.dynamics, bi, beat, bpb);
      for (const h of drumBeatHits(beat, bpb, {
        genre: band.genre,
        kind: dp?.kind,
        barInSection: dp?.barInSection,
        sectionBars: dp?.sectionBars,
        nextKind: dp?.nextKind,
        level,
      })) {
        tap(
          drumsPart,
          beatStart + Math.round(h.frac * beatTicks),
          h.piece,
          h.vel,
        );
      }

      // extra percussion, the same pattern the player uses
      if (on(mx.shaker)) {
        tap(
          percPart,
          beatStart,
          "shaker",
          (beat === 0 ? 0.45 : 0.35) * mx.shaker,
        );
        if (!compound)
          tap(
            percPart,
            beatStart + Math.round(beatTicks / 2),
            "shaker",
            0.28 * mx.shaker,
          );
      }
      if (on(mx.tambourine) && (beat === 1 || beat === 3))
        tap(percPart, beatStart, "tambourine", 0.55 * mx.tambourine);
      if (on(mx.perc) && beat === 0) {
        tap(percPart, beatStart, "congaLow", 0.6 * mx.perc);
        if (bi % 2 === 1 && bpb >= 3)
          tap(percPart, beatStart + 2 * beatTicks, "congaHigh", 0.4 * mx.perc);
      }
    }
  });
  parts.push(drumsPart, percPart);
  return parts;
}

/* --------------------------------- files ---------------------------------- */

function conductorTrack(o: SongMidiOptions, endTick: number): number[] {
  const { melody } = o;
  const tempo = microsPerQuarter(o.bpm, melody.beatsPerBar);
  return track(
    [
      meta(0, 0x03, textBytes(o.title || "Song")), // track name = song title
      meta(0, 0x51, [(tempo >> 16) & 0xff, (tempo >> 8) & 0xff, tempo & 0xff]),
      meta(0, 0x58, timeSignature(melody.beatsPerBar)),
      meta(0, 0x59, [
        keySignatureFifths(melody.key.fifths) & 0xff,
        melody.key.minor ? 1 : 0,
      ]),
    ],
    endTick,
  );
}

function smf(tracks: number[][]): Uint8Array {
  const header = [
    ...textBytes("MThd"),
    ...u32(6),
    ...u16(1), // format 1: several tracks played together
    ...u16(tracks.length),
    ...u16(PPQ),
  ];
  return Uint8Array.from([...header, ...tracks.flat()]);
}

/**
 * Builds every instrument on its own (stems) plus one file with them all.
 * The melody you pass in is already in the song's current (possibly transposed) key.
 */
export function buildSongMidiSet(o: SongMidiOptions): SongMidiSet {
  const { melody } = o;
  const barTicks = melody.unitsPerBar * TICKS_PER_SIXTEENTH;
  const endTick = melody.bars.length * barTicks;
  // An instrument that never plays in this song (e.g. no gaps for a flute
  // answer) is left out, rather than handing over an empty file.
  const parts = buildParts(o).filter((p) =>
    p.events.some((e) => (e.bytes[0] & 0xf0) === 0x90),
  );
  const conductor = conductorTrack(o, endTick);
  const stems = parts.map((p, i) => ({
    id: p.id,
    label: p.label,
    order: i + 1,
    bytes: smf([conductor, track(p.events, endTick)]),
  }));
  const combined = smf([
    conductor,
    ...parts.map((p) => track(p.events, endTick)),
  ]);
  return { stems, combined };
}

/** The combined file only (all instruments together). */
export function buildSongMidi(o: SongMidiOptions): Uint8Array {
  return buildSongMidiSet(o).combined;
}
