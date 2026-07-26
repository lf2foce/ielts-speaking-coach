import type { HistoryItem } from "../api/total";

export type RootStackParamList = {
  Tabs: undefined;
  /** Staff screens. Each gates ITSELF — a student who reaches one is told they
   * aren't a teacher rather than being hidden from the route, exactly as the web
   * does it. Role lives in our DB, so the client can't be the gate anyway. */
  Dashboard: undefined;
  ReviewQueue: undefined;
  ReviewDetail: { sessionId: string };
  ManageTeam: undefined;
  /** A past result, opened from history. The list row is passed whole so the
   * detail screen knows which of the three shapes to fetch. */
  HistoryDetail: { item: HistoryItem };
};

export type MainTabParamList = {
  Test: undefined;
  Practice: undefined;
  Writing: undefined;
  History: undefined;
  More: undefined;
};
