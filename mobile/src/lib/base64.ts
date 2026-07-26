/** Float32 mic samples → base64-encoded 16-bit PCM, which is the only shape
 * Gemini Live accepts on the wire (`audio/pcm;rate=16000`).
 *
 * Hand-rolled rather than `btoa(String.fromCharCode(...))`: that route builds a
 * throwaway binary string of every sample and, spread into `fromCharCode`, blows
 * the call stack once a chunk gets long. This runs once over the samples and
 * appends four characters per three bytes, which is the whole of base64.
 *
 * Only the encode direction exists. Gemini's replies arrive as base64 too, but
 * they are handed straight to `decodePCMInBase64` and decoded natively — there
 * is no reason to bring 24 kHz audio through JavaScript. */

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Clamp to [-1, 1] and scale to int16. Values outside that range are what
 * clipping sounds like; letting them wrap would turn a loud syllable into
 * noise. */
export function floatToPcm16Base64(samples: Float32Array): string {
  const byteLength = samples.length * 2;
  let out = "";
  let carry = 0; // bits pending from the previous byte
  let carryBits = 0;

  const pushByte = (byte: number) => {
    carry = (carry << 8) | byte;
    carryBits += 8;
    while (carryBits >= 6) {
      carryBits -= 6;
      out += ALPHABET[(carry >> carryBits) & 0x3f];
    }
    carry &= (1 << carryBits) - 1;
  };

  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    // 0x7fff, not 0x8000: -1 maps to -32767 rather than overflowing to -32768.
    const value = (clamped * 0x7fff) | 0;
    const unsigned = value < 0 ? value + 0x10000 : value;
    pushByte(unsigned & 0xff); // little-endian, as PCM16LE requires
    pushByte((unsigned >> 8) & 0xff);
  }

  if (carryBits > 0) {
    out += ALPHABET[(carry << (6 - carryBits)) & 0x3f];
  }
  // Pad to a multiple of four. byteLength % 3 === 1 leaves two '=', === 2 leaves
  // one; a whole number of triples needs none.
  const remainder = byteLength % 3;
  if (remainder === 1) out += "==";
  else if (remainder === 2) out += "=";

  return out;
}
