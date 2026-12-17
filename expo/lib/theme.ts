import { DarkTheme, DefaultTheme, type Theme } from "expo-router";
import { colorScheme, useColorScheme } from "nativewind";
import { type ColorValue, DynamicColorIOS, Platform, StyleSheet } from "react-native";

export { innerRadius, radius } from "./radius";

// Spacing steps in pt; the same names as the Tailwind spacing tokens.
export const space = { inline: 4, stack: 8, item: 12, inset: 16, margin: 20, group: 32, pause: 48, hero: 96 } as const;

// One device pixel: the width of every separator line (`border-hairline`, `h-hairline` in classes).
export const hairline = StyleSheet.hairlineWidth;

// Hex mirror of the RGB channels in global.css — change a token in both places.
export const palette = {
  light: {
    background: "#f4f7fa",
    foreground: "#1f2937",
    card: "#ffffff",
    cardForeground: "#1f2937",
    primary: "#d9a441",
    primaryForeground: "#16202b",
    secondary: "#243b53",
    secondaryForeground: "#f4f7fa",
    muted: "#e8edf2",
    mutedForeground: "#526175",
    destructive: "#d70015",
    destructiveForeground: "#ffffff",
    border: "#dce4ec",
    input: "#e8edf2",
  },
  dark: {
    background: "#16202b",
    foreground: "#f4f7fa",
    card: "#1f2c3a",
    cardForeground: "#f4f7fa",
    primary: "#e3b455",
    primaryForeground: "#16202b",
    secondary: "#243b53",
    secondaryForeground: "#f4f7fa",
    muted: "#243241",
    mutedForeground: "#a9b6c4",
    destructive: "#ff453a",
    destructiveForeground: "#000000",
    border: "#2f3f50",
    input: "#243241",
  },
} as const;

export type ColorScheme = keyof typeof palette;
export type ThemeColors = (typeof palette)[ColorScheme];

// NativeWind's store is what `dark:` utilities read, so hook colors and utilities cannot disagree.
export function useAppColorScheme(): ColorScheme {
  return useColorScheme().colorScheme === "dark" ? "dark" : "light";
}

export function useThemeColors(): ThemeColors {
  return palette[useAppColorScheme()];
}

/**
 * A color with a light and a dark value, for style props on every platform (`DynamicColorIOS` throws on Android).
 *
 * iOS swaps it natively when the appearance changes. Android and web return the value for the scheme at the time
 * of the call, so call it while rendering a component that re-renders on a scheme change (one using `useThemeColors`).
 */
export function dynamicColor(light: string, dark: string): ColorValue {
  if (Platform.OS === "ios") return DynamicColorIOS({ light, dark });
  return colorScheme.get() === "dark" ? dark : light;
}

function navigationTheme(scheme: ColorScheme, base: Theme): Theme {
  const colors = palette[scheme];
  return {
    ...base,
    colors: {
      primary: colors.primary,
      background: colors.background,
      card: colors.card,
      text: colors.foreground,
      border: colors.border,
      notification: colors.destructive,
    },
  };
}

export const navigationThemes: Record<ColorScheme, Theme> = {
  light: navigationTheme("light", DefaultTheme),
  dark: navigationTheme("dark", DarkTheme),
};
