import React from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useClarezaTheme } from "../theme/ThemeContext";

/**
 * Custom 50x30 switch matching INSTRUCOES.md §6.11 (#FFC400 dark / #0B1E6D light).
 */
export function ToggleSwitch({
  value,
  onValueChange,
  accessibilityLabel,
}: {
  value: boolean;
  onValueChange: (next: boolean) => void;
  accessibilityLabel: string;
}) {
  const { palette, isDark } = useClarezaTheme();
  const activeBg = isDark ? "#FFC400" : "#0B1E6D";
  const offBg = palette.bar;
  const thumbColor = value && isDark ? "#0B1220" : "#FFFFFF";

  return (
    <Pressable
      onPress={() => onValueChange(!value)}
      accessibilityRole="switch"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ checked: value }}
      hitSlop={7}
      style={[
        styles.track,
        { backgroundColor: value ? activeBg : offBg },
      ]}
    >
      <View
        style={[
          styles.thumb,
          {
            backgroundColor: thumbColor,
            transform: [{ translateX: value ? 20 : 0 }],
          },
        ]}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  track: {
    width: 50,
    height: 30,
    borderRadius: 15,
    padding: 3,
    justifyContent: "center",
  },
  thumb: {
    width: 24,
    height: 24,
    borderRadius: 12,
  },
});
