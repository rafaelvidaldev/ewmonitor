import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { AlertTriangle, Check } from "lucide-react-native";
import type { StatusTone } from "../domain/types";
import { useClarezaTheme } from "../theme/ThemeContext";
import { FONTS, RADII, SPACING } from "../theme/tokens";

export function StatusBanner({
  tone,
  title,
  subtitle,
}: {
  tone: StatusTone;
  title: string;
  subtitle: string;
}) {
  const { statusColors } = useClarezaTheme();
  const colors = statusColors[tone];

  return (
    <View style={[styles.banner, { backgroundColor: colors.fundo }]}>
      <View style={[styles.iconCircle, { backgroundColor: colors.icone }]}>
        {tone === "ok" ? (
          <Check size={18} strokeWidth={2.6} color="#FFFFFF" />
        ) : (
          <AlertTriangle size={18} strokeWidth={2.2} color="#FFFFFF" />
        )}
      </View>
      <View style={styles.textCol}>
        <Text
          style={[
            styles.title,
            { color: colors.texto, fontFamily: FONTS.extrabold },
          ]}
        >
          {title}
        </Text>
        <Text
          style={[
            styles.subtitle,
            { color: colors.texto, fontFamily: FONTS.regular },
          ]}
        >
          {subtitle}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    marginHorizontal: SPACING.margem_lateral_cartoes,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: RADII.cartao,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  iconCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
  textCol: {
    flex: 1,
    gap: 2,
  },
  title: {
    fontSize: 15,
  },
  subtitle: {
    fontSize: 13,
    lineHeight: 18.2,
  },
});
