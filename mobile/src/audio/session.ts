import { AudioManager } from "react-native-audio-api";

/** The one place the OS audio session is configured.
 *
 * On the web this doesn't exist — the browser owns it. On a phone it decides
 * whether the mic works at all while something is playing, and whether the
 * earpiece or the loudspeaker gets the sound.
 *
 * `playAndRecord` + `voiceChat` is the combination a call app uses: it keeps the
 * mic open while audio plays (Part 2 and Practice need both at once) and asks
 * iOS for the voice-processing input path, which is where hardware echo
 * cancellation lives. `defaultToSpeaker` stops iOS routing a `playAndRecord`
 * session to the quiet earpiece, which sounds like the app is broken.
 *
 * ECHO: the web relies on `getUserMedia({echoCancellation: true})` to stop the
 * model hearing itself through the speakers. Setting the mode here asks for the
 * equivalent, but whether iOS actually engages AEC depends on the input path the
 * audio engine ends up with — so the live conversation ALSO gates its outbound
 * stream while the model speaks (see `HALF_DUPLEX` in `gemini-live/audio.ts`).
 * Belt and braces, because a model that hears itself talks over itself and the
 * conversation collapses.
 */
export function configureVoiceSession(): void {
  AudioManager.setAudioSessionOptions({
    iosCategory: "playAndRecord",
    iosMode: "voiceChat",
    iosOptions: ["defaultToSpeaker", "allowBluetoothHFP", "allowBluetoothA2DP"],
  });
}

/** Recording only — the parts of the test where nothing plays while the mic is
 * open. `measurement` mode asks iOS for the least-processed input it can give,
 * which matters here more than it looks: the evidence pack measures SNR and
 * clipping off this audio, and aggressive input AGC would move those numbers
 * without anything about the candidate's speech changing. */
export function configureRecordingSession(): void {
  AudioManager.setAudioSessionOptions({
    iosCategory: "playAndRecord",
    iosMode: "measurement",
    iosOptions: ["defaultToSpeaker", "allowBluetoothHFP"],
  });
}

/** Playback only — a teacher listening back to a stored recording. */
export function configurePlaybackSession(): void {
  AudioManager.setAudioSessionOptions({
    iosCategory: "playback",
    iosMode: "spokenAudio",
    iosOptions: ["allowAirPlay", "allowBluetoothA2DP"],
  });
}

export async function activateSession(): Promise<void> {
  await AudioManager.setAudioSessionActivity(true).catch(() => undefined);
}

export async function deactivateSession(): Promise<void> {
  await AudioManager.setAudioSessionActivity(false).catch(() => undefined);
}

/** Ask for the microphone, returning whether we may use it.
 *
 * iOS only shows the system prompt once, ever. A later `false` therefore means
 * "denied in Settings", not "the user just tapped no" — which is why the mic
 * gate sends people to Settings rather than offering to ask again. */
export async function requestMicPermission(): Promise<boolean> {
  const status = await AudioManager.requestRecordingPermissions().catch(() => "Denied" as const);
  return status === "Granted";
}
