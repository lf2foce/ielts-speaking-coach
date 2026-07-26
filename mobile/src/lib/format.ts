/** Shared formatting, so two screens can't disagree about how a date reads. */

/** `m:ss` — the countdown on the timed parts. */
export function clock(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

/** Fixed locale and UTC, exactly as the web does it, so a result read on a phone
 * and the same result read in a browser show the same date — and so two people
 * in different time zones agree about when a test was taken. */
export function formatDate(iso: string, withYear = true): string {
  return new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    ...(withYear ? { year: "numeric" } : {}),
    timeZone: "UTC",
  });
}

/** `part_3` → `Part 3`; `conversation` → `Conversation`. */
export function prettyPart(id: string): string {
  if (id === "conversation") return "Conversation";
  const match = id.match(/^part_(\d+)$/);
  return match ? `Part ${match[1]}` : id;
}
