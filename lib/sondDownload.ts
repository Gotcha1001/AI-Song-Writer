// lib/songDownload.ts
// Browser downloads for a song:
//   - the melody as sheet music (PDF)
//   - the whole band as MIDI: one ZIP with every instrument in its own .mid
//     plus one combined .mid with all of them together
//   - everything in one ZIP: lyrics + chords (PDF), melody sheet (PDF) and the MIDI files
import { buildMelodyPdf, type MelodyPdfOptions } from "@/lib/melodyPdf";
import { buildSongMidiSet, type SongMidiOptions } from "@/lib/songMidi";
import { buildSongPdf, type SongPdfOptions } from "@/lib/songPdf";
import { buildZip, type ZipEntry } from "@/lib/zip";

export function fileSlug(title: string): string {
  const slug = title
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .toLowerCase();
  return slug || "song";
}

function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// Copy into a fresh ArrayBuffer-backed array so it is always a valid BlobPart.
const toBlob = (data: Uint8Array, type: string) =>
  new Blob([new Uint8Array(data)], { type });

export type SongMidiDownload = SongMidiOptions;

/** The MIDI files of a song as ZIP entries: one combined file, then one file per instrument. */
function midiEntries(o: SongMidiDownload, folder = ""): ZipEntry[] {
  const slug = fileSlug(o.title);
  const { stems, combined } = buildSongMidiSet(o);
  return [
    { name: `${folder}${slug}-all-instruments.mid`, data: combined },
    ...stems.map((s) => ({
      name: `${folder}instruments/${slug}-${String(s.order).padStart(2, "0")}-${s.id}.mid`,
      data: s.bytes,
    })),
  ];
}

/**
 * Downloads a ZIP with the whole band as MIDI: `<song>-all-instruments.mid`
 * (everything together) and an `instruments/` folder with one file per
 * instrument (melody, piano, bass, strings, guitar, flute, violin, pad,
 * drums, percussion).
 */
export function downloadSongMidi(o: SongMidiDownload): void {
  const zip = buildZip(midiEntries(o));
  saveBlob(toBlob(zip, "application/zip"), `${fileSlug(o.title)}-midi.zip`);
}

/** Downloads the melody as printable sheet music (PDF). Also used for a solo sheet. */
export async function downloadMelodySheetPdf(
  o: MelodyPdfOptions,
): Promise<void> {
  const doc = await buildMelodyPdf(o);
  doc.save(`${fileSlug(o.title)}-melody-sheet.pdf`);
}

/**
 * Downloads one ZIP holding the lyrics + chords PDF, the melody sheet PDF
 * and a `midi/` folder (combined file + one file per instrument).
 */
export async function downloadSongBundle(
  pdf: SongPdfOptions,
  sheet: MelodyPdfOptions,
  midi: SongMidiDownload,
  /** Instrumentals: the improvisation as a second sheet. */
  soloSheet?: MelodyPdfOptions,
): Promise<void> {
  const slug = fileSlug(pdf.title);
  const [chartDoc, sheetDoc, soloDoc] = await Promise.all([
    buildSongPdf(pdf),
    buildMelodyPdf(sheet),
    soloSheet ? buildMelodyPdf(soloSheet) : Promise.resolve(null),
  ]);
  const zip = buildZip([
    {
      name: `${slug}-lyrics-and-chords.pdf`,
      data: new Uint8Array(chartDoc.output("arraybuffer")),
    },
    {
      name: `${slug}-melody-sheet.pdf`,
      data: new Uint8Array(sheetDoc.output("arraybuffer")),
    },
    ...(soloDoc
      ? [
          {
            name: `${slug}-solo-sheet.pdf`,
            data: new Uint8Array(soloDoc.output("arraybuffer")),
          },
        ]
      : []),
    ...midiEntries(midi, "midi/"),
  ]);
  saveBlob(toBlob(zip, "application/zip"), `${slug}.zip`);
}
