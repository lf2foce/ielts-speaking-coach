// The checks import the app's real modules, so the TypeScript has to become JS
// first. tsc is already a devDependency; this just points it at the three files
// the checks touch and drops the output somewhere the checks can import from.
//
// `--noResolve` is what makes this work at all: `mic.ts` imports the native
// audio library, which cannot be resolved (let alone loaded) outside a phone.
// Only `downsample` is under test there, so the import merely has to survive
// transpilation — `shims/` then satisfies it at run time.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
export const OUT = join(here, ".build");

const SOURCES = ["src/lib/base64.ts", "src/audio/mic.ts", "src/gemini-live/protocol.ts"];

export function transpile() {
  mkdirSync(OUT, { recursive: true });
  try {
    execFileSync(
      "npx",
      [
        "tsc",
        "--module", "esnext",
        "--target", "es2022",
        "--moduleResolution", "bundler",
        "--noResolve",
        "--skipLibCheck",
        "--outDir", OUT,
        ...SOURCES,
      ],
      { cwd: root, stdio: "pipe" }
    );
  } catch {
    // `--noResolve` guarantees "cannot find module" errors for the imports we
    // deliberately did not resolve. tsc still emits, so a non-zero exit here is
    // expected — a genuinely broken file shows up as a missing output below.
  }

  // Rewrite the two imports that would not resolve under plain Node ESM.
  const mic = join(OUT, "audio/mic.js");
  writeFileSync(
    mic,
    readFileSync(mic, "utf8")
      .replace('from "react-native-audio-api"', 'from "../shims/react-native-audio-api.js"')
      .replace('from "../lib/base64"', 'from "../lib/base64.js"')
  );

  mkdirSync(join(OUT, "shims"), { recursive: true });
  writeFileSync(
    join(OUT, "shims/react-native-audio-api.js"),
    `// Enough of the native library for mic.js to import. Only \`downsample\` is
// exercised; nothing here is ever called.
export class AudioRecorder {}
export const BitDepth = { Bit16: 0 };
export const FileDirectory = { Document: 0, Cache: 1 };
export const FileFormat = { Wav: 0 };
export const FlacCompressionLevel = { L0: 0 };
export const IOSAudioQuality = { High: 3 };
`
  );

  return OUT;
}

if (import.meta.url === `file://${process.argv[1]}`) transpile();
