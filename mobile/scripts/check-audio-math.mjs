// The two pure functions on the audio hot path, checked against oracles rather
// than against expectations: Node's own Buffer for the PCM encoding, and
// arithmetic for the resampler.
//
// Both run on every 128 ms of a learner's speech, and both fail silently when
// they are wrong — a swapped byte order or an off-by-one in the base64 padding
// doesn't crash, the model just hears something that isn't English.
import { transpile } from "./transpile.mjs";

const out = transpile();
const { floatToPcm16Base64 } = await import(`${out}/lib/base64.js`);
const { downsample } = await import(`${out}/audio/mic.js`);

let failures = 0;
const fail = (message) => {
  failures++;
  console.log("FAIL " + message);
};

// --- base64 PCM16LE ----------------------------------------------------------
// Node writes the same transform: clamp, scale to int16, little-endian, base64.
function reference(samples) {
  const buf = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    buf.writeInt16LE((clamped * 0x7fff) | 0, i * 2);
  }
  return buf.toString("base64");
}

const cases = [
  ["empty", new Float32Array(0)],
  ["clipping past ±1", Float32Array.from([2, -2, 1.0000001, -1.0000001])],
  ["extremes", Float32Array.from([1, -1, 0])],
  ["sub-LSB", Float32Array.from([1e-9, -1e-9, 0])],
];
// 0..40 hits all three padding remainders (0, 1, 2 bytes over a triple) many times.
for (let n = 0; n <= 40; n++) {
  const a = new Float32Array(n);
  for (let i = 0; i < n; i++) a[i] = Math.sin(i * 0.37) * 0.9;
  cases.push([`sine n=${n}`, a]);
}
const realistic = new Float32Array(2048); // one actual onAudioReady callback
for (let i = 0; i < realistic.length; i++) realistic[i] = Math.sin(i / 12) * 0.8;
cases.push(["2048 frames (one real callback)", realistic]);

for (const [name, input] of cases) {
  const mine = floatToPcm16Base64(input);
  const theirs = reference(input);
  if (mine !== theirs) {
    fail(`base64 ${name}\n  mine: ${mine.slice(0, 60)}\n  node: ${theirs.slice(0, 60)}`);
  }
  if (mine.length % 4 !== 0) fail(`base64 ${name}: length ${mine.length} is not a multiple of 4`);
  if (Buffer.from(mine, "base64").length !== input.length * 2) {
    fail(`base64 ${name}: decodes to the wrong byte count`);
  }
}
console.log(`base64:     ${cases.length} cases`);

// --- downsample --------------------------------------------------------------
const beforeResampler = failures;

// Identity when the device already gives what Gemini wants — no needless copy.
const passthrough = Float32Array.from([0.1, 0.2, 0.3]);
if (downsample(passthrough, 16000, 16000) !== passthrough) fail("downsample: 16k→16k is not the identity");
if (downsample(passthrough, 8000, 16000) !== passthrough) fail("downsample: upsampling should be refused, not invented");

// 48 kHz → 16 kHz is the common case and exactly 3:1, so each output frame is
// the mean of three known inputs. avg([0,1,2]) = 1, avg([3,4,5]) = 4, …
const in48 = Float32Array.from({ length: 48 }, (_, i) => i);
const out16 = downsample(in48, 48000, 16000);
if (out16.length !== 16) fail(`downsample 48→16: expected 16 frames, got ${out16.length}`);
for (let i = 0; i < out16.length; i++) {
  if (Math.abs(out16[i] - (3 * i + 1)) > 1e-6) {
    fail(`downsample 48→16 frame ${i}: ${out16[i]} != ${3 * i + 1}`);
  }
}

// 44.1 kHz → 16 kHz is the awkward one: a non-integer ratio must not drift,
// produce NaN, or read past the end of the buffer.
const in441 = Float32Array.from({ length: 4410 }, (_, i) => Math.sin(i / 30));
const out441 = downsample(in441, 44100, 16000);
if (out441.length !== 1600) fail(`downsample 44.1→16: expected 1600 frames, got ${out441.length}`);
if (out441.some((v) => !Number.isFinite(v))) fail("downsample 44.1→16: produced a non-finite sample");
const peakIn = Math.max(...Array.from(in441, Math.abs));
const peakOut = Math.max(...Array.from(out441, Math.abs));
if (peakOut > peakIn + 1e-6) fail(`downsample: output peak ${peakOut} exceeds input peak ${peakIn}`);

// An averaging filter that shifts DC is broken.
const dc = new Float32Array(4800).fill(0.5);
if (downsample(dc, 48000, 16000).some((v) => Math.abs(v - 0.5) > 1e-6)) {
  fail("downsample: DC level shifted");
}

if (downsample(new Float32Array(0), 48000, 16000).length !== 0) fail("downsample: empty input");

console.log(`downsample: 48→16 exact, 44.1→16 bounded, DC preserved, passthrough, empty`);
console.log(failures === 0 ? "\nAUDIO MATH OK" : `\n${failures} FAILURES`);
process.exit(failures ? 1 : 0);
