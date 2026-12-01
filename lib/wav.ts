// lib/wav.ts
// Encodes an AudioBuffer as a standard RIFF/WAVE file (uncompressed PCM, stereo).
// 16-bit gets a touch of TPDF dither so quiet fades and reverb tails stay smooth
// instead of turning grainy when the 32-bit float render is rounded down.
// 24-bit needs no dither: its rounding noise is far below anything audible.

export type WavBits = 16 | 24;

/** Size in bytes of the WAV file for a given length. */
export function wavByteLength(
  seconds: number,
  sampleRate: number,
  bits: WavBits,
  channels = 2,
): number {
  return 44 + Math.ceil(seconds * sampleRate) * channels * (bits / 8);
}

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i++)
    view.setUint8(offset + i, text.charCodeAt(i));
}

/** The whole file as bytes. */
export function encodeWav(buffer: AudioBuffer, bits: WavBits = 16): Uint8Array {
  const channels = Math.min(2, buffer.numberOfChannels);
  const frames = buffer.length;
  const bytes = bits / 8;
  const dataLen = frames * channels * bytes;
  const out = new ArrayBuffer(44 + dataLen);
  const view = new DataView(out);

  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + dataLen, true);
  writeAscii(view, 8, "WAVE");
  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true); // size of the fmt chunk
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * channels * bytes, true);
  view.setUint16(32, channels * bytes, true);
  view.setUint16(34, bits, true);
  writeAscii(view, 36, "data");
  view.setUint32(40, dataLen, true);

  const data: Float32Array[] = [];
  for (let ch = 0; ch < channels; ch++) data.push(buffer.getChannelData(ch));

  // a tiny deterministic noise source for the dither
  let seed = 0x2545f491;
  const rnd = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 4294967296;
  };

  let pos = 44;
  if (bits === 16) {
    for (let i = 0; i < frames; i++) {
      for (let ch = 0; ch < channels; ch++) {
        const dither = rnd() - rnd(); // triangular, +-1 LSB
        const v = Math.round(data[ch][i] * 32767 + dither);
        view.setInt16(pos, v > 32767 ? 32767 : v < -32768 ? -32768 : v, true);
        pos += 2;
      }
    }
  } else {
    for (let i = 0; i < frames; i++) {
      for (let ch = 0; ch < channels; ch++) {
        let v = Math.round(data[ch][i] * 8388607);
        v = v > 8388607 ? 8388607 : v < -8388608 ? -8388608 : v;
        view.setUint8(pos, v & 0xff);
        view.setUint8(pos + 1, (v >> 8) & 0xff);
        view.setUint8(pos + 2, (v >> 16) & 0xff);
        pos += 3;
      }
    }
  }
  return new Uint8Array(out);
}

export function wavBlob(buffer: AudioBuffer, bits: WavBits = 16): Blob {
  return new Blob([encodeWav(buffer, bits) as BlobPart], { type: "audio/wav" });
}
