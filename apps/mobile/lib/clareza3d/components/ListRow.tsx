import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { ChevronRight } from "lucide-react-native";
import { useClarezaTheme } from "../theme/ThemeContext";
import { FONTS } from "../theme/tokens";

export function ListRow({
  label,
  subtitle,
  rightText,
  rightNode,
  onPress,
  isFirst = false,
}: {
  label: string;
  subtitle?: string;
  rightText?: string;
  rightNode?: React.ReactNode;
  onPress?: () => void;
  isFirst?: boolean;
}) {
  const { palette } = useClarezaTheme();

  const content = (
    <View
      style={[
        styles.row,
        !isFirst && { borderTopWidth: 1, borderTopColor: palette.line },
      ]}
    >
      <View style={styles.left}>
        <Text
          style={[
            styles.label,
            { color: palette.text, fontFamily: FONTS.semibold },
          ]}
        >
          {label}
        </Text>
        {subtitle ? (
          <Text
            style={[
              styles.subtitle,
              { color: palette.sub, fontFamily: FONTS.regular },
            ]}
          >
            {subtitle}
          </Text>
        ) : null}
      </View>

      <View style={styles.right}>
        {rightText ? (
          <Text
            style={[
              styles.rightText,
              { color: palette.num, fontFamily: FONTS.extrabold },
            ]}
          >
            {rightText}
          </Text>
        ) : null}
        {rightNode}
        {onPress && !rightNode ? (
          <ChevronRight size={18} strokeWidth={2} color={palette.sub} />
        ) : null}
      </View>
    </View>
  );

  if (onPress) {
    return (
      <Pressable onPress={onPress} accessibilityRole="button">
        {content}
      </Pressable>
    );
  }
  return content;
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 11,
    minHeight: 44,
    gap: 12,
  },
  left: { flex: 1, gap: 2 },
  label: { fontSize: 14 },
  subtitle: { fontSize: 12, lineHeight: 16.5 },
  right: { flexDirection: "row", alignItems: "center", gap: 6 },
  rightText: { fontSize: 15 },
});
