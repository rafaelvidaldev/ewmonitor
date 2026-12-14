import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useClarezaTheme } from "../theme/ThemeContext";
import { FONTS, RADII } from "../theme/tokens";

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
}: {
  options: Array<{ key: T; label: string }>;
  value: T;
  onChange: (next: T) => void;
}) {
  const { palette } = useClarezaTheme();

  return (
    <View
      style={[
        styles.container,
        { backgroundColor: palette.soft, borderColor: palette.line },
      ]}
    >
      {options.map((opt) => {
        const active = opt.key === value;
        return (
          <Pressable
            key={opt.key}
            onPress={() => onChange(opt.key)}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            style={[
              styles.item,
              active && {
                backgroundColor: palette.card,
                borderColor: palette.line,
                borderWidth: 1,
              },
            ]}
          >
            <Text
              numberOfLines={1}
              style={[
                styles.label,
                {
                  color: active ? palette.num : palette.sub,
                  fontFamily: active ? FONTS.bold : FONTS.semibold,
                },
              ]}
            >
              {opt.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: "row",
    borderRadius: RADII.chip_pill,
    padding: 4,
    borderWidth: 1,
    gap: 2,
  },
  item: {
    flex: 1,
    minHeight: 38,
    borderRadius: RADII.chip_pill,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 8,
  },
  label: { fontSize: 13 },
});
