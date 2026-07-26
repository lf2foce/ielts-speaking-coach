/** The TOTAL palette and the handful of shared metrics, lifted from the web
 * app's `globals.css` so the two front ends can't drift apart on brand.
 *
 * Kept as plain values rather than a theme context: the app is light-only (the
 * web app is too), so a runtime theme would be indirection with nothing behind
 * it. */

export const colors = {
  background: "#F4F4F2",
  foreground: "#002166",
  navy: "#003399",
  navyDark: "#002166",
  gold: "#C9A84C",
  gray: "#58595B",
  white: "#FFFFFF",
  red: "#CC3333",
  amber: "#B45309",

  /** Translucent navies, matching the web's `text-total-navy/NN` utilities. */
  navy05: "rgba(0, 51, 153, 0.05)",
  navy10: "rgba(0, 51, 153, 0.10)",
  navy15: "rgba(0, 51, 153, 0.15)",
  navy20: "rgba(0, 51, 153, 0.20)",
  navy25: "rgba(0, 51, 153, 0.25)",
  navy30: "rgba(0, 51, 153, 0.30)",
  gold10: "rgba(201, 168, 76, 0.10)",
  gold15: "rgba(201, 168, 76, 0.15)",
  gold50: "rgba(201, 168, 76, 0.50)",
  grayMuted: "rgba(88, 89, 91, 0.70)",
} as const;

export const radius = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  pill: 999,
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
} as const;
