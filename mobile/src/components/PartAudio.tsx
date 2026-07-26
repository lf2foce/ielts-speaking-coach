import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import { File, Paths } from "expo-file-system";

import { partAudioUrl, type PartRef } from "../api/total";
import { authHeaders } from "../auth/auth-headers";
import { activateSession, configurePlaybackSession } from "../audio/session";
import { API_BASE } from "../config/env";
import { clock, prettyPart } from "../lib/format";
import { colors, radius } from "../theme/tokens";

/** One part's recording, fetched on demand — a teacher rarely needs to hear all
 * five, so nothing downloads until they ask.
 *
 * The web hands `<audio>` a blob URL it fetched with the caller's auth headers.
 * A phone player can't do that: it is given a URI and fetches it itself, with no
 * way to attach an `Authorization` header, and the audio endpoint is private
 * because student recordings are PII. So the bytes are downloaded WITH the
 * headers into a file, and the FILE is what gets played.
 *
 * That leaves a real copy of a student's voice in the app's sandbox, which the
 * web's blob URL never did — hence the delete on unmount. */
export function PartAudio({ sessionId, part }: { sessionId: string; part: PartRef }) {
  const [uri, setUri] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const player = useAudioPlayer(uri);
  const status = useAudioPlayerStatus(player);

  const cached = useRef<File | null>(null);

  useEffect(
    () => () => {
      // PII must not accumulate: the download is scratch space for this screen,
      // not a cache worth keeping.
      try {
        cached.current?.delete();
      } catch {
        // Already gone (or never landed) — nothing to clean up.
      }
    },
    []
  );

  // The web element carries `autoPlay`, so the tap that loads a part is also the
  // tap that starts it.
  useEffect(() => {
    if (uri) player.play();
  }, [uri, player]);

  const load = async () => {
    setLoading(true);
    setErr(null);

    // Remembered BEFORE the download, not after it: on Android the response body
    // streams straight into the destination, so a download that dies half way
    // leaves a partial file behind. The cleanup can only delete a path it knows
    // about, and "PII must not accumulate" is not conditional on the download
    // having worked.
    const target = new File(Paths.cache, `${sessionId}-${part.part_id}.wav`);
    cached.current = target;

    try {
      const file = await File.downloadFileAsync(
        `${API_BASE}${partAudioUrl(sessionId, part.part_id)}`,
        target,
        // A failed download can leave a stale file behind on Android; overwrite
        // rather than reject the retry.
        { headers: await authHeaders(), idempotent: true }
      );
      cached.current = file;

      // Configuring only records what we WANT the OS session to be; it reaches
      // AVAudioSession when the session is ACTIVATED (react-native-audio-api
      // applies the category in `activateSessionIfNeeded`). Every other caller
      // in `audio/session.ts` pairs the two for that reason. Without the
      // activation the clip plays under whatever category was left behind —
      // on a cold start that is iOS's default, which the ring/silent switch
      // mutes, so a teacher with the switch flipped taps Play and hears nothing.
      // Done after the download, so a tap that fails never takes the audio
      // session away from whatever else is playing.
      configurePlaybackSession();
      await activateSession();

      setUri(file.uri);
    } catch (e) {
      setErr(loadFailure(e));
    } finally {
      setLoading(false);
    }
  };

  const toggle = () => {
    if (status.playing) {
      player.pause();
      return;
    }
    // A finished player sits at the end of the clip, where `play()` does nothing.
    if (status.didJustFinish || (status.duration > 0 && status.currentTime >= status.duration)) {
      void player.seekTo(0);
    }
    player.play();
  };

  return (
    <View style={s.row}>
      <View style={s.line}>
        <Text style={s.label}>{prettyPart(part.part_id)}</Text>
        {uri ? (
          <View style={s.controls}>
            {status.duration > 0 && (
              <Text style={s.time}>
                {clock(status.currentTime)} / {clock(status.duration)}
              </Text>
            )}
            <Pressable accessibilityRole="button" onPress={toggle} hitSlop={8}>
              <Text style={s.action}>{status.playing ? "❚❚ Pause" : "▶ Play"}</Text>
            </Pressable>
          </View>
        ) : (
          <Pressable
            accessibilityRole="button"
            onPress={() => void load()}
            disabled={loading}
            hitSlop={8}
          >
            <Text style={[s.action, loading && s.actionDisabled]}>
              {loading ? "Loading…" : "▶ Listen"}
            </Text>
          </Pressable>
        )}
      </View>
      {err ? <Text style={s.err}>{err}</Text> : null}
    </View>
  );
}

/** The web shows the failing status — `Couldn't load that recording (404)` —
 * and the distinction matters to a teacher: a 404 is a part with no audio
 * stored, a 403 is the wrong account, anything else is the network. Both
 * platforms' `downloadFileAsync` reject with the status in the message
 * ("response has status 404" / "response has status: 404"), so it is recovered
 * rather than thrown away with the rest of a developer-facing string. */
function loadFailure(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  const status = /status:? (\d{3})\b/.exec(message)?.[1];
  return status ? `Couldn't load that recording (${status})` : "Couldn't load that recording";
}

const s = StyleSheet.create({
  // Every row carries the rule, unlike the web's `first:border-t-0`: a component
  // handed only its own part can't know it is the first one.
  row: { borderTopWidth: 1, borderTopColor: colors.navy10, paddingVertical: 8 },
  line: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  label: { flexShrink: 1, fontSize: 12, fontWeight: "600", color: colors.navyDark },
  controls: { flexDirection: "row", alignItems: "center", gap: 10 },
  time: { fontSize: 11, color: colors.gray, fontVariant: ["tabular-nums"] },
  action: {
    fontSize: 12,
    fontWeight: "600",
    color: colors.navy,
    borderWidth: 1,
    borderColor: colors.navy20,
    borderRadius: radius.pill,
    paddingHorizontal: 12,
    paddingVertical: 5,
    overflow: "hidden",
  },
  actionDisabled: { opacity: 0.5 },
  err: { marginTop: 4, fontSize: 11, color: colors.red },
});
