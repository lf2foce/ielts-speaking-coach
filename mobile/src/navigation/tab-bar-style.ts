import { StyleSheet, type ViewStyle } from "react-native";

import { colors } from "../theme/tokens";

/** The tab bar's appearance, shared between the navigator that sets it and the
 * screens that hide it.
 *
 * It lives here rather than inline in `AppNavigator` because hiding the bar and
 * putting it back are done from a *screen*, via `navigation.setOptions`, and
 * React Navigation merges options with `Object.assign`: setting
 * `tabBarStyle: undefined` REPLACES the navigator's `screenOptions.tabBarStyle`
 * rather than falling back to it. Restore with `undefined` and the bar comes
 * back unstyled — a system-grey bar under a cream app, after a test rather than
 * before it, which is exactly the kind of thing nobody notices until a
 * screenshot goes out.
 *
 * So screens hide with `TAB_BAR_HIDDEN` and restore with `TAB_BAR_STYLE`, and
 * the navigator uses the same constant for its default.
 */
export const TAB_BAR_STYLE: ViewStyle = {
  backgroundColor: colors.white,
  borderTopColor: colors.navy10,
  borderTopWidth: StyleSheet.hairlineWidth,
};

/** Hidden while a test or a live conversation is running: the five other tabs
 * are one thumb away, and tapping one unmounts the step machine — the sitting is
 * gone, along with any part not yet uploaded. */
export const TAB_BAR_HIDDEN: ViewStyle = { display: "none" };
