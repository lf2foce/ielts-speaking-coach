import { Ionicons } from "@expo/vector-icons";
import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { DefaultTheme, NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";

import HistoryDetailScreen from "../screens/HistoryDetailScreen";
import HistoryScreen from "../screens/HistoryScreen";
import MoreScreen from "../screens/MoreScreen";
import { PracticeScreen } from "../screens/practice/PracticeScreen";
import { DashboardScreen } from "../screens/staff/DashboardScreen";
import { ManageTeamScreen } from "../screens/staff/ManageTeamScreen";
import { ReviewDetailScreen } from "../screens/staff/ReviewDetailScreen";
import { ReviewQueueScreen } from "../screens/staff/ReviewQueueScreen";
import { PlacementScreen } from "../screens/test/PlacementScreen";
import { WriteScreen } from "../screens/write/WriteScreen";
import { colors } from "../theme/tokens";
import { TAB_BAR_STYLE } from "./tab-bar-style";
import type { MainTabParamList, RootStackParamList } from "./types";

const Stack = createNativeStackNavigator<RootStackParamList>();
const Tab = createBottomTabNavigator<MainTabParamList>();

/** The web's front door is one page with a cluster of links: take the test,
 * practise, grade some writing, see your history, and — low-key at the bottom —
 * the teacher's way in. On a phone those become tabs.
 *
 * The staff screens are NOT tabs. Most people opening this app are candidates,
 * and a "Review queue" tab in front of a fourteen-year-old is noise. They live
 * one tap deeper, behind More, and each one gates ITSELF — the client never
 * decides who is a teacher (IDENTITY doc §6).
 */
function Tabs() {
  return (
    <Tab.Navigator
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.navy,
        tabBarInactiveTintColor: colors.gray,
        tabBarStyle: TAB_BAR_STYLE,
        tabBarLabelStyle: { fontSize: 11, fontWeight: "600" },
      }}
    >
      <Tab.Screen
        name="Test"
        component={PlacementScreen}
        options={{
          tabBarLabel: "Test",
          tabBarIcon: ({ focused, color, size }) => (
            <Ionicons name={focused ? "mic" : "mic-outline"} size={size} color={color} />
          ),
        }}
      />
      <Tab.Screen
        name="Practice"
        component={PracticeScreen}
        options={{
          tabBarLabel: "Practice",
          tabBarIcon: ({ focused, color, size }) => (
            <Ionicons
              name={focused ? "chatbubbles" : "chatbubbles-outline"}
              size={size}
              color={color}
            />
          ),
        }}
      />
      <Tab.Screen
        name="Writing"
        component={WriteScreen}
        options={{
          tabBarLabel: "Writing",
          tabBarIcon: ({ focused, color, size }) => (
            <Ionicons
              name={focused ? "document-text" : "document-text-outline"}
              size={size}
              color={color}
            />
          ),
        }}
      />
      <Tab.Screen
        name="History"
        component={HistoryScreen}
        options={{
          tabBarLabel: "History",
          tabBarIcon: ({ focused, color, size }) => (
            <Ionicons name={focused ? "time" : "time-outline"} size={size} color={color} />
          ),
        }}
      />
      <Tab.Screen
        name="More"
        component={MoreScreen}
        options={{
          tabBarLabel: "More",
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="ellipsis-horizontal" size={size} color={color} />
          ),
        }}
      />
    </Tab.Navigator>
  );
}

/** The page background, so a push transition doesn't flash white over cream. */
const navTheme = {
  ...DefaultTheme,
  colors: {
    ...DefaultTheme.colors,
    background: colors.background,
    card: colors.white,
    primary: colors.navy,
    text: colors.navyDark,
    border: colors.navy10,
  },
};

export default function AppNavigator() {
  return (
    <NavigationContainer theme={navTheme}>
      <Stack.Navigator
        screenOptions={{
          headerTintColor: colors.navy,
          headerTitleStyle: { color: colors.navyDark, fontSize: 16, fontWeight: "700" },
          contentStyle: { backgroundColor: colors.background },
        }}
      >
        <Stack.Screen name="Tabs" component={Tabs} options={{ headerShown: false }} />
        <Stack.Screen
          name="HistoryDetail"
          component={HistoryDetailScreen}
          options={{ title: "Result" }}
        />
        <Stack.Screen
          name="Dashboard"
          component={DashboardScreen}
          options={{ title: "Centre dashboard" }}
        />
        <Stack.Screen
          name="ReviewQueue"
          component={ReviewQueueScreen}
          options={{ title: "Review queue" }}
        />
        <Stack.Screen
          name="ReviewDetail"
          component={ReviewDetailScreen}
          options={{ title: "Held result" }}
        />
        <Stack.Screen
          name="ManageTeam"
          component={ManageTeamScreen}
          options={{ title: "Manage team" }}
        />
      </Stack.Navigator>
    </NavigationContainer>
  );
}
